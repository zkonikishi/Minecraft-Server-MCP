import { z } from 'zod';
import { sourceOptions } from './build-sources.js';

const point=sourceOptions.shape.chest.unwrap();
const quantity=z.number().int().min(0).max(4096);
const line=z.object({
  item:z.string().regex(/^[a-z0-9_]{1,80}$/),count:z.number().int().min(1).max(64)
}).strict();
const balance={stored:quantity,carried:quantity,atSite:quantity.optional()};
const receipt=line.extend(balance);
export const destination=z.object({
  orderId:z.string().uuid(),source:point,to:point,
  mode:z.enum(['carry','chest']).default('carry').describe('Walk to a standing position with supplies, or deposit at a site chest')
}).strict();
export const deliverySpec=destination.extend({
  ...line.shape,extra:z.array(line).min(1).max(3).optional().describe('Up to three more distinct materials in this trip')
});
export const deliveryRecord=deliverySpec.extend({
  deliveryId:z.string().uuid(),worker:z.string().min(1).max(32),
  state:z.enum(['reserved','loading','picking','carrying','unloading','dropping','delivered','cancelled','closed']),
  updated:z.number().int(),until:z.number().int(),
  ...balance,extra:z.array(receipt).min(1).max(3).optional(),
  picked:z.number().int().min(0).max(4).optional(),deposited:z.number().int().min(0).max(4).optional()
});
export type Delivery=z.infer<typeof deliveryRecord>;
export type Request=z.infer<typeof deliverySpec>;
export type Destination=z.infer<typeof destination>;
export type Receipt=z.infer<typeof receipt>;
export const cargo=(d:Delivery):Receipt[]=>[d,...d.extra??[]];
// Old single-stack receipts predate per-line counters.
export const picked=(d:Delivery)=>d.picked??(['carrying','dropping','delivered'].includes(d.state)?1:0);
export const deposited=(d:Delivery)=>d.deposited??(d.mode==='chest'&&d.state==='delivered'?1:0);
export function currentLine(d:Delivery,pickup:boolean){
  const row=cargo(d)[pickup?picked(d):deposited(d)];
  if(!row)throw Error('Invalid delivery cursor');
  return row;
}
export function holds(d:Delivery|undefined,now:number):d is Delivery{
  return !!d&&(d.state==='reserved'?d.until>now:['loading','picking','carrying','unloading','dropping'].includes(d.state));
}
export const warehouseId=(p:Request['source'])=>[p.x,p.y,p.z].join(':').replaceAll('-','n');
export function endpoints(d:Destination){
  return d.mode==='chest'?[warehouseId(d.source),warehouseId(d.to)]:[warehouseId(d.source)];
}
