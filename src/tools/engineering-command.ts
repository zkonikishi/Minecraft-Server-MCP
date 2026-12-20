import { z } from 'zod';
import type { ToolFactory } from '../tool-factory.js';
import { intent,type Entry } from './studio.js';
import { importBlueprint,type Blueprint } from './blueprint-model.js';
import { siteSchema,type registerBlueprintLibrary } from './blueprint-tools.js';
import { allocateCity,sources } from './city-supply.js';
import { compileLogic } from './logic.js';
import { planInterior } from './interior.js';
import { planInteriors } from './room-batch.js';
import { confirmation,reviews,type Kind } from './work-dispatch.js';
import type { WorkBoard } from './work-board.js';

type Library=ReturnType<typeof registerBlueprintLibrary>;
const site=siteSchema.omit({layer:true});
export type Job={design:Blueprint;site:z.infer<typeof site>;title:string;kind:Kind;after?:number};
const request=z.object({
  text:z.string().trim().min(1).max(512).describe('在100,64,200建造两层现代住宅：客厅、卧室；再建造3输入与门；同时建造2路自动熔炉'),
  ...sources
}).strict();

import {designCircuit,studio} from './fabrication-model.js';

function resolve(text:string,entries:Entry[],find:Library):{design:Blueprint;kind:Kind;truthTable?:string}{
  const logic=/^(?:建造)?红石逻辑板[:：](.+)$/.exec(text);
  if(logic){
    const formula=logic[1].replaceAll('异或','^').replaceAll('与','&').replaceAll('或','|').replaceAll('非','!');
    return {kind:'redstone',truthTable:compileLogic(formula),design:importBlueprint({project:{preset:'logic',formula}})};
  }
  const key=text.replace(/^(?:按蓝图|建造)/,'').toLowerCase();
  const norm=(s:string)=>s.replace(/\s+/g,'').toLowerCase();
  const exact=entries.find(e=>norm(e.name)===key);
  const matches=exact?[exact]:entries.filter(e=>e.tags.some(tag=>norm(tag)===key));
  if(matches.length>1)throw Error('Ambiguous design tag; specify a saved name');
  if(matches.length)return {kind:'build',design:find(matches[0].blueprintId)};
  const action=intent({text},entries);
  if(action.tool==='design-studio'&&!action.next)return {kind:'build',design:studio(action.args)};
  if(action.tool==='design-redstone'&&!action.next)return {kind:'redstone',design:designCircuit(action.args).design};
  if(action.tool==='import-blueprint'&&action.args&&!action.next){
    const machine='machine' in action.args?action.args.machine:undefined;
    return {kind:machine?machine.kind==='smelter'?'machine':'redstone':'build',design:importBlueprint(action.args)};
  }
  if(action.args&&'blueprintId' in action.args&&action.args.blueprintId){
    const id=action.args.blueprintId;
    if(action.tool==='plan-interior')return {kind:'interior',design:planInterior(find(id),action.args).design};
    if(action.tool==='plan-interiors')return {kind:'interior',design:planInteriors(find(id),action.args).design};
  }
  throw Error('Use interpret-project for other commands; only building briefs can be queued');
}

export function registerEngineering(factory:ToolFactory,find:Library,allowed:ReadonlySet<string>,board?:WorkBoard){
  const reply=(data:Record<string,unknown>)=>({...factory.createResponse(JSON.stringify(data)),structuredContent:data});
  const tickets=reviews<Job[]>();
  factory.registerTool('plan-engineering','Offline Chinese building brief: 1–6 designs, materials and suggested workers. 在x,y,z enables queue review. 再/然后 depend on the previous job; 同时 is independent. No site scan or changes.',
    request.shape,async input=>{
      const {text,workers,warehouses}=request.parse(input);
      const brief=text.replace(/\s+/g,'').replace(/[。；;]$/,'').replace(/[；;]备料$/,'');
      const origin=/^在(-?\d{1,8})[,，](-?\d{1,4})[,，](-?\d{1,8})(?=\D)/.exec(brief);
      const parts=brief.slice(origin?.[0].length??0).split(/[;；]|(?<![;；])(?=然后|再|同时|并行)/);
      if(!parts.length||parts.length>6)throw Error('Plan one to six designs');
      const entries=board?.library()??[];
      let x=origin?Number(origin[1]):0;
      const jobs:Job[]=[];
      const designs=parts.map((part,index)=>{
        const after=/^(再|然后)/.test(part)?index-1:undefined;
        const title=part.replace(/^(然后|再|同时|并行)/,'');
        if(!title||title.length>64||after===-1||title.includes('@'))throw Error('Use one leading origin and 1–64 characters per task');
        const {design,kind,truthTable}=resolve(title,entries,find);
        const {blueprintId,size,blocks}=design;
        const at=origin?site.parse({x,y:Number(origin[2]),z:Number(origin[3]),blueprintId}):undefined;
        if(at){
          if(x+size.x>29999981||at.y+size.y>320||at.z+size.z>29999981)throw Error('Site exceeds world bounds');
          jobs.push({site:at,title,kind,after,design});
          x+=size.x+4;
        }
        return {index,title,kind,after,site:at,blueprintId,size,blocks,truthTable,design};
      });
      const budget=allocateCity(designs.map(({design,index})=>({sector:index,cells:design.cells})),{workers,warehouses},allowed);
      const tasks=designs.map(({design,...publicFields})=>{
        find.remember(design);
        return publicFields;
      });
      const preview=board&&jobs.length?tickets.issue(jobs):{};
      return reply({tasks,budget,...preview,basis:'full_design',next:jobs.length?'inspect-blueprint':'read-blueprint'});
    },()=>true);
  if(board)factory.registerTool('queue-engineering-plan','Confirm one reviewed plan. Save every blueprint and unclaimed order together in the local work queue. Does not execute construction.',
    confirmation.shape,async input=>{
      const {value,expires}=tickets.take(input);
      const orders=await board.writeWhenFree(()=>board.addEngineering(value,expires));
      return reply({orders});
    },()=>true);
}
