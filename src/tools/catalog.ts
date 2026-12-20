import {atlas} from './atlas.js';
import {phrase,choiceName,type Language} from '../localization.js';
import {z} from 'zod';
import type {ToolFactory} from '../tool-factory.js';
import {importBlueprint} from './blueprint-model.js';
import {families,registry,commandIssue,hasBlock,requireBlocks,type Target} from '../version-rules.js';

// Curated free detail pages, not mirrored builds. Only metadata is bundled.
const sources:[string,string,string,string,string?][]=[
 ['矿车铁路总站','rail','giant-minecart-rail-depot-survival-base','128x88x128'],
 ['盾牌要塞','castle','giant-shield-fortress-survival-base','128x104x128'],
 ['唱片音乐厅','hall','giant-jukebox-music-hall-survival-base','128x88x128'],
 ['潜影盒仓库','store','giant-shulker-box-survival-base-2','128x90x128'],
 ['末影箱基地','store','giant-ender-chest-survival-base','128x88x128'],
 ['活塞主题住宅','redstone house','redstone-piston-house-survival-base','128x96x128'],
 ['沉船住宅','ship house','shipwreck-survival-house','128x76x128'],
 ['下界合金金库','store','netherite-vault-survival-base','128x88x128'],
 ['信标水晶塔','tower','beacon-crystal-tower-survival-base','128x104x128'],
 ['巨型火把塔','tower','giant-torch-survival-tower','128x100x128'],
 ['白桦起步屋','house','cozy-birch-starter-house-survival-base','112x68x112'],
 ['木桶酒馆','hall','giant-barrel-tavern-survival-base','128x78x128'],
 ['中世纪生存屋','house','medieval-survival-house','84x48x84'],
 ['奇幻生存城堡','castle','grand-fantasy-survival-castle-base','92x60x92','1.16.5'],
 ['城堡住宅','castle house','castle-house-survival-base','96x64x96'],
 ['大型仓储大厅','store hall','ultimate-mega-storage-hall-survival-base','120x64x112','1.17+']
];
export const catalog=sources.map(([name,tags,slug,size,listedVersion='1.16+'],i)=>({
 name,tags:tags.split(' '),size,listedVersion,author:'BuildSchem',source:'SchemCraft',free:true,
 license:i===0?'CC BY-NC 4.0':'CC BY 4.0',
 url:'https://www.schemcraft.com/schematics/'+([13,15].includes(i)?'':'ultimate-player-favorite-')+slug,
 status:'external_split_required',note:'原站免费参考；尺寸超过单次导入上限 32768，须先分区。标注版本不是方块兼容证明。'
}));
const types:Record<string,RegExp>={
 school:/学校|學校|school|академ|schule|école|escuela|escola|학교/,balloon:/气球|氣球|balloon|ballon|globo|balão|풍선/,
 castle:/城堡|要塞|堡垒|堡壘|burg|château|castillo|замок|castelo|castle|fort|お城|城壁|^城$|성채|성곽|^성$/,tower:/高塔|灯塔|塔楼|瞭望塔|塔|turm|tour|torre|башн|tower|タワー|탑|망루/,
 store:/库房|仓储|仓库|金库|储藏|storage|warehouse|倉庫|창고/,bridge:/桥|橋|brücke|pont|puente|мост|bridge|다리|보행교/,
 rail:/车站|站台|铁路|rail|station|車站|駅|기차역/,hall:/酒馆|音乐厅|大厅|hall|tavern|ホール|회관|大廳/,
 redstone:/红石|活塞|redstone|piston|紅石|レッドストーン|레드스톤/,ship:/船|ship|범선/,library:/图书|书房|library|書房|書斎|図書館|도서관|서재/,
 house:/小屋|房|宅|屋|家|别墅|基地|haus|maison|casa|дом|house|home|base|cabin|住宅|주택|집|中式|现代|日式|木制|中世纪/
};
function structure(kind:string,n:number){
 const material=['cobblestone','stone','oak_planks'][n];
 const palette={A:material,L:'glass',B:'stone_bricks'};
 const width=kind==='castle'?11:kind==='rail'?9:5,length=['bridge','ship','rail'].includes(kind)?9+n*4:width;
 const height=kind==='bridge'?2:kind==='tower'?8+n*3:kind==='ship'?7:kind==='rail'?5:6+n;
 const layers=Array.from({length:height},(_,y)=>Array.from({length:length},(_,z)=>
   Array.from({length:width},(_,x)=>{
     const dx=Math.min(x,width-1-x),dz=Math.min(z,length-1-z);
     if(kind==='ship'){
       if(dz<Math.abs(x-2))return '.';
       if(!y)return 'A';
       if(y===1&&(dz===Math.abs(x-2)||!dx))return 'B';
       if(z===Math.floor(length/2))return x===2?'A':y>=3&&y<=5?'L':'.';
       return '.';
     }
     if(kind==='rail'){
       if(!y)return x===4?'B':'A';
       if(y===height-1)return x===4?'L':'A';
       return dx===1&&dz%4===0?'B':'.';
     }
     if(!y)return 'A';
     if(kind==='bridge')return dx===0?'B':'.';
     if(dx&&dz)return '.';
     if(!z&&x===Math.floor(width/2)&&y<3)return '.';
     if(y===height-1)return (x+z)%2?'.':'B';
     return dx+dz>0&&y%3===0?'L':'A';
   }).join('')));
 return {drawing:{palette,layers}};
}
function candidates(kind:string,query:string){
 if(kind==='school'||kind==='balloon')return [];
 if(['tower','castle','bridge','ship','rail'].includes(kind))return ['圆石','石质','橡木'].map((m,i)=>({
  name:m+({tower:'瞭望塔',castle:'城堡外墙',bridge:'步行桥',ship:'帆船模型',rail:'车站站台'}[kind]??''),args:structure(kind,i)
 }));
 if(kind==='redstone')return ['lock','logic','marquee'].map(preset=>({name:preset,args:{project:{preset}}}));
 const room=kind==='library'?'library':kind==='store'?'storage':kind==='hall'?'dining':'lounge';
 const style=/现代|modern/.test(query)?'modern':/中式|庭院/.test(query)?'courtyard':/日式/.test(query)?'japanese':/中世纪/.test(query)?'medieval':undefined;
 return ['timber','modern','medieval','courtyard','japanese'].filter(s=>!style||style===s)
   .flatMap(s=>[[room,'bedroom'],[room,'kitchen','bedroom'],[room,'workshop','library','bedroom']]
   .map((floors,i)=>({name:s+' · '+floors.length+' 层 '+room,rank:i,args:{house:{style:s,floors}}}))).sort((a,b)=>a.rank-b.rank);
}
const filters={
 maxSize:z.object({x:z.number().int().positive(),y:z.number().int().positive(),z:z.number().int().positive()}).strict().optional(),
 stock:z.record(z.string().max(96),z.number().int().nonnegative()).optional(),
 terrain:z.enum(['flat','river','coast','hill']).optional(),
 style:z.enum(['modern','medieval','courtyard','japanese','timber']).optional()
};
type Filters={maxSize?:{x:number;y:number;z:number};stock?:Record<string,number>;terrain?:string;style?:string};
export function recommend(query:string,t?:Target,limit=4,language:Language='zh-CN',opts:Filters={}){
 const fits=(size:{x:number;y:number;z:number})=>!opts.maxSize||size.x<=opts.maxSize.x&&size.y<=opts.maxSize.y&&size.z<=opts.maxSize.z;
 const external=(r:{size:string})=>{
   const [x,y,z]=r.size.split('x').map(Number);
   return !opts.style&&fits({x,y,z});
 };
 const text=query.trim().toLowerCase();
 const kind=Object.keys(types).find(k=>types[k].test(text));
 if(!kind)return {choices:[],suggestions:Object.keys(types),next:phrase(language,'suggest')};
 const remote=catalog.filter(external).filter(c=>c.tags.includes(kind)&&!(kind==='house'&&/现代|modern|中式|日式/.test(text))).sort((a,b)=>Number(text.includes(b.name))-Number(text.includes(a.name)));
 const local=[];
 const excluded:string[]=[];
 const styleQuery=opts.style?({modern:'modern',courtyard:'中式',medieval:'中世纪',japanese:'日式',timber:'木制'}[opts.style]??text):text;
 for(const plan of candidates(kind,styleQuery)){
   if(opts.style&&!plan.name.startsWith(opts.style+' '))continue;
   const bp=importBlueprint(plan.args);
   if(!fits(bp.size))continue;
   try{requireBlocks(t,new Set(bp.cells.map(c=>c.block)));}
   catch(e){excluded.push(String(e));continue;}
   const missing=opts.stock?Object.entries(bp.materials).reduce((sum,[id,n])=>sum+Math.max(0,n-(opts.stock?.[id]??0)),0):undefined;
   const site=opts.terrain?(['river','coast'].includes(opts.terrain)&&['bridge','ship'].includes(kind)?'water_candidate':opts.terrain==='flat'?'level_candidate':'survey_required'):undefined;
   local.push({missing,site,name:choiceName(language,kind,plan.name),size:bp.size,blocks:bp.cells.length,source:'MCP',free:true,
    status:t?.server?'palette_checked':'offline_preview',choice:{tool:'import-blueprint',args:plan.args}});
   if(!opts.stock&&local.length>=limit)break;
 }
 if(opts.stock)local.sort((a,b)=>(a.missing??0)-(b.missing??0));
 const imports=atlas.filter(external).filter(r=>r.kind===kind&&!(kind==='house'&&/现代|modern|中式|日式/.test(text)));
 const choices=[...local.slice(0,2),...imports.slice(0,1),...remote.map(r=>({...r,name:language==='zh-CN'?r.name:choiceName(language,kind,r.url.split('/').pop()!.replace('ultimate-player-favorite-','').replaceAll('-',' ')),note:phrase(language,'split')})),...imports.slice(1),...local.slice(2)].slice(0,limit);
 return {kind,target:t?.server??null,choices,excluded:[...new Set(excluded)].slice(0,3),
  next:phrase(language,'choose')};
}
export function registerCatalog(factory:ToolFactory){
 const reply=(v:Record<string,unknown>)=>({...factory.createResponse(JSON.stringify(v)),structuredContent:v});
 factory.registerTool('recommend-blueprints','根据建筑类型推荐免费蓝图；列出尺寸、来源与可选导入参数，等待用户选择。No downloads or world writes.',
 {...filters,query:z.string().trim().min(1).max(100),limit:z.number().int().min(1).max(6).default(4)},async a=>reply(recommend(a.query,factory.target(),a.limit,factory.language,a)),()=>true);
 factory.registerTool('check-version','List Java client families or preflight block states, items and commands against an exact backend release. Read-only. Explicit version is a simulation only.',
 {version:z.string().max(16).optional(),blocks:z.array(z.string().max(256)).max(128).optional(),
 items:z.array(z.string().max(128)).max(128).optional(),commands:z.array(z.string().max(4096)).max(16).optional()},async a=>{
   const route=factory.target(),v:string|undefined=a.version??route?.server;
   const head={families:families(),route,version:v??null,simulation:!!a.version};
   if(!v)return reply({...head,status:'unknown',next:phrase(factory.language,'unknown')});
   const data=registry(v);
   return reply({...head,protocol:data.version.version,blocks:(a.blocks??[]).map((id:string)=>({id,available:hasBlock(v,id)})),
    items:(a.items??[]).map((id:string)=>({id,available:Object.hasOwn(data.itemsByName,id.replace(/^minecraft:/,''))})),
    commands:(a.commands??[]).map((line:string)=>({line,issue:commandIssue(v,line)})),
    note:phrase(factory.language,'preview')});
 },()=>true);
}
