import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Bot } from '#game-runtime';
import type { ToolFactory } from '../tool-factory.js';
import type { Blueprint } from './blueprint-model.js';
import { scanBlueprint,siteSchema } from './blueprint-tools.js';

const spec=siteSchema.omit({layer:true}).extend({
  intervalSeconds:z.number().int().min(2).max(300).default(30),
  samples:z.number().int().min(2).max(120).default(10)
});
type State='intact'|'conflict'|'missing'|'manual';
type Reading={at:number;state:State;matched:number;missing:number;manual:number;conflicts:number};
export function monitor(bot:Bot,getBot:()=>Bot,bp:Blueprint,allowed:Set<string>,input:unknown,canQueue=false,onFinish?:()=>void){
  const {intervalSeconds,samples,...site}=spec.parse(input);
  const watchId=randomUUID(),history:Reading[]=[];
  let status:'running'|'finished'|'stopped'|'interrupted'='running',reason:string|undefined;
  let next:Record<string,unknown>|undefined;
  let timer:ReturnType<typeof setTimeout>|undefined;
  let finished=onFinish;
  const events=['death','respawn','end','error','kicked'] as const;
  const interrupt=()=>stop('interrupted','session_changed');
  function stop(result:Exclude<typeof status,'running'>='stopped',message?:string){
    if(status!=='running')return;
    if(timer)clearTimeout(timer);
    for(const event of events)bot.off(event,interrupt);
    status=result;reason=message;
    const callback=finished;finished=undefined;callback?.();
  }
  function sample(){
    if(status!=='running')return;
    try{
      if(getBot()!==bot)return interrupt();
      const {report,pending}=scanBlueprint(bot,bp,site,allowed);
      const state=report.conflictCount?'conflict':!pending.length?'intact':
        report.manualCount===pending.length?'manual':'missing';
      history.push({state,at:Date.now(),matched:report.matched,missing:pending.length,
        conflicts:report.conflictCount,manual:report.manualCount});
      next=state==='missing'&&canQueue?{tool:'queue-repair',args:{...site,title:'巡检补缺 '+site.blueprintId.slice(0,8)}}:
        state==='intact'?undefined:{tool:'inspect-blueprint',args:site};
      if(history.length>=samples)return stop('finished');
      timer=setTimeout(sample,intervalSeconds*1000);
      timer.unref();
    }catch{
      next=undefined;
      stop('interrupted','site_unavailable');
    }
  }
  for(const event of events)bot.once(event,interrupt);
  sample();
  return {stop,watchId,read:()=>({watchId,site,status,reason,samples,intervalSeconds,history:[...history],
    last:history.at(-1),next:status==='interrupted'?undefined:next})};
}

export function registerWatch(factory:ToolFactory,getBot:()=>Bot,find:(id:string)=>Blueprint,allowed:Set<string>,canQueue:boolean){
  let current:ReturnType<typeof monitor>|undefined;
  const id={watchId:z.string().uuid()};
  function read(watchId:string){
    if(!current||current.watchId!==watchId)throw Error('Unknown or replaced watch');
    return current;
  }
  function reply(watch:ReturnType<typeof monitor>){
    const data=watch.read();
    return {...factory.createResponse(JSON.stringify(data)),structuredContent:data};
  }
  factory.registerTool('watch-blueprint','Sample one loaded survival site 2–120 times while connected. Read-only, no movement or repairs. Returns a watchId immediately.',
    spec.shape,async (input,context)=>{
      if(current?.read().status==='running')throw Error('Stop the previous watch first');
      const retained=context?.retainAction?.();
      try{
        current=monitor(getBot(),getBot,find(input.blueprintId),allowed,input,canQueue,retained?()=>retained.release():undefined);
      }catch(error){retained?.release();throw error;}
      return reply(current);
    });
  factory.registerTool('get-blueprint-watch','Read samples and a suggested next inspection or repair. No world writes.',id,
    async args=>reply(read(args.watchId)),()=>true);
  factory.registerTool('stop-blueprint-watch','Stop the active inspection and retain samples until a new inspection.',id,
    async args=>{
      const watch=read(args.watchId);
      watch.stop();
      return reply(watch);
    },()=>true);
}
