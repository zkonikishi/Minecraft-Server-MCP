import { z } from 'zod';
import { importBlueprint } from './blueprint-model.js';
import type { Part } from './structure-reader.js';
import { lootList,mythicPack,wave } from './mythic-pack.js';

export const dungeonSchema=z.object({
  id:z.string().regex(/^(?!(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$)[a-z][a-z0-9_]{0,19}$/).describe('Unique ASCII dungeon slug, e.g. crypt'),
  partySize:z.number().int().min(1).max(8).default(1).describe('Static team scaling at export; existing mobs are unchanged'),
  bossPhases:z.array(wave.omit({amount:true})).min(2).max(4).optional().describe('Sequential one-mob phases in the last room instead of its waves. Each death advances.'),
  encounters:z.array(z.enum(['riddle','trap','secret'])).max(3).optional().describe('Manual editor bindings only. Do not combine with automatic mode.'),
  theme:z.enum(['crypt','ruins']).default('crypt'),
  automatic:z.boolean().default(false).describe('Export an optional MCPDungeonBridge plan instead of manual wave binding'),
  rewards:lootList.optional().describe("One clear reward table, not a drop on each mob"),
  rooms:z.array(z.object({waves:z.array(wave).min(1).max(4)}).strict()).min(1).max(3).optional()
}).strict();

const ids=z.array(z.string().min(1).max(96)).max(1024).default([]);
export const checklist=z.object({
  plan:dungeonSchema,plugins:ids,mobs:ids,models:ids,skills:ids
}).strict();
export function checkDungeon(input:unknown){
  const catalog=checklist.parse(input);
  const {plan}=dungeon(catalog.plan);
  const missing=(required:string[],available:string[])=>required.filter(v=>!available.includes(v));
  const refs=plan.requirements;
  const unresolved={plugins:missing(refs.plugins,catalog.plugins),mobs:missing(plan.references,catalog.mobs),
    models:missing(refs.models,catalog.models),skills:missing(refs.skills,catalog.skills),equipment:refs.mmoItems};
  return {id:plan.id,unresolved,matched:Object.values(unresolved).every(items=>!items.length),manual:plan.editor,
    evidence:'caller-supplied names, not installation or gameplay verification'};
}
export function dungeon(input:unknown){
  const {id,theme,rooms,rewards,automatic,partySize,bossPhases,encounters=[]}=dungeonSchema.parse(input);
  const stages=rooms??[[wave.parse({})],[wave.parse({type:'SKELETON',amount:2,health:40})],
    [wave.parse({amount:1,health:160})]].map(waves=>({waves}));
  if(bossPhases){
    if(rooms)throw Error('Use default rooms for bossPhases or supply explicit boss waves in rooms');
    stages[stages.length-1]={waves:bossPhases.map(b=>({...b,amount:1}))};
  }
  if(new Set(encounters).size!==encounters.length||automatic&&encounters.length)throw Error('Unique manual encounters only');
  const factor=1+(partySize-1)*0.35;
  const width=9*stages.length;
  const parts:Part[]=[];
  const wall=theme==='crypt'?'deepslate_tiles':'stone_bricks';
  const deck=theme==='crypt'?'cobbled_deepslate':'smooth_stone';
  for(let x=0;x<width;x++)for(let z=0;z<9;z++)for(let y=0;y<=4;y++){
    const end=x%9===0||x%9===8;
    const door=end&&x!==0&&x!==width-1&&z>=3&&z<=5&&y>=1&&y<=2;
    if(door)continue;
    const lamp=y===4&&x%9===4&&(z===2||z===6);
    const block=lamp?'sea_lantern':y===0?deck:y===4||end||z===0||z===8?wall:null;
    if(block)parts.push({x,y,z,block});
  }
  const editor=encounters.map(kind=>{
    const at={riddle:{x:2,y:1,z:2},trap:{x:4,y:1,z:6},secret:{x:6,y:1,z:1}}[kind];
    if(kind==='secret'){
      for(let x=5;x<=7;x++)for(let y=1;y<=2;y++)parts.push({x,y,z:2,block:'bookshelf'});
      for(const x of [5,7])for(let y=1;y<=2;y++)parts.push({x,y,z:1,block:wall});
    }else parts.push({...at,block:kind==='trap'?'stone_pressure_plate':'lectern'});
    return {kind,at,manual:true,bind:kind==='riddle'?'Bind answer to reveal at 6,1,2 or to a clue':kind==='trap'?'Bind plate to a single-use encounter':'Reveal the bookshelf at 6,1,2 and 6,2,2; place a reward inside'};
  });
  const design=importBlueprint({parts});
  const pack=mythicPack(id);
  const references:string[]=[],bindings=[];
  const ids=new Set<string>();
  type Death={trigger:'Mob Death Counter';mob:string;count:number;radius:0};
  let after:Death|{trigger:'Dungeon Start'}={trigger:'Dungeon Start'};
  for(const [i,room] of stages.entries())for(const [j,w] of room.waves.entries()){
    const mob=w.existing??('MCP_'+id+'_R'+(i+1)+'_W'+(j+1));
    if(ids.has(mob.toLowerCase()))throw Error('Each wave requires a unique MythicMobs ID: '+mob);
    ids.add(mob.toLowerCase());
    if(w.existing)references.push(mob);
    const health=w.existing?null:Math.ceil(w.health*factor);
    if(health!==null&&health>1024)throw Error('Scaled health exceeds 1024; lower base health');
    pack.add(mob,{...w,health:health??w.health});
    bindings.push({room:i+1,wave:j+1,health,at:{x:i*9+5,y:1,z:4},action:'Mob Spawner',mob,amount:w.amount,after,repeat:false});
    after={trigger:'Mob Death Counter',mob,count:w.amount,radius:0};
  }
  const entrance={x:2,y:1,z:4},exit={x:width-2,y:1,z:4};
  const bundle=pack.finish(rewards);
  const automation=automatic?{
    format:1,skill:'MCP_'+id+'_Complete',
    waves:bindings.map(({at,mob,amount})=>({mob,amount,dx:at.x-entrance.x,dz:at.z-entrance.z})),
    rewards:(rewards??[]).map(p=>{
      if(p.kind==='mmoitems')throw Error('MMOItems clear rewards require manual mode');
      return p.kind==='relic'?{kind:p.kind,item:'MCP_'+id+'_Shard',amount:1,chance:p.chance}:p;
    })
  }:null;
  if(automation){
    if(bundle.requirements.skills.some(s=>s.toLowerCase()===automation.skill.toLowerCase()))throw Error('External skill conflicts with completion skill');
    bundle.requirements.plugins.push('MCPDungeonBridge');
    bundle.rewardTable=null;
    bundle.dropTablesYaml='';
    bundle.skillsYaml+=automation.skill+':\n  Skills:\n  - dungeoncomplete{leave=false}\n';
  }
  const reward=bundle.rewardTable?{at:exit,action:'Loot Table Rewards',table:bundle.rewardTable,after,repeat:false,target:'all participants'}:null;
  return {design,plan:{format:'mcp-dungeon/1',id,theme,partySize,editor,rooms:stages.length,entrance,exit,
    coordinates:'relative to unrotated blueprint minimum corner, +X through rooms',
    entry:{spawn:entrance,lobby:false,ifLobbyEnabled:'Bind Start Dungeon before Dungeon Start'},
    references,bindings,reward,automation,finish:{at:exit,action:'Finish Dungeon',after,repeat:false,...(reward?{delayTicks:40,leaveDungeon:false,target:'all participants'}:{})},
    ...bundle,installation:automatic?'Use only the bridge plan; do not add manual spawners or rewards.': 'Manual editor checklist only. Not a functions.yml file. Use a fresh test instance with default difficulty and verify all participants finish.'}};
}
