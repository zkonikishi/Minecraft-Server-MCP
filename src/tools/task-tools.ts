import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Bot } from '#game-runtime';
import type { ToolFactory, ToolCallContext } from '../tool-factory.js';
import { startRoute, navigationFields } from './navigation-tools.js';

const step = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('navigate'), ...navigationFields }).strict(),
  z.object({ kind: z.literal('inventory'), item: z.string().regex(/^[a-z0-9_]{1,96}$/), minimum: z.number().int().min(0).max(4096) }).strict(),
  z.object({ kind: z.literal('wait'), ms: z.number().int().min(100).max(30000) }).strict(),
  z.object({ kind: z.literal('position') }).strict()
]);
export const plan = z.array(step).min(1).max(16);
type Plan = z.output<typeof plan>;
type State = 'running' | 'completed' | 'failed' | 'cancelled';

export class Task {
  readonly id = randomUUID();
  private state: State = 'running';
  private reason: string | null = null;
  private receipts: Record<string, unknown>[] = [];
  private detach?: () => void;
  private onFinish?: () => void;
  private readonly dimension: string;

  constructor(private steps: Plan, bot: Bot, onFinish?: () => void) {
    this.dimension = bot.game.dimension;
    this.onFinish = onFinish;
    this.run(bot);
  }

  report() {
    return {
      taskId: this.id, state: this.state, reason: this.reason, total: this.steps.length,
      completed: this.receipts.length, receipts: [...this.receipts],
      next: this.steps[this.receipts.length] ?? null, dimension: this.dimension
    };
  }

  cancel() {
    if (this.state === 'running') this.finish('cancelled', 'user');
  }

  recover(bot: Bot, onFinish?: () => void) {
    if (this.state !== 'failed') throw new Error('Only failed tasks can resume');
    if (bot.game.dimension !== this.dimension) throw new Error('Return to original dimension before resuming');
    this.state = 'running';
    this.reason = null;
    this.onFinish = onFinish;
    this.run(bot);
  }

  private finish(state: State, reason: string | null) {
    this.state = state;
    this.reason = reason;
    const detach = this.detach;
    this.detach = undefined;
    detach?.();
    const finished = this.onFinish;
    this.onFinish = undefined;
    finished?.();
  }

  private run(bot: Bot) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let route: ReturnType<typeof startRoute> | undefined;
    const interrupt = () => this.finish('failed', 'session_changed');
    const events = ['death', 'respawn', 'end', 'kicked', 'error'] as const;
    for (const event of events) bot.once(event, interrupt);
    this.detach = () => {
      if (timer) clearTimeout(timer);
      for (const event of events) bot.off(event, interrupt);
      if (route?.state === 'running') route.finish('cancelled', 'stopped');
    };
    const advance = () => {
      if (this.state !== 'running') return;
      try {
        if (bot.game.dimension !== this.dimension || bot.health <= 0) return interrupt();
        const current = this.steps[this.receipts.length];
        if (!current) return this.finish('completed', null);
        const done = (data: Record<string, unknown>) => {
          this.receipts.push({kind: current.kind, ...data});
          timer = setTimeout(advance, 0);
        };
        switch (current.kind) {
          case 'navigate':
            route ??= startRoute(bot, current);
            if (route.state === 'running') {
              timer = setTimeout(advance, 200);
              return;
            }
            if (route.state !== 'arrived') return this.finish('failed', route.report().reason ?? 'route_failed');
            done({routeId: route.id});
            route = undefined;
            return;
          case 'wait':
            timer = setTimeout(() => done({ms: current.ms}), current.ms);
            return;
          case 'inventory': {
            const count = bot.inventory.items().reduce((sum, item) => sum + (item.name === current.item ? item.count : 0), 0);
            if (count < current.minimum) return this.finish('failed', 'insufficient_items');
            done({item: current.item, count});
            return;
          }
          case 'position': {
            const { x, y, z } = bot.entity.position;
            done({x, y, z});
          }
        }
      } catch {
        this.finish('failed', 'step_unavailable');
      }
    };
    advance();
  }
}

const templateName = z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/);
const templateSpec = z.object({name: templateName, steps: plan}).strict();
const catalog = z.array(templateSpec).max(32);
type Template = z.output<typeof templateSpec>;

export function registerTaskTools(factory: ToolFactory, getBot: () => Bot, initial: unknown = []) {
  const templates = new Map<string, Template>();
  const configured = catalog.safeParse(initial);
  if (!configured.success) throw Error('Invalid task templates: check the names and 1–16 allowed steps per template');
  for (const entry of configured.data) {
    if (templates.has(entry.name)) throw Error('Duplicate task template name');
    templates.set(entry.name, entry);
  }
  const pinned = new Set(templates.keys());
  let preview: {entry: Template; previewId: string; expiresAt: number} | undefined;
  const local = () => true;
  const result = (body: Record<string, unknown>) => ({
    ...factory.createResponse(JSON.stringify(body)), structuredContent: body
  });
  const lookup = (name: string) => {
    const entry = templates.get(name);
    if (!entry) throw Error('Unknown task template');
    return entry;
  };
  factory.registerTool('list-task-templates', 'List up to 32 non-destructive task templates in this process.', {},
    async () => result({templates: [...templates.values()].map(({name, steps}) =>
      ({name, stepCount: steps.length, source: pinned.has(name) ? 'configuration' : 'memory'}))}), local);
  factory.registerTool('save-task-template', 'Create an in-memory template. No overwrite or disk writes. Reuse only within this instance.',
    templateSpec.shape, async args => {
      const entry = templateSpec.parse(args);
      if (templates.has(entry.name)) throw Error('Template already exists');
      if (templates.size >= 32) throw Error('Template limit reached');
      templates.set(entry.name, entry);
      return result({name: entry.name, stepCount: entry.steps.length});
    }, local);
  factory.registerTool('delete-task-template', 'Remove a memory template, not a configured template or running task.',
    {name: templateName}, async ({name}) => {
      const entry = lookup(name);
      if (pinned.has(name)) throw Error('Configured templates are read-only');
      if (preview?.entry === entry) preview = undefined;
      templates.delete(name);
      return result({deleted: name});
    }, local);
  factory.registerTool('preview-task-template', 'Review expanded steps, including navigation. Replaces the previous template preview. Does not connect.',
    {name: templateName}, async ({name}) => {
      const entry = lookup(name);
      preview = {entry, previewId: randomUUID(), expiresAt: Date.now() + 60000};
      return result({...entry, previewId: preview.previewId, expiresAt: preview.expiresAt});
    }, local);
  let latest: Task | undefined;
  function task(id: string) {
    if (!latest || latest.id !== id) throw new Error('Task not found: only the latest task is retained');
    return latest;
  }
  function reply(target: Task) {
    const report = target.report();
    return { ...factory.createResponse(JSON.stringify(report)), structuredContent: report };
  }
  const key = {taskId: z.string().uuid()};
  function start(steps: unknown, context?: ToolCallContext) {
    if (latest?.report().state === 'running') throw new Error('Task busy; cancel-task first');
    const parsed = plan.parse(steps);
    const retained = context?.retainAction?.();
    try {
      latest = new Task(parsed, getBot(), retained ? () => retained.release() : undefined);
    } catch (error) {
      retained?.release();
      throw error;
    }
    return reply(latest);
  }
  factory.registerTool('run-task-template', 'Run a reviewed template once. Shares run-task status, cancellation and recovery.',
    {previewId: z.string().uuid(), confirm: z.literal(true)}, async ({previewId, confirm}, context) => {
      const pending = preview;
      if (!pending || confirm !== true || pending.previewId !== previewId || Date.now() >= pending.expiresAt) {
        throw Error('Preview this template again before execution');
      }
      preview = undefined;
      return start(pending.entry.steps, context);
    });
  factory.registerTool('run-task', 'Run 1–16 non-destructive steps sequentially. Inventory checks exact client item names. Replaces the previous finished receipt.',
    {steps: plan}, async ({steps}, context) => start(steps, context));
  factory.registerTool('get-task-status', 'Read latest task receipt locally.', key, async ({taskId}) => reply(task(taskId)), () => true);
  factory.registerTool('cancel-task', 'Stop the task and its own route; never reconnects.', key, async ({taskId}) => {
    const target = task(taskId);
    target.cancel();
    return reply(target);
  }, () => true);
  factory.registerTool('recover-task', 'Explicitly retry only the unfinished suffix after failure in the same dimension.', key, async ({taskId}, context) => {
    const target = task(taskId);
    const retained = context?.retainAction?.();
    try {
      target.recover(getBot(), retained ? () => retained.release() : undefined);
    } catch (error) {
      retained?.release();
      throw error;
    }
    return reply(target);
  });
  return () => latest?.report().state === 'running';
}
