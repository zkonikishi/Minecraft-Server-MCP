import {deepClient} from '../version-family.js';
import { z } from 'zod';
import type { Bot } from '#game-runtime';
import { suiteFields } from './project-tools.js';
import { arrangements } from './rooms.js';
import { layout } from './project-layout.js';
import { runtimePosition } from './coordinate-utils.js';

const phases=['floor','walls','furniture','roof'] as const;
export const stageSchema=z.object({
  ...suiteFields,
  preset:z.literal('suite').optional(),
  phase:z.enum(phases).optional().describe('Default: first unfinished phase. Select another to work around manual steps.'),
  room:z.number().int().min(1).max(4).optional().describe('One-based room number; omit to consider the entire suite'),
  maxBlocks:z.number().int().min(1).max(4).default(4),
  reserve:z.number().int().min(0).max(4096).default(0)
}).strict();

export function scanSuite(bot:Bot,input:unknown){
  const spec=stageSchema.parse(input);
  if(!deepClient(bot) || bot.game.dimension!=='overworld' ||
     bot.game.gameMode!=='survival') throw Error('Requires a 26.4 overworld survival player');
  if(spec.rooms && spec.use) throw Error('Choose rooms or use, not both');
  const rooms=spec.rooms??arrangements[spec.use??'home'];
  if(spec.room && spec.room>rooms.length) throw Error('Room outside layout');
  const project=layout({preset:'suite',rooms,style:spec.style,code:'0000'});
  const site=project.parts.filter(p=>!spec.room || Math.floor(p.x/5)+1===spec.room);
  const pending:{point:{x:number;y:number;z:number};block:string;phase:string}[]=[];
  const conflicts=[];
  for(const p of site){
    const point={x:spec.x+p.x,y:spec.y+p.y,z:spec.z+p.z};
    const expected=p.block.split('[')[0];
    const block=bot.blockAt(runtimePosition(point),false);
    if(block?.name===expected) continue;
    if(!block || !['air','cave_air','void_air'].includes(block.name)){
      conflicts.push({point,expected,actual:block?.name??'unloaded'});
    } else pending.push({point,block:p.block,phase:p.phase});
  }
  const phase=spec.phase??phases.find(name=>pending.some(p=>p.phase===name));
  const cells=pending.filter(p=>p.phase===phase);
  const report={rooms,room:spec.room,phase,parts:site.length,matched:site.length-pending.length-conflicts.length,
    remaining:pending.length+conflicts.length,inPhase:cells.length,conflicts:conflicts.slice(0,6),
    manual:cells.filter(p=>p.block.includes('[')).slice(0,6)};
  return {spec,report,cells};
}
