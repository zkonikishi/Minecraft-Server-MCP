import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import type { Bot } from '#game-runtime';
import type { Item } from 'prismarine-item';
import type { ToolFactory } from '../tool-factory.js';
import type { WorkBoard,Order } from './work-board.js';
import { deliverySpec,holds,warehouseId,type Request,type Delivery } from './delivery-model.js';
import { requirePlayer } from './city-survey.js';
import { runtimePosition } from './coordinate-utils.js';
import { openSingleChest } from './build-sources.js';
import { closeContainer,transfer } from './container-tools.js';
import { awaitBalance } from './confirmed-window.js';
import { navigationFields,startRoute } from './navigation-tools.js';
import { scanBlueprint } from './blueprint-tools.js';
import { baseItem } from './placement-rules.js';

const routeOptions=z.object(navigationFields);
type Screen=Awaited<ReturnType<typeof openSingleChest>>;
type Point=Request['source'];
type Check=(screen?:Screen)=>void;
function total(items:Item[],name:string){
  let count=0;
  for(const i of items){
    if(i.name!==name)continue;
    const extra=i as Item & {components?:unknown[];removedComponents?:unknown[]};
    if(i.metadata||i.nbt||extra.components?.length||extra.removedComponents?.length)
      throw Error('Use plain building materials only');
    count+=i.count;
  }
  return count;
}
function snapshot(bot:Bot,screen:Screen,item:string){
  const carried=total(screen.items(),item);
  if(carried!==total(bot.inventory.items(),item))throw Error('Backpack snapshot changed');
  return {stored:total(screen.containerItems(),item),carried};
}
function near(bot:Bot,p:Point){
  const pos=runtimePosition(p),b=bot.blockAt(pos,false);
  return b?.name==='chest'&&bot.canSeeBlock(b)&&bot.entity.position.distanceTo(pos.offset(.5,.5,.5))<=4;
}
async function inspectChest(bot:Bot,point:Point,item:string,check:Check){
  check();
  const screen=await openSingleChest(bot,point);
  try{
    check(screen);
    return snapshot(bot,screen,item);
  }finally{closeContainer(bot,screen);}
}

function validateSite(order:Order,spec:Request){
  const {source,to}=spec;
  const axes=['x','y','z'] as const;
  const gap=(p:Point)=>Math.max(...axes.map(k=>Math.max(order[k]-p[k],p[k]-order[k]-order.size[k]+1)));
  if(gap(to)>6||gap(source)<=0||(spec.mode==='chest'&&gap(to)<=0)||
    warehouseId(source)===warehouseId(to)||runtimePosition(source).distanceTo(runtimePosition(to))>64)
    throw Error('Keep chests outside the build, destination within six blocks of site and route within 64 blocks');
}

function demand(board:WorkBoard,bot:Bot,order:Order,spec:Request,allowed:Set<string>){
  const design=board.restore(order.blueprintId);
  if(!design)throw Error('Missing site geometry');
  const {pending,report}=scanBlueprint(bot,design,order,allowed);
  if(report.conflictCount)throw Error('Site blocked or unloaded');
  return pending.filter(c=>allowed.has(c.block)&&baseItem(c.block)===spec.item).length;
}

async function review(board:WorkBoard,bot:Bot,spec:Request,allowed:Set<string>,check:Check){
  const order=board.list().find(o=>o.orderId===spec.orderId);
  if(!order?.city)throw Error('Choose a queued city order');
  if(order.state!=='paused'||order.supplyHold!==board.worker)board.check(order.orderId,order);
  if(holds(order.delivery,Date.now()))throw Error('Order already has a delivery');
  validateSite(order,spec);
  const required=demand(board,bot,order,spec,allowed);
  const stock=await inspectChest(bot,spec.source,spec.item,check);
  check();
  if(stock.stored<spec.count||required-stock.carried<spec.count)
    throw Error('Shipment exceeds chest stock or remaining automated demand minus backpack');
  return {order,required,...stock};
}

// Record intent before a click. An exception after this point cannot make the
// same delivery eligible for another pickup/deposit, even after a restart.
async function moveStock(board:WorkBoard,bot:Bot,d:Delivery,check:Check){
  const pickup=d.state==='reserved';
  const p=pickup?d.source:d.to;
  check();
  const screen=await openSingleChest(bot,p);
  let marked:Delivery;
  try{
    check(screen);
    const before=snapshot(bot,screen,d.item);
    const items=pickup?screen.containerItems():screen.items();
    const stack=items.find(i=>i.name===d.item);
    if(!stack||stack.stackSize<d.count||!near(bot,p)||
      before.carried!==d.carried+(pickup?0:d.count)||
      (pickup?(before.stored!==d.stored||!bot.inventory.slots.slice(9,45).includes(null)):
        !screen.slots.slice(0,27).includes(null)))throw Error('Check chest, stock, backpack and free slot');
    marked=await board.writeWhenFree(()=>{
      check(screen);
      if(!near(bot,p)||JSON.stringify(snapshot(bot,screen,d.item))!==JSON.stringify(before))
        throw Error('Inventory changed while waiting for board');
      return board.advanceDelivery(d,pickup?'picking':'dropping',before.stored);
    });
    check(screen);
    await transfer(bot,screen,stack,d.count,pickup?'withdraw':'deposit',[p.x,p.y,p.z]);
    check(screen);
  }finally{closeContainer(bot,screen);}
  if(!await awaitBalance(()=>total(bot.inventory.items(),d.item)===d.carried+(pickup?d.count:0)))
    throw Error('Backpack not confirmed');
  check();
  return board.writeWhenFree(()=>board.advanceDelivery(marked,pickup?'carrying':'delivered'));
}

async function travel(bot:Bot,d:Delivery,check:Check,current:()=>boolean){
  const atSite=()=>d.mode==='chest'?near(bot,d.to):bot.entity.position.floored().equals(runtimePosition(d.to));
  check();
  if(!atSite()){
    if(bot.entity.position.distanceTo(runtimePosition(d.to))>70)throw Error('Too far to resume route');
    const route=startRoute(bot,routeOptions.parse({...d.to,range:d.mode==='chest'?2:0,timeoutMs:25000,maxRetries:1}));
    try{
      while(route.state==='running'){
        await sleep(100);
        requirePlayer(bot);
        if(!current()||bot.health<10||bot.food<6||bot.currentWindow)throw Error('Stop and inspect route');
      }
      if(route.state!=='arrived')throw Error('Route interrupted');
    }finally{
      if(route.state==='running')route.finish('cancelled','stopped');
    }
    await sleep(200);
  }
  check();
  if(!atSite()||total(bot.inventory.items(),d.item)!==d.carried+d.count)
    throw Error('Check arrival and backpack before resuming');
}

export function registerDeliveries(factory:ToolFactory,getBot:()=>Bot,board:WorkBoard,allowed:Set<string>,busy:()=>boolean){
  const reply=(obj:Record<string,unknown>)=>({...factory.createResponse(JSON.stringify(obj)),structuredContent:obj});
  function player(){
    const bot=getBot();
    const check:Check=screen=>{
      requirePlayer(bot);
      if(getBot()!==bot||busy()||!(bot.health>=10&&bot.food>=6)||bot.inventory.selectedItem||
        bot.pathfinder.goal||bot.pathfinder.isMoving()||(screen?bot.currentWindow!==screen||screen.selectedItem:bot.currentWindow))
        throw Error('Need unchanged idle survival session, health >= 10 and food >= 6');
    };
    check();
    return {bot,check};
  }
  let inFlight:string|undefined;
  const tickets=new Map<string,{bot:WeakRef<Bot>;spec:Request;summary:string;until:number}>();
  const ref=z.object({deliveryId:z.string().uuid(),confirm:z.literal(true)}).strict();
  function lookup(id:string){
    const d=board.list().find(o=>o.delivery?.deliveryId===id)?.delivery;
    if(!d||d.worker!==board.worker)throw Error('Unknown delivery or another worker owns this delivery');
    return d;
  }
  function status(){
    return board.deliveries().map(d=>{
      const mine=d.worker===board.worker;
      const {deliveryId,state}=d;
      const next=!mine||!d.locked?null:state==='reserved'||state==='carrying'?
        {tool:'execute-city-delivery',args:{deliveryId,from:state},requiresConfirmation:true}:
        {tool:'reconcile-city-delivery',args:{deliveryId},requiresConfirmation:true};
      // Receipts, not current inventory. Unknown transfers have no inferred delta.
      const sourceAfter=['carrying','dropping','delivered'].includes(state)?d.stored-d.count:undefined;
      const siteAfter=state==='delivered'&&d.atSite!==undefined?d.atSite+d.count:undefined;
      return {...d,sourceId:warehouseId(d.source),sourceAfter,siteAfter,next};
    });
  }
  factory.registerTool('list-city-deliveries','Local shared chest reservations, balances at review and last delivery receipt per city order. No live refresh.',
    {},async()=>reply({worker:board.worker,deliveries:status()}),()=>true);
  factory.registerTool('review-city-delivery','Preview one stack of plain building material for your city lease or refill hold. Opens a visible single chest without transferring. Use a standing point for carry or a site chest for chest mode.',
    deliverySpec.shape,async args=>{
      const spec=deliverySpec.parse(args),{bot,check}=player();
      const result=await review(board,bot,spec,allowed,check);
      const reviewId=randomUUID(),until=Date.now()+90000;
      if(tickets.size>=8)tickets.delete(tickets.keys().next().value!);
      tickets.set(reviewId,{bot:new WeakRef(bot),spec,summary:JSON.stringify(result),until});
      const {stored,carried,required}=result;
      return reply({...spec,stored,carried,required,reviewId,until});
    },undefined,true);
  const reserve=z.object({reviewId:z.string().uuid(),confirm:z.literal(true)}).strict();
  factory.registerTool('reserve-city-delivery','Recheck your preview and exclusively reserve the source and optional destination chest on this local board for up to 90 seconds. Does not withdraw or move.',
    reserve.shape,async args=>{
      const {reviewId}=reserve.parse(args),ticket=tickets.get(reviewId);
      tickets.delete(reviewId);
      const {bot,check}=player();
      if(!ticket||ticket.bot.deref()!==bot||ticket.until<=Date.now())throw Error('Review delivery again');
      const data=await review(board,bot,ticket.spec,allowed,check);
      if(JSON.stringify(data)!==ticket.summary)throw Error('Preview changed; review again');
      const delivery=await board.writeWhenFree(()=>{
        check();
        if(Date.now()>=ticket.until)throw Error('Preview expired');
        return board.reserveDelivery(data.order,ticket.spec,data.stored,data.carried);
      });
      return reply({delivery});
    },undefined,true);
  const execute=ref.extend({from:z.enum(['reserved','carrying'])});
  factory.registerTool('execute-city-delivery','Confirm pickup and non-digging transport, optionally deposit at the approved site chest. From carrying resumes transport only. Never retry an unconfirmed transfer.',
    execute.shape,async args=>{
      const {deliveryId,from}=execute.parse(args);
      inFlight=deliveryId;
      try{
        let d=lookup(deliveryId);
        if(d.state!==from||!holds(d,Date.now()))throw Error('Inspect the delivery state before continuing');
        const {bot,check}=player();
        if(total(bot.inventory.items(),d.item)!==d.carried+(from==='carrying'?d.count:0))
          throw Error('Backpack changed');
        const order=board.list().find(o=>o.orderId===d.orderId);
        if(!order?.city||order.delivery?.deliveryId!==deliveryId)throw Error('City delivery changed');
        validateSite(order,d);
        if(from==='reserved'){
          if(demand(board,bot,order,d,allowed)<d.carried+d.count)throw Error('Site demand changed');
          d=await moveStock(board,bot,d,check);
        }
        await travel(bot,d,check,()=>getBot()===bot&&!busy());
        const delivery=d.mode==='carry'?await board.writeWhenFree(()=>board.advanceDelivery(d,'delivered')):
          await moveStock(board,bot,d,check);
        return reply({delivery});
      }finally{inFlight=undefined;}
    },undefined,true);
  factory.registerTool('reconcile-city-delivery','After an interruption, read chest and backpack again. Advance only when both exact deltas agree. No transfers or movement.',
    ref.shape,async args=>{
      const d=lookup(ref.parse(args).deliveryId),{bot,check}=player();
      if(d.state!=='picking'&&d.state!=='dropping')throw Error('No uncertain transfer');
      const pickup=d.state==='picking';
      const balances=await inspectChest(bot,pickup?d.source:d.to,d.item,check);
      check();
      if(balances.stored!==(pickup?d.stored-d.count:d.atSite!+d.count)||
        balances.carried!==d.carried+(pickup?d.count:0))throw Error('Balances ambiguous; inspect manually. No click repeated');
      return reply({delivery:await board.writeWhenFree(()=>board.advanceDelivery(d,pickup?'carrying':'delivered'))});
    },undefined,true);
  const release=ref.extend({action:z.enum(['cancel','close-after-manual-audit'])});
  factory.registerTool('release-city-delivery','Release your reservation or stop a carrying job. For uncertain transfers inspect both inventories manually first, then close after five minutes. No item movement or refunds.',
    release.shape,async args=>{
      const {deliveryId,action}=release.parse(args),d=lookup(deliveryId);
      if(inFlight===deliveryId)throw Error('Wait for the current operation to stop');
      return reply({delivery:await board.writeWhenFree(()=>board.advanceDelivery(d,action==='cancel'?'cancelled':'closed'))});
    },()=>true);
}
