import { z } from 'zod';

const name=z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,47}$/);
const amount=z.number().int().min(1).max(64).default(1);
const chance=z.number().int().min(1).max(100).default(100).describe('Independent chance in percent');
const loot=z.discriminatedUnion('kind',[
  z.object({kind:z.literal('vanilla'),item:z.enum(['EMERALD','GOLD_INGOT','DIAMOND','AMETHYST_SHARD']),amount,chance}).strict(),
  z.object({kind:z.literal('relic'),chance}).strict(),
  z.object({kind:z.literal('mmoitems'),type:name,id:name,amount,chance}).strict()
]);
export const lootList=z.array(loot).min(1).max(8);
export const wave=z.object({
  type:z.enum(['HUSK','ZOMBIE','STRAY','SKELETON','SPIDER']).default('HUSK'),
  amount:z.number().int().min(1).max(16).default(3),
  health:z.number().int().min(1).max(1024).default(30),
  existing:name.optional().describe('Reference an existing unique mob ID, without modifying its definition'),
  marked:z.boolean().default(false).describe('Emit a glowing spawn skill for this wave'),
  skill:name.optional().describe('Existing MythicMobs metaskill, triggered on spawn at self'),
  model:z.string().regex(/^[a-z][a-z0-9_]{0,47}$/).optional().describe('Existing ModelEngine model ID'),
  drops:lootList.optional()
}).strict();

export function mythicPack(id:string){
  const prefix='MCP_'+id;
  const mark=prefix+'_Mark',relic=prefix+'_Shard',table=prefix+'_Clear';
  const mobs:string[]=[],skills=new Set<string>(),models=new Set<string>(),equipment=new Set<string>();
  const plugins=new Set(['MythicMobs','MythicDungeons']);
  let withMark=false,withRelic=false;
  function render(items:z.infer<typeof lootList>){
    return items.map(entry=>{
      const probability=entry.chance/100;
      if(entry.kind==='relic'){
        withRelic=true;
        plugins.add('MythicCrucible');
        return '  - '+relic+' 1 '+probability;
      }
      if(entry.kind==='vanilla')return '  - '+entry.item+' '+entry.amount+' '+probability;
      plugins.add('MMOItems');
      plugins.add('MythicLib');
      equipment.add(entry.type+':'+entry.id);
      return '  - mmoitems{type='+entry.type+';id='+entry.id+'} '+entry.amount+' '+probability;
    });
  }
  function add(mob:string,w:z.infer<typeof wave>){
    if(w.existing){
      if(w.marked||w.model||w.skill||w.drops)throw Error('Cannot attach skills, models or drops to an existing mob');
      return;
    }
    const actions:string[]=[];
    if(w.model){
      plugins.add('ModelEngine');
      models.add(w.model);
      for(const event of ['onSpawn','onLoad'])actions.push('model{mid='+w.model+'} @self ~'+event);
    }
    if(w.marked){
      withMark=true;
      actions.push('skill{s='+mark+'} @self ~onSpawn');
    }
    if(w.skill){
      if(w.skill.toLowerCase()===mark.toLowerCase())throw Error('External skill conflicts with generated skill');
      skills.add(w.skill);
      actions.push('skill{s='+w.skill+'} @self ~onSpawn');
    }
    mobs.push(mob+':','  Type: '+w.type,'  Health: '+w.health,'  Options:','    PreventOtherDrops: true');
    if(actions.length)mobs.push('  Skills:',...actions.map(action=>'  - '+action));
    if(w.drops)mobs.push('  Drops:',...render(w.drops));
    mobs.push('');
  }
  function finish(rewards?:z.infer<typeof lootList>){
    const tables=rewards?[table+':','  Drops:',...render(rewards),''].join('\n'):'';
    const skill=withMark?[mark+':','  Skills:','  - potion{type=GLOWING;duration=200;level=0} @self',''].join('\n'):'';
    const item=withRelic?[relic+':','  Id: AMETHYST_SHARD',"  Display: '&bEcho Shard'",
      '  Skills:','  - potion{type=NIGHT_VISION;duration=300;level=0} @self ~onUse',''].join('\n'):'';
    return {mythicMobsYaml:mobs.join('\n'),skillsYaml:skill,itemsYaml:item,dropTablesYaml:tables,
      requirements:{plugins:[...plugins],skills:[...skills],models:[...models],mmoItems:[...equipment]},
      rewardTable:rewards?table:null};
  }
  return {add,finish};
}
