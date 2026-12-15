import test from 'ava';
import { EventEmitter } from 'node:events';
import type { Bot } from '#game-runtime';
import { diagnose } from '../src/tools/circuit-diagnostic.js';
import { logicPins,probeSession } from '../src/tools/circuit-probe.js';
import { pinLevel } from '../src/tools/signal-trace.js';
import { intent } from '../src/tools/studio.js';

const gates=[{label:'all',formula:'A AND B'},{label:'any',formula:'A OR B'}];
const rows=['00','01','10','11'];
const table=(values:string[])=>values.map((observed,i)=>({bits:rows[i],observed}));
const correct=table(['00','01','01','11']);
const spec={inputs:2,outputs:gates};
test('combinational evidence distinguishes empty, partial, duplicate, inconsistent and complete',t=>{
  const check=(observations:typeof correct)=>diagnose({...spec,observations});
  t.is(check([]).state,'unmeasured');
  const partial=check([correct[0],correct[0]]);
  t.is(partial.state,'partial');
  t.deepEqual(partial.next,{bits:'01',expected:'01',change:['B']});
  t.is(partial.coverage.measured,1);
  t.is(check(correct).state,'matched');
  const conflict=check([...correct,{bits:'01',observed:'11'}]);
  t.is(conflict.state,'unstable');
  t.false(conflict.complete);
  t.deepEqual(conflict.conflictRows,['01']);
  t.deepEqual(conflict.channels.map(c=>c.conflicts),[1,0]);
  t.deepEqual(conflict.channels[0].patterns,[]);
  t.deepEqual(conflict.inputPatterns,[]);
});
test('swapped, inverted and constant observations show signatures only after coverage',t=>{
  const observations=table(['00','10','10','11']);
  const partial=diagnose({...spec,observations:observations.slice(0,2)});
  t.false(partial.complete);
  t.deepEqual(partial.channels[0].patterns,[]);
  const result=diagnose({...spec,observations});
  t.is(result.state,'mismatch');
  t.is(result.mismatchRows,2);
  t.deepEqual(result.examples[0],{bits:'01',expected:'01',observed:'10'});
  t.deepEqual(result.channels[0].patterns,[{kind:'matches_output',source:'any'}]);
  t.deepEqual(result.channels[1].patterns,[{kind:'matches_output',source:'all'}]);
  const stuck=diagnose({...spec,observations:table(['10','10','10','00'])});
  t.deepEqual(stuck.channels[0].patterns,[{kind:'inverted'}]);
  t.deepEqual(stuck.channels[1].patterns,[{kind:'constant',value:'0'}]);
});
test('input hypotheses must explain every output, including correct channels',t=>{
  const outputs=[{label:'first',formula:'A'},{label:'second',formula:'B'}];
  const check=(values:string[])=>diagnose({inputs:2,outputs,observations:table(values)}).inputPatterns;
  t.deepEqual(check(['00','10','01','11']),[{kind:'swapped_inputs',pins:'AB'}]);
  t.deepEqual(check(['10','11','00','01']),[{kind:'inverted_input',pins:'A'}]);
  t.deepEqual(check(['10','11','00','11']),[]);
});
test('eight inputs: gray suggestions cover all 256 unique combinations',t=>{
  const outputs=[{label:'gate',formula:'(A XOR H) AND G'}];
  const observations:{bits:string;observed:string}[]=[];
  for(let i=0;i<256;i++){
    const step=diagnose({inputs:8,outputs,observations}).next!;
    if(i)t.is(step.change?.length,1);
    observations.push({bits:step.bits,observed:step.expected});
  }
  t.is(new Set(observations.map(o=>o.bits)).size,256);
  t.is(diagnose({inputs:8,outputs,observations}).state,'matched');
});
test('reject invalid pins, labels, formulas and widths',t=>{
  t.throws(()=>diagnose({...spec,observations:[{bits:'00',observed:'0'}]}));
  t.throws(()=>diagnose({...spec,observations:[{bits:'1',observed:'00'}]}));
  t.throws(()=>diagnose({...spec,outputs:[gates[0],gates[0]],observations:[]}));
  t.throws(()=>diagnose({...spec,outputs:[{label:'bad',formula:'C'}],observations:[]}));
  t.throws(()=>diagnose({...spec,observations:Array(513).fill(correct[0])}));
  for(const power of [null,false,'',-1,16])t.throws(()=>pinLevel('redstone_wire',{power}));
  t.is(pinLevel('redstone_wire',{power:'15'}),1);
});
test('Chinese command locates lamp and internal mismatch rows on unrotated board',t=>{
  const guide=intent({text:'诊断红石逻辑板：A异或B@-20,64,8'},[]);
  t.is(guide.tool,'probe-logic-board');
  t.deepEqual(intent({text:'诊断电路：A XOR B@-20,64,8'},[]),guide);
  const pins=logicPins(guide.args);
  t.deepEqual(pins.inputs,[{x:-14,y:65,z:8},{x:-14,y:65,z:18}]);
  t.deepEqual(pins.outputs[0].pin,{x:-12,y:68,z:15});
  const outputs=pins.outputs.map(({label,formula})=>({label,formula}));
  t.is(diagnose({inputs:2,outputs,observations:table(['00111','11011','11101','01110'])}).state,'matched');
  t.throws(()=>logicPins({origin:{x:0,y:318,z:0},formula:'A'}));
});
test('a probe discards unsettled windows, rejects changed pin types, and detaches on respawn',async t=>{
  let count=0,type='redstone_lamp';
  const emitter=Object.assign(new EventEmitter(),{health:20,game:{dimension:'overworld'},
    blockAt:({x}:{x:number})=>x===0?{name:'lever',getProperties:()=>({powered:true})}:
      {name:type,getProperties:()=>({lit:count++>0})}});
  const bot=emitter as unknown as Bot;
  const pins={inputs:[{x:0,y:64,z:1}],outputs:[{label:'Y',formula:'A',pin:{x:1,y:64,z:1}}],samples:2,intervalMs:100};
  t.throws(()=>probeSession(()=>bot,pinLevel,{...pins,inputs:[pins.outputs[0].pin]}));
  const probe=probeSession(()=>bot,pinLevel,pins);
  const a=await probe.sample();
  t.false(a.accepted);
  t.is(a.measurements,0);
  const b=await probe.sample();
  t.true(b.accepted);
  t.is(b.report.state,'partial');
  type='redstone_torch';
  await t.throwsAsync(probe.sample(),{message:/Pin type changed/});
  emitter.emit('respawn');
  t.is(emitter.listenerCount('death'),0);
  await t.throwsAsync(probe.sample(),{message:/Session changed/});
});
