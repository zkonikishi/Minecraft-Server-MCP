import { z } from 'zod';
import { importBlueprint } from './blueprint-model.js';
import type { Part } from './structure-reader.js';
import { lootList,mythicPack,wave } from './mythic-pack.js';

export const dungeonSchema=z.object({
  id:z.string().regex(/^(?!(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$)[a-z][a-z0-9_]{0,19}$/).describe('Unique ASCII dungeon slug, e.g. crypt'),
  theme:z.enum(['crypt','ruins']).default('crypt'),
  automatic:z.boolean().default(false).describe('Export an optional MCPDungeonBridge plan instead of manual wave binding'),
  rewards:lootList.optional().describe("One clear reward table, not a drop on each mob"),
  rooms:z.array(z.object({waves:z.array(wave).min(1).max(4)}).strict()).min(1).max(3).optional()
}).strict();

export function dungeon(input:unknown){
  const {id,theme,rooms,rewards,automatic}=dungeonSchema.parse(input);
  const stages=rooms??[[wave.parse({})],[wave.parse({type:'SKELETON',amount:2,health:40})],
    [wave.parse({amount:1,health:160})]].map(waves=>({waves}));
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
    pack.add(mob,w);
    bindings.push({room:i+1,wave:j+1,at:{x:i*9+5,y:1,z:4},action:'Mob Spawner',mob,amount:w.amount,after,repeat:false});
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
  return {design,plan:{format:'mcp-dungeon/1',id,theme,rooms:stages.length,entrance,exit,
    coordinates:'relative to unrotated blueprint minimum corner, +X through rooms',
    entry:{spawn:entrance,lobby:false,ifLobbyEnabled:'Bind Start Dungeon before Dungeon Start'},
    references,bindings,reward,automation,finish:{at:exit,action:'Finish Dungeon',after,repeat:false,...(reward?{delayTicks:40,leaveDungeon:false,target:'all participants'}:{})},
    ...bundle,installation:automatic?'Use only the bridge plan; do not add manual spawners or rewards.': 'Manual editor checklist only. Not a functions.yml file. Use a fresh test instance with default difficulty and verify all participants finish.'}};
}
