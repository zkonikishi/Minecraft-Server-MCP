import { z } from 'zod';
import type { Bot } from '#game-runtime';
import type { ToolFactory } from '../tool-factory.js';
import { layout, presets, styles } from './project-layout.js';
import { runtimePosition } from './coordinate-utils.js';

const coord=z.number().int().min(-29999970).max(29999970);
const params=z.object({
  preset:z.enum(presets).describe('lock: four levers and iron door; marquee: six timed lights; cottage/manor: furnished homes; interior: furnished platform'),
  x:coord, y:z.number().int().min(-64).max(319), z:coord,
  code:z.string().regex(/^[01]{4}$/).default('1010').describe('Lock only, switches in +X order. 1 = on'),
  style:z.enum(styles).default('spruce'),
  layer:z.number().int().min(0).max(13).optional().describe('Optional zero-based Y slice, with exact block states for manual building')
}).strict();

export function projectReport(input:unknown,bot?:Bot){
  const req=params.parse(input);
  const {x,y,z,preset,code}=req;
  const {size,id,parts,points,phases,materials}=layout(req);
  const max={x:x+size.x-1,y:y+size.y-1,z:z+size.z-1};
  if(max.y>319) throw Error('Above standard overworld height');
  const offset=([a,b,c]:number[])=>({x:x+a,y:y+b,z:z+c});
  const landmarks=Object.fromEntries(Object.entries(points).map(([key,pos])=>[key,offset(pos)]));
  if(req.layer!==undefined && req.layer>=size.y) throw Error('Layer outside project height: '+size.y);
  const layer=req.layer===undefined?undefined:parts.filter(p=>p.y===req.layer).map(p=>({
    ...offset([p.x,p.y,p.z]),block:p.block,phase:p.phase
  }));
  const plan={id,layer,min:{x,y,z},max,size,landmarks,phases,materials,blocks:parts.length,
    operatorCommand:'/execute positioned '+[x,y,z].join(' ')+' run function mcp_projects:'+id,
    instructions:'Java 26.4 overworld. Install mcp_projects first. Use an empty loaded site and stand outside. Only an operator can run the command. No materials consumed.',
    test:preset==='lock'?'From bit1 to bit4 (+X), set switches to '+code+' (1=on). Only this combination lights the lamp and opens the door.':
      preset==='marquee'?'Flip the switch. Six lamps should change in sequence.':'Entrance side is -Z. Check workshop, storage and bedroom.'};
  if (!bot) return plan;
  if(bot.game.dimension!=='overworld' || bot.version!=='26.4' || Number(bot.protocolVersion)!==778) throw Error('Inspect with a live 26.4 overworld client');
  const expected=new Map(parts.map(p=>[[p.x,p.y,p.z].join(','),p.block.split('[')[0]]));
  const samples:Record<string,unknown>[]=[];
  const signals:Record<string,Record<string,unknown>>={};
  let unknown=0,occupied=0,missing=0,wrong=0,matched=0;
  for(let i=0;i<size.x;i++)for(let j=0;j<size.y;j++)for(let k=0;k<size.z;k++){
    const position=offset([i,j,k]);
    const block=bot.blockAt(runtimePosition(position),false);
    const wanted=expected.get([i,j,k].join(','))??'air';
    if(block && block.name!=='air') occupied++;
    if(!block) unknown++;
    else if(block.name===wanted){
      if(wanted!=='air') matched++;
      continue;
    } else if(block.name==='air') missing++;
    else wrong++;
    if(samples.length<10) samples.push({position,wanted,actual:block?.name??null});
  }
  for(const [key,pos] of Object.entries(landmarks)){
    const b=bot.blockAt(runtimePosition(pos),false);
    if(b) signals[key]={name:b.name,...b.getProperties()};
  }
  const switches=['bit1','bit2','bit3','bit4'].map(k=>signals[k]?.powered);
  let logic;
  if(preset==='lock' && switches.every(v=>typeof v==='boolean')){
    const input=switches.map(v=>v?'1':'0').join('');
    const shouldOpen=input===code;
    const consistent=signals.output?.lit===shouldOpen && signals.door?.open===shouldOpen;
    logic={input,shouldOpen,consistent,advice:consistent?'Check all combinations before relying on the circuit':
      'Allow signals to settle; compare sense1..4, bus, relay and inverter against the layer plan'};
  }
  return {...plan,logic,status:unknown?'unloaded':!occupied?'empty':missing||wrong?'mismatch':'matched',
    check:'Block names and air only; inspect landmark states and test the circuit separately.',
    matched,missing,wrong,unknown,signals,samples};
}

export function registerProjectTools(factory:ToolFactory,getBot:()=>Bot){
  for(const live of [false,true]){
    factory.registerTool(live?'inspect-project':'plan-project',live?
      'Read the loaded 26.4 site against a project. Reports differences and switch, lamp or door states. Never builds.':
      'Design a redstone lock, running lights or a furnished home. Coordinates = lowest corner. Returns footprint, parts, landmarks and an operator-only datapack command. Offline; never sends commands.',
      params.shape,async args=>{
        const report=projectReport(args,live?getBot():undefined);
        return {...factory.createResponse(JSON.stringify(report)),structuredContent:report};
      },()=>!live);
  }
}
