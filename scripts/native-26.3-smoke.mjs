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
}finally{await client.close()}
