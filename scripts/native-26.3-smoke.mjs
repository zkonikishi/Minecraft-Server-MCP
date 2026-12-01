import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
const port=Number(process.argv[2])
assert.ok(Number.isInteger(port)&&port>0&&port<=65535,'Pass isolated loopback test port')
const client=new Client({name:'native-acceptance',version:'1'})
try {
 await client.connect(new StdioClientTransport({command:process.execPath,args:['dist/main.js','--host','127.0.0.1','--port',String(port),'--version','26.3','--username','McpSmoke263'],stderr:'inherit'}))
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
 assert.equal(page.version, '26.3')
 assert.equal(page.entries.length, 2)
 assert.ok(page.entries.every(entry => entry.name.includes('stone') && Number.isInteger(entry.id)))
 const next = await jsonTool('search-registry', { kind: 'block', query: 'stone', limit: 2, offset: page.nextOffset })
 assert.ok(next.entries[0].name > page.entries[1].name)
 const { navigation } = await jsonTool('get-player-state')
 assert.equal(navigation.hasGoal, false)
 const stopped = await client.callTool({ name: 'stop-pathfinding', arguments: {} })
 assert.ok(!stopped.isError)
 assert.match(stopped.content[0].text, /No active pathfinding goal/)
 console.log('26.3 registry pagination, navigation state and idle stop verified')
}finally{await client.close()}
