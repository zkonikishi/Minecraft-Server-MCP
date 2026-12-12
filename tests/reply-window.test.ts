import test from 'ava';
import { EventEmitter } from 'node:events';
import type { Bot } from '#game-runtime';
import { replyWindows } from '../src/tools/reply-window.js';

function fixture() {
  const wire=new EventEmitter(), bot=Object.assign(new EventEmitter(),{_client:wire,version:'26.3'});
  let current:Bot|null=bot as unknown as Bot, now=0;
  const query=replyWindows(()=>current,()=>now);
  const open=()=>query({op:'open',text:'old reply',durationMs:100});
  const finish=(cursor:string)=>query({op:'finish',cursor}) as {status:string;complete:boolean;reason?:string;firstMatchSeq:number|null;lastSeq:number;elapsedMs:number};
  const say=(value:string)=>wire.emit('system_chat',{isActionBar:false,content:{type:'string',value}});
  return {wire,bot,open,finish,say,time:(ms:number)=>{now=ms;},session:(b:Bot|null)=>{current=b;}};
}
test('complete interval excludes history, action bars, player chat and a late reply',t=>{
  const f=fixture();f.say('old reply');const {cursor}=f.open();
  f.wire.emit('player_chat',{message:'old reply'});f.wire.emit('system_chat',{isActionBar:true,content:{type:'string',value:'old reply'}});
  f.say('new reply');f.time(99);t.is(f.finish(cursor).status,'pending');
  f.time(100);f.say('old reply');const r=f.finish(cursor);
  t.is(r.status,'not-observed');t.true(r.complete);t.is(r.lastSeq,1);t.is(r.firstMatchSeq,null);t.is(r.elapsedMs,100);
});
test('only classified literal packets can support absence; exact hits retain their sequence',t=>{
  for (const matched of [true,false]){
    const f=fixture();const {cursor}=f.open();f.wire.emit('system_chat',{isActionBar:false,content:{type:'list',value:[]}});
    if(matched)f.say('old reply');f.time(150);const r=f.finish(cursor);
    t.is(r.status,matched?'observed':'incomplete');t.is(r.firstMatchSeq,matched?2:null);
  }
});
test('interruption, changed connection and cursor exhaustion cannot prove silence',t=>{
  for (const why of ['end','start_configuration','respawn','swap','overflow','expired','new-cursor']){
    const f=fixture();const {cursor}=f.open();
    if(why==='end')f.wire.emit('end');
    if(why==='start_configuration')f.wire.emit(why);
    if(why==='respawn')f.bot.emit(why);
    if(why==='swap')f.session({} as Bot);
    if(why==='overflow')for(let i=0;i<257;i++) f.say('not a match');
    f.time(why==='expired'?30100:200);
    if(why==='new-cursor'){f.finish(cursor);f.open();}
    const r=f.finish(cursor);t.is(r.status,'incomplete',why);t.false(r.complete);t.truthy(r.reason);
  }
});

test('literal observation joins visible text but never treats translations as literal evidence', t => {
  const field = (value: string) => ({ type: 'string', value });
  const composite = { text: field('old '), extra: { type: 'list', value: { type: 'string', value: ['reply'] } } };
  for (const [value, expected] of [
    [composite, 'observed'],
    [{ translate: field('key'), fallback: field('old reply') }, 'incomplete'],
    [{ ...composite, translate: field('key') }, 'incomplete'],
    [{ text: field('other'), hoverEvent: field('old reply') }, 'not-observed']
  ] as const) {
    const f = fixture();
    const { cursor } = f.open();
    f.wire.emit('system_chat', { isActionBar: false, content: { type: 'compound', value } });
    f.time(100);
    t.is(f.finish(cursor).status, expected);
  }
});
