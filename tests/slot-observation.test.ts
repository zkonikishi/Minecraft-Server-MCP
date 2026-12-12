import test from 'ava';
import { observeSlot, checkSlot } from '../src/tools/slot-observation.js';
import type { Item } from 'prismarine-item';

test('observation compares deep wire data rather than the mutable stack or visible name', t => {
  const item = {type:1,name:'paper',count:2,metadata:0,nbt:{x:1n},components:[{type:'custom_name',data:{text:'A'}}],removedComponents:['damage']};
  const w = {slots:[item as unknown as Item]};
  for (const change of [
    () => { item.count--; }, () => { item.metadata++; }, () => { item.nbt.x++; },
    () => { item.components[0].data.text='B'; }, () => { item.removedComponents.length=0; }
  ]) {
    const ref=observeSlot(w,0); t.is(observeSlot(w,0),ref);
    t.notThrows(()=>checkSlot(w,0,ref));
    change(); t.throws(()=>checkSlot(w,0,ref),{message:/no longer matches/});
  }
});
test('source slot, view and empty state are independent conditions', t => {
  const w: {slots:Array<Item|null>}={slots:[null,null]};
  const ref=observeSlot(w,0);
  t.throws(()=>checkSlot(w,1,ref)); t.throws(()=>checkSlot({...w},0,ref));
  w.slots[0]={name:'paper',count:1} as Item;
  t.throws(()=>checkSlot(w,0,ref)); const next=observeSlot(w,0); t.not(ref,next);
  w.slots[0]=null; t.throws(()=>checkSlot(w,0,next)); t.throws(()=>checkSlot(w,0,ref));
});
