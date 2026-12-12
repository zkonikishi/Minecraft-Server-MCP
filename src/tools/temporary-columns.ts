import type { Bot } from '#game-runtime';
import type { Blueprint } from './blueprint-model.js';
import type { Point } from './structure-reader.js';
import { runtimePosition } from './coordinate-utils.js';
import { awaitBalance } from './confirmed-window.js';

const key=(p:Point)=>[p.x,p.y,p.z].join(',');
const empty=(name?:string)=>name==='air'||name==='void_air'||name==='cave_air';
const at=(bot:Bot,p:Point)=>bot.blockAt(runtimePosition(p),false);
export function supports(bot:Bot,bp:Blueprint,origin:Point,targets:{point:Point}[]){
  const reserved=new Set(bp.cells.map(c=>key({x:origin.x+c.x,y:origin.y+c.y,z:origin.z+c.z})));
  const extra=new Map<string,Point>();
  for(const {point} of targets){
    for(let y=point.y-1;y>=origin.y;y--){
      const p={x:point.x,y,z:point.z};
      if(reserved.has(key(p))||!empty(at(bot,p)?.name))break;
      if(point.y-y>3)throw Error('Temporary support limited to three high');
      extra.set(key(p),p);
    }
  }
  if(extra.size>12)throw Error('At most twelve temporary blocks per run');
  return [...extra.values()].sort((a,b)=>a.y-b.y);
}

export class TemporaryColumns {
  readonly pending=new Map<string,{point:Point;stateId:number}>();
  private invalid=new Set<string>();
  private listener=(before:{position:Point;stateId:number}|null,after:{position:Point;stateId:number}|null)=>{
    const p=before?.position??after?.position;
    if(!p)return;
    const id=key(p),known=this.pending.get(id);
    // Neighbour updates may re-announce identical dirt. An unload, new state,
    // or remove-and-replace sequence permanently disqualifies this support.
    if(known&&(before?.stateId!==known.stateId||after?.stateId!==known.stateId))this.invalid.add(id);
  };
  constructor(private bot:Bot){
    bot.on('blockUpdate',this.listener);
  }
  close(){this.bot.off('blockUpdate',this.listener);}
  remember(p:Point){
    const block=at(this.bot,p);
    if(!block||block.name!=='dirt')throw Error('scaffold_unverified');
    this.pending.set(key(p),{point:p,stateId:block.stateId});
  }
  verify(){
    for(const [id,{point,stateId}] of this.pending){
      const block=at(this.bot,point);
      if(this.invalid.has(id)||!block||block.name!=='dirt'||block.stateId!==stateId)throw Error('scaffold_changed');
    }
  }
  async remove(check:()=>void,record:{removing?:Point;removed:Point[]}){
    const bot=this.bot;
    for(const [id,{point:p}] of [...this.pending].reverse()){
      check();this.verify();
      const block=at(bot,p);
      if(!block||!bot.canDigBlock(block)||!bot.canSeeBlock(block)||bot.entity.position.distanceTo(runtimePosition(p).offset(.5,.5,.5))>4)
        throw Error('inspect_scaffold_manually');
      for(const entity of [bot.entity,...Object.values(bot.entities)]){
        const q=entity.position;
        if((entity===bot.entity||entity.type==='player'||entity.type==='mob')&&q.y>=p.y&&q.y<p.y+4&&
           Math.abs(q.x-p.x-.5)<1&&Math.abs(q.z-p.z-.5)<1)throw Error('entity_near_scaffold');
      }
      record.removing=p;
      await bot.dig(block);
      if(!await awaitBalance(()=>empty(at(bot,p)?.name)))throw Error('scaffold_removal_unconfirmed');
      this.pending.delete(id);
      record.removed.push(p);
      delete record.removing;
    }
  }
}
