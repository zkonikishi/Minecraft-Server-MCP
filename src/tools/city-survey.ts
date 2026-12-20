import {deepClient} from '../version-family.js';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { z } from 'zod';
import type { Bot } from '#game-runtime';
import { cityRef,citySchema,planCity } from './city.js';
import { terrainSchema } from './city-terrain.js';
import { runtimePosition } from './coordinate-utils.js';
import { siteSchema } from './blueprint-tools.js';
import { solidGround } from './foundation.js';

const origin=siteSchema.pick({x:true,y:true,z:true});
export const projectSchema=cityRef.extend({origin});
export type CityProject=z.infer<typeof projectSchema>;
export const surveySchema=citySchema.omit({terrain:true}).extend({
  origin,
  relief:z.number().int().min(0).max(32).default(8).describe('Highest first-open layer above origin.y to consider'),
  ...terrainSchema.pick({material:true,maxFill:true,rivers:true,protect:true}).shape
});
export const clear=new Set(['air','cave_air','void_air']);
export function requirePlayer(bot:Bot){
  if(!deepClient(bot)||bot.game.dimension!=='overworld'||bot.game.gameMode!=='survival')
    throw Error('Requires a 26.4 overworld survival player');
}
export function riverAt(rivers:z.infer<typeof terrainSchema>['rivers'],x:number,z:number){
  return rivers.some(r=>{
    const p=r.axis==='z'?x:z;
    return p>=r.start&&p<r.start+r.width;
  });
}

export async function surveyCity(getBot:()=>Bot,input:unknown){
  const {origin,relief,rivers,protect,maxFill,material,...city}=surveySchema.parse(input);
  const {columns,rows}=city,width=18*columns+3,depth=18*rows+3;
  const bot=getBot();
  requirePlayer(bot);
  if(origin.x+width>29999981||origin.z+depth>29999981||origin.y< -63||origin.y+relief>319)
    throw Error('Survey outside world bounds');
  const heights:number[][]=[];
  let waterColumns=0;
  for(let dz=0;dz<depth;dz++){
    if(dz&&dz%4===0){
      await yieldTurn();
      if(getBot()!==bot)throw Error('Connection changed during survey');
      requirePlayer(bot);
    }
    const line:number[]=[];
    for(let dx=0;dx<width;dx++){
      const x=origin.x+dx,z=origin.z+dz;
      const river=riverAt(rivers,dx,dz);
      for(let h=relief;h>=-1;h--){
        const point={x,y:origin.y+h,z};
        const b=bot.blockAt(runtimePosition(point),false);
        if(!b)throw Error('Unloaded column at '+[x,point.y,z]);
        if(clear.has(b.name))continue;
        if(h===relief)throw Error('Occupied survey ceiling at '+[x,point.y,z]+'; check origin and relief');
        if(river){
          if(b.name!=='water'||String(Reflect.get(b.getProperties(),'level'))!=='0')
            throw Error('Expected source water at '+[x,point.y,z]);
          waterColumns++;
        }else if(!solidGround(b))throw Error('Unsupported surface '+b.name+' at '+[x,point.y,z]);
        line.push(h+1);
        break;
      }
      if(line.length!==dx+1)throw Error('No ground in survey range at X,Z '+[x,z]);
    }
    heights.push(line);
  }
  const plan=planCity({...city,terrain:{heights,rivers,protect,maxFill,material}});
  return {plan,origin,sampled:width*depth,waterColumns};
}
