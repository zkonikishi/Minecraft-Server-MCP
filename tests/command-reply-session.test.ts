import test from 'ava';
import sinon from 'sinon';
import { EventEmitter } from 'node:events';
import type { Bot } from '#game-runtime';
import { MessageStore } from '../src/message-store.js';
import { registerChatTools } from '../src/tools/chat-tools.js';
import { observeCommandReply } from '../src/tools/command-reply.js';
import type { ToolFactory } from '../src/tool-factory.js';

type Answer={isError?:boolean;content:[{type:'text';text:string}]};
type Run=(args:{command:string;match?:string;timeoutMs:number})=>Promise<Answer>;
function fixture(){
  const wire=Object.assign(new EventEmitter(),{state:'play'}), signal=new EventEmitter(), send:string[]=[];
  const store=new MessageStore();
  const bot=Object.assign(signal,{_client:wire,chat:(value:string)=>{send.push(value);}});
  let current: typeof bot|null=bot;
  let run:Run|undefined;
  const create=(text:string,isError=false):Answer=>({isError,content:[{type:'text',text}]});
  registerChatTools({
    registerTool(name:string,_desc:string,_schema:unknown,handle:Run){if(name==='run-command-and-wait')run=handle;},
    createResponse:(text:string)=>create(text),createErrorResponse:(text:string)=>create(text,true)
  } as unknown as ToolFactory,()=>current as unknown as Bot,store);
  if(!run)throw new Error('tool not registered');
  const use=run;
  return {wire,signal,bot,store,send,use,replace:()=>{current=Object.assign(new EventEmitter(),{
    _client:Object.assign(new EventEmitter(),{state:'play'}),chat:()=>{throw new Error('must not retry');}
  });}};
}
const command={command:'oo fixture-read',match:'fixture line',timeoutMs:650};
const isInterrupted=(r:Answer)=>r.isError===true&&r.content[0].text==='Command reply observation interrupted; no response attributed to this command.';

test('disconnect during quiet interval never publishes a buffered match',async t=>{
  const f=fixture(),p=f.use(command);
  f.store.addMessage('system','fixture line before end');
  f.signal.emit('end');
  t.true(isInterrupted(await p));
  t.deepEqual(f.send,['/oo fixture-read']);
  t.is(f.signal.listenerCount('end'),0);
  t.is(f.wire.listenerCount('start_configuration'),0);
});

test('replacement connection cannot provide text to the retired call',async t=>{
  const f=fixture(),p=f.use(command);
  f.replace();
  f.store.addMessage('system','fixture line only from replacement');
  t.true(isInterrupted(await p));
  t.deepEqual(f.send,['/oo fixture-read']);
});

test('reconfiguration prevents a match and incomplete multi-line output is not success',async t=>{
  const f=fixture(),p=f.use(command);
  f.store.addMessage('system','fixture line before configuration');
  f.wire.emit('start_configuration');
  t.true(isInterrupted(await p));
  t.deepEqual(f.send,['/oo fixture-read']);
});

test.serial('bare parallel text matches remain observational and cannot distinguish correlated responses',async t=>{
  const f=fixture();
  // Exercise the quiet boundary without racing unrelated work on the host.
  const clock = sinon.useFakeTimers({toFake:['setTimeout', 'clearTimeout', 'performance']});
  t.teardown(() => clock.restore());
  const first=f.use({...command,command:'oo fixture-a'}),second=f.use({...command,command:'oo fixture-b'});
  f.store.addMessage('system','fixture line common to the window');
  await clock.tickAsync(250);
  const [a,b]=await Promise.all([first,second]);
  t.is(clock.countTimers(),0);
  t.false(Boolean(a.isError));t.false(Boolean(b.isError));
  t.is(a.content[0].text,b.content[0].text);
  t.deepEqual(f.send,['/oo fixture-a','/oo fixture-b']);
});

test('an event loop stall cannot deliver a matched result after the hard deadline',async t=>{
  const store=new MessageStore();
  let time=0;
  const timers=new Map<()=>void,number>();
  const clock={now:()=>time,schedule(cb:()=>void,after:number){
    timers.set(cb,time+after);return ()=>{timers.delete(cb);};
  }};
  const result=observeCommandReply(store,()=>store.addMessage('system','fixture line'),'fixture line',500,clock);
  const quiet=[...timers].find(([,at])=>at===250)?.[0];
  if(!quiet)throw new Error('250 ms quiet timer not armed');
  time=550; timers.delete(quiet);quiet();
  t.is((await result).kind,'timeout');
  t.is(timers.size,0);
});


test('partial multi-line output without the requested completion stays an error',async t=>{
  const f=fixture(),p=f.use({...command,match:'fixture final',timeoutMs:300});
  f.store.addMessage('system','fixture line one');
  f.store.addMessage('system','fixture line two');
  const result=await p;
  t.true(result.isError);
  t.true(result.content[0].text.includes('Timed out after 300ms'));
  t.true(result.content[0].text.includes('fixture line one | fixture line two')||
    result.content[0].text.includes('fixture line one | system: fixture line two'));
  t.deepEqual(f.send,['/oo fixture-read']);
  t.is(f.signal.listenerCount('end'),0);
  t.is(f.wire.listenerCount('start_configuration'),0);
});

test('a new call cannot send in configuration state',async t=>{
  const f=fixture();
  f.wire.state='configuration';
  t.true(isInterrupted(await f.use(command)));
  t.deepEqual(f.send,[]);
  t.is(f.signal.listenerCount('end'),0);
});
