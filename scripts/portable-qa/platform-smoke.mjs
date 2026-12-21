import { execFileSync } from 'node:child_process'
// Exercise isolated stdio processes with the bundled runtime, not a user account.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, mkdtempSync, mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { candidateClient } from './candidate.mjs'
import { runHeadless } from '../qa/headless-stdio.mjs'

assert.ok(['x64','arm64'].includes(process.arch))
const work = mkdtempSync(join(tmpdir(),'platform smoke '))
const portable = candidateClient(process.argv[2], work)
const bundle = process.argv[2]
const osLabel = {win32:'Windows', linux:'Linux', darwin:'macOS'}[process.platform]
const guide = readFileSync(join(bundle, 'README.md'), 'utf8')
assert.equal(guide.split(/\r?\n/)[0], '# Minecraft Server MCP · ' + osLabel + ' ' + process.arch)
const docs = join(bundle, 'docs')
for (const name of readdirSync(docs).filter(f => f.endsWith('.md'))) {
  const page = readFileSync(join(docs, name), 'utf8')
  for (const [, link] of page.matchAll(/\]\((?!https?:|#)([^) #]+)/g)) {
    assert.ok(existsSync(join(docs, link)), name + ': missing ' + link)
  }
}
for (const path of ['package-lock.json','game-runtime/lib/pc264/LICENSE']) {
  assert.deepEqual(readFileSync(join(bundle, path)), readFileSync(new URL('../../' + path, import.meta.url)))
}
if (process.platform !== 'win32') {
  const report = await runHeadless(undefined, undefined, portable)
  assert.equal(report.status,'compatible')
  assert.ok(report.guardClosed && report.childrenExited)
}
const samples = join(process.argv[2],'examples','blueprints')
const board = join(work,'board')
mkdirSync(board)
const exported = JSON.parse(execFileSync(portable.command, [join(process.argv[2],'app','tools','blueprint-pack.mjs'),join(samples,'sample.json'),join(work,'output'), '90'], { encoding:'utf8',env:portable.env }))
assert.equal(exported.blocks,3)
const root = join(work, 'instances')
mkdirSync(join(root, 'alpha'), {recursive:true})
writeFileSync(join(root,'alpha','templates.json'), JSON.stringify([{name:'home',steps:[{kind:'position'}]}]))
const guard = createServer(socket => socket.destroy())
guard.listen(0,'127.0.0.1')
await once(guard,'listening')
const clients = []
async function start (id, extra = [], version = '26.3') {
  const client = new Client({name:'platform-smoke',version:'1'})
  clients.push(client)
  await client.connect(new StdioClientTransport({
    command:portable.command, cwd:portable.cwd, env:{...portable.env,MCP_ENGINEERING_ROOT:board,MCP_BLUEPRINT_DIR:samples,MCP_ENABLE_REPLY_WINDOW:'1'},
    args:[portable.entry,'--host','127.0.0.1','--port',String(guard.address().port),'--version',version,
      '--auth','offline','--username',id,'--instance-id',id,'--instance-root',root,...extra]
  }))
  return async (name,args={}) => {
    const r = await client.callTool({name,arguments:args},undefined,{timeout:10000})
    assert.ok(!r.isError, name + ' failed: '+(r.isError?r.content[0].text:''))
    return r.structuredContent
  }
}
try {
  const pack = join(process.argv[2],'mcp_projects')
  assert.equal(JSON.parse(readFileSync(join(pack,'pack.mcmeta'),'utf8')).pack.min_format[0],129)
  const functions = join(pack,'data','mcp_projects','function')
  assert.equal(readdirSync(functions).length,71)
  const a = await start('alpha', ['--language','ja-JP','--locale','en_us'], '26.4.1')
  assert.ok(existsSync(join(process.argv[2],'docs','fabrication.md')))
  const check = await a('check-version',{version:'1.21',blocks:['stone','packed_ice_bricks'],commands:['waypoint list']})
  assert.deepEqual(check.blocks.map(b => b.available),[true,false])
  assert.ok(check.commands[0].issue)
  assert.equal((await a('check-version',{version:'26.4.1'})).protocol,779)
  const commands = ['/tp @s 10 64 10', '/teleport 10 64 10', '/tell Steve hello', '/w Steve hello']
  const modern = await a('check-version', {version:'26.1.2', commands})
  assert.equal(modern.protocol, 775)
  assert.ok(Object.values(modern.families).flat().includes('26.1.2'))
  assert.deepEqual(modern.commands.map(c => c.issue), [null, null, null, null])
  const legacy = await a('check-version', {version:'1.12.2', commands:['give @p stone 1','setblock ~ ~ ~ stone','give @p packed_ice_bricks']})
  assert.deepEqual(legacy.commands.slice(0,2).map(c => c.issue), [null, null])
  assert.ok(legacy.commands[2].issue)
  const selection = await a('recommend-blueprints',{query:'城堡'})
  assert.ok(selection.choices.some(c => c.source === 'SchemCraft'))
  assert.match(selection.next,/設計図/)
  const languages=(await a('get-capabilities')).localization
  assert.equal(languages.language,'ja-JP')
  assert.equal(languages.playerLocale,'en_us')
  const local = selection.choices[0].choice
  assert.ok((await a(local.tool,local.args)).blueprintId)
  const studio = await a('design-studio',{style:'modern',room:'library'})
  assert.equal(studio.blocks,48)
  const tileSummary = await a('summarize-blueprint',{blueprintId:studio.blueprintId})
  assert.equal(tileSummary.tiles[0].blocks,studio.blocks)
  const rig = await a('design-redstone',{device:'or'})
  assert.deepEqual(rig.vectors.map(v=>v.expected),[false,true,true,true])
  const preflight = await a('check-dungeon',{plan:{id:'crypt'},plugins:['MythicDungeons','MythicMobs']})
  assert.equal(preflight.matched,true)
  const target = join(work,'roundtrip.schem')
  const cmd = [join(process.argv[2],'app','tools','blueprint-pack.mjs'),'--schem',join(samples,'home.json'),target,'90','x']
  const result = JSON.parse(execFileSync(portable.command,cmd,{encoding:'utf8',env:portable.env}))
  assert.throws(()=>execFileSync(portable.command,cmd,{stdio:'pipe',env:portable.env}),/EEXIST/)
  const original = await a('import-blueprint',{file:'home.json',rotate:90,mirror:'x'})
  assert.equal(result.blueprintId, original.blueprintId)
  const reopened = JSON.parse(execFileSync(portable.command,[cmd[0],target,join(work,'readback')],{encoding:'utf8',env:portable.env}))
  assert.equal(reopened.blueprintId, original.blueprintId)
  const response = await clients[0].callTool({name:'export-blueprint',arguments:{blueprintId:original.blueprintId}})
  assert.equal(response.structuredContent.blueprintId,original.blueprintId)
  assert.equal(response.content[1].type,'resource')
  assert.deepEqual(Buffer.from(response.content[1].resource.blob,'base64'),readFileSync(target))
  const expedition = await a('plan-dungeon',{id:'crypt',rewards:[{kind:'relic'}]})
  assert.equal(expedition.reward.table,'MCP_crypt_Clear')
  const out = join(work,'dungeon')
  const bundle = JSON.parse(execFileSync(portable.command,[join(process.argv[2],'app','tools','dungeon-pack.mjs'),join(samples,'dungeon.json'),out],{encoding:'utf8',env:portable.env}))
  assert.equal(bundle.waves,4)
  assert.ok(existsSync(join(out,'sunken_halls.schem')))
  assert.ok(existsSync(join(out,'MythicMobs','packs','MCP_sunken_halls','droptables','MCP_sunken_halls.yml')))
  const autoDir = join(work,'auto')
  execFileSync(portable.command,[join(process.argv[2],'app','tools','dungeon-pack.mjs'),join(samples,'automatic.json'),autoDir],{env:portable.env})
  const encounterPlan = JSON.parse(readFileSync(join(autoDir,'auto_halls.bridge.json'),'utf8'))
  assert.deepEqual(encounterPlan.waves.map(w=>w.amount),[3,2,3,1])
  assert.equal(encounterPlan.rewards[0].item,'MCP_auto_halls_Shard')
  assert.equal((await a('plan-dungeon',{id:'test',automatic:true})).automation.skill,'MCP_test_Complete')
  assert.equal(expedition.bindings.length,3)
  assert.equal(expedition.finish.action,'Finish Dungeon')
  const slope = await a('interpret-project',{text:'坡地建造2层现代住宅：客厅、卧室@100,64,200'})
  assert.equal(slope.next.tool,'fit-blueprint-terrain')
  assert.deepEqual(slope.next.site,{x:100,y:64,z:200})
  const offline = await a('diagnose-circuit',{inputs:2,outputs:[{label:'X',formula:'A XOR B'}],
    observations:['00','01','10','11'].map(bits=>({bits,observed:bits[0]===bits[1]?'0':'1'}))})
  assert.equal(offline.state,'matched')
  assert.equal(offline.coverage.measured,4)
  for (const preset of ['logic','lock','marquee','cottage','manor','interior']) {
    const plan = await a('plan-project',{preset,x:100,y:64,z:100})
    const file = readFileSync(join(functions,plan.id+'.mcfunction'),'utf8')
    assert.equal(file.split('\n').filter(l=>l.startsWith('setblock ')).length,plan.blocks)
    assert.equal(plan.operatorCommand,'/execute positioned 100 64 100 run function mcp_projects:'+plan.id)
  }
  const suite = await a('plan-project',{preset:'suite',use:'home',x:100,y:64,z:100})
  assert.equal(suite.modules.length,3)
  for(const item of suite.modules)assert.ok(existsSync(join(functions,item.command.split(':')[1]+'.mcfunction')))
  const b = await start('beta',['--language','zh-CN'])
  assert.match((await b('recommend-blueprints',{query:'桥'})).next,/请选择蓝图/)
  // Same pack, different target. Only the matching client gets executable commands.
  for (const preset of ['logic','lock','marquee','cottage','manor','interior','suite']) {
    const preview = await b('plan-project',{preset,x:100,y:64,z:100})
    assert.equal(preview.operatorCommand,undefined)
    assert.ok(preview.modules?.every(m => m.command === undefined) ?? true)
    assert.match(preview.instructions,/Offline preview only/)
  }
  const { blueprintId } = await a('import-blueprint',{file:'sample.json',rotate:90})
  assert.equal(blueprintId,exported.blueprintId)
  const lodge=await a('import-blueprint',{house:{floors:['bedroom','workshop']}})
  const room=await a('analyze-room',{blueprintId:lodge.blueprintId,floorY:5})
  assert.equal(room.detected,'workshop')
  const decor=await a('interpret-project',{text:'装修：现代卧室',blueprintId:lodge.blueprintId})
  assert.equal(decor.tool,'plan-interior')
  const furnished=await a(decor.tool,decor.args)
  assert.notEqual(furnished.blueprintId,lodge.blueprintId)
  assert.equal(furnished.extra.sea_lantern,1)
  assert.equal((await a('read-blueprint',{blueprintId:lodge.blueprintId})).total,lodge.blocks)
  assert.equal((await a('read-blueprint',{blueprintId:furnished.blueprintId})).total,lodge.blocks+furnished.additions.length)
  const partitions=await a('scan-rooms',{blueprintId:lodge.blueprintId})
  assert.deepEqual(partitions.rooms.map(r=>r.detected),['bedroom','workshop'])
  const batchIntent=await a('interpret-project',{text:'批量装修：现代',blueprintId:lodge.blueprintId})
  assert.equal(batchIntent.tool,'plan-interiors')
  const decorated=await a(batchIntent.tool,batchIntent.args)
  assert.equal(decorated.planned.length,2)
  assert.equal(decorated.extra.sea_lantern,2)
  const landscaped=await a('plan-courtyard',{blueprintId:decorated.blueprintId,style:'modern'})
  assert.deepEqual(landscaped.sourceOffset,{x:0,y:0,z:13})
  assert.equal(landscaped.blocks,decorated.blocks+landscaped.added)
  const repairIntent = await a('interpret-project',{text:'修复@10,64,20',blueprintId})
  assert.deepEqual(repairIntent,{tool:'plan-blueprint-repair',args:{blueprintId,x:10,y:64,z:20}})
  const { orderId } = await a('queue-blueprint',{blueprintId,title:'Smoke',x:0,y:64,z:0})
  await a('manage-work-order',{orderId,action:'claim'})
  assert.equal((await b('list-work-orders')).orders[0].owner,'alpha')
  await a('manage-work-order',{orderId,action:'release'})
  await b('manage-work-order',{orderId,action:'claim'})
  assert.equal((await a('list-work-orders')).orders[0].owner,'beta')
  assert.equal((await b('read-blueprint',{blueprintId})).total,3)
  const bridge=await a('import-blueprint',{file:'Moonwalk.json'})
  assert.equal(bridge.blocks,485)
  assert.deepEqual(bridge.size,{x:25,y:6,z:7})
  const arcade=await a('import-blueprint',{file:'arcade.json'})
  await a('save-design',{blueprintId:arcade.blueprintId,name:'长廊'})
  const intent=await b('interpret-project',{text:'建造长廊@0,64,40'})
  assert.equal(intent.args.blueprintId,arcade.blueprintId)
  for(const tool of ['survey-city-terrain','review-city-work','queue-city-work','review-city-supply','review-city-refill','apply-city-refill','review-city-delivery','review-city-resupply','reserve-city-delivery','execute-city-delivery','reconcile-city-delivery','review-work-takeover','apply-work-takeover']){
    const caps=await a('get-capabilities',{tool})
    assert.equal(caps.disabled[0].name,tool)
  }
  for(const tool of ['read-city-project','city-work-status','plan-city-supply','list-city-deliveries','release-city-delivery','city-dispatch-status','review-city-dispatch','apply-city-dispatch']){
    const caps=await a('get-capabilities',{tool})
    assert.deepEqual(caps.enabled,[tool])
  }
  assert.deepEqual((await a('list-city-deliveries',{})).deliveries,[])
  const cityIntent=await a('interpret-project',{text:'规划3×3现代城市'})
  assert.equal(cityIntent.tool,'plan-city')
  const plan=await a(cityIntent.tool,cityIntent.args)
  const cityRef={city:plan.city,cityId:plan.cityId}
  assert.equal(plan.sectors.length,4)
  const supply=await a('plan-city-supply',{...cityRef,workers:[{id:'alpha'},{id:'beta'}],
    warehouses:[{id:'central',stock:[{item:'gray_concrete',count:3}]}]})
  assert.equal(supply.assignments.length,4)
  assert.equal(supply.assignments[0].worker,'alpha')
  assert.equal(supply.assignments[1].worker,'beta')
  assert.equal(supply.assignments.flatMap(s=>s.pickups).reduce((n,p)=>n+p.count,0),3)
  assert.equal(supply.missing.gray_concrete,supply.required.gray_concrete-3)
  const tile=await a('get-city-sector',{...cityRef,sector:3})
  assert.deepEqual(tile.offset,{x:36,y:0,z:36})
  assert.equal((await a('read-blueprint',{blueprintId:tile.blueprintId})).total,tile.blocks)
  const route=await a('route-city',{...cityRef,from:{column:0,row:0},to:{column:2,row:2}})
  assert.equal(route.distance,76)
  const serverInfo=clients[0].getServerVersion()
  assert.equal(serverInfo.version, portable.version)
  assert.equal(serverInfo.title,'Minecraft Server MCP')
  assert.equal(serverInfo.websiteUrl,portable.homepage)
  assert.ok(clients[0].getInstructions().includes('AGPL-3.0-only · Source: '+portable.homepage))
  assert.match(serverInfo.description,/all Java Edition versions/)
  assert.match(clients[0].getInstructions(),/plan-engineering/)
  const engineering=await a('plan-engineering',{text:'建造两层现代住宅：客厅、卧室；再建造3输入与门；同时建造2路自动熔炉'})
  assert.equal(engineering.tasks.length,3)
  assert.equal(engineering.tasks[1].after,0)
  assert.equal(engineering.reviewId,undefined)
  const collection=await clients[0].callTool({name:'export-city',arguments:cityRef})
  assert.equal(collection.content.length,6)
  const manifest=JSON.parse(Buffer.from(collection.content[1].resource.blob,'base64').toString())
  assert.equal(manifest.sectors[3].blueprintId,tile.blueprintId)
  assert.equal(collection.content[5].resource.mimeType,'application/octet-stream')
  const valleyIntent=await a('interpret-project',{text:'规划3×3中式河谷城市'})
  const valleyPlan=await a(valleyIntent.tool,valleyIntent.args)
  assert.equal(valleyPlan.terrainReport.bridges.length,4)
  assert.equal(valleyPlan.terrainReport.skipped.length,3)
  const valleyRef={city:valleyPlan.city,cityId:valleyPlan.cityId}
  const bridgeTile=await a('get-city-sector',{...valleyRef,sector:1})
  assert.equal(bridgeTile.materials.spruce_planks,15)
  const hillRoute=await a('route-city',{...valleyRef,from:{column:0,row:0},to:{column:2,row:2}})
  assert.equal(hillRoute.waypoints.length,hillRoute.distance+1)
  const town=await a('import-blueprint',{file:'district.json'})
  const zones=await a('split-work-order',{title:'District',blueprintId:town.blueprintId,x:100,y:64,z:100,axis:'x',zones:2})
  const [alpha,beta]=await Promise.all([a('claim-next-order'),b('claim-next-order')].map(p=>p.catch(error=>{if(!error.message.includes('Work board locked'))throw error;return null})))
  const left=alpha?.order??(await a('claim-next-order')).order
  const right=beta?.order??(await b('claim-next-order')).order
  assert.ok(left&&right&&left.orderId!==right.orderId)
  assert.equal(left.blocks+right.blocks,town.blocks)
  assert.equal(zones.orders.length,2)
  assert.equal((await b('read-blueprint',{blueprintId:left.blueprintId})).total,left.blocks)
  assert.equal((await a('get-connection-status')).instanceId,'alpha')
  assert.equal((await b('get-connection-status')).instanceId,'beta')
  assert.equal((await a('list-task-templates')).templates[0].name,'home')
  assert.equal((await b('list-task-templates')).templates.length,0)
  await b('save-task-template',{name:'home',steps:[{kind:'wait',ms:120},{kind:'position'}]})
  assert.equal((await a('preview-task-template',{name:'home'})).steps.length,1)
  assert.equal((await b('preview-task-template',{name:'home'})).steps.length,2)
  await b('delete-task-template',{name:'home'})
  assert.equal((await a('list-task-templates')).templates.length,1)
  const read = await start('observer', ['--access-policy','restricted'])
  const caps = await read('get-capabilities')
  assert.equal(caps.accessPolicy, 'restricted')
  const observer = clients.at(-1)
  const names = (await observer.listTools()).tools.map(tool => tool.name).sort()
  assert.deepEqual(names, caps.enabled)
  assert.ok(names.includes('list-inventory'))
  for (const name of ['send-chat','dig-block','save-task-template','queue-engineering-plan','execute-fabrication','test-redstone','design-studio']) {
    assert.ok(!names.includes(name), name + ' must not be exposed in restricted mode')
  }
  const disconnected = await observer.callTool({name:'get-position',arguments:{}})
  assert.equal(disconnected.isError, true)
  assert.equal(disconnected.structuredContent.code, 'not_connected')
} finally {
  await Promise.all(clients.map(client=>client.close()))
  guard.close()
}
for (const id of ['alpha','beta','observer']) assert.ok(!existsSync(join(root,id,'running.lock')))
console.log(JSON.stringify({version:portable.version,platform:process.platform,arch:process.arch,isolatedProcesses:3,restricted:'passed',templates:'passed',projects:71}))
