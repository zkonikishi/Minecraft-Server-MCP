import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import type { Bot } from '#game-runtime';
import type { Item } from 'prismarine-item';
import type { ToolFactory } from '../tool-factory.js';
import type { WorkBoard,Order } from './work-board.js';
import { cargo,currentLine,deliverySpec,deposited,destination,holds,picked,warehouseId,type Request,type Destination,type Delivery } from './delivery-model.js';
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

function validateSite(order:Order,spec:Destination){
  const {source,to}=spec;
  const axes=['x','y','z'] as const;
  const gap=(p:Point)=>Math.max(...axes.map(k=>Math.max(order[k]-p[k],p[k]-order[k]-order.size[k]+1)));
  if(gap(to)>6||gap(source)<=0||(spec.mode==='chest'&&gap(to)<=0)||
    warehouseId(source)===warehouseId(to)||runtimePosition(source).distanceTo(runtimePosition(to))>64)
    throw Error('Keep chests outside the build, destination within six blocks of site and route within 64 blocks');
}

function demand(board:WorkBoard,bot:Bot,order:Order,allowed:Set<string>){
  const design=board.restore(order.blueprintId);
  if(!design)throw Error('Missing site geometry');
  const {pending,report}=scanBlueprint(bot,design,order,allowed);
  if(report.conflictCount)throw Error('Site blocked or unloaded');
  const needs=new Map<string,number>();
  for(const c of pending){
    if(!allowed.has(c.block))continue;
    const item=baseItem(c.block);
    needs.set(item,(needs.get(item)??0)+1);
  }
  return needs;
}

async function review(board:WorkBoard,bot:Bot,input:Destination|Request,allowed:Set<string>,check:Check){
  const order=board.list().find(o=>o.orderId===input.orderId);
  if(!order?.city)throw Error('Choose a queued city order');
  if(order.state!=='paused'||order.supplyHold!==board.worker)board.check(order.orderId,order);
  if(holds(order.delivery,Date.now()))throw Error('Order already has a delivery');
  validateSite(order,input);
  const needs=demand(board,bot,order,allowed);
  const requested='item' in input?[{item:input.item,count:input.count},...input.extra??[]]:undefined;
  if(requested&&new Set(requested.map(r=>r.item)).size!==requested.length)throw Error('Duplicate material');
  check();
  const screen=await openSingleChest(bot,input.source);
  try{
    check(screen);
    const lines=[];
    // Pending cells arrive in layer order. Fill from this chest only, preferring
    // materials first needed at the bottom of the build.
    for(const item of requested?.map(r=>r.item)??needs.keys()){
      const required=needs.get(item)??0;
      const {stored,carried}=snapshot(bot,screen,item);
      const limit=Math.min(stored,required-carried,64);
      const count=requested?.find(r=>r.item===item)?.count??limit;
      if(count>limit)throw Error('Shipment exceeds chest stock or remaining automated demand minus backpack');
      if(count>0)lines.push({item,count,stored,carried,required});
      if(lines.length===4)break;
    }
    if(!lines.length)throw Error('No missing automated materials available from this chest');
    if(bot.inventory.slots.slice(9,45).filter(s=>!s).length<lines.length)throw Error('Free one slot per material');
    const [first,...rest]=lines;
    const extra=rest.map(({item,count})=>({item,count}));
    const spec=deliverySpec.parse({...destination.parse({orderId:input.orderId,source:input.source,to:input.to,mode:input.mode}),
      item:first.item,count:first.count,...(extra.length?{extra}:{})});
    return {order,spec,lines};
  }finally{closeContainer(bot,screen);}
}

function checkCargo(bot:Bot,d:Delivery){
  for(const [i,row] of cargo(d).entries()){
    const onBoard=i<picked(d)&&i>=deposited(d);
    if(total(bot.inventory.items(),row.item)!==row.carried+(onBoard?row.count:0))throw Error('Backpack changed');
  }
}

// Record intent before a click. An exception after this point cannot make the
// same delivery eligible for another pickup/deposit, even after a restart.
async function moveStock(board:WorkBoard,bot:Bot,d:Delivery,check:Check){
  const pickup=d.state==='reserved'||d.state==='loading';
  const row=currentLine(d,pickup);
  const p=pickup?d.source:d.to;
  check();
  const screen=await openSingleChest(bot,p);
  let marked:Delivery;
  try{
    // Check all unprocessed lines before this click, not just the first one.
    // An external change mid-trip leaves the completed prefix resumable.
    const remaining=cargo(d).slice(pickup?picked(d):deposited(d));
    const validate=()=>{
      check(screen);
      const free=pickup?bot.inventory.slots.slice(9,45):screen.slots.slice(0,27);
      if(!near(bot,p)||free.filter(s=>!s).length<remaining.length)
        throw Error('Check chest visibility and free slots');
      for(const line of remaining){
        const balances=snapshot(bot,screen,line.item);
        const source=pickup?screen.containerItems():screen.items();
        const stack=source.find(i=>i.name===line.item);
        if(!stack||stack.stackSize<line.count||balances.carried!==line.carried+(pickup?0:line.count)||
          (pickup&&balances.stored!==line.stored))throw Error('Check chest, stock and backpack');
      }
    };
    validate();
    const before=snapshot(bot,screen,row.item);
    const stack=(pickup?screen.containerItems():screen.items()).find(i=>i.name===row.item)!;
    marked=await board.writeWhenFree(()=>{
      validate();
      if(snapshot(bot,screen,row.item).stored!==before.stored)
        throw Error('Inventory changed while waiting for board');
      return board.advanceDelivery(d,pickup?'picking':'dropping',before.stored);
    });
    check(screen);
    await transfer(bot,screen,stack,row.count,pickup?'withdraw':'deposit',[p.x,p.y,p.z]);
    check(screen);
  }finally{closeContainer(bot,screen);}
  if(!await awaitBalance(()=>total(bot.inventory.items(),row.item)===row.carried+(pickup?row.count:0)))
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
  checkCargo(bot,d);
  if(!atSite())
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
      const next=!mine||!d.locked?null:state==='reserved'||state==='loading'||state==='carrying'||state==='unloading'?
        {tool:'execute-city-delivery',args:{deliveryId,from:state},requiresConfirmation:true}:
        {tool:'reconcile-city-delivery',args:{deliveryId},requiresConfirmation:true};
      // Receipts, not current inventory. Unknown transfers have no inferred delta.
      const lines=cargo(d).map(({item,count,stored,carried,atSite},i)=>({
        item,count,stored,carried,sourceAfter:i<picked(d)?stored-count:undefined,
        siteAfter:i<deposited(d)&&atSite!==undefined?atSite+count:undefined
      }));
      const {sourceAfter,siteAfter}=lines[0];
      return {...d,sourceId:warehouseId(d.source),sourceAfter,siteAfter,lines,next};
    });
  }
  factory.registerTool('list-city-deliveries','Local shared chest reservations, balances at review and last delivery receipt per city order. No live refresh.',
    {},async()=>reply({worker:board.worker,deliveries:status()}),()=>true);
  async function preview(input:Destination|Request){
    const {bot,check}=player();
    const result=await review(board,bot,input,allowed,check);
    check();
    const reviewId=randomUUID(),until=Date.now()+90000;
    if(tickets.size>=8)tickets.delete(tickets.keys().next().value!);
    tickets.set(reviewId,{bot:new WeakRef(bot),spec:result.spec,summary:JSON.stringify(result),until});
    const {stored,carried,required}=result.lines[0];
    return reply({...result.spec,stored,carried,required,lines:result.lines,reviewId,until,
      next:{tool:'reserve-city-delivery',args:{reviewId},requiresConfirmation:true}});
  }
  factory.registerTool('review-city-delivery','Preview up to four distinct plain building materials for your city lease or refill hold. Read a visible single chest. No transfers.',
    deliverySpec.shape,async args=>preview(deliverySpec.parse(args)),undefined,true);
  factory.registerTool('review-city-resupply','Generate a shipment for up to four missing materials from one visible chest, subtracting your backpack and completed cells. No transfers.',
    destination.shape,async args=>preview(destination.parse(args)),undefined,true);
  const reserve=z.object({reviewId:z.string().uuid(),confirm:z.literal(true)}).strict();
  factory.registerTool('reserve-city-delivery','Recheck your preview and exclusively reserve the source and optional destination chest on this local board for up to 90 seconds. Does not withdraw or move.',
    reserve.shape,async args=>{
      const {reviewId}=reserve.parse(args),ticket=tickets.get(reviewId);
      tickets.delete(reviewId);
      const {bot,check}=player();
      if(!ticket||ticket.bot.deref()!==bot||ticket.until<=Date.now())throw Error('Review delivery again');
      const data=await review(board,bot,ticket.spec,allowed,check);
      check();
      if(JSON.stringify(data)!==ticket.summary)throw Error('Preview changed; review again');
      const delivery=await board.writeWhenFree(()=>{
        check();
        if(Date.now()>=ticket.until)throw Error('Preview expired');
        const [first,...rest]=data.lines;
        const extra=rest.map(({item,count,stored,carried})=>({item,count,stored,carried}));
        return board.reserveDelivery(data.order,ticket.spec,first.stored,first.carried,extra.length?extra:undefined);
      });
      return reply({delivery});
    },undefined,true);
  const execute=ref.extend({from:z.enum(['reserved','loading','carrying','unloading'])});
  factory.registerTool('execute-city-delivery','Confirm pickup and non-digging transport, optionally deposit at the approved site chest. From carrying resumes transport only. Never retry an unconfirmed transfer.',
    execute.shape,async args=>{
      const {deliveryId,from}=execute.parse(args);
      inFlight=deliveryId;
      try{
        let d=lookup(deliveryId);
        if(d.state!==from||!holds(d,Date.now()))throw Error('Inspect the delivery state before continuing');
        const {bot,check}=player();
        checkCargo(bot,d);
        const order=board.list().find(o=>o.orderId===d.orderId);
        if(!order?.city||order.delivery?.deliveryId!==deliveryId)throw Error('City delivery changed');
        validateSite(order,d);
        if(from==='reserved'||from==='loading'){
          const needs=demand(board,bot,order,allowed);
          for(const row of cargo(d).slice(picked(d))){
            if((needs.get(row.item)??0)<row.carried+row.count)throw Error('Site demand changed');
          }
          while(d.state==='reserved'||d.state==='loading'){
            checkCargo(bot,d);
            d=await moveStock(board,bot,d,check);
          }
        }
        if(d.state==='carrying')await travel(bot,d,check,()=>getBot()===bot&&!busy());
        if(d.mode==='carry'){
          d=await board.writeWhenFree(()=>board.advanceDelivery(d,'delivered'));
        }else{
          while(d.state==='carrying'||d.state==='unloading'){
            checkCargo(bot,d);
            d=await moveStock(board,bot,d,check);
          }
        }
        return reply({delivery:d,next:{tool:'city-work-status',args:{projectId:order.city.projectId}}});
      }finally{inFlight=undefined;}
    },undefined,true);
  factory.registerTool('reconcile-city-delivery','After an interruption, read chest and backpack again. Advance only when both exact deltas agree. No transfers or movement.',
    ref.shape,async args=>{
      const d=lookup(ref.parse(args).deliveryId),{bot,check}=player();
      if(d.state!=='picking'&&d.state!=='dropping')throw Error('No uncertain transfer');
      const pickup=d.state==='picking';
      const row=currentLine(d,pickup);
      const balances=await inspectChest(bot,pickup?d.source:d.to,row.item,check);
      check();
      if(balances.stored!==(pickup?row.stored-row.count:row.atSite!+row.count)||
        balances.carried!==row.carried+(pickup?row.count:0))throw Error('Balances ambiguous; inspect manually. No click repeated');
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
