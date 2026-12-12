import test from 'ava';
import { EventEmitter } from 'node:events';
import { Vec3 } from 'runtime-vec3';
import type { Bot } from '#game-runtime';
import type { ToolFactory } from '../src/tool-factory.js';
import { materials, registerSurvivalPlans } from '../src/tools/survival-plans.js';

test('torch preview uses existing stock and counts only exact ingredients', t => {
  const p = materials([{name:'coal',count:3},{name:'charcoal',count:1},{name:'stick',count:4}],16);
  t.false(p.ready);
  t.is(p.batches,4);
  t.is(p.supplies[0].missing,1);
  t.is(materials([{name:'torch',count:3}],6).surplus,1);
});

function harness() {
  const handlers = new Map<string,(args:unknown)=>Promise<{structuredContent:Record<string,unknown>}>>();
  const factory = {
    registerTool(name:string, description:string, schema:unknown, cb:never) { handlers.set(name,cb); },
    createResponse() { return {content:[]}; }
  } as unknown as ToolFactory;
  const inventory = [{name:'torch', count:16, type:407, metadata:0}];
  const position = new Vec3(2,64,2);
  let block = 'chest';
  let moves = 0;
  let full = false;
  let opened = 0;
  const bot = Object.assign(new EventEmitter(), {
    health:20, version:'26.4', protocolVersion:778, entity:{position,height:1.8}, game:{dimension:'overworld'},
    inventory:{items:()=>inventory}, blockAt:()=>({name:block,position}), currentWindow:null as unknown,
    async openChest() {
      opened++;
      const screen = {type:'minecraft:generic_9x3', slots:[full ? {} : null], inventoryStart:1,
        close:()=>{bot.currentWindow=null;}, containerItems:()=>[],items:()=>inventory,
        async deposit(){moves++;throw Error('interrupted');}};
      bot.currentWindow = screen;
      return screen;
    }
  });
  registerSurvivalPlans(factory,()=>bot as unknown as Bot);
  const call = async (name:string,args:unknown={}) => (await handlers.get(name)!(args)).structuredContent;
  const plan = async () => ({planId:(await call('plan-task',{count:16,x:2,y:64,z:2})).planId,confirm:true});
  return {call,plan,bot,inventory,opened:()=>opened,moves:()=>moves,full:()=>{full=true;},replace:()=>{block='stone';}};
}

test('previews never open chests; cancellation and stale plans cannot execute', async t => {
  const h=harness();
  const first=await h.plan();
  const second=await h.plan();
  await t.throwsAsync(h.call('execute-task',first));
  await h.call('cancel-plan',second);
  await t.throwsAsync(h.call('execute-task',second));
  t.is(h.opened(),0);
});
test('full chest and replacement stop before deposit',async t=>{
  for(const reason of ['replace','full'] as const){
    const h=harness();
    const request=await h.plan();
    h[reason]();
    t.is((await h.call('execute-task',request)).state,'failed');
    t.is(h.moves(),0);
  }
});
test('ambiguous deposit returns uncertain and cannot replay',async t=>{
  const h=harness();
  const request=await h.plan();
  t.is((await h.call('execute-task',request)).state,'uncertain');
  await t.throwsAsync(h.call('execute-task',request));
  t.is(h.moves(),1);
});

test('a new life invalidates the preview even when the bot object is reused',async t=>{
  const h=harness();
  const request=await h.plan();
  h.bot.emit('respawn');
  await t.throwsAsync(h.call('execute-task',request));
  t.is(h.opened(),0);
});

test('changed inventory needs a fresh preview before any action',async t=>{
  const h=harness();
  const request=await h.plan();
  h.inventory[0].count--;
  t.is((await h.call('execute-task',request)).state,'failed');
  t.is(h.opened(),0);
});
