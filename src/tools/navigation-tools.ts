import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import pathfinder, { type goals } from 'mineflayer-pathfinder';
import type { Bot } from '#game-runtime';
import { runtimePosition } from './coordinate-utils.js';
import type { ToolFactory } from '../tool-factory.js';
import { coordinateFields } from './coordinate-utils.js';

export const navigationFields = {
  x: coordinateFields.x.min(-30000000).max(30000000),
  y: coordinateFields.y.min(-2048).max(2048),
  z: coordinateFields.z.min(-30000000).max(30000000),
  range: z.number().int().min(0).max(8).default(1),
  segmentLength: z.number().int().min(8).max(48).default(24),
  timeoutMs: z.number().int().min(1000).max(300000).default(90000),
  stallMs: z.number().int().min(1500).max(20000).default(5000),
  maxRetries: z.number().int().min(0).max(5).default(2),
  water: z.enum(['avoid', 'surface']).default('avoid').describe('Avoid water or allow surface swimming; no diving')
};
const options = z.object(navigationFields);
type Options = z.output<typeof options>;
type Point = { x: number; y: number; z: number };
type State = 'running' | 'arrived' | 'cancelled' | 'failed';
type Reason = 'stopped' | 'replaced' | 'disconnected' | 'respawn' | 'death' | 'timeout' |
  'no_path' | 'planner_timeout' | 'stuck' | 'low_oxygen' | 'hazard' | 'planner_error';
type Leg = { x: number; y: number | null; z: number; range: number };

const routes = new WeakMap<Bot, Route>();
const point = ({ x, y, z }: Point) => ({ x, y, z });
const block = ({ x, y, z }: Point) => ({ x: Math.floor(x), y: Math.floor(y), z: Math.floor(z) });
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

// In deep water the collision shape below the swimmer is empty. Without
// buoyancy, the planner counts a one-block bank as a two-block jump.
class SurfaceMovements extends pathfinder.Movements {
  override getBlock(...args: Parameters<pathfinder.Movements['getBlock']>) {
    const [pos, dx, dy, dz] = args;
    const support = super.getBlock(...args);
    if (dx === 0 && dy === -1 && dz === 0 && support.safe && support.name === 'water' &&
        super.getBlock(pos, 0, 0, 0).name === 'water' && !super.getBlock(pos, 0, 1, 0).liquid) {
      support.height = support.position.y + 1;
    }
    return support;
  }
}

function terrain(bot: Bot, water: Options['water']) {
  const moves = water === 'surface' ? new SurfaceMovements(bot) : new pathfinder.Movements(bot);
  moves.canDig = false;
  moves.allow1by1towers = false;
  moves.scafoldingBlocks = [];
  moves.canOpenDoors = false;
  moves.allowParkour = false;
  moves.maxDropDown = 2;
  moves.infiniteLiquidDropdownDistance = false;
  moves.allowEntityDetection = true;
  moves.entityCost = 8;
  moves.liquidCost = water === 'surface' ? 1 : 100;
  const avoid = ['lava', 'fire', 'soul_fire', 'powder_snow', 'cactus', 'sweet_berry_bush'];
  if (water === 'avoid') avoid.push('water', 'flowing_water', 'bubble_column');
  for (const name of avoid) {
    const entry = bot.registry.blocksByName[name];
    if (entry) moves.blocksToAvoid.add(entry.id);
  }
  return moves;
}

// A leg is a horizontal corridor, not a guessed surface elevation. Only the
// final leg can complete a route, and it must satisfy the target Y as well.
function waypoint(from: Point, target: Point, opts: Options, attempt: number): Leg {
  const dx = target.x - from.x, dz = target.z - from.z;
  const length = Math.hypot(dx, dz);
  const step = Math.max(8, Math.floor(opts.segmentLength / (1 + attempt)));
  if (length <= step + opts.range) return { ...target, range: opts.range };
  const side = attempt === 0 ? 0 : (attempt % 2 ? 1 : -1) * Math.min(step / 2, 5);
  return {
    x: Math.round(from.x + (step * dx - side * dz) / length),
    y: null,
    z: Math.round(from.z + (step * dz + side * dx) / length),
    range: Math.min(4, Math.floor(step / 4))
  };
}

class Route {
  readonly id = randomUUID();
  state: State = 'running';
  private reason: Reason | null = null;
  private readonly startTime = Date.now();
  private readonly target: Point;
  private readonly previous;
  private readonly moves;
  private leg?: Leg;
  private goal?: goals.Goal;
  private timer?: ReturnType<typeof setInterval>;
  private ended?: number;
  private lastPosition: Point;
  private progress: Point;
  private progressTime = this.startTime;
  private retries = 0;
  private attempt = 0;
  private legs = 0;
  private replans = 0;
  private lastEntityReplan = -Infinity;
  private entityReplans = 0;
  private lastReset: string | null = null;
  private lastPlan: string | null = null;
  private path: Point[] = [];
  private surfacing = false;
  private surfaced = false;
  private penalty?: Point;
  private swam = false;

  constructor(private bot: Bot, private opts: Options, private onFinish?: () => void) {
    this.target = block(opts);
    this.progress = this.lastPosition = point(bot.entity.position);
    this.previous = bot.pathfinder.movements;
    this.moves = terrain(bot, opts.water);
    // Penalize a blocked step on retry, without permanently banning a narrow passage.
    this.moves.exclusionAreasStep.push(b =>
      this.penalty && b.position && distance(b.position, this.penalty) < 1.2 ? 12 : 0);
  }

  report() {
    const position = this.state === 'running' ? point(this.bot.entity.position) : this.lastPosition;
    return {
      routeId: this.id, state: this.state, reason: this.reason, target: this.target, range: this.opts.range,
      position, remainingBlocks: distance(block(position), this.target), waypoint: this.leg ?? null,
      segments: this.legs, retries: this.retries, replans: this.replans, lastReset: this.lastReset,
      lastPlan: this.lastPlan, water: this.opts.water, enteredWater: this.swam,
      surfacing: this.surfacing, surfaced: this.surfaced,
      elapsedMs: (this.ended ?? Date.now()) - this.startTime
    };
  }

  start() {
    const bot = this.bot;
    bot.on('goal_updated', this.changed);
    bot.on('goal_reached', this.reached);
    bot.on('path_update', this.plan);
    bot.on('path_reset', this.reset);
    bot.on('entityMoved', this.obstacle);
    bot.on('path_stop', this.stopped);
    bot.on('death', this.died);
    bot.on('respawn', this.respawn);
    bot.on('end', this.disconnected);
    this.timer = setInterval(this.watch, 200);
    this.timer.unref?.();
    try {
      bot.pathfinder.setMovements(this.moves);
      if (this.opts.water === 'surface' && this.submerged()) {
        // Rise before asking the ground planner for a walkable route. Do not
        // start a horizontal underwater path or dig through an overhead block.
        this.surfacing = this.swam = true;
        bot.setControlState('jump', true);
      } else this.advance();
    } catch {
      this.finish('failed', 'planner_error');
    }
  }

  finish(state: Exclude<State, 'running'>, reason: Reason | null) {
    if (this.state !== 'running') return;
    this.state = state;
    this.reason = reason;
    this.ended = Date.now();
    const bot = this.bot;
    if (bot.entity?.position) this.lastPosition = point(bot.entity.position);
    clearInterval(this.timer);
    bot.removeListener('goal_updated', this.changed);
    bot.removeListener('goal_reached', this.reached);
    bot.removeListener('path_update', this.plan);
    bot.removeListener('path_reset', this.reset);
    bot.removeListener('entityMoved', this.obstacle);
    bot.removeListener('path_stop', this.stopped);
    bot.removeListener('death', this.died);
    bot.removeListener('respawn', this.respawn);
    bot.removeListener('end', this.disconnected);
    if (this.surfacing) {
      this.surfacing = false;
      if (reason !== 'disconnected') bot.setControlState('jump', false);
    }
    this.path = [];
    if (reason !== 'disconnected') {
      const pf = bot.pathfinder;
      if (this.goal && pf.goal === this.goal) pf.setGoal(null);
      if (pf.movements === this.moves) pf.setMovements(this.previous);
    }
    const finished = this.onFinish;
    this.onFinish = undefined;
    finished?.();
  }

  private changed = (next: goals.Goal | null) => {
    if (next !== this.goal) this.finish('cancelled', next ? 'replaced' : 'stopped');
  };
  private stopped = () => this.finish('cancelled', 'stopped');
  private died = () => this.finish('failed', 'death');
  private respawn = () => this.finish('cancelled', 'respawn');
  private disconnected = () => this.finish('cancelled', 'disconnected');

  // pathfinder emits events before it finishes updating its own goal/path.
  // Never write a new goal from inside those synchronous event handlers.
  private defer(action: () => void) {
    const owner = this.goal;
    queueMicrotask(() => {
      if (this.state !== 'running' || this.goal !== owner) return;
      try { action(); } catch { this.finish('failed', 'planner_error'); }
    });
  }

  private reached = (goal: goals.Goal) => {
    if (goal !== this.goal) return;
    this.defer(() => {
      const p = block(this.bot.entity.position);
      const leg = this.leg!;
      const d = Math.hypot(p.x - leg.x, leg.y === null ? 0 : p.y - leg.y, p.z - leg.z);
      if (d > leg.range) return this.retry('stuck');
      this.legs++;
      this.attempt = 0;
      this.penalty = undefined;
      this.advance();
    });
  };

  private plan = (plan: { status: string; path: Point[] }) => {
    this.lastPlan = plan.status;
    this.path = plan.path; // Pathfinder consumes nodes from this list as it moves.
    if (plan.status === 'noPath') this.defer(() => this.retry('no_path'));
    if (plan.status === 'timeout') this.defer(() => this.retry('planner_timeout'));
  };

  // A moving entity may cross an already planned route without a block update.
  // Bound re-planning so a crowded area cannot starve movement or the watchdog.
  private obstacle = (entity: Bot['entity']) => {
    if (entity === this.bot.entity || !entity.position || entity.isValid === false ||
        !this.goal || !this.path.length || this.entityReplans >= 6 ||
        Date.now() - this.lastEntityReplan < 1500) return;
    if (!['player', 'mob', 'hostile', 'passive', 'animal'].includes(entity.type)) return;
    if (!this.path.slice(0, 3).some(node => distance(node, entity.position) < 1.1)) return;
    this.lastEntityReplan = Date.now();
    this.defer(() => {
      if (this.bot.pathfinder.goal !== this.goal || !this.goal) return;
      this.replans++;
      this.entityReplans++;
      this.lastReset = 'entity_moved';
      this.path = [];
      this.bot.pathfinder.setGoal(this.goal);
    });
  };

  private reset = (why: string) => {
    if (why === 'block_updated' || why === 'chunk_loaded') {
      this.replans++;
      this.lastReset = why;
    }
    if (why === 'stuck') this.defer(() => this.retry('stuck'));
  };

  private retry(reason: 'stuck' | 'no_path' | 'planner_timeout') {
    this.lastReset = reason;
    if (this.retries >= this.opts.maxRetries) return this.finish('failed', reason);
    this.retries++;
    this.attempt++;
    this.penalty = this.path.length ? block(this.path[0]) : undefined;
    this.advance();
  }

  private advance() {
    if (Date.now() - this.startTime >= this.opts.timeoutMs) return this.finish('failed', 'timeout');
    const p = block(this.bot.entity.position);
    if (distance(p, this.target) <= this.opts.range) return this.finish('arrived', null);
    this.leg = waypoint(p, this.target, this.opts, this.attempt);
    const { x, y, z, range } = this.leg;
    this.progress = point(this.bot.entity.position);
    this.progressTime = Date.now();
    this.path = [];
    this.goal = y === null ? new pathfinder.goals.GoalNearXZ(x, z, range) : new pathfinder.goals.GoalNear(x, y, z, range);
    this.bot.pathfinder.setGoal(this.goal);
  }

  private submerged() {
    const p = runtimePosition(this.bot.entity.position).offset(0, 1.5, 0);
    const name = this.bot.blockAt(p)?.name;
    return name === 'water' || name === 'flowing_water' || name === 'bubble_column';
  }

  private watch = () => {
    if (this.state !== 'running') return;
    try {
      const now = Date.now();
      if (now - this.startTime >= this.opts.timeoutMs) return this.finish('failed', 'timeout');
      const entity = this.bot.entity as Bot['entity'] & { isInWater?: boolean; isInLava?: boolean };
      if (entity.isInLava) return this.finish('failed', 'hazard');
      if (this.surfacing) {
        if (!this.submerged()) {
          this.surfacing = false;
          this.surfaced = true;
          this.bot.setControlState('jump', false);
          this.advance();
        } else if (now - this.startTime >= 4000) this.finish('failed', 'stuck');
        return;
      }
      if (entity.isInWater) {
        this.swam = true;
        if (this.bot.oxygenLevel <= 6 && this.submerged()) return this.finish('failed', 'low_oxygen');
      }
      if (distance(entity.position, this.progress) >= 0.75) {
        this.progress = point(entity.position);
        this.progressTime = now;
      } else if (now - this.progressTime >= this.opts.stallMs) this.retry('stuck');
    } catch {
      this.finish('failed', 'planner_error');
    }
  };
}

export function stopRoute(bot: Bot) {
  const route = routes.get(bot);
  if (route?.state !== 'running') return false;
  route.finish('cancelled', 'stopped');
  return true;
}

export function startRoute(bot: Bot, opts: Options, onFinish?: () => void) {
  if (bot.pathfinder.goal || routes.get(bot)?.state === 'running') throw new Error('Navigation busy; stop-pathfinding first');
  const route = new Route(bot, opts, onFinish);
  routes.set(bot, route);
  route.start();
  return route;
}

export function registerNavigationTools(factory: ToolFactory, getBot: () => Bot) {
  function reply(report: Record<string, unknown>) {
    return { ...factory.createResponse(JSON.stringify(report)), structuredContent: report };
  }
  factory.registerTool('navigate-to',
    'Start non-destructive, segmented navigation in the background. Coordinates are floored to block positions. Poll get-navigation-status; cancel with stop-pathfinding.',
    navigationFields, async (args, context) => {
      const bot = getBot();
      const parsed = options.parse(args);
      const retained = context?.retainAction?.();
      try {
        return reply(startRoute(bot, parsed, retained ? () => retained.release() : undefined).report());
      } catch (error) {
        retained?.release();
        throw error;
      }
    });
  factory.registerTool('get-navigation-status', 'Current or last segmented route on this connection, including progress and failure reason.',
    { routeId: z.string().uuid().optional() }, async ({ routeId }) => {
      const bot = getBot();
      const route = bot ? routes.get(bot) : undefined;
      if (routeId && routeId !== route?.id) throw new Error('Route not found on this connection');
      return reply(route?.report() ?? { state: 'idle' });
    }, () => true);
}
