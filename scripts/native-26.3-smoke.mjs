import { checkCapabilities } from './check-capabilities.mjs'
import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
const version = process.argv[3] ?? '26.3'
assert.ok(['26.3', '26.4'].includes(version))
const username = version === '26.4' ? 'McpSmoke264' : 'McpSmoke263'
const port=Number(process.argv[2])
assert.ok(Number.isInteger(port)&&port>0&&port<=65535,'Pass isolated loopback test port')
const client=new Client({name:'native-acceptance',version:'1'})
try {
 await client.connect(new StdioClientTransport({command:process.execPath,args:['dist/main.js','--host','127.0.0.1','--port',String(port),'--version',version,'--username',username],stderr:'inherit'}))
 const {tools}=await client.listTools(); console.log('Tool count:',tools.length)
 for(const name of ['get-position','list-inventory','detect-gamemode']){
  let result;for(let i=0;i<15;i++){
   result=await client.callTool({name,arguments:{}})
   if(!result.isError && (name!=='get-position'||/Current position: \(-?\d+, -?\d+, -?\d+\)/.test(result.content[0]?.text)))break
   await new Promise(r=>setTimeout(r,1000))
  }
  assert.equal(Boolean(result.isError),false,JSON.stringify(result))
  if(name==='get-position')assert.match(result.content[0].text,/Current position: \(-?\d+, -?\d+, -?\d+\)/)
  console.log(name,JSON.stringify(result.content))
 }
 const jsonTool = async (name, args = {}) => {
   const result = await client.callTool({ name, arguments: args })
   assert.ok(!result.isError, JSON.stringify(result))
   return JSON.parse(result.content[0].text)
 }
 const page = await jsonTool('search-registry', { kind: 'block', query: 'minecraft:stone', limit: 2 })
 assert.equal(page.version, version)
 assert.equal(page.entries.length, 2)
 assert.ok(page.entries.every(entry => entry.name.includes('stone') && Number.isInteger(entry.id)))
 const next = await jsonTool('search-registry', { kind: 'block', query: 'stone', limit: 2, offset: page.nextOffset })
 assert.ok(next.entries[0].name > page.entries[1].name)
 assert.ok(tools.some(t => t.name === 'measure-position'))
 assert.ok(!tools.some(t => t.name.startsWith('oo-')))
 const { navigation, position } = await jsonTool('get-player-state')
 const target = { x: position.x + 3, y: position.y + 4, z: position.z }
 const measured = await client.callTool({ name: 'measure-position', arguments: target })
 assert.ok(!measured.isError, JSON.stringify(measured))
 const value = measured.structuredContent
 assert.deepEqual(value, JSON.parse(measured.content[0].text))
 const { delta, distance, horizontalDistance, turnDegrees } = value
 assert.ok(Math.abs(delta.x - 3) < 1e-6 && Math.abs(delta.z) < 1e-6)
 assert.ok(Math.abs(horizontalDistance - 3) < 1e-6)
 // The player may be falling between samples just after spawn.
 assert.ok(Math.abs(distance - Math.hypot(3, delta.y)) < 1e-6)
 assert.ok(Number.isFinite(turnDegrees) && Math.abs(turnDegrees) <= 180)
 const after = await jsonTool('get-player-state')
 assert.equal(after.navigation.hasGoal, false)
 console.log('measure-position', JSON.stringify(value))
 assert.equal(navigation.hasGoal, false)
 const stopped = await client.callTool({ name: 'stop-pathfinding', arguments: {} })
 assert.ok(!stopped.isError)
 assert.match(stopped.content[0].text, /No active pathfinding goal/)
 console.log('capabilities verified', JSON.stringify(await checkCapabilities(client, after)))
 const info = after.connection
 assert.equal(info.mode, 'native')
 assert.equal(info.clientVersion, version)
 if (version === '26.4') {
   const ice = await jsonTool('search-registry', { kind: 'block', query: 'packed_ice_bricks' })
   assert.ok(ice.entries.some(entry => entry.name === 'packed_ice_bricks' && entry.id === 615))
   const view = await client.callTool({ name: 'get-bot-view', arguments: { width: 160, distance: 8 } })
   assert.ok(!view.isError && view.content.some(c => c.type === 'image' && c.data.length > 100))
 }
 if (process.argv[4] === '--fixture') {
   assert.equal(version, '26.4')
   const checkText = async (name, args, pattern) => {
     let text
     for (let attempt = 0; attempt < 15; attempt++) {
       const result = await client.callTool({ name, arguments: args })
       assert.ok(!result.isError, JSON.stringify(result))
       text = result.content[0].text
       if (pattern.test(text)) break
       await new Promise(resolve => setTimeout(resolve, 500))
     }
     assert.match(text, pattern)
     console.log(name, text.slice(0, 180))
   }
   await checkText('find-blocks', { blockType: 'packed_ice_bricks', maxDistance: 8 }, /Found packed_ice_bricks/)
   await checkText('list-inventory', {}, /packed[ _]ice[ _]bricks/i)
   await checkText('list-nearby-entities', { type: 'frostbite', maxDistance: 8 }, /frostbite/i)
   const start = (await jsonTool('get-player-state')).position
   const goal = { x: Math.floor(start.x) - 4, y: Math.floor(start.y), z: Math.floor(start.z) }
   const move = await client.callTool({ name: 'move-to-position', arguments: { ...goal, range: 1, timeoutMs: 12000 } })
   assert.ok(!move.isError, JSON.stringify(move))
   await new Promise(resolve => setTimeout(resolve, 600))
   const end = (await jsonTool('get-player-state')).position
   assert.ok(start.x - end.x >= 2 && Math.abs(end.x - goal.x) < 2, JSON.stringify({ start, end, goal }))
   console.log('26.4 world, inventory, entity and movement verified', JSON.stringify({ start, end }))
 }
 console.log(version, 'registry pagination, navigation state and idle stop verified')
}finally{await client.close()}
