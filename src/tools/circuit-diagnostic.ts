import { z } from 'zod';
import { simulate } from './circuit-simulator.js';

const word=z.string().regex(/^[01]{1,8}$/);
export const outputSpec=z.object({
  label:z.string().trim().min(1).max(32),
  formula:z.string().min(1).max(96)
}).strict();
export const diagnosticSchema=z.object({
  inputs:z.number().int().min(1).max(8).describe('Bit order A, B, … H'),
  outputs:z.array(outputSpec).min(1).max(8),
  observations:z.array(z.object({bits:word,observed:word}).strict()).max(512)
    .describe('Stable measurements, one output bit per label in declaration order. Pass [] for a test plan.')
}).strict();

const letters='ABCDEFGH';
type Evidence={bits:string;expected:string;observed:string};
type Pattern={kind:'constant'|'inverted'|'matches_output'|'inverted_output';value?:string;source?:string};
const invert=(bits:string)=>[...bits].map(bit=>bit==='0'?'1':'0').join('');

export function diagnose(input:unknown){
  const {inputs,outputs,observations}=diagnosticSchema.parse(input);
  if(new Set(outputs.map(o=>o.label)).size!==outputs.length)throw Error('Output labels must be unique');
  const table=simulate({inputs,outputs:outputs.map(({formula})=>({formula}))}).rows;
  const expected=table.map(r=>r.values.join(''));
  const seen=new Map<string,Set<string>>();
  for(const {bits,observed} of observations){
    if(bits.length!==inputs||observed.length!==outputs.length)throw Error('Input or output width mismatch');
    const values=seen.get(bits)??new Set<string>();
    values.add(observed);
    seen.set(bits,values);
  }
  const ambiguous=[...seen].filter(([,values])=>values.size>1).map(([bits])=>bits);
  const missing=table.filter(r=>!seen.has(r.bits)).map(r=>r.bits);
  const complete=!ambiguous.length&&!missing.length;
  const failures:Evidence[]=[];
  for(const [bits,values] of seen){
    const target=expected[parseInt(bits,2)];
    for(const observed of values)if(observed!==target)failures.push({bits,expected:target,observed});
  }
  const observed=complete?table.map(r=>[...seen.get(r.bits)!][0]):[];
  const signatures=outputs.map((_,i)=>expected.map(v=>v[i]).join(''));
  const channels=outputs.map(({label},i)=>{
    const errors=failures.filter(r=>r.expected[i]!==r.observed[i]);
    const conflicts=ambiguous.filter(bits=>new Set([...seen.get(bits)!].map(v=>v[i])).size>1);
    const patterns:Pattern[]=[];
    const signature=observed.map(v=>v[i]).join('');
    if(complete&&errors.length){
      if(/^0+$|^1+$/.test(signature))patterns.push({kind:'constant',value:signature[0]});
      if(signature===invert(signatures[i]))patterns.push({kind:'inverted'});
      for(const [j,s] of signatures.entries()){
        if(j===i)continue;
        if(signature===s)patterns.push({kind:'matches_output',source:outputs[j].label});
        if(signature===invert(s))patterns.push({kind:'inverted_output',source:outputs[j].label});
      }
    }
    return {label,mismatchRows:new Set(errors.map(r=>r.bits)).size,conflicts:conflicts.length,
      firstMismatch:errors[0]?.bits,patterns};
  });
  // A candidate input fault must explain every output on every row.
  const inputPatterns:{kind:'inverted_input'|'swapped_inputs';pins:string}[]=[];
  if(complete&&failures.length){
    for(let a=0;a<inputs;a++){
      const x=1<<(inputs-1-a);
      if(observed.every((v,i)=>v===expected[i^x]))inputPatterns.push({kind:'inverted_input',pins:letters[a]});
      for(let b=a+1;b<inputs;b++){
        const y=1<<(inputs-1-b);
        if(observed.every((v,i)=>v===expected[!!(i&x)===!!(i&y)?i:i^x^y]))
          inputPatterns.push({kind:'swapped_inputs',pins:letters[a]+letters[b]});
      }
    }
  }
  const last=observations.at(-1)?.bits;
  // Walk the same cyclic Gray code after each measurement. Re-anchoring the
  // code on every row can strand unseen rows two switches away.
  const gray=table.map((_,i)=>table[i^(i>>1)].bits);
  const start=last?gray.indexOf(last)+1:0;
  const next=gray.slice(start).concat(gray.slice(0,start)).find(bits=>!seen.has(bits));
  const state=ambiguous.length?'unstable':failures.length?'mismatch':complete?'matched':seen.size?'partial':'unmeasured';
  return {state,complete,coverage:{measured:seen.size,total:table.length,missing:missing.length},
    outputs:outputs.map(o=>o.label),channels,inputPatterns,
    conflictCount:ambiguous.length,conflictRows:ambiguous.slice(0,8),
    mismatchRows:new Set(failures.map(r=>r.bits)).size,examples:failures.slice(0,8),
    next:next===undefined?null:{bits:next,expected:expected[parseInt(next,2)],
      change:last?[...next].flatMap((bit,i)=>last[i]===bit?[]:[letters[i]]):null},
    action:ambiguous.length?'check_timing_or_memory_and_restart':missing.length?'measure_next':
      failures.length?'inspect_pins_and_wiring':'truth_table_verified',
    note:'Combinational samples only. Patterns describe equivalent observations, not a proven physical cause.'};
}
