import { registerDiagnostics } from './circuit-probe.js';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import type { Bot } from '#game-runtime';
import type { ToolFactory } from '../tool-factory.js';
import { runtimePosition } from './coordinate-utils.js';
import { sourceOptions } from './build-sources.js';
import { evaluateLogic } from './logic.js';

const pin=sourceOptions.shape.harvest.unwrap();
const schema=z.object({
  inputs:z.array(pin).min(1).max(8),output:pin,formula:z.string().min(1).max(96),
  intervalMs:z.number().int().min(100).max(1000).default(200),
  samples:z.number().int().min(1).max(32).default(6),
  settleSamples:z.number().int().min(0).max(10).default(1)
}).strict();
const bool=(s:unknown)=>s===true||s==='true'?1:s===false||s==='false'?0:null;
export function pinLevel(name:string,properties:object){
  if(name==='redstone_wire'){
    const value:unknown=Reflect.get(properties,'power');
    const n=typeof value==='number'||(typeof value==='string'&&/^\d+$/.test(value))?Number(value):NaN;
    if(Number.isInteger(n)&&n>=0&&n<=15)return Number(n>0);
  }
  const prop=['redstone_lamp','redstone_torch','redstone_wall_torch'].includes(name)?'lit':
    ['lever','repeater','comparator','observer','powered_rail'].includes(name)||name.endsWith('_button')||name.endsWith('_pressure_plate')?'powered':null;
  if(prop){
    const bit=bool(Reflect.get(properties,prop));
    if(bit!==null)return bit;
  }
  throw Error('Unsupported or unloaded signal pin: '+name);
}

export function registerSignalTrace(factory:ToolFactory,getBot:()=>Bot){
  registerDiagnostics(factory,getBot,pinLevel);
  factory.registerTool('trace-circuit','Read live binary inputs and output over wall-clock samples, compare with a Boolean expression after settling. No lever toggles or world changes. Not tick-accurate.',
    schema.shape,async args=>{
      const spec=schema.parse(args);
      if(spec.settleSamples>=spec.samples)throw Error('Need more samples than the settling window');
      evaluateLogic(spec.formula,'0'.repeat(spec.inputs.length));
      const bot=getBot(),dimension=bot.game.dimension;
      const capture=(point:z.infer<typeof pin>)=>{
        const b=bot.blockAt(runtimePosition(point),false);
        if(!b)throw Error('Unloaded pin');
        return pinLevel(b.name,b.getProperties());
      };
      const started=Date.now(),timeline=[];
      let previous='',stable=0,checked=0,mismatches=0;
      for(let i=0;i<spec.samples;i++){
        if(i)await sleep(spec.intervalMs);
        if(getBot()!==bot||dimension!==bot.game.dimension||bot.health<=0)throw Error('Session changed');
        const bits=spec.inputs.map(capture).join('');
        const observed=capture(spec.output),expected=evaluateLogic(spec.formula,bits);
        stable=previous===bits?stable+1:0;
        previous=bits;
        const compare=stable>=spec.settleSamples;
        if(compare){checked++;if(observed!==expected)mismatches++;}
        timeline.push({ms:Date.now()-started,bits,observed,expected,compare});
      }
      const report={state:!checked?'inconclusive':mismatches?'mismatch':'matched',checked,mismatches,timeline};
      return {...factory.createResponse(JSON.stringify(report)),structuredContent:report};
    },undefined,true);
}
