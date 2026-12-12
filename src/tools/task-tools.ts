import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Bot } from '#game-runtime';
import type { ToolFactory } from '../tool-factory.js';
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
  private readonly dimension: string;

  constructor(private steps: Plan, bot: Bot) {
    this.dimension = bot.game.dimension;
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

  recover(bot: Bot) {
    if (this.state !== 'failed') throw new Error('Only failed tasks can resume');
    if (bot.game.dimension !== this.dimension) throw new Error('Return to original dimension before resuming');
    this.state = 'running';
    this.reason = null;
    this.run(bot);
  }

  private finish(state: State, reason: string | null) {
    this.state = state;
    this.reason = reason;
    const detach = this.detach;
    this.detach = undefined;
    detach?.();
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

export function registerTaskTools(factory: ToolFactory, getBot: () => Bot) {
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
  factory.registerTool('run-task', 'Run 1–16 non-destructive steps sequentially. Inventory checks exact client item names. Replaces the previous finished receipt.',
    {steps: plan}, async ({steps}) => {
      if (latest?.report().state === 'running') throw new Error('Task busy; cancel-task first');
      latest = new Task(plan.parse(steps), getBot());
      return reply(latest);
    });
  factory.registerTool('get-task-status', 'Read latest task receipt locally.', key, async ({taskId}) => reply(task(taskId)), () => true);
  factory.registerTool('cancel-task', 'Stop the task and its own route; never reconnects.', key, async ({taskId}) => {
    const target = task(taskId);
    target.cancel();
    return reply(target);
  }, () => true);
  factory.registerTool('recover-task', 'Explicitly retry only the unfinished suffix after failure in the same dimension.', key, async ({taskId}) => {
    const target = task(taskId);
    target.recover(getBot());
    return reply(target);
  });
}
