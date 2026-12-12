import test from 'ava';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Bot } from '#game-runtime';
import type { ToolFactory } from '../src/tool-factory.js';
import type { ServerConfig } from '../src/config.js';
import { acquireInstance } from '../src/instance.js';
import { registerTaskTools } from '../src/tools/task-tools.js';

function config(id: string, root: string): ServerConfig {
  return {instanceId:id, instanceRoot:root, auth:'offline', host:'localhost', port:25565, username:'Example'};
}
test('named instances reject duplicate owners, invalid IDs and mixed profile roots', t => {
  const base = mkdtempSync(join(tmpdir(),'task-qa '));
  const a = config('alpha', base);
  for (const invalid of ['..','../alpha','CON','con','dir/other','com1','a.b','a'.repeat(33)]) {
    t.throws(()=>acquireInstance(config(invalid,base)));
  }
  t.throws(()=>acquireInstance(config('alpha','relative')));
  t.throws(()=>acquireInstance({...a,profilesFolder:base}));
  const lease = acquireInstance(a)!;
  t.throws(()=>acquireInstance(a));
  const beta = acquireInstance(config('beta',base))!;
  lease.release();
  const newLease = acquireInstance(a)!;
  lease.release();
  t.throws(()=>acquireInstance(a));
  beta.release();
  newLease.release();
  t.false(existsSync(join(base,'alpha','running.lock')));
});

test('instance preloads are bounded; failures do not keep locks',t=>{
  const root = mkdtempSync(join(tmpdir(),'task-qa '));
  const cfg = config('demo',root);
  acquireInstance(cfg)!.release();
  const path = join(root,'demo','templates.json');
  writeFileSync(path,'x'.repeat(65537));
  t.throws(()=>acquireInstance(cfg));
  writeFileSync(path,'{');
  t.throws(()=>acquireInstance(cfg));
  writeFileSync(path,'\ufeff[]');
  const lease = acquireInstance(cfg)!;
  t.deepEqual(lease.templates,[]);
  lease.release();
});

type Handler = (input:unknown)=>Promise<{structuredContent:Record<string,unknown>}>;
function harness(initial:unknown=[]) {
  const handlers = new Map<string,Handler>();
  const factory = {
    registerTool(name:string, _doc:string, _schema:unknown, handler:Handler) {handlers.set(name,handler);},
    createResponse(){return {content:[]};}
  } as unknown as ToolFactory;
  const bot = Object.assign(new EventEmitter(),{health:20,game:{dimension:'test'},entity:{position:{x:1,y:2,z:3}}});
  registerTaskTools(factory,()=>bot as unknown as Bot,initial);
  return async (name:string, args:unknown={})=>(await handlers.get(name)!(args)).structuredContent;
}
const example = {name:'home',steps:[{kind:'position'}]};
test('configured templates cannot write, duplicate names or exceed bounds',async t=>{
  t.throws(()=>harness([example,example]));
  t.throws(()=>harness([{...example,steps:[{kind:'command'}]}]));
  t.throws(()=>harness([{...example,steps:Array(17).fill({kind:'position'})}]));
  t.throws(()=>harness([{...example,steps:[{kind:'position',extra:3}]}]));
  const call = harness([example]);
  await t.throwsAsync(call('delete-task-template',{name:'home'}));
  await t.throwsAsync(call('save-task-template',example));
});

test('preview IDs cannot cross instances or survive delete, replacement or execution',async t=>{
  const a=harness(), b=harness([example]);
  const show=()=>a('preview-task-template',{name:'home'});
  const run=(call:ReturnType<typeof harness>,id:unknown)=>call('run-task-template',{previewId:id,confirm:true});
  await a('save-task-template',example);
  const first=await show();
  await t.throwsAsync(run(b,first.previewId));
  const second=await show();
  await t.throwsAsync(run(a,first.previewId));
  await a('delete-task-template',{name:'home'});
  await a('save-task-template',example);
  await t.throwsAsync(run(a,second.previewId));
  const next=await show();
  await t.throwsAsync(a('run-task-template',{previewId:next.previewId,confirm:false}));
  const task=await run(a,next.previewId);
  t.is(task.completed,1);
  await t.throwsAsync(run(a,next.previewId));
});

test('ordinary and template tasks share cancellation and the busy guard',async t=>{
  const a=harness([{name:'pause',steps:[{kind:'wait',ms:2000}]}]);
  const p=await a('preview-task-template',{name:'pause'});
  const task=await a('run-task-template',{previewId:p.previewId,confirm:true});
  await t.throwsAsync(a('run-task',{steps:example.steps}));
  const receipt=await a('cancel-task',{taskId:task.taskId});
  t.is(receipt.state,'cancelled');
});
