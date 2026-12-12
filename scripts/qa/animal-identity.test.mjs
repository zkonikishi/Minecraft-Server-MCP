import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {EventEmitter} from 'node:events'
const require=createRequire(new URL('../../game-runtime/package.json',import.meta.url))
for (const [version, plugin] of [['1.21.1', './lib/plugins/inventory.js'], ['26.4', './lib/pc264/plugins/inventory.js']]) {
  const inject = require(plugin)
  for (const fn of ['activateEntity','activateEntityAt']){
    test(version+' '+fn+' does not send if a same-ID cow replaced the selected object during aim',async()=>{
      const bot=new EventEmitter(),c=new EventEmitter(),pos=new (require('runtime-vec3').Vec3)(1, 2, 3),original={id:8,height:1.4,position:pos,isValid:true}
      let sent=0
      Object.assign(bot,{version,protocolVersion:require('minecraft-data')(version).version.version,registry:require('prismarine-registry')(version),_client:c,entities:{8:original},
        lookAt:async()=>{bot.entities[8]={...original}},supportFeature:()=>false})
      c.write=()=>sent++
      inject(bot,{hideErrors:true})
      await assert.rejects(bot[fn](original,pos),/Entity changed while aiming/)
      assert.equal(sent,0)
    })
  }
}
