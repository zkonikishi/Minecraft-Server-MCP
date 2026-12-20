// Only exact, matching registry/wire pairs share the Deep Freeze toolset.
export function deepFreeze(v?:string){return v==='26.4'||v==='26.4.1';}
export function deepClient(bot:{version?:string;protocolVersion?:number|string}){
  const p=Number(bot.protocolVersion);
  return (bot.version==='26.4'&&p===778)||(bot.version==='26.4.1'&&p===779);
}
