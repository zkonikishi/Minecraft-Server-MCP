import { compileLogic } from './logic.js';
import { z } from 'zod';
import type { ToolFactory } from '../tool-factory.js';
import type { Blueprint } from './blueprint-model.js';
import type { WorkBoard } from './work-board.js';
import { encodePng } from '../visual/png.js';
import { supplyPlan } from './logistics.js';

const label=z.string().trim().min(1).max(48);
const ref=z.string().regex(/^[0-9a-f]{64}$/);
const entry=z.object({name:label,blueprintId:ref,tags:z.array(label).max(8).default([])}).strict();
export const library=z.array(entry).max(128);
export type Entry=z.infer<typeof entry>;

const colors={active:[63,155,241],paused:[245,169,56],open:[138,148,172],complete:[77,197,137]};
export function renderBoard(orders:ReturnType<WorkBoard['list']>,page:number,now:number){
  const rows=orders.slice(page*12,page*12+12);
  const width=400,height=12+Math.max(1,rows.length)*20;
  const rgb=new Uint8Array(width*height*3);
  function rect(x:number,y:number,w:number,h:number,color:number[]){
    for(let i=y;i<y+h;i++)for(let j=x;j<x+w;j++)rgb.set(color,(i*width+j)*3);
  }
  rect(0,0,width,height,[19,25,38]);
  const view=rows.map((r,i)=>{
    const ratio=r.matched/r.blocks;
    const expired=r.state==='active'&&(r.until??0)<=now;
    const c=expired?[218,99,92]:colors[r.state];
    rect(10,10+i*20,11,11,c);
    rect(30,10+i*20,360,11,[45,56,78]);
    rect(30,10+i*20,Math.floor(360*ratio),11,c);
    return {row:i+1,title:r.title,state:r.state,expired,owner:r.owner,percent:Math.floor(100*ratio),
      matched:r.matched,total:r.blocks,orderId:r.orderId,updated:r.updated};
  });
  return {image:encodePng(width,height,rgb),info:{total:orders.length,page,colors,expired:'red',rows:view}};
}

const question=z.object({text:z.string().trim().min(1).max(130),blueprintId:ref.optional()}).strict();
export function intent(input:unknown,templates:Entry[]){
  const {text,blueprintId}=question.parse(input);
  // Normalize common Chinese forms, keeping the grammar closed and review-only.
  const request=/^(?:诊断|检测)(?:红石)?(?:逻辑板|电路)[:：]/.test(text)
    ?text.replace(/\bXOR\b/gi,'^').replace(/\bAND\b/gi,'&').replace(/\bOR\b/gi,'|').replace(/\bNOT\b/gi,'!')
    :text;
  const brief=request.replace(/\s+/g,'').replace(/^(?:请)?(?:帮我|给我)?/,'')
    .replace(/^在(-?\d{1,8}[，,]-?\d{1,4}[，,]-?\d{1,8})(附近)?(.+)$/,(_,xyz,near,verb)=>
      (near?'选址':'')+verb+'@'+xyz)
    .replace(/^(选址)?(?:搭建|建造|盖|建|造)(?:一个|一座|一栋)?/,'$1建造')
    .replace(/([一二两三四五六七八])(?=层|输入|路自动熔炉)/g,c=>String('一二三四五六七八'.indexOf(c==='两'?'二':c)+1))
    .replace(/([1-6]层(?:现代|木屋|中式|砖石|日式|中世纪|哥特|蒸汽朋克|科幻|奇幻)(?:住宅|别墅)?)[,，](?:带|含)?/,'$1：');
  const city=/^规划(?:一个|一座)?(?:([2-8])[xX×*]([2-8]))?(木屋|现代|砖石|中式)?(均衡|住宅|商业|工业)?(山地|河谷)?城市$/.exec(brief);
  if(city){
    if(blueprintId)throw Error('City planning creates a new design; omit blueprintId');
    const style=['timber','modern','brick','courtyard'][['木屋','现代','砖石','中式'].indexOf(city[3]??'木屋')];
    const profile=['balanced','residential','trade','industrial'][['均衡','住宅','商业','工业'].indexOf(city[4]??'均衡')];
    const columns=Number(city[1]??4),rows=Number(city[2]??4);
    if(!city[5])return {tool:'plan-city',args:{columns,rows,style,profile}};
    const valley=city[5]==='河谷',river=Math.floor(columns/2);
    const samples=Array.from({length:rows+1},(_,z)=>Array.from({length:columns+1},(_,x)=>
      valley?Math.min(Math.abs(x-river),Math.abs(x-river-1))*2:x*2+z));
    const rivers=valley?[{axis:'z',start:river*18+8,width:5}]:[];
    return {tool:'plan-city',args:{columns,rows,style,profile,terrain:{samples,rivers}}};
  }
  const decor=/^(识别房间|划分房间|批量装修|设计庭院|装修)([^:：]*)(?:[:：](木屋|现代|砖石|中式)(客厅|工作间|书房|卧室|仓库|餐厅)?)?$/.exec(brief);
  if(decor){
    const [,action,name,theme,use]=decor;
    const saved=name?templates.find(t=>t.name.replace(/\s+/g,'')===name):undefined;
    if(name&&!saved)throw Error('Unknown design name');
    if(saved&&blueprintId&&saved.blueprintId!==blueprintId)throw Error('Template and ID disagree');
    const id=blueprintId??saved?.blueprintId;
    const style=['timber','modern','brick','courtyard'][['木屋','现代','砖石','中式'].indexOf(theme)];
    if(action==='设计庭院'&&theme&&!use)return {tool:'plan-courtyard',args:{style,...(id?{blueprintId:id}:{})}};
    if(!id)throw Error('Choose a design by name or blueprintId');
    if(action==='划分房间'&&!theme)return {tool:'scan-rooms',args:{blueprintId:id}};
    if(action==='批量装修'&&theme&&!use)return {tool:'plan-interiors',args:{blueprintId:id,style}};
    if(action==='识别房间'&&!theme)return {tool:'analyze-room',args:{blueprintId:id}};
    if(action!=='装修'||!theme)throw Error('Example: 装修小屋：现代书房');
    const room=use?['lounge','workshop','library','bedroom','storage','dining'][['客厅','工作间','书房','卧室','仓库','餐厅'].indexOf(use)]:'auto';
    return {tool:'plan-interior',args:{blueprintId:id,room,style}};
  }
  const dungeon=/^(?:制作|创建|设计)?(自动)?副本[:：]([a-z][a-z0-9_]{0,19})$/.exec(brief);
  if(dungeon)return {tool:'plan-dungeon',args:{id:dungeon[2],...(dungeon[1]?{automatic:true}:{})}};
  const coords=/^(.+?)@(-?\d{1,8})[,，](-?\d{1,4})[,，](-?\d{1,8})$/.exec(brief);
  const slope=(coords?.[1]??brief).startsWith('坡地建造');
  if(slope&&!coords)throw Error('Example: 坡地建造小屋@100,64,200');
  const search=(coords?.[1]??brief).startsWith('选址');
  const command=(coords?.[1]??brief).replace(/^选址/,'').replace(/^坡地建造/,'建造');
  const site=coords?{x:+coords[2],y:+coords[3],z:+coords[4]}:undefined;
  if(site&&(Math.abs(site.x)>29999980||Math.abs(site.z)>29999980||site.y< -64||site.y>319))throw Error('Invalid site');
  const match=templates.find(t=>t.name.replace(/\s+/g,'')===command.replace(/^(建造|建|修复|排查|检查|巡检|备料)/,''));
  if(blueprintId&&match&&blueprintId!==match.blueprintId)throw Error('Template and ID disagree');
  const id=blueprintId??match?.blueprintId;
  if(search&&(!site||!/^(?:建造|建)/.test(command)&&!match&&!id))throw Error('Example: 在100,64,200附近建造小屋');
  const probe=/^(?:诊断|检测)(?:红石)?(?:逻辑板|电路)[:：](.+)$/.exec(command);
  if(probe&&site){
    const formula=probe[1].replaceAll('异或','^').replaceAll('与','&').replaceAll('或','|').replaceAll('非','!');
    compileLogic(formula);
    return {tool:'probe-logic-board',args:{origin:site,formula}};
  }
  if(command==='进度'||command==='查看工单')return {tool:'view-work-board',args:{}};
  if(command==='认领下一单')return {tool:'claim-next-order',args:{}};
  if(command==='农田巡查'&&site)return {tool:'survey-build-site',args:{...site,width:9,depth:9}};
  if(command==='巡仓')return {tool:'survey-warehouses',required:['chests']};
  if(id){
    if(command.startsWith('备料'))return {tool:'plan-logistics',args:{blueprintId:id}};
    if(!site)throw Error('Append @x,y,z');
    if(slope&&(match||command==='建造'))return {tool:'fit-blueprint-terrain',args:{blueprintId:id,...site}};
    if(search&&(match||command==='建造'||command==='建'))return {tool:'find-build-sites',args:{blueprintId:id,...site}};
    if(command.startsWith('巡检'))return {tool:'watch-blueprint',args:{blueprintId:id,...site}};
    if(command.startsWith('修复')||command.startsWith('排查'))return {tool:'plan-blueprint-repair',args:{blueprintId:id,...site}};
    if(command.startsWith('检查'))return {tool:'inspect-blueprint',args:{blueprintId:id,...site}};
    if(match||command==='建造'||command==='建')return {tool:'plan-blueprint-run',args:{blueprintId:id,...site},review:true};
    throw Error('Unsupported work order verb');
  }
  const workshop=/^(?:设计|建造)(?:一间|一个)?(中式|日式|中世纪|现代|哥特|蒸汽朋克|科幻|奇幻)(书房|工作间|厨房|附魔室|仓库|炼药室)$/.exec(command);
  const circuit=/^(?:设计|建造)(?:一个)?(?:红石)?(开关灯|双控或门|导线灯|延时灯|水平活塞|2[x×]2活塞门|3[x×]3活塞门|隐藏楼梯|分类仓库|脉冲发生器|锁存器|计数器|密码门|自动农场)$/.exec(command);
  if(workshop||circuit){
    const next=site?{tool:slope?'fit-blueprint-terrain':search?'find-build-sites':'review-fabrication',site}:undefined;
    if(workshop){
      const style=['chinese','japanese','medieval','modern','gothic','steam','scifi','fantasy'][['中式','日式','中世纪','现代','哥特','蒸汽朋克','科幻','奇幻'].indexOf(workshop[1])];
      const room=['library','workshop','kitchen','enchanting','storage','brewing'][['书房','工作间','厨房','附魔室','仓库','炼药室'].indexOf(workshop[2])];
      return {tool:'design-studio',args:{style,room},next};
    }
    const device=['switch','or','wire','delay','piston','door2','door3','step','sorter','pulse','latch','counter','passcode','farm'][
      ['开关灯','双控或门','导线灯','延时灯','水平活塞','2x2活塞门','3x3活塞门','隐藏楼梯','分类仓库','脉冲发生器','锁存器','计数器','密码门','自动农场'].indexOf(circuit![1].replace('×','x'))];
    return {tool:'design-redstone',args:{device},next};
  }
  const gate=/^(?:建造)?([2-8])输入(与|或)门$/.exec(command);
  const kiln=/^(?:建造)?([1-8])路自动熔炉$/.exec(command);
  const design=gate?{machine:{kind:gate[2]==='与'?'and':'or',inputs:+gate[1]}}:
    kiln?{machine:{kind:'smelter',lanes:+kiln[1]}}:
    /^(?:建造|建|造)?[1-6]层/.test(command)?{brief:command}:null;
  if(!design)throw Error('Use 建造3层现代住宅：客厅、书房、卧室, 3输入与门, 2路自动熔炉, or a saved design name');
  return {tool:'import-blueprint',args:design,next:site?{tool:slope?'fit-blueprint-terrain':search?'find-build-sites':'inspect-blueprint',site}:undefined};
}

export function registerStudio(factory:ToolFactory,find:(key:string)=>Blueprint,board?:WorkBoard){
  const reply=(data:Record<string,unknown>)=>({...factory.createResponse(JSON.stringify(data)),structuredContent:data});
  factory.registerTool('interpret-project','Offline controlled Chinese intent to tool arguments. No execution or confirmation. Try 建造现代书房, 设计红石延时灯, 规划4×3现代山地城市, 批量装修小屋：现代, 设计庭院：中式, 装修小屋：现代书房, 3输入与门 or 建造小屋@100,64,200.',
    question.shape,async args=>reply(intent(args,board?.library()??[])),()=>true);
  if(!board)return;
  factory.registerTool('save-design','Persist a validated design under a unique local name. Reuses only normalized cells, not commands, credentials or source files.',
    entry.shape,async args=>{
      const item=entry.parse(args);
      await board.writeWhenFree(()=>board.save(item,find(item.blueprintId)));
      return reply(item);
    },()=>true);
  factory.registerTool('search-designs','Search saved names or tags, showing size, materials and suggested recipes for the first match.',
    {query:label.optional(),favorites:z.boolean().optional(),unique:z.boolean().optional()},async ({query,favorites,unique})=>{
      const seen=new Set<string>();
      const hits=board.library().filter(d=>{
        if(favorites&&!d.tags.some(t=>['favorite','收藏'].includes(t.toLowerCase())))return false;
        if(query&&![d.name,...d.tags].some(s=>s.toLowerCase().includes(query.toLowerCase())))return false;
        if(unique&&seen.has(d.blueprintId))return false;
        seen.add(d.blueprintId);return true;
      });
      const first=hits[0]?find(hits[0].blueprintId):undefined;
      let example;
      if(first){
        try{example=supplyPlan({blueprintId:first.blueprintId},find).missing;}catch{example=null;}
      }
      return reply({hits,first:first&&{size:first.size,materials:first.materials,missingWithoutStock:example}});
    },()=>true);
  factory.registerTool('view-work-board','Visual progress snapshot in queue order, with matching numbered metadata. Red means stale lease. Twelve rows per page.',
    {page:z.number().int().min(0).max(5).default(0)},async ({page})=>{
      const result=renderBoard(board.list(),page,Date.now());
      return factory.createImageResponse(result.image,JSON.stringify(result.info));
    },()=>true);
}
