import {deepClient} from '../version-family.js';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import type { Bot } from '#game-runtime';
import type { ToolFactory } from '../tool-factory.js';
import { openContainerAt, closeContainer, transfer } from './container-tools.js';
import { awaitBalance } from './confirmed-window.js';
import { runtimePosition } from './coordinate-utils.js';
import { startRoute, navigationFields } from './navigation-tools.js';

const count = z.number().int().min(1).max(64);
const coord = z.number().int().min(-30000000).max(30000000);
const goal = z.object({count, x: coord, y: coord, z: coord}).strict();
type Goal = z.infer<typeof goal>;
const steps = z.object(navigationFields);
type Stack = {name: string; count: number};
const quantity = (items: Stack[], name: string) =>
  items.reduce((sum, item) => sum + (item.name === name ? item.count : 0), 0);

export function materials(items: Stack[], amount: number) {
  const torch = quantity(items, 'torch');
  const batches = Math.ceil(Math.max(0, amount - torch) / 4);
  const supplies = ['coal', 'stick'].map(name => {
    const available = quantity(items, name);
    return {name, available, required: batches, missing: Math.max(0, batches - available)};
  });
  return {torch, batches, supplies, ready: supplies.every(part => !part.missing), surplus: torch + 4 * batches - amount};
}

function recipe(bot: Bot) {
  const {torch, coal, stick} = bot.registry.itemsByName;
  return bot.recipesFor(torch.id, null, 1, null).find(r => !r.requiresTable &&
    r.result.id === torch.id && r.result.count === 4 &&
    r.delta.filter(part => part.count < 0).length === 2 &&
    [coal.id, stick.id].every(id => r.delta.some(part => part.id === id && part.count === -1)));
}

// Only the exact 2x2 coal recipe. Never put more batches in the grid than
// were confirmed: taking the result with quick-move uses all valid inputs.
async function craftTorches(bot: Bot, batches: number, valid: () => boolean) {
  const inv = bot.inventory;
  const current = () => valid() && bot.inventory === inv && !bot.currentWindow;
  const check = async (condition: () => boolean) => {
    if (!await awaitBalance(() => current() && condition())) throw Error('Craft state changed');
  };
  const click = async (slot:number, button:number, mode:number, condition:()=>boolean) => {
    await bot.clickWindow(slot,button,mode,inv,()=>{
      if (!current() || !condition()) throw Error('Grid changed before operation');
    });
  };
  for (const [name, dest] of [['coal',1],['stick',3]] as const) {
    const stack=inv.items().find(i=>i.name===name && i.count>=batches);
    if (!stack) throw Error('Consolidate materials into one stack per type');
    const {slot,count:original}=stack;
    await click(slot,0,0,()=>!inv.selectedItem && !inv.slots[dest] && inv.slots[slot]===stack);
    const held=(amount:number)=>amount===0 ? !inv.selectedItem :
      inv.selectedItem?.name===name && inv.selectedItem.count===amount;
    const placed=(amount:number)=>amount===0 ? !inv.slots[dest] :
      inv.slots[dest]?.name===name && inv.slots[dest]?.count===amount;
    await check(()=>held(original) && !inv.slots[slot]);
    if(original===batches) await click(dest,0,0,()=>held(original) && placed(0));
    else {
      for(let n=0;n<batches;n++) {
        await click(dest,1,0,()=>held(original-n) && placed(n));
        await check(()=>held(original-n-1) && placed(n+1));
      }
      await click(slot,0,0,()=>!inv.slots[slot] && held(original-batches));
    }
    await check(()=>placed(batches) && !inv.selectedItem && (inv.slots[slot]?.count ?? 0)===original-batches);
  }
  const ready=()=>!inv.selectedItem && inv.slots[0]?.name==='torch' && inv.slots[0]?.count===4 &&
    inv.slots[1]?.name==='coal' && inv.slots[1]?.count===batches && !inv.slots[2] &&
    inv.slots[3]?.name==='stick' && inv.slots[3]?.count===batches && !inv.slots[4];
  await check(ready);
  await click(0,0,1,ready);
  await (bot as Bot & {_syncWindow:(window:Bot['inventory'])=>Promise<void>})._syncWindow(inv);
  await check(()=>!inv.selectedItem && !inv.slots.slice(0,5).some(Boolean));
}

function inspect(bot: Bot, target: Goal) {
  if (!deepClient(bot)) throw Error('Requires client 26.4 / 778');
  const pos = runtimePosition(target);
  if (bot.entity.position.distanceTo(pos) > 24 || bot.blockAt(pos)?.name !== 'chest') {
    throw Error('Select a loaded ordinary chest within 24 blocks');
  }
  const inputs = materials(bot.inventory.items(), target.count);
  return {target, dimension: bot.game.dimension, inputs, navigate: bot.entity.position.distanceTo(pos) > 4,
    steps: [...(bot.entity.position.distanceTo(pos) > 4 ? ['navigate'] : []), 'check chest capacity', 'craft missing torches', 'deposit', 'verify balances']};
}

type Plan = ReturnType<typeof inspect>;
type RecordState = {
  planId: string; plan: Plan; expiresAt: number;
  state: 'preview' | 'running' | 'completed' | 'cancelled' | 'failed' | 'uncertain';
  crafted: number; deposited: number; reason?: string;
};

export function registerSurvivalPlans(factory: ToolFactory, getBot: () => Bot) {
  const history: RecordState[] = [];
  const watched = new WeakSet<Bot>();
  let session: Bot | undefined;
  let active: RecordState | undefined;
  let cancelled = false;
  const id = z.string().uuid();
  const reply = (body: Record<string, unknown>) => ({
    ...factory.createResponse(JSON.stringify(body)), structuredContent: body
  });
  factory.registerTool('analyze-materials', 'Calculate required coal and sticks for the requested torch total. No actions.',
    {count}, async args => reply(materials(getBot().inventory.items(), args.count)));
  factory.registerTool('plan-task', 'Preview a torch delivery to a loaded ordinary chest. Uses existing torches first. No actions.',
    goal.shape, async args => {
      if (active?.state === 'running') throw Error('Plan in progress');
      const bot = getBot();
      const plan = inspect(bot, goal.parse(args));
      if (!watched.has(bot)) {
        watched.add(bot);
        for (const event of ['end','death','respawn'] as const) bot.on(event, () => {
          if (session === bot && active?.state === 'preview') {
            active.state = 'cancelled';
            session = undefined;
          }
        });
      }
      if (active?.state === 'preview') active.state = 'cancelled';
      active = {planId: randomUUID(), plan, expiresAt: Date.now() + 60000, state: 'preview', crafted: 0, deposited: 0};
      session = bot;
      history.unshift(active);
      history.length = Math.min(16, history.length);
      return reply(active);
    });
  factory.registerTool('preview-task', 'Read a survival plan receipt by ID without executing it.', {planId: id},
    async ({planId}) => {
      const entry = history.find(h => h.planId === planId);
      if (!entry) throw Error('Unknown plan');
      return reply(entry);
    }, () => true);
  factory.registerTool('get-task-history', 'Most recent 16 survival plans in this process.', {},
    async () => reply({plans: history}), () => true);
  factory.registerTool('cancel-plan', 'Cancel a preview or stop before the next operation. Confirmed changes are not undone.',
    {planId: id}, async ({planId}) => {
      if (!active || active.planId !== planId || !['preview','running'].includes(active.state)) throw Error('No matching active plan');
      if (active.state === 'preview') { active.state = 'cancelled'; session = undefined; }
      else cancelled = true;
      return reply({cancelRequested: true, state: active.state});
    }, () => true);
  factory.registerTool('execute-task', 'Confirm one fresh torch delivery. Never retry an uncertain result without inspection.',
    {planId: id, confirm: z.literal(true)}, async ({planId, confirm}) => {
      const entry = active;
      const bot = getBot();
      if (confirm !== true || !entry || entry.state !== 'preview' || entry.planId !== planId ||
          Date.now() >= entry.expiresAt || session !== bot) throw Error('Preview again; plan expired, used or disconnected');
      const {target, dimension, inputs, navigate} = entry.plan;
      const {x,y,z} = target;
      const pos = runtimePosition(target);
      let uncertain = false;
      let interrupted = false;
      const interrupt = () => { interrupted = true; };
      const guard = () => {
        if (cancelled) throw Error('Cancelled');
        if (interrupted || getBot() !== bot || bot.game.dimension !== dimension || bot.health <= 0) throw Error('Session changed');
        if (bot.currentWindow || bot.inventory.selectedItem || bot.blockAt(pos)?.name !== 'chest') throw Error('Chest or cursor changed');
      };
      const checkInputs = () => {
        if (JSON.stringify(materials(bot.inventory.items(), target.count)) !== JSON.stringify(inputs)) throw Error('Materials changed; preview again');
      };
      const open = async () => {
        guard();
        if (bot.entity.position.distanceTo(pos) > 4) throw Error('Chest out of reach');
        const screen = await openContainerAt(bot, x, y, z);
        if (!screen) throw Error('Chest unavailable');
        if (bot.currentWindow !== screen || !String(screen.type).includes('generic_9x') || screen.selectedItem ||
            screen.slots.slice(0, screen.inventoryStart).every(Boolean)) {
          closeContainer(bot, screen);
          throw Error('Need an ordinary chest with a free slot');
        }
        return screen;
      };
      cancelled = false;
      entry.state = 'running';
      for (const event of ['end','death','respawn'] as const) bot.once(event, interrupt);
      try {
        guard();
        checkInputs();
        if (bot.entity.position.distanceTo(pos) > 24) throw Error('Moved outside plan radius');
        if (!inputs.ready) throw Error('Insufficient materials');
        if (navigate) {
          const route = startRoute(bot, steps.parse({x,y,z,range:2,timeoutMs:20000}));
          while (route.state === 'running') {
            if (cancelled || interrupted) { route.finish('cancelled','stopped'); break; }
            await delay(120);
          }
          if (route.state !== 'arrived') throw Error('Navigation interrupted');
        }
        const first = await open();
        closeContainer(bot, first);
        checkInputs();
        if (inputs.batches) {
          guard();
          if (bot.inventory.slots.slice(1,5).some(Boolean) || bot.inventory.firstEmptyInventorySlot() === null) {
            throw Error('Clear crafting grid and leave one inventory slot free');
          }
          if (!inputs.supplies.every(part => bot.inventory.items().some(i => i.name === part.name && i.count >= inputs.batches))) {
            throw Error('Consolidate materials into one stack per type');
          }
          const selected = recipe(bot);
          if (!selected) throw Error('Exact coal torch recipe unavailable');
          const before = bot.inventory.items();
          const expected = ['torch','coal','stick'].map((name,i) => ({name, amount: quantity(before,name) + inputs.batches * (i === 0 ? 4 : -1)}));
          uncertain = true;
          await craftTorches(bot, inputs.batches, () => !interrupted && getBot() === bot && bot.game.dimension === dimension);
          if (!await awaitBalance(() => !interrupted && expected.every(part =>
            quantity(bot.inventory.items(),part.name) === part.amount))) throw Error('Craft not confirmed');
          entry.crafted = inputs.batches * 4;
          uncertain = false;
        }
        const chest = await open();
        try {
          const stack = bot.inventory.items().find(item => item.name === 'torch');
          if (!stack || stack.metadata || quantity(bot.inventory.items(), 'torch') !== inputs.torch + entry.crafted) {
            throw Error('Torch inventory changed');
          }
          if (cancelled || interrupted || getBot() !== bot || bot.game.dimension !== dimension ||
              bot.blockAt(pos)?.name !== 'chest') throw Error('Target changed');
          uncertain = true;
          await transfer(bot, chest, stack, target.count, 'deposit', [x,y,z]);
          entry.deposited = target.count;
          uncertain = false;
          entry.state = 'completed';
        } finally {
          closeContainer(bot, chest);
        }
      } catch (error) {
        entry.state = uncertain ? 'uncertain' : cancelled ? 'cancelled' : 'failed';
        entry.reason = uncertain ? 'Inspect both inventories before making a new plan' :
          error instanceof Error ? error.message : 'Task interrupted';
      } finally {
        for (const event of ['end','death','respawn'] as const) bot.off(event, interrupt);
        session = undefined;
      }
      return reply(entry);
    });
}
