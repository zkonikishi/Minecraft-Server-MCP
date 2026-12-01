import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
const req=createRequire(import.meta.url), root=path.dirname(req.resolve('minecraft-data/package.json'))
if(req('minecraft-data/package.json').version!=='3.116.0') throw Error('Unreviewed data package')
const data=path.join(root,'minecraft-data/data'), read=f=>JSON.parse(fs.readFileSync(f)), write=(f,v)=>fs.writeFileSync(f,JSON.stringify(v,null,2)+'\n')
const overlay=read(new URL('../vendor/minecraft-data/overlay-26.3.json',import.meta.url)), src=new URL('../vendor/minecraft-data/pc/26.3/',import.meta.url), dest=path.join(data,'pc/26.3')
fs.mkdirSync(dest,{recursive:true})
for(const name of fs.readdirSync(src)){
 const bytes=fs.readFileSync(new URL(name,src)), f=path.join(dest,name)
 if(fs.existsSync(f)&&!fs.readFileSync(f).equals(bytes))throw Error('Conflicting 26.3 data: '+name)
 fs.writeFileSync(f,bytes)
}
const f=path.join(data,'dataPaths.json'),paths=read(f);paths.pc['26.3']=overlay.paths;write(f,paths)
for(const [name,merge] of Object.entries({
 features: xs=>[...xs.filter(x=>!overlay.features.some(y=>y.name===x.name)),...overlay.features],
 protocolVersions: xs=>[...overlay.versions,...xs.filter(x=>x.minecraftVersion!=='26.3')],
 versions: xs=>[...xs.filter(x=>x!=='26.3'),'26.3']
})){
 const f=path.join(data,'pc/common',name+'.json');write(f,merge(read(f)))
}
await import(pathToFileURL(path.join(root,'bin/generate_data.js')))
if(req('minecraft-data')('26.3')?.version.version!==777)throw Error('Failed 26.3 registration')

