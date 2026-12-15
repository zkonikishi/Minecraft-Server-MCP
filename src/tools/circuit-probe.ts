import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import type { Bot } from '#game-runtime';
import type { ToolFactory } from '../tool-factory.js';
import { sourceOptions } from './build-sources.js';
import { runtimePosition } from './coordinate-utils.js';
import { circuit,compileLogic } from './logic.js';
import { diagnose,diagnosticSchema,outputSpec } from './circuit-diagnostic.js';

const pin=sourceOptions.shape.harvest.unwrap();
const timing={
  intervalMs:z.number().int().min(100).max(1000).default(200),
  samples:z.number().int().min(2).max(12).default(4)
};
const probes=z.object({
  inputs:z.array(pin).min(1).max(8),
  outputs:z.array(outputSpec.extend({pin})).min(1).max(8),...timing
}).strict();
const board=z.object({origin:pin,formula:outputSpec.shape.formula,...timing}).strict();
type Spec=z.infer<typeof probes>;
type Read=(name:string,props:object)=>number;

export function logicPins(input:unknown){
  const {origin,formula,...options}=board.parse(input);
  const points:Record<string,number[]>={};
  circuit(compileLogic(formula),()=>{},points);
  function absolute(name:string){
    const [x,y,z]=points[name];
    return {x:x+origin.x,y:y+origin.y,z:z+origin.z};
  }
  const rows=['A OR B','A OR NOT B','NOT A OR B','NOT A OR NOT B'];
  return probes.parse({inputs:[absolute('A'),absolute('B')],outputs:[
    {label:'lamp',formula,pin:absolute('output')},
    ...rows.map((expression,i)=>({label:'row'+i,formula:expression,pin:absolute('row'+i)}))
  ],...options});
}

export function probeSession(getBot:()=>Bot,level:Read,input:unknown){
  const spec=probes.parse(input);
  const pins=[...spec.inputs,...spec.outputs.map(o=>o.pin)];
  if(new Set(pins.map(p=>[p.x,p.y,p.z].join(','))).size!==pins.length)throw Error('Duplicate pin coordinates');
  const observations:{bits:string;observed:string}[]=[];
  const check=()=>diagnose({inputs:spec.inputs.length,outputs:spec.outputs.map(({label,formula})=>({label,formula})),observations});
  check();
  const bot=getBot(),dimension=bot.game.dimension,probeId=randomUUID();
  let closed=false,reading=false;
  const events=['death','respawn','end','kicked','error'] as const;
  const close=()=>{
    closed=true;
    for(const event of events)bot.off(event,close);
  };
  for(const event of events)bot.once(event,close);
  const verify=()=>{
    if(closed||bot!==getBot()||dimension!==bot.game.dimension||!(bot.health>0)){
      close();throw Error('Session changed; start a new circuit probe');
    }
  };
  let kinds:string[]|undefined;
  function snapshot(){
    verify();
    const names:string[]=[];
    const values=pins.map((p,i)=>{
      const block=bot.blockAt(runtimePosition(p),false);
      if(!block)throw Error('Unloaded pin at '+[p.x,p.y,p.z].join(','));
      if(kinds&&kinds[i]!==block.name)throw Error('Pin type changed; start a new circuit probe');
      names.push(block.name);
      return level(block.name,block.getProperties());
    }).join('');
    kinds??=names;
    return {bits:values.slice(0,spec.inputs.length),observed:values.slice(spec.inputs.length)};
  }
  async function sample(){
    if(reading)throw Error('Already measuring');
    if(observations.length>=512)throw Error('Start a new circuit probe');
    reading=true;
    try{
      const first=snapshot();
      let accepted=true;
      for(let n=1;n<spec.samples;n++){
        await sleep(spec.intervalMs);
        const now=snapshot();
        if(first.bits!==now.bits||first.observed!==now.observed)accepted=false;
      }
      if(accepted)observations.push(first);
      const report=check();
      return {probeId,spec,accepted,measurement:accepted?first:null,measurements:observations.length,
        report,retry:accepted?undefined:'Pins changed during sampling. Wait for settling and resample.'};
    }finally{reading=false;}
  }
  return {probeId,sample,close};
}

export function registerDiagnostics(factory:ToolFactory,getBot:()=>Bot,level:Read){
  const reply=(data:Record<string,unknown>)=>({...factory.createResponse(JSON.stringify(data)),structuredContent:data});
  let active:ReturnType<typeof probeSession>|undefined;
  async function start(spec:Spec){
    const probe=probeSession(getBot,level,spec);
    try{
      const result=await probe.sample();
      active?.close();
      active=probe;
      return reply(result);
    }catch(error){probe.close();throw error;}
  }
  factory.registerTool('diagnose-circuit','Offline combinational test plan and evidence: 1–8 inputs/outputs. Supply stable bit strings or [] for the first row. Reports missing rows, inconsistent readings and possible wiring patterns. No game connection.',
    diagnosticSchema.shape,async args=>reply(diagnose(args)),()=>true);
  factory.registerTool('probe-circuit','Read one stable row of a multi-output combinational circuit. Record input and output pins in bit order. Replaces the previous probe; call sample-circuit with probeId for later rows. Never flips levers.',
    probes.shape,async args=>start(probes.parse(args)),undefined,true);
  factory.registerTool('probe-logic-board','Read one row of an unrotated plan-project logic board. Supply its minimum corner and formula. Checks the lamp and four internal mismatch repeaters. Follow report.next manually.',
    board.shape,async args=>start(logicPins(args)),undefined,true);
  factory.registerTool('sample-circuit','Read another row for the current probe after the user sets the requested inputs and waits for settling. No world writes. Only accepted rows update coverage.',
    {probeId:z.string().uuid()},async ({probeId})=>{
      if(!active||active.probeId!==probeId)throw Error('Unknown or superseded probe');
      return reply(await active.sample());
    },undefined,true);
}
