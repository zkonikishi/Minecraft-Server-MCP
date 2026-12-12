import { z } from 'zod';
import { evaluateLogic } from './logic.js';

const expression=z.string().min(1).max(96);
export const circuitSchema=z.object({
  inputs:z.number().int().min(1).max(8).describe('A first, then B through H, as needed'),
  outputs:z.array(z.object({
    formula:expression,
    mode:z.enum(['level','pulse','toggle','counter','latch']).default('level'),
    delay:z.number().int().min(0).max(32).default(0),
    reset:expression.optional(),
    modulo:z.number().int().min(2).max(256).optional()
  }).strict()).min(1).max(8),
  sequence:z.array(z.string().regex(/^[01]{1,8}$/)).min(1).max(256).optional()
}).strict();
export function simulate(input:unknown){
  const {inputs,outputs,sequence}=circuitSchema.parse(input);
  const table=!sequence;
  if(table&&outputs.some(o=>o.mode!=='level'||o.delay||o.reset))throw Error('Supply a sequence for memory or timing');
  const timeline=sequence??Array.from({length:2**inputs},(_,i)=>i.toString(2).padStart(inputs,'0'));
  const signals=outputs.map(({formula,mode,delay,reset,modulo})=>{
    if(modulo!==undefined&&mode!=='counter')throw Error('Modulo requires counter');
    if(mode==='latch'&&!reset)throw Error('Specify a latch reset');
    let last=0,value=0;
    const history:number[]=[];
    return timeline.map((bits,tick)=>{
      if(bits.length!==inputs)throw Error('Input width mismatch');
      const high=evaluateLogic(formula,bits);
      const clear=reset&&evaluateLogic(reset,bits);
      const rising=high&&!last;
      if(clear)value=0;
      else if(mode==='level')value=high;
      else if(mode==='pulse')value=Number(rising);
      else if(mode==='toggle'&&rising)value=1-value;
      else if(mode==='counter'&&rising)value=(value+1)%(modulo??16);
      else if(mode==='latch'&&high)value=1;
      last=high;
      history.push(value);
      return history[tick-delay]??0;
    });
  });
  const rows=timeline.map((bits,i)=>({tick:i,bits,values:signals.map(s=>s[i])}));
  return {kind:table?'truth_table':'discrete_steps',inputs,outputs,rows,
    physicalCodes:table&&inputs===2?signals.map(s=>s.join('')):undefined};
}
