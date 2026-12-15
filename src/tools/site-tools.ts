import { fitTerrain,foundationSchema } from './foundation.js';
import { registerWatch } from './site-watch.js';
import { maturity } from './farm-cycle.js';
import { z } from 'zod';
import type { Bot } from '#game-runtime';
import type { ToolFactory } from '../tool-factory.js';
import { encodePng } from '../visual/png.js';
import { runtimePosition } from './coordinate-utils.js';
import { scanBlueprint,siteSchema,type registerBlueprintLibrary } from './blueprint-tools.js';
import { importBlueprint,type Blueprint } from './blueprint-model.js';
import type { WorkBoard } from './work-board.js';
import type { Point } from './structure-reader.js';

type Scan=ReturnType<typeof scanBlueprint>;
const pos=(p:Point)=>[p.x,p.y,p.z].join(',');
const legend={matched:[61,181,128],pending:[239,183,68],conflict:[229,78,90],manual:[150,117,220],empty:[24,30,43]};
export function layerMap(bp:Blueprint,data:Scan,layer:number,allowed:ReadonlySet<string>){
  if(layer<0||layer>=bp.size.y)throw Error('Layer outside blueprint');
  const scale=Math.min(16,Math.floor(256/Math.max(bp.size.x,bp.size.z)));
  const width=bp.size.x*scale,height=bp.size.z*scale;
  const rgb=new Uint8Array(width*height*3);
  for(let i=0;i<rgb.length;i+=3)rgb.set(legend.empty,i);
  const pending=new Set(data.pending.map(p=>pos(p.point)));
  const conflicts=new Set(data.conflicts.map(c=>pos(c.point)));
  const origin=data.report.origin;
  const count={matched:0,pending:0,conflict:0,manual:0};
  for(const p of bp.cells){
    if(p.y!==layer)continue;
    const k=pos({x:p.x+origin.x,y:p.y+origin.y,z:p.z+origin.z});
    const kind=conflicts.has(k)?'conflict':pending.has(k)?allowed.has(p.block)?'pending':'manual':'matched';
    count[kind]++;
    const gap=Number(scale>=5);
    for(let x=gap;x<scale;x++)for(let z=gap;z<scale;z++)rgb.set(legend[kind],((p.z*scale+z)*width+p.x*scale+x)*3);
  }
  return {png:encodePng(width,height,rgb),metadata:{origin,layer,width,height,count,legend,north:'top',east:'right'}};
}

const clear=new Set(['air','cave_air','void_air']);
const hazard=new Set(['water','lava','powder_snow','fire','soul_fire','cactus','magma_block','campfire','sweet_berry_bush']);
const crops=new Map(Object.entries(maturity));
const survey=siteSchema.pick({x:true,y:true,z:true}).extend({
  width:z.number().int().min(1).max(32),depth:z.number().int().min(1).max(32),
  height:z.number().int().min(2).max(36).default(3)
});
export function surveySite(bot:Bot,input:unknown,column?:(x:number,z:number,ok:boolean)=>void){
  const spec=survey.parse(input);
  const {x,y,z,width,depth,height}=spec;
  if(bot.game.dimension!=='overworld'||y< -63||y+height>320||x+width>29999981||z+depth>29999981)
    throw Error('Survey outside overworld bounds');
  const issues:{point:Point;reason:string;block:string}[]=[];
  const ready:{point:Point;crop:string;age:number}[]=[];
  let usable=0,growing=0;
  for(let i=x;i<x+width;i++)for(let j=z;j<z+depth;j++){
    let ok=true;
    for(let k=y-1;k<y+height;k++){
      const point={x:i,y:k,z:j};
      const b=bot.blockAt(runtimePosition(point),false);
      const name=b?.name??'unloaded';
      const max=crops.get(name);
      if(b&&max!==undefined){
        const age=Number(Reflect.get(b.getProperties(),'age'));
        if(age===max)ready.push({point,crop:name,age});else growing++;
      }
      const reason=!b?'unloaded':hazard.has(name)?'hazard':k===y-1?
        b.shapes.some(a=>a.length===6&&a.every((n,index)=>n===(index<3?0:1)))?null:'foundation':
        !clear.has(name)?'occupied':null;
      if(reason){ok=false;issues.push({point,reason,block:name});}
    }
    column?.(i,j,ok);
    if(ok)usable++;
  }
  const counts:Record<string,number>={};
  for(const issue of issues)counts[issue.reason]=(counts[issue.reason]??0)+1;
  return {spec,usable,columns:width*depth,counts,issues:issues.slice(0,24),mature:ready.length,growing,ready:ready.slice(0,32)};
}


const seek=siteSchema.omit({layer:true}).extend({
  radius:z.number().int().min(0).max(12).default(6).describe('Search this far either side of the requested X/Z origin, fixed Y'),
  clearance:z.number().int().min(0).max(2).default(0).describe('Extra horizontal clearance on each side')
});
export function locateSites(bot:Bot,bp:Blueprint,input:unknown,reserved:ReturnType<WorkBoard['list']>=[]){
  const {blueprintId,x,y,z,radius,clearance}=seek.parse(input);
  if(bp.blueprintId!==blueprintId)throw Error('Blueprint changed');
  const w=bp.size.x+2*clearance,d=bp.size.z+2*clearance,h=Math.max(2,bp.size.y);
  if(w>32||d>32||h>36)throw Error('Divide the design: survey supports up to 32 x 36 x 32 including clearance');
  const dx=Math.min(radius,Math.floor((32-w)/2)),dz=Math.min(radius,Math.floor((32-d)/2));
  const startX=x-dx-clearance,startZ=z-dz-clearance;
  const width=w+2*dx,depth=d+2*dz,stride=width+1;
  const sum=new Uint16Array(stride*(depth+1));
  // Integral image: survey each column once, even when every plot overlaps.
  const area=surveySite(bot,{x:startX,y,z:startZ,width,depth,height:h},(i,j,ok)=>{
    const k=(j-startZ+1)*stride+i-startX+1;
    sum[k]=Number(!ok)+sum[k-1]+sum[k-stride]-sum[k-stride-1];
  });
  const sites=[];
  let blocked=0,booked=0;
  for(let i=0;i<=2*dx;i++)for(let j=0;j<=2*dz;j++){
    const k=i+j*stride;
    if(sum[k+w+d*stride]-sum[k+w]-sum[k+d*stride]+sum[k]){blocked++;continue;}
    const left=startX+i,north=startZ+j;
    if(reserved.some(o=>o.state!=='complete'&&left<o.x+o.size.x&&left+w>o.x&&north<o.z+o.size.z&&north+d>o.z&&y<o.y+o.size.y&&y+h>o.y)){
      booked++;continue;
    }
    const origin={blueprintId,x:left+clearance,y,z:north+clearance};
    sites.push({origin,distanceSquared:(origin.x-x)**2+(origin.z-z)**2});
  }
  sites.sort((a,b)=>a.distanceSquared-b.distanceSquared||a.origin.z-b.origin.z||a.origin.x-b.origin.x);
  return {searched:area.spec,issues:area.counts,blocked,booked,available:sites.length,
    sites:sites.slice(0,5),next:sites.length?{tool:'inspect-blueprint',args:sites[0].origin}:null};
}

export function registerSiteTools(factory:ToolFactory,getBot:()=>Bot,find:ReturnType<typeof registerBlueprintLibrary>,allowed:Set<string>,board?:WorkBoard){
  const reply=(obj:Record<string,unknown>)=>({...factory.createResponse(JSON.stringify(obj)),structuredContent:obj});
  registerWatch(factory,getBot,find,allowed,!!board);
  factory.registerTool('fit-blueprint-terrain','Read a 26.4 slope and derive a new, level blueprint with fill below the bottom layer. Y is approximate floor height. Follow next.args including the new Y and ID. Does not move or modify the world.',
    foundationSchema.shape,async args=>{
      const {design,...result}=fitTerrain(getBot(),find(args.blueprintId),args,board?.list());
      return reply({...find.remember(design),...result});
    });
  factory.registerTool('find-build-sites','Read a nearby rectangle once and rank up to five clear plots for this blueprint. Avoid unloaded columns, hazards, unsupported floors and known reservations. Fixed Y. Does not authorize construction.',
    seek.shape,async args=>reply(locateSites(getBot(),find(args.blueprintId),args,board?.list())));
  factory.registerTool('survey-build-site','Read terrain, foundation gaps, headroom, hazards and mature crop coordinates in a bounded overworld volume. No digging or harvesting.',
    survey.shape,async args=>reply(surveySite(getBot(),args)));
  factory.registerTool('view-build-layer','Live north-up PNG from actual loaded block states: green matched, gold pending, red conflict, purple manual. Not a client screenshot.',
    siteSchema.shape,async args=>{
      const spec=siteSchema.parse(args),bp=find(spec.blueprintId);
      const data=scanBlueprint(getBot(),bp,spec,allowed);
      const layer=spec.layer??data.report.layer??0;
      const {png,metadata}=layerMap(bp,data,layer,allowed);
      return factory.createImageResponse(png,JSON.stringify(metadata));
    });
  if(!board)return;
  const repair=siteSchema.extend({title:z.string().trim().min(1).max(64)});
  factory.registerTool('queue-repair','Create an unclaimed work order from currently missing, supported cells only. No writes to the world. Any existing conflict blocks the operation.',
    repair.shape,async args=>{
      const spec=repair.parse(args),bp=find(spec.blueprintId);
      const scan=scanBlueprint(getBot(),bp,spec,allowed);
      if(scan.report.conflictCount)throw Error('Resolve occupied or unloaded cells first');
      const targets=scan.pending.filter(c=>spec.layer===undefined||c.layer===spec.layer);
      const parts=targets.filter(c=>allowed.has(c.block)).map(({point,block})=>({
        x:point.x-spec.x,y:point.y-spec.y,z:point.z-spec.z,block
      }));
      if(!parts.length)throw Error('No supported repairs required');
      const patch=importBlueprint({parts});
      const {x,y,z,title}=spec;
      const order=await board.writeWhenFree(()=>board.add({x,y,z,title,blueprintId:patch.blueprintId},patch));
      return reply({order,skippedManual:targets.length-parts.length,original:bp.blueprintId});
    });
}
