import { z } from 'zod';
import { sourceOptions } from './build-sources.js';

const point=sourceOptions.shape.chest.unwrap();
const quantity=z.number().int().min(0).max(4096);
export const deliverySpec=z.object({
  orderId:z.string().uuid(),source:point,to:point,
  mode:z.enum(['carry','chest']).default('carry').describe('Walk to a standing position with supplies, or deposit at a site chest'),
  item:z.string().regex(/^[a-z0-9_]{1,80}$/),count:z.number().int().min(1).max(64)
}).strict();

export const deliveryRecord=deliverySpec.extend({
  deliveryId:z.string().uuid(),worker:z.string().min(1).max(32),
  state:z.enum(['reserved','picking','carrying','dropping','delivered','cancelled','closed']),
  updated:z.number().int(),until:z.number().int(),
  stored:quantity,carried:quantity,atSite:quantity.optional()
});
export type Delivery=z.infer<typeof deliveryRecord>;
export type Request=z.infer<typeof deliverySpec>;

export function holds(d:Delivery|undefined,now:number):d is Delivery{
  return !!d&&(d.state==='reserved'?d.until>now:['picking','carrying','dropping'].includes(d.state));
}
export const warehouseId=(p:Request['source'])=>[p.x,p.y,p.z].join(':').replaceAll('-','n');
export function endpoints(d:Request){
  return d.mode==='chest'?[warehouseId(d.source),warehouseId(d.to)]:[warehouseId(d.source)];
}
