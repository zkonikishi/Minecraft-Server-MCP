import { createHash, randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { z } from 'zod';
import type { Bot } from '#game-runtime';

function obj(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}
function literal(tag: unknown): string | undefined {
  const t = obj(tag);
  return t.type === 'string' && typeof t.value === 'string' && t.value.length <= 512 ? t.value : undefined;
}
function children(tag: unknown, max: number): unknown[] | null {
  if (tag === undefined) return [];
  const list = obj(obj(tag).value);
  return obj(tag).type === 'list' && Array.isArray(list.value) && list.value.length <= max ?
    list.value.map(value => ({ type: list.type, value })) : null;
}
// Deliberately decode only the supported visible subset. Never crawl click/hover actions.
function readLiteral(tag: unknown, depth = 0, budget = { nodes: 64 }): string | null {
  if (depth > 8 || --budget.nodes < 0) return null;
  const simple = literal(tag);
  if (simple !== undefined) return simple;
  if (obj(tag).type !== 'compound') return null;
  const f = obj(obj(tag).value);
  const extra = children(f.extra, 32);
  if (!extra) return null;
  if (f.translate !== undefined) return null;
  let value = literal(f.text ?? f['']);
  if (value === undefined) return null;
  for (const a of extra) {
    const v = readLiteral(a, depth + 1, budget);
    if (v === null) return null;
    value += v;
    if (value.length > 512) return null;
  }
  return value;
}

export const replyQuery = z.discriminatedUnion('op', [
  z.object({op:z.literal('open'), text:z.string().min(1).max(512), durationMs:z.number().int().min(100).max(10000)}).strict(),
  z.object({op:z.literal('finish'), cursor:z.string().uuid()}).strict()
]);
type Query = z.infer<typeof replyQuery>;
const connections = new WeakMap<object,string>();
// One client-local cursor; never retain other players' messages or try to resume across sessions.
export function replyWindows(current:()=>Bot|null, now:()=>number=()=>performance.now()) {
  let active: ReturnType<typeof open> | undefined;
  function open(bot:Bot,text:string,durationMs:number) {
    const wire=bot._client, cursor=randomUUID(), started=now(), startedUtc=new Date().toISOString();
    const connectionId=connections.get(wire)??randomUUID(); connections.set(wire,connectionId);
    const base={schema:'reply-window/1',cursor,connectionId,startedUtc,durationMs,channel:'system_chat.literal',expectedSha256:createHash('sha256').update(text).digest('hex')};
    let lastSeq=0, firstMatchSeq:number|null=null, unclassified=0, elapsedMs:number|undefined, endedUtc:string|undefined, invalid:string|undefined;
    const end=()=>{if (!endedUtc) {elapsedMs=now()-started;endedUtc=new Date().toISOString();wire.off('system_chat',sample);clearTimeout(timer);}};
    const lose=(why:string)=>{invalid??=why;end();};
    const lost=()=>lose('connection-interrupted');
    function sample(p:{isActionBar?:boolean;content?:unknown}) {
      if (now()-started >= durationMs) {end();return;}
      if (p.isActionBar===true) return;
      if (++lastSeq>256) {lose('event-budget-exceeded');return;}
      const c=readLiteral(p.content);
      if (p.isActionBar!==false || c===null) {unclassified++;return;}
      if (c===text) firstMatchSeq??=lastSeq;
    }
    function deadline() {
      const remaining=durationMs-(now()-started);
      if(remaining>0) timer=setTimeout(deadline,Math.ceil(remaining)).unref(); else end();
    }
    let timer=setTimeout(deadline,durationMs).unref();
    wire.on('system_chat',sample).on('end',lost).on('error',lost).on('start_configuration',lost);
    bot.on('end',lost).on('kicked',lost).on('respawn',lost).on('error',lost);
    function dispose(){
      end();clearTimeout(expiry);
      wire.off('end',lost).off('error',lost).off('start_configuration',lost);
      bot.off('end',lost).off('kicked',lost).off('respawn',lost).off('error',lost);
    }
    const expiry=setTimeout(()=>{dispose();if(active?.cursor===cursor)active=undefined;},durationMs+30000);
    expiry.unref();
    return {cursor,base,dispose,closed:()=>!!endedUtc,report(){
      if (now()-started>=durationMs+30000) lose('cursor-expired');
      if (current()!==bot || bot._client!==wire) lose('connection-changed-or-ended');
      if (!endedUtc && now()-started>=durationMs) end();
      const reason=invalid || (endedUtc && firstMatchSeq===null && unclassified ? 'unclassified-component' : undefined);
      const status=reason?'incomplete':!endedUtc?'pending':firstMatchSeq===null?'not-observed':'observed';
      return {...base,status,complete:!!endedUtc&&!reason,reason,endedUtc,elapsedMs,lastSeq,firstMatchSeq,unclassified};
    }};
  }
  return (q:Query)=>{
    if (q.op==='finish') return active?.cursor===q.cursor ? active.report() :
      {schema:'reply-window/1',cursor:q.cursor,status:'incomplete',complete:false,reason:'unknown-or-expired-cursor'};
    const bot=current();if(!bot || bot.version!=='26.3') throw Error('A connected 26.3 fixture player is required');
    if(active && !active.closed()) throw Error('A reply observation is already pending');
    active?.dispose(); active=open(bot,q.text,q.durationMs);
    return {...active.base,status:'armed',complete:false};
  };
}
