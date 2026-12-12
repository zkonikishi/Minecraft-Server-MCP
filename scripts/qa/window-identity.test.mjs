import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {EventEmitter} from 'node:events'
const require=createRequire(new URL('../../game-runtime/package.json',import.meta.url))
for (const [version, plugin] of [['1.21.1', './lib/plugins/inventory.js'], ['26.4', './lib/pc264/plugins/inventory.js']]) {
  const inject = require(plugin)
  function setup(){
    const client=new EventEmitter(),writes=[]
    client.write=(name,args)=>{if(name==='window_click')writes.push(args.slot)}
    const bot=Object.assign(new EventEmitter(),{_client:client,version,protocolVersion:require('minecraft-data')(version).version.version,registry:require('prismarine-registry')(version),supportFeature:name=>name==='stateIdUsed'})
    inject(bot,{hideErrors:true})
    const window={id:7,type:'chest',slots:Array(64).fill(null),selectedItem:null,acceptClick:()=>[]}
    bot.currentWindow=window
    return {bot,writes,window}
  }
  test(version+' '+'replacement during post-dig delay cannot receive the pending click',async()=>{
    const {bot,writes,window}=setup()
    bot.QUICK_BAR_START=36; bot.lastDigTime=new Date(Date.now()-350)
    const click=bot.clickWindow(36,0,0)
    bot.currentWindow={...window}
    await assert.rejects(click,/Window replaced/);assert.deepEqual(writes,[])
  })
  test(version+' '+'a multi-click move does not send the destination click into a same-ID replacement',async()=>{
    const {bot,writes,window}=setup()
    const moving=bot.moveSlotItem(0,1)
    assert.deepEqual(writes,[0]);bot.currentWindow={...window}
    await assert.rejects(moving,/Window replaced/);assert.deepEqual(writes,[0])
  })

  test(version+' '+'same-window contents changed during dig delay: guard runs before prediction or write',async()=>{
    const {bot,writes,window}=setup()
    bot.QUICK_BAR_START=36; bot.lastDigTime=new Date(Date.now()-350)
    let predicted=false
    window.acceptClick=()=>{predicted=true;return []}
    window.slots[36]={count:2}
    const click=bot.clickWindow(36,0,0,window,()=>{if(window.slots[36].count!==2)throw Error('source changed')})
    window.slots[36].count=1
    await assert.rejects(click,/source changed/);assert.deepEqual(writes,[]);assert.equal(predicted,false)
  })
  test(version+' '+'move checks source observation before the first leg',async()=>{
    const {bot,writes}=setup()
    await assert.rejects(bot.moveSlotItem(0,1,()=>{throw Error('source changed')}),/source changed/)
    assert.deepEqual(writes,[])
  })
}
