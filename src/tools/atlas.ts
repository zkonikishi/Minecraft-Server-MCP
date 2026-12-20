import {isDeepStrictEqual} from 'node:util';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import {decodeStructure,type Part,type Point} from './structure-reader.js';
import {importBlueprint,type Blueprint} from './blueprint-model.js';
import {hasBlock,registry,type Target} from '../version-rules.js';
import type {ToolFactory} from '../tool-factory.js';

const tutorial='TelepathicGrunt/StructureTutorialMod/9e49df8c976db8f1dde45729be1ec853e1bd90bb/src/main/resources/data/structure_tutorial/structure/';
const school='ERGeorgiev/minecraft-schematics-world-structures/b3387000ee745d06bd54825340fcb24c98574826/earth/bulgaria/sofia/natsionalna-gimnazia-za-prilojni-izkustva_2015.schem';
const resources:[string,string,string,string,number,string][]=[
  ['sea_boat','ship','7x10x14','Sea boat',886,'f05e8aa9bc82e88783e7d71aecdb1656103e3613c69cf1d843038ca8e5b47f21'],
  ['end_phantom_balloon','balloon','5x13x5','Phantom balloon',1702,'ccd2b3c0e6dd3fb52ab925d5527024ef95172820dd0a4959c9942c29529e83c9'],
  ['run_down_house_left_side','house','11x9x11','Ruined house · left',4887,'d15356ee17cf262991f042f1f840d6a29c5890a1cb70a93b8d93507d674a21ab'],
  ['run_down_house_right_side','house','10x9x11','Ruined house · right',2822,'99b3298c64cb2fb5296fd68fede68a6a57401217cc09579e3edec78b96350470'],
  ['sky_fan','balloon','27x12x27','Sky fan',3051,'412ccb7e770d3ebac10263efcca0676a7e05b674e02b432c26fb74248738ba99'],
  ['sofia_school','school','176x126x115','Sofia · school of applied arts',82047,'5f74519b88e72b87dc19cec9832fe486e7bab07385a62c10b78d738205e58e9d']
];
export const atlas=resources.map(([id,kind,size,name,bytes,sha256])=>{
  const path=kind==='school'?school:tutorial+id+'.nbt';
  const [author,repo,ref,...file]=path.split('/');
  return {id,kind,size,name,bytes,sha256,author,source:repo,license:'MIT',free:true,
    url:'https://github.com/'+author+'/'+repo+'/blob/'+ref+'/'+file.join('/'),
    licenseUrl:'https://github.com/'+author+'/'+repo+'/blob/'+ref+(kind==='school'?'/LICENSE':'/LICENSE.txt'),
    status:'geometry_preview_only',preview:{tool:'preview-source',args:{id,confirmDownload:true}}};
});
type Resource=typeof atlas[number];
async function download(r:Resource){
  const url=r.url.replace('https://github.com/','https://raw.githubusercontent.com/').replace('/blob/','/');
  const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!res.ok||!res.body)throw Error('Download failed: '+res.status);
  const stream=res.body.getReader(),buf=Buffer.alloc(r.bytes);
  let at=0;
  try{
    for(;;){
      const {done,value}=await stream.read();
      if(done)break;
      if(value.length>buf.length-at)throw Error('Unexpected source size');
      buf.set(value,at);at+=value.length;
    }
  }finally{await stream.cancel();}
  if(at!==buf.length)throw Error('Incomplete download');
  return buf;
}

export function partition(parts:Part[],side=16){
  if(!Number.isInteger(side)||side<1||side>16)throw Error('Invalid section size');
  const chunks=new Map<string,{offset:Point;parts:Part[]}>();
  for(const {x,y,z,block} of parts){
    const offset={x:x-x%side,y:y-y%side,z:z-z%side};
    const key=[offset.x,offset.y,offset.z].join(',');
    if(!chunks.has(key))chunks.set(key,{offset,parts:[]});
    chunks.get(key)!.parts.push({x:x%side,y:y%side,z:z%side,block});
  }
  return [...chunks.values()].sort((a,b)=>a.offset.y-b.offset.y||a.offset.z-b.offset.z||a.offset.x-b.offset.x);
}
function packedSection(offset:Point,data:Uint32Array,palette:string[]){
  return {offset,get parts(){
    return Array.from(data,id=>({x:id&15,y:(id>>8)&15,z:(id>>4)&15,block:palette[id>>>12]}));
  }};
}
export function parseSource(r:Resource,buf:Buffer){
  if(buf.length!==r.bytes||createHash('sha256').update(buf).digest('hex')!==r.sha256)throw Error('Source digest mismatch');
  const omit=new Map<string,number>(),codes=new Map<string,number>(),palette:string[]=[];
  const bins=new Map<number,{offset:Point;codes:number[]}>();
  let count=0;
  // Pack a 16³ local position and a palette index. Keep only the selected section expanded.
  function add({x,y,z,block}:Part){
    if(/^(minecraft:)?(air|void_air|cave_air)$/.test(block))return;
    let code=codes.get(block);
    if(code===undefined){
      try{importBlueprint({parts:[{x:0,y:0,z:0,block}]});code=palette.push(block)-1;}
      catch{code=-1;}
      codes.set(block,code);
    }
    if(code<0){omit.set(block,(omit.get(block)??0)+1);return;}
    const key=(x>>4)+16*(z>>4)+256*(y>>4);
    if(!bins.has(key))bins.set(key,{offset:{x:x&~15,y:y&~15,z:z&~15},codes:[]});
    bins.get(key)!.codes.push(code*4096+(x&15)+16*(z&15)+256*(y&15));count++;
  }
  const geometry={entities:0,payloads:0,add};
  const {parts,size}=decodeStructure(buf,geometry);
  for(const part of parts)add(part);
  if(!count)throw Error('No supported geometry');
  const sections=[...bins].sort(([a],[b])=>a-b).map(([,bin])=>packedSection(bin.offset,Uint32Array.from(bin.codes),palette));
  const removed={entities:geometry.entities,payloads:geometry.payloads};
  return {resource:r,size,blocks:count,removed:{...removed,blocks:Object.fromEntries(omit)},sections};
}
const replacements:Record<string,string[]>={
  pale_oak_planks:['birch_planks','oak_planks'],cherry_planks:['birch_planks','oak_planks'],
  mangrove_planks:['jungle_planks','oak_planks'],bamboo_planks:['oak_planks'],
  deepslate_tiles:['stone_bricks'],deepslate_bricks:['stone_bricks'],tuff_bricks:['stone_bricks'],
  polished_blackstone:['polished_andesite','stone'],calcite:['quartz_block'],cut_copper:['bricks'],
  amethyst_block:['purpur_block'],polished_deepslate:['polished_andesite','stone']
};
export function adapt(bp:Blueprint,t:Target){
  if(!t.server||t.via&&!t.client)throw Error('Specify both Via endpoints');
  const versions=[...new Set([t.server,t.client??t.server])];
  versions.forEach(v=>registry(v));
  const known=(id:string)=>versions.every(v=>hasBlock(v,id));
  const changes=new Map<string,string>(),blocked:string[]=[];
  for(const id of new Set(bp.cells.map(c=>c.block))){
    if(known(id))continue;
    const sub=Object.hasOwn(replacements,id)&&replacements[id].find(known);
    if(sub)changes.set(id,sub);else blocked.push(id);
  }
  const report={versions,replacements:Object.fromEntries(changes),blocked};
  if(blocked.length)return {report};
  const design=changes.size?importBlueprint({parts:bp.cells.map(({x,y,z,block})=>({x,y,z,block:changes.get(block)??block}))}):bp;
  return {report,design};
}

export function preview(bp:Blueprint,view:'top'|'iso'|'layer',layer=0){
  if(view==='layer'&&(!Number.isInteger(layer)||layer<0||layer>=bp.size.y))throw Error('Layer outside blueprint');
  const top=new Map<string,Blueprint['cells'][number]>();
  for(const c of bp.cells)if(view!=='layer'||c.y===layer)top.set(c.x+','+c.z,c);
  const iso=view==='iso',s=bp.size;
  const cells=iso?[...bp.cells].sort((a,b)=>a.x+a.y+a.z-b.x-b.y-b.z):[...top.values()];
  const colors=new Map<string,string>();
  const paths=new Map<string,string[]>();
  for(const {x,y,z,name} of cells){
    if(!colors.has(name))colors.set(name,'#'+createHash('sha256').update(name).digest('hex').slice(0,6));
    const fill=colors.get(name)!;
    const d=iso?'M'+(s.z+x-z)*6+' '+((s.y-y-1)*6+(x+z)*3)+'l6 3v6l-6 3-6-3v-6z m-6 3 6 3 6-3m-6 3v6':'M'+x*8+' '+z*8+'h8v8h-8z';
    // Preserve painter's order for the isometric view.
    const id=iso?fill+'-'+paths.size:fill;
    if(!paths.has(id))paths.set(id,[]);
    paths.get(id)!.push(d);
  }
  const box=iso?[(s.x+s.z)*6,(s.x+s.z)*3+s.y*6]:[s.x*8,s.z*8];
  const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+box.join(' ')+'" stroke="#172432" stroke-width=".35">'+
    [...paths].map(([id,d])=>'<path fill="'+id.slice(0,7)+'" d="'+d.join('')+'"/>').join('')+'</svg>';
  return {view,layer:view==='layer'?layer:undefined,legend:Object.fromEntries(colors),svg};
}

const view={view:z.enum(['top','iso','layer']).default('top'),layer:z.number().int().min(0).max(127).default(0)};
export function registerAtlas(factory:ToolFactory,find:(id:string)=>Blueprint,remember:(bp:Blueprint)=>object){
  const reply=(v:Record<string,unknown>)=>({...factory.createResponse(JSON.stringify(v)),structuredContent:v});
  let cache:ReturnType<typeof parseSource>|undefined;
  let pending=false;
  factory.registerTool('render-blueprint','Return a local SVG, color key and materials. Layer indices start at zero.',
    {blueprintId:z.string().regex(/^[a-f0-9]{64}$/),...view},async a=>{
      const bp=find(a.blueprintId);
      return reply({...preview(bp,a.view,a.layer),size:bp.size,materials:bp.materials});
    },()=>true);
  factory.registerTool('preview-source','Only after the user selects a source and explicitly approves download. Read a digest-pinned MIT asset. Geometry only: discard entities, block payloads and unsupported blocks; review omissions before selecting a section. No world writes.',
    {id:z.string().min(1).max(64),confirmDownload:z.literal(true),section:z.number().int().nonnegative().default(0),...view},async a=>{
      const r=atlas.find(r=>r.id===a.id);
      if(!r||!a.confirmDownload)throw Error('Choose a listed source first');
      if(cache?.resource!==r){
        if(pending)throw Error('Another source is loading');
        pending=true;
        try{cache=parseSource(r,await download(r));}finally{pending=false;}
      }
      const {sections,...report}=cache,section=sections[a.section];
      if(!section)throw Error('Unknown section');
      const bp=importBlueprint({parts:section.parts}),target=factory.target?.();
      const compatibility=target?.server?adapt(bp,target).report:null;
      return reply({...report,section:a.section,count:sections.length,offset:section.offset,blueprintId:bp.blueprintId,
        materials:bp.materials,compatibility,...preview(bp,a.view,a.layer),next:'import-section'});
    },()=>true);
  factory.registerTool('import-section','Select one reviewed section. Supply its preview ID. Never changes the world; add the returned offset to your common origin. Accept explicit material substitutions only after review.',
    {id:z.string().max(64),section:z.number().int().nonnegative(),blueprintId:z.string().regex(/^[a-f0-9]{64}$/),
      confirmGeometryOnly:z.literal(true),substitutions:z.record(z.string(),z.string()).optional()},async a=>{
      const section=cache?.sections[a.section];
      if(!cache||!section||cache.resource.id!==a.id||!a.confirmGeometryOnly)throw Error('Preview this source again');
      const bp=importBlueprint({parts:section.parts});
      if(a.blueprintId!==bp.blueprintId)throw Error('Section changed');
      const target=factory.target?.();
      const result=target?.server?adapt(bp,target):{design:bp,report:{replacements:{}}};
      if(!result.design||!isDeepStrictEqual(result.report.replacements,a.substitutions??{}))return reply({status:'review_required',...result.report});
      return reply({...remember(result.design),offset:section.offset,source:cache.resource,removed:cache.removed,...result.report});
    },()=>true);
}
