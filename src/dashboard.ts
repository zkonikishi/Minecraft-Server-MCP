import {createServer} from 'node:http';
import {preview} from './tools/atlas.js';
import type {Blueprint} from './tools/blueprint-model.js';

export type Snapshot={connected:boolean;language:string;version:string;worker?:string;
  orders:{owner?:string;state:string;matched:number;blocks:number}[];
  designs:Blueprint[];job?:object;dungeon?:object};
const page=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>MCP · 施工台</title><style>
*{box-sizing:border-box}body{max-width:1150px;margin:auto;background:#0f1b21;color:#e6f6ef;font:16px system-ui;padding:24px}
h1{letter-spacing:.02em}header,nav{display:flex;flex-wrap:wrap;align-items:center;gap:12px}
header{justify-content:space-between}small,span{color:#91ddbd}
main{display:grid;grid-template-columns:minmax(0,3fr) minmax(0,2fr);gap:20px}
article{border:1px solid #28434c;background:#172a33;border-radius:12px;padding:18px;margin:15px 0}
select,input,button{max-width:100%;color:inherit;background:#213944;border:1px solid #547584;padding:9px;border-radius:6px}
button{cursor:pointer}img{width:100%;height:370px;object-fit:contain;margin-top:16px;image-rendering:pixelated}
pre{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.6}progress{accent-color:#8de6bc;width:100%}
@media(max-width:720px){main{display:block}body{padding:12px}}</style>
<header><h1>工程台 <small>· MCP</small></h1><span id="status">连接中…</span></header>
<nav>仅本机只读 · Local preview <button id="refresh">刷新</button><label><input type="checkbox" id="poll" checked> 自动刷新</label></nav>
<main><section><article><nav><select id="design" aria-label="蓝图"></select><select id="view" aria-label="视角"><option value="iso">等距</option><option value="top">俯视</option><option value="layer">分层</option></select><input aria-label="层号" id="layer" type="number" value="0" min="0" max="127"></nav>
<img id="drawing" alt="请先在 MCP 导入或设计蓝图"><pre id="materials"></pre></article></section>
<section><article><h3>任务与红石 · Jobs</h3><div id="orders"></div><pre id="job"></pre></article>
<article><h3>副本 · Dungeon</h3><pre id="dungeon"></pre></article></section></main>
<script src="/panel.js"></script></html>`;
const script=`const el=id=>document.getElementById(id);let last='',list=[];
function draw(){
 const d=list.find(v=>v.id===el('design').value);if(!d)return;
 el('layer').max=d.size.y-1;el('layer').disabled=el('view').value!=='layer';
 const n=Math.max(0,Math.min(d.size.y-1,Math.floor(Number(el('layer').value)||0)));
 const path='/preview/'+d.id+'/'+el('view').value+'/'+n;
 if(path!==last){el('drawing').src=path;last=path}
 el('materials').textContent=d.id+'\\n'+Object.entries(d.materials).map(([k,v])=>k+' × '+v).join('\\n')
}
async function refresh(){
 try{
 const response=await fetch('/snapshot');if(!response.ok)throw Error();
 const s=await response.json();el('status').textContent=[s.connected?'在线':'离线',s.version,s.worker,s.language].filter(Boolean).join(' · ');
 const select=el('design'),old=select.value;list=s.designs;
 select.replaceChildren(...list.map(d=>new Option(d.id.slice(0,10)+' · '+d.blocks,d.id)));
 if(list.some(d=>d.id===old))select.value=old;
 if(!list.length){el('drawing').removeAttribute('src');el('materials').textContent='';last=''}
 draw();el('orders').replaceChildren();
 for(const o of s.orders){const p=document.createElement('progress');p.max=o.blocks;p.value=o.matched;el('orders').append((o.owner||'—')+' · '+o.state+' · '+o.matched+'/'+o.blocks,p)}
 el('job').textContent=s.job?JSON.stringify(s.job,null,2):'暂无施工任务';
 el('dungeon').textContent=s.dungeon?JSON.stringify(s.dungeon,null,2):'暂无副本设计';
 }catch{el('status').textContent='面板连接失败 · 数据可能过期'}
}
for(const id of ['design','view','layer'])el(id).onchange=draw;
el('refresh').onclick=refresh;setInterval(()=>{if(el('poll').checked&&!document.hidden)refresh()},5000);refresh();`;

export function dashboard(snapshot:()=>Snapshot){
  return createServer((req,res)=>{
    const addr=req.socket.localPort,host='127.0.0.1:'+addr;
    const send=(code:number,data:string,mime='text/plain')=>{
      res.writeHead(code,{'Content-Type':mime+'; charset=utf-8','Cache-Control':'no-store',
        'X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin',
        'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'"});
      res.end(data);
    };
    if(req.method!=='GET'||req.headers.host!==host||req.headers.origin&&req.headers.origin!=='http://'+host||
       req.headers['sec-fetch-site']&&!['none','same-origin'].includes(String(req.headers['sec-fetch-site'])))return send(403,'Local only');
    if(req.url==='/')return send(200,page,'text/html');
    if(req.url==='/panel.js')return send(200,script,'text/javascript');
    try{
      if(req.url==='/snapshot'){
        const {designs,...status}=snapshot();
        return send(200,JSON.stringify({...status,designs:designs.map(({blueprintId:id,blocks,size,materials})=>({id,blocks,size,materials}))}),'application/json');
      }
      const m=/^\/preview\/([a-f0-9]{64})\/(iso|top|layer)\/(\d{1,3})$/.exec(req.url??'');
      if(m){
        const bp=snapshot().designs.find(d=>d.blueprintId===m[1]);
        if(bp)return send(200,preview(bp,m[2] as 'iso'|'top'|'layer',Number(m[3])).svg,'image/svg+xml');
      }
      return send(404,'Not found');
    }catch{return send(503,'Snapshot unavailable');}
  });
}
