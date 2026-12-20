import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import minecraftData from 'minecraft-data'
import { sampleSession } from './qa/soak.mjs'
import { checkCapabilities } from './check-capabilities.mjs'

export async function runSurvival ({ backendVersion = '26.4', machines, blueprints, packId, server, username, version, port, mode, write, portable, soakMs = 0, progress }) {
  const client = new Client({ name: 'survival-fixture', version: '1' })
  const transport = new StdioClientTransport({
    command: portable?.command ?? process.execPath,
    cwd: portable?.cwd ?? fileURLToPath(new URL('../', import.meta.url)),
    env: blueprints ? { ...portable?.env, MCP_BLUEPRINT_DIR: blueprints, MCP_ENGINEERING_ROOT: blueprints } : portable?.env, stderr: 'pipe',
    args: [portable?.entry ?? 'dist/main.js', '--host', '127.0.0.1', '--port', String(port), '--username', username, '--auth', 'offline',
      '--version', version, '--connection-mode', mode, ...(mode === 'native' && blueprints ? ['--instance-id','builder','--instance-root',blueprints] : []), ...(mode === 'native' ? [] : ['--backend-version', backendVersion])]
  })
  let stderr = '', trace = ''
  transport.stderr.on('data', data => { stderr += data })
  const session = () => {
    assert.doesNotMatch(stderr, /Bot was kicked|Bot disconnected|Attempting to reconnect|PartialReadError|DecoderException|TypeError/, 'Session interrupted; see client log')
  }
  async function call (name, args = {}, textOnly = false) {
    session()
    trace += name + ' ' + JSON.stringify(args) + '\n'
    const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 18000 })
    const text = r.content[0]?.text ?? ''
    if (trace.length > 128000) trace = trace.slice(-96000)
    trace += text.slice(0, 1200) + '\n'
    session()
    assert.ok(!r.isError, name + ': ' + text)
    return textOnly ? text : r.structuredContent ?? text
  }
  const callText = (name, args) => call(name, args, true)
  function asJson (result) {
    const value = typeof result === 'string' ? JSON.parse(result) : result
    assert.ok(value && typeof value === 'object', 'Expected structured tool data')
    return value
  }
  async function player () { return asJson(await call('get-player-state')) }
  const send = server.send
  const verified = []
  async function confirm (label, conditions, refresh = () => {}) {
    const tag = username + '_verified_' + label
    // The server console and the client use different queues. Repeat only
    // the observation, never a crafting, transfer, dig or placement action.
    for (let n = 0; n < 20; n++) {
      session()
      refresh()
      send('execute ' + conditions + ' run say ' + tag)
      await delay(180)
      if (server.seen(tag)) {
        verified.push(label)
        return
      }
    }
    throw Error('Server did not confirm ' + label)
  }
  async function balance (label, carried, stored) {
    const count = () => send('execute store result score ' + username + ' receipt run clear ' + username + ' minecraft:torch 0')
    const condition = 'if score ' + username + ' receipt matches ' + carried
    await confirm(label, condition + (stored ? ' if data block ' + chestPos + ' Items[{id:"minecraft:torch",count:' + stored + '}]' : ''), count)
    assert.ok((await callText('list-inventory')).includes('torch (x' + carried + ')'))
    if (stored) assert.ok((await callText('list-container', chest)).includes('torch (x' + stored + ')'))
  }
  let chest, chestPos
  try {
    await client.connect(transport)
    if (portable) {
      assert.equal(client.getServerVersion()?.version, portable.version)
      assert.equal(client.getServerVersion()?.name, 'minecraft-server-mcp')
      assert.ok(!(await client.listTools()).tools.some(tool => tool.name.startsWith('oo-')))
    }
    await server.wait(new RegExp(username + ' joined the game'), 45000)
    await delay(2300)
    const state = await player()
    const actual = state.connection.clientVersion
    const registry = minecraftData(actual)
    assert.equal(registry.version.version, minecraftData(version === 'via-auto' ? (backendVersion === '26.4' ? '26.3' : backendVersion) : version).version.version)
    if (mode !== 'native') {
      const backend = minecraftData(backendVersion).version.version
      assert.equal(state.connection.via.declaredBackendProtocol, backend)
      assert.equal(state.connection.via.direction, registry.version.version === backend ? 'same-protocol' : registry.version.version < backend ? 'older-client' : 'newer-client')
    }
    assert.equal(state.gameMode, 'survival')
    assert.equal(state.connection.mode, mode)
    await checkCapabilities(client, state)
    const caps = await call('get-capabilities', { tool: 'deposit-to-container' })
    assert.equal(caps.features.legacyChestReadback, mode === 'via-plugin' && [47, 340, 754].includes(registry.version.version))
    const { x, y, z } = Object.fromEntries(Object.entries(state.position).map(([key, n]) => [key, Math.floor(n)]))
    assert.ok([x, y, z].every(Number.isSafeInteger) && y === 64)
    chest = { x, y, z: z + 2 }
    chestPos = [x, y, z + 2].join(' ')
    const block = { x: x + 2, y, z }
    const coords = [x + 2, y, z].join(' ')
    send('setblock ' + chestPos + ' minecraft:air')
    send('gamerule minecraft:random_tick_speed 0') // prevent grass spread between dirt assertions
    send('setblock ' + chestPos + ' minecraft:chest')
    send('setblock ' + coords + ' minecraft:air')
    for (const item of ['dirt', 'coal', 'stick']) send('give ' + username + ' minecraft:' + item + ' 1')
    await confirm('setup', 'if block ' + chestPos + ' minecraft:chest')
    await delay(350)
    const ids = {}
    for (const [kind, item] of [['item', 'torch'], ['block', 'chest'], ['item', 'packed_ice_bricks']]) {
      const page = asJson(await call('search-registry', { kind, query: 'minecraft:' + item, limit: 100, compareBackend: true }))
      const id = page.entries.find(entry => entry.name === item)?.id ?? null
      const map = kind === 'item' ? registry.itemsByName : registry.blocksByName
      assert.equal(id, map[item]?.id ?? null)
      if (item === 'packed_ice_bricks') assert.equal(id !== null, ['26.4','26.4.1'].includes(actual))
      else assert.ok(Number.isInteger(id))
      const backend = minecraftData(backendVersion)
      const backendMap = kind === 'item' ? backend.itemsByName : backend.blocksByName
      assert.equal(page.comparison.clientId, id)
      assert.equal(page.comparison.backendId, mode === 'native' ? null : backendMap[item].id)
      assert.equal(page.comparison.availability, mode === 'native' ? 'backend-unknown' : id === null ? 'backend-only' : 'both')
      ids[item] = id
    }
    assert.match(await callText('equip-item', { itemName: 'minecraft:dirt' }), /Equipped dirt/)
    assert.match(await callText('place-block', block), /Placed block/)
    await confirm('placed', 'if block ' + coords + ' minecraft:dirt')
    assert.match(await callText('get-block-info', block), /^Found dirt /)
    assert.match(await callText('dig-block', block), /Dug dirt/)
    await confirm('dug', 'if block ' + coords + ' minecraft:air')
    assert.match(await callText('get-block-info', block), /^Found air /)
    await delay(550)
    if (['26.4.1','26.4','26.3','1.20.6'].includes(actual)) {
      const wall = {...block, shape:'wall-z', width:2, rows:2, material:'cobblestone', reserve:1}
      const points = [0,1].flatMap(dy=>[0,1].map(dz=>[x+2,y+dy,z+dz].join(' ')))
      const shortage = await call('plan-build',wall)
      assert.equal(shortage.state,'blocked')
      assert.equal(shortage.missing,5)
      send('give ' + username + ' minecraft:cobblestone 5')
      await delay(500)
      const stock = await call('check-supplies',{items:[{item:'cobblestone',minimum:5}]})
      assert.ok(stock.ready)
      const draft = await call('plan-build',wall)
      assert.equal(draft.state,'preview', JSON.stringify(draft))
      await call('cancel-build',{buildId:draft.buildId})
      const attempt = buildId=>client.callTool({name:'execute-build',arguments:{buildId,confirm:true}})
      assert.ok((await attempt(draft.buildId)).isError)
      const approved = await call('plan-build',wall)
      const built = await call('execute-build',{buildId:approved.buildId,confirm:true})
      assert.equal(built.state,'completed',JSON.stringify(built))
      assert.equal((await call('get-build-status',{buildId:approved.buildId})).confirmed.length,4)
      assert.ok((await attempt(approved.buildId)).isError)
      await confirm('wall',points.map(point=>'if block '+point+' minecraft:cobblestone').join(' ') +
        ' if score ' + username + ' receipt matches 1',
        ()=>send('execute store result score ' + username + ' receipt run clear ' + username + ' minecraft:cobblestone 0'))
      const completed = await call('plan-build',wall)
      assert.equal(completed.state,'satisfied')
      assert.equal(completed.required,0)
      for (const point of points) send('setblock ' + point + ' minecraft:air')
      await confirm('clear_wall',points.map(point=>'if block '+point+' minecraft:air').join(' '))
    }
    await callText('list-inventory')
    assert.match(await callText('get-recipe', { itemName: 'torch' }), /stick/)
    assert.match(await callText('craft-item', { outputItem: 'minecraft:torch' }), /Successfully crafted/)
    await balance('crafted', 4, 0)
    assert.match(await callText('deposit-to-container', { ...chest, itemName: 'minecraft:torch', count: 3 }), /Deposited 3 torch/)
    await balance('deposited', 1, 3)
    assert.match(await callText('withdraw-from-container', { ...chest, itemName: 'torch', count: 1 }), /Withdrew 1 torch/)
    await balance('withdrawn', 2, 2)
    if (actual === '26.3' && ['via-plugin', 'via-proxy'].includes(mode)) {
      const table = { x, y, z: z - 2 }
      send('setblock ' + [x, y, z - 2].join(' ') + ' minecraft:enchanting_table')
      send('kill @e[type=minecraft:villager]')
      send('execute at ' + username + ' run summon minecraft:villager ~-2 ~ ~ {NoAI:1b,PersistenceRequired:1b,VillagerData:{profession:"minecraft:farmer",level:2,type:"minecraft:plains"},Offers:{Recipes:[{buy:{id:"minecraft:emerald",count:1},sell:{id:"minecraft:bread",count:2},maxUses:5,uses:0,rewardExp:0b}]}}')
      for (const supply of ['emerald 3', 'diamond_pickaxe 1', 'lapis_lazuli 5']) send('give ' + username + ' minecraft:' + supply)
      send('experience set ' + username + ' 30 levels')
      await delay(900)
      const villagers = await callText('list-nearby-entities', { type: 'villager', includeMobUuid: true })
      const identity = /id=(\d+) .*uuid=([\da-f-]+)/i.exec(villagers)
      assert.ok(identity)
      const cancelled = asJson(await call('list-villager-trades', { entityId: Number(identity[1]), entityUuid: identity[2] }))
      await call('close-current-window', { windowRef: cancelled.windowRef })
      const merchant = asJson(await call('list-villager-trades', { entityId: Number(identity[1]), entityUuid: identity[2] }))
      const offer = merchant.trades.find(t => t.result.name === 'bread' && t.result.count === 2 && t.cost[0].name === 'emerald')
      assert.ok(offer)
      const confirm = ref => client.callTool({ name: 'trade-with-villager', arguments: { quoteRef: ref, index: offer.index } })
      assert.equal((await confirm(cancelled.quoteRef)).isError, true)
      const deal = asJson(await call('trade-with-villager', { quoteRef: merchant.quoteRef, index: offer.index }))
      assert.equal(deal.received.name, 'bread')
      assert.equal((await confirm(merchant.quoteRef)).isError, true)
      verified.push('trade')
      const after = await callText('list-inventory')
      assert.match(after, /bread \(x2\)/)
      assert.match(after, /emerald \(x2\)/)
      const pick = /diamond_pickaxe \(x1\) in slot (\d+)/.exec(after)
      assert.ok(pick)
      const preview = async slot => asJson(await call('preview-enchantments', { ...table, slot, itemName: 'diamond_pickaxe' }))
      const cancelledTable = await preview(Number(pick[1]))
      await call('close-current-window', { windowRef: cancelledTable.windowRef })
      await delay(650)
      const returned = await callText('list-inventory')
      assert.match(returned, /lapis_lazuli \(x5\)/)
      const returnedPick = /diamond_pickaxe \(x1\) in slot (\d+)/.exec(returned)
      assert.ok(returnedPick)
      const options = await preview(Number(returnedPick[1]))
      assert.equal(options.playerLevel, 30)
      const stale = await client.callTool({ name: 'enchant-item', arguments: { quoteRef: cancelledTable.quoteRef, index: 0 } })
      assert.equal(stale.isError, true)
      assert.ok(options.options.length > 0)
      const { index } = options.options[0]
      const enchanted = asJson(await call('enchant-item', { quoteRef: options.quoteRef, index }))
      assert.ok(enchanted.enchants.length)
      verified.push('enchant')
      const final = await callText('list-inventory')
      assert.match(final, /diamond_pickaxe \(x1\)/)
      assert.ok(final.includes('lapis_lazuli (x' + (4 - index) + ')'))
      send('setblock ' + [x, y, z - 2].join(' ') + ' minecraft:air')
    }
    if (['26.4','26.4.1'].includes(actual)) {
      const request = {...chest, count:16}
      const short = await call('plan-task', request)
      assert.equal(short.plan.inputs.ready, false)
      await call('cancel-plan', {planId:short.planId})
      for (const item of ['coal','stick']) send('give ' + username + ' minecraft:' + item + ' 4')
      await delay(500)
      const plan = await call('plan-task', request)
      assert.equal(plan.plan.inputs.batches, 4)
      assert.equal((await call('preview-task', {planId:plan.planId})).state, 'preview')
      const result = await call('execute-task', {planId:plan.planId, confirm:true})
      assert.equal(result.state, 'completed', JSON.stringify(result))
      assert.equal(result.deposited,16)
      assert.equal(result.crafted,16)
      await balance('delivery',2,18)
      const repeated = await client.callTool({name:'execute-task', arguments:{planId:plan.planId, confirm:true}})
      assert.ok(repeated.isError)
      assert.equal((await call('get-task-history')).plans[0].state,'completed')
    }
    if (mode === 'native' && actual === '26.4') {
      const anchor = {x:x-13,y:y+3,z:z-10}
      const project = {preset:'lock',code:'1010',...anchor}
      const design = await call('plan-project',project)
      const pos = p=>[p.x,p.y,p.z].join(' ')
      send('scoreboard objectives add planks dummy')
      const log={x:x-1,y,z}
      const plankSite={...block,shape:'wall-z',width:2,rows:2,material:'oak_planks',reserve:1,
        sources:{chest,harvest:log,craftPlanks:true}}
      // Keep the random drop inside pickup range; never credit a missing pickup.
      const backstop=pos({...log,x:x-2})
      send('setblock '+backstop+' minecraft:stone')
      send('setblock '+pos(log)+' minecraft:oak_log')
      send('item replace block '+chestPos+' container.8 with minecraft:oak_planks 1')
      await confirm('resources','if block '+pos(log)+' minecraft:oak_log if data block '+chestPos+' Items[{id:"minecraft:oak_planks"}]')
      await delay(300)
      const quote=await call('plan-build',plankSite)
      assert.equal(quote.state,'preview',JSON.stringify(quote))
      assert.equal(quote.sourcing.withdraw,1)
      assert.equal(quote.sourcing.gather,1)
      assert.equal(quote.sourcing.batches,1)
      const receipt=await call('execute-build',{buildId:quote.buildId,confirm:true})
      assert.equal(receipt.state,'completed',JSON.stringify({reason:receipt.reason,progress:receipt.progress}))
      assert.deepEqual(receipt.progress,{withdrawn:1,gathered:1,crafted:4})
      const cells=[0,1].flatMap(dy=>[0,1].map(dz=>[x+2,y+dy,z+dz].join(' ')))
      await confirm('supply_build',cells.map(p=>'if block '+p+' minecraft:oak_planks').join(' ')+
        ' if block '+pos(log)+' minecraft:air unless data block '+chestPos+' Items[{id:"minecraft:oak_planks"}] if score '+username+' planks matches 1',
        ()=>send('execute store result score '+username+' planks run clear '+username+' minecraft:oak_planks 0'))
      send('setblock '+backstop+' minecraft:air')
      for(const p of cells) send('setblock '+p+' minecraft:air')
      await confirm('site_clear',cells.map(p=>'if block '+p+' minecraft:air').join(' '))
      const at = (label,block)=>'if block '+pos(design.landmarks[label])+' minecraft:'+block
      assert.equal((await call('inspect-project',project)).status,'empty')
      assert.equal(design.operatorCommand, '/execute positioned '+pos(anchor)+' run function mcp_projects:lock_1010')
      send(design.operatorCommand.slice(1))
      await confirm('gate',at('output','redstone_lamp')+' '+at('door','iron_door'))
      for(let n=0;n<16;n++){
        const bits=n.toString(2).padStart(4,'0')
        for(let i=0;i<4;i++) send('setblock '+pos(design.landmarks['bit'+(i+1)])+' minecraft:lever[face=floor,facing=north,powered='+(bits[i]==='1')+']')
        // setblock changes lever state without a player click. Notify the attached block's neighbours.
        for(let i=0;i<4;i++){
          const p=design.landmarks['bit'+(i+1)]
          const probe=pos({...p,z:p.z+1})
          send('setblock '+probe+' minecraft:glass')
          send('setblock '+probe+' minecraft:air')
        }
        await delay(650)
        const on=bits===project.code
        const inputs=bits.split('').map((b,i)=>at('bit'+(i+1),'lever[powered='+(b==='1')+']')).join(' ')
        await confirm('bit_'+bits,inputs+' '+at('output','redstone_lamp[lit='+on+']')+' '+at('door','iron_door[open='+on+']'))
      }
      const checked=await call('inspect-project',project)
      assert.equal(checked.status,'matched',JSON.stringify(checked.samples))
      assert.equal(checked.signals.door.open,false)
      assert.equal(checked.logic.consistent,true)
      verified.push('truth_table')
      const house={preset:'manor',x:x+3,y:y+4,z:z+3}
      const plan=await call('plan-project',house)
      const build='execute positioned '+pos(house)+' run function mcp_projects:manor_spruce'
      assert.equal(plan.operatorCommand,'/'+build)
      send('setblock '+pos(plan.max)+' minecraft:glass')
      send(build)
      await confirm('project_guard','if block '+pos(plan.max)+' minecraft:glass if block '+pos(house)+' minecraft:air')
      send('setblock '+pos(plan.max)+' minecraft:air')
      send(build)
      await confirm('manor','if block '+pos(plan.landmarks.workbench)+' minecraft:crafting_table if block '+pos(plan.landmarks.bed)+' minecraft:blue_bed')
      const furnished=await call('inspect-project',house)
      assert.equal(furnished.status,'matched',JSON.stringify(furnished.samples))
      assert.equal(furnished.matched,plan.blocks)
      const phase={x:x+2,y,z:z-2,rooms:['workshop'],style:'spruce',maxBlocks:2,reserve:1}
      const short=await call('plan-project-stage',phase)
      assert.equal(short.state,'blocked')
      send('give '+username+' minecraft:spruce_planks 5')
      await delay(400)
      const placed=new Set()
      for(let pass=0;pass<2;pass++){
        const batch=await call('plan-project-stage',phase)
        assert.equal(batch.state,'preview',JSON.stringify(batch))
        assert.equal(batch.stage.matched,pass*2)
        assert.equal(batch.required,2)
        assert.equal(batch.stage.phase,'floor')
        const result=await call('execute-build',{buildId:batch.buildId,confirm:true})
        assert.equal(result.state,'completed',JSON.stringify(result))
        for(const p of result.confirmed)placed.add(pos(p))
      }
      assert.equal(placed.size,4)
      const stop=await call('plan-project-stage',phase)
      assert.equal(stop.state,'blocked')
      assert.equal(stop.stage.matched,4)
      await confirm('staged_floor',[...placed].map(p=>'if block '+p+' minecraft:spruce_planks').join(' ') +
        ' if score '+username+' planks matches 1',()=>send('execute store result score '+username+' planks run clear '+username+' minecraft:spruce_planks 0'))
      for(const p of placed)send('setblock '+p+' minecraft:air')
      await confirm('stage_clear',[...placed].map(p=>'if block '+p+' minecraft:air').join(' '))
      const blueprint=await call('import-blueprint',{
        drawing:{palette:{P:'spruce_planks',G:'glass'},layers:[['PP'],['G.']]},rotate:90
      })
      for(const file of ['sample.nbt','sample.litematic','sample.schem']){
        const loaded=await call('import-blueprint',{file,rotate:90})
        assert.equal(loaded.blueprintId,blueprint.blueprintId)
      }
      verified.push('blueprint_formats')
      const site={x:phase.x,y,z:z-1,blueprintId:blueprint.blueprintId}
      assert.deepEqual(blueprint.size,{x:1,y:2,z:2})
      send('give '+username+' minecraft:spruce_planks 2')
      send('give '+username+' minecraft:glass 1')
      await delay(450)
      const {orderId}=await call('queue-blueprint',{...site,title:'Sample'})
      await call('manage-work-order',{orderId,action:'claim'})
      const footprint=[]
      for(const [layer,matched] of [[0,0],[1,2]]){
        const batch=await call('plan-blueprint-stage',{...site,layer,orderId})
        assert.equal(batch.state,'preview',JSON.stringify(batch))
        assert.equal(batch.stage.matched,matched)
        const result=await call('execute-build',{buildId:batch.buildId,confirm:true})
        assert.equal(result.state,'completed',JSON.stringify(result))
        footprint.push(...result.confirmed)
      }
      assert.equal(footprint.length,3)
      await confirm('blueprint',footprint.map(p=>'if block '+pos(p)+' minecraft:'+(p.y===y?'spruce_planks':'glass')).join(' '))
      assert.equal((await call('inspect-blueprint',site)).state,'satisfied')
      assert.equal((await call('plan-blueprint-stage',{...site,orderId})).state,'satisfied')
      assert.equal((await call('list-work-orders',{})).orders.find(o=>o.orderId===orderId).state,'complete')
      for(const p of footprint)send('setblock '+pos(p)+' minecraft:air')
      await confirm('blueprint_clear',footprint.map(p=>'if block '+pos(p)+' minecraft:air').join(' '))
      verified.push('blueprint_survival')
      await delay(300)
      assert.equal((await call('inspect-blueprint',site)).matched,0)
      send('give '+username+' minecraft:spruce_log 1')
      send('give '+username+' minecraft:glass 1')
      await delay(450)
      const remote={...site,x:x+7,z:z-3}
      const run=await call('plan-blueprint-run',{...remote,moves:3,sources:{craftPlanks:true}})
      assert.equal(run.state,'preview',JSON.stringify(run))
      assert.equal(run.supplies.find(p=>p.material==='spruce_planks').quote.batches,1)
      const buildRun=await call('execute-blueprint-run',{runId:run.runId,confirm:true})
      assert.equal(buildRun.state,'completed',JSON.stringify(buildRun))
      assert.ok(buildRun.moves.length>=1 && buildRun.batches>=2)
      assert.equal(buildRun.confirmed.length,3)
      await confirm('run_placement',buildRun.confirmed.map(p=>'if block '+pos(p)+' minecraft:'+(p.y===y?'spruce_planks':'glass')).join(' '))
      assert.equal((await call('inspect-blueprint',remote)).state,'satisfied')
      for(const p of buildRun.confirmed)send('setblock '+pos(p)+' minecraft:air')
      send('tp '+username+' '+[x+0.5,y,z+0.5].join(' '))
      await delay(550)
      verified.push('continuous_build')
      const depot=await call('survey-warehouses',{chests:[chest]})
      assert.equal(depot.warehouses[0].stock.find(s=>s.item==='torch').count,18)
      const restock=await call('plan-logistics',{items:[{item:'torch',count:8}],inventory:depot.inventory,warehouses:depot.warehouses})
      assert.equal(restock.ready,true)
      assert.equal(restock.withdrawals[0].count,6)
      verified.push('warehouse_budget')
      const terrain=await call('survey-build-site',{x:site.x,y:site.y,z:site.z,width:1,depth:2})
      assert.equal(terrain.usable,2)
      const review=await call('plan-blueprint-repair',{...site,layer:0})
      assert.equal(review.selected.missing,2)
      assert.equal(review.next.tool,'queue-repair')
      const repair=await call('queue-repair',review.next.args)
      assert.equal(repair.order.blocks,2)
      const claimed=await call('claim-next-order',{})
      assert.equal(claimed.order.orderId,repair.order.orderId)
      const replacement=await call('plan-blueprint-run',{...site,blueprintId:repair.order.blueprintId,orderId:repair.order.orderId})
      assert.equal(replacement.state,'preview',JSON.stringify(replacement))
      const fixed=await call('execute-blueprint-run',{runId:replacement.runId,confirm:true})
      assert.equal(fixed.state,'completed',JSON.stringify(fixed))
      const image=await client.callTool({name:'view-build-layer',arguments:{...site,layer:0}})
      assert.ok(!image.isError && image.content.some(p=>p.type==='image'&&p.mimeType==='image/png'))
      const overlay=JSON.parse(image.content.find(p=>p.type==='text').text)
      assert.equal(overlay.count.matched,2)
      assert.equal((await call('inspect-blueprint',site)).remaining,1)
      const recheck=await call(repair.verify.tool,repair.verify.args)
      assert.equal(recheck.changes.resolved,2)
      assert.equal(recheck.changes.added,0)
      assert.equal(recheck.status,'layer_clear')
      await confirm('repair_visual',fixed.confirmed.map(p=>'if block '+pos(p)+' minecraft:spruce_planks').join(' '))
      for(const p of fixed.confirmed)send('setblock '+pos(p)+' minecraft:air')
      await delay(350)
      const stairs=await call('import-blueprint',{parts:[{x:0,y:0,z:0,block:'oak_stairs[facing=east]'}]})
      const stairSite={blueprintId:stairs.blueprintId,x:x+2,y,z}
      send('give '+username+' minecraft:oak_stairs 1')
      await delay(400)
      const steps=await call('plan-blueprint-run',stairSite)
      assert.equal(steps.state,'preview',JSON.stringify(steps))
      const stairResult=await call('execute-blueprint-run',{runId:steps.runId,confirm:true})
      assert.equal(stairResult.state,'completed',JSON.stringify(stairResult))
      await confirm('directed_stairs','if block '+pos(stairSite)+' minecraft:oak_stairs[facing=east,half=bottom]')
      send('setblock '+pos(stairSite)+' minecraft:air')
      await delay(250)
      const top=await call('import-blueprint',{parts:[{x:0,y:1,z:0,block:'stone'}]})
      const overhang={blueprintId:top.blueprintId,x:x+2,y,z}
      send('give '+username+' minecraft:dirt 1')
      send('give '+username+' minecraft:stone 1')
      await delay(350)
      const support=await call('plan-blueprint-run',{...overhang,temporaryDirt:true})
      assert.equal(support.supports.length,1)
      const overhangResult=await call('execute-blueprint-run',{runId:support.runId,confirm:true})
      assert.equal(overhangResult.state,'completed',JSON.stringify(overhangResult))
      assert.equal(overhangResult.removed.length,1)
      await confirm('temporary_support','if block '+pos(overhang)+' minecraft:air if block '+pos({...overhang,y:y+1})+' minecraft:stone')
      send('setblock '+pos({...overhang,y:y+1})+' minecraft:air')
      await delay(280)
      const crop={x:x+2,y,z:z+1}
      const soil={...crop,y:y-1}
      send('setblock '+pos(soil)+' minecraft:farmland[moisture=7]')
      send('setblock '+pos(crop)+' minecraft:wheat[age=7]')
      send('give '+username+' minecraft:wheat_seeds 3')
      await delay(500)
      const field=await call('survey-build-site',{...crop,width:1,depth:1})
      assert.equal(field.mature,1)
      const cycle=await call('plan-crop-cycle',{points:[crop]})
      assert.equal(cycle.state,'preview')
      const harvest=await call('execute-crop-cycle',{cycleId:cycle.cycleId,confirm:true})
      assert.equal(harvest.state,'completed',JSON.stringify(harvest))
      await confirm('replanted','if block '+pos(crop)+' minecraft:wheat[age=0]')
      send('setblock '+pos(crop)+' minecraft:air')
      send('setblock '+pos(soil)+' minecraft:grass_block')
      const elevated={...site,y:y+32}
      const paste='execute positioned '+pos(elevated)+' run function mcp_blueprints:'+packId
      send('setblock '+pos({...elevated,y:elevated.y+1})+' minecraft:stone')
      send(paste)
      await confirm('blueprint_guard','if block '+pos(elevated)+' minecraft:air if block '+pos({...elevated,y:elevated.y+1})+' minecraft:stone')
      send('setblock '+pos({...elevated,y:elevated.y+1})+' minecraft:air')
      send(paste)
      await confirm('blueprint_file',footprint.map(p=>'if block '+pos({...p,y:p.y+32})+' minecraft:'+(p.y===y?'spruce_planks':'glass')).join(' '))
      await delay(350)
      assert.equal((await call('inspect-blueprint',elevated)).state,'satisfied')
      for(const p of footprint)send('setblock '+pos({...p,y:p.y+32})+' minecraft:air')
      const suite={preset:'suite',use:'home',x:x-7,y:y+15,z:z-6}
      const rooms=await call('plan-project',suite)
      assert.deepEqual(rooms.modules.map(m=>m.room),['workshop','library','bedroom'])
      for(const [i,m] of rooms.modules.entries()){
        const cmd='execute positioned '+[suite.x+5*i,suite.y,suite.z].join(' ')+' run function mcp_projects:room_'+m.room+'_spruce_'+['start','middle','end'][i]
        assert.equal(m.command,'/'+cmd)
        send(cmd)
      }
      await confirm('suite','if block '+pos(rooms.landmarks.room3_bed)+' minecraft:blue_bed if block '+pos(rooms.landmarks.room1_bench)+' minecraft:crafting_table')
      const builtRooms=await call('inspect-project',suite)
      assert.equal(builtRooms.status,'matched',JSON.stringify(builtRooms.samples))
      assert.equal(builtRooms.matched,rooms.blocks)
      const logicSite={x:x-7,y:y+21,z:z-5}
      const circuits=[]
      for(let i=0;i<16;i++){
        const code=i.toString(2).padStart(4,'0')
        const formula=code==='0110'?'A XOR B': ['(!A & !B)','(!A & B)','(A & !B)','(A & B)'].filter((_,k)=>code[k]==='1').join('|')||'0'
        const spec={preset:'logic',formula,...logicSite,y:logicSite.y+i*7}
        const design=await call('plan-project',spec)
        assert.equal(design.truth.bits,code)
        const build='execute positioned '+pos(spec)+' run function mcp_projects:logic_'+code
        assert.equal(design.operatorCommand,'/'+build)
        send(build)
        circuits.push({code,spec,...design.landmarks})
      }
      await delay(900)
      for(let k=0;k<4;k++){
        for(const board of circuits){
          for(const [p,on] of [[board.A,!!(k&2)],[board.B,!!(k&1)]]) {
            send('setblock '+pos(p)+' minecraft:lever[face=floor,facing=north,powered='+on+']')
          }
        }
        await delay(1150)
        for(const board of circuits){
          const result=await call('inspect-project',board.spec)
          assert.equal(result.status,'matched',JSON.stringify(result.samples))
          assert.equal(result.logic.input,k.toString(2).padStart(2,'0'))
          assert.equal(result.logic.consistent,true,JSON.stringify({bits:board.code,k,signals:result.signals}))
        }
        for(let g=0;g<4;g++){
          await confirm('logic_'+k+'_'+g,circuits.slice(g*4,g*4+4).map(b=>
            'if block '+pos(b.output)+' minecraft:redstone_lamp[lit='+(b.code[k]==='1')+']').join(' '))
        }
      }
      verified.push('logic64')
      const pinTest=circuits[6]
      const trace=await call('trace-circuit',{inputs:[pinTest.A,pinTest.B],output:pinTest.output,formula:'A XOR B',samples:3})
      assert.equal(trace.state,'matched',JSON.stringify(trace))
      assert.equal(trace.checked,2)
      verified.push('logic_trace')
      // The fixture console drives inputs, never the probe. Check the four
      // mismatch repeaters as well as the final lamp on the XOR board.
      const xor=circuits[6]
      const origin={x:xor.spec.x,y:xor.spec.y,z:xor.spec.z}
      const guide=await call('interpret-project',{text:'诊断红石逻辑板：A异或B@'+[origin.x,origin.y,origin.z].join(',')})
      assert.equal(guide.tool,'probe-logic-board')
      let measurement=await call(guide.tool,{...guide.args,samples:2,intervalMs:100})
      assert.equal(measurement.report.state,'partial',JSON.stringify(measurement))
      assert.equal(measurement.report.channels.length,5)
      for(let step=1;step<=3;step++){
        const next=measurement.report.next.bits
        for(const [i,p] of [xor.A,xor.B].entries())send('setblock '+pos(p)+' minecraft:lever[face=floor,facing=north,powered='+(next[i]==='1')+']')
        await delay(1200)
        measurement=await call('sample-circuit',{probeId:measurement.probeId})
        assert.equal(measurement.accepted,true)
        assert.equal(measurement.measurement.bits,next)
      }
      assert.equal(measurement.report.state,'matched',JSON.stringify(measurement.report))
      assert.equal(measurement.report.coverage.measured,4)
      verified.push('logic_internal_rows')
      // Deliberately exchange AND / OR output labels to check fault localization.
      let swapped
      for(const bits of ['00','01','11','10']){
        for(const board of [circuits[1],circuits[7]]){
          for(const [i,p] of [board.A,board.B].entries())send('setblock '+pos(p)+' minecraft:lever[face=floor,facing=north,powered='+(bits[i]==='1')+']')
        }
        await delay(1200)
        swapped=swapped?await call('sample-circuit',{probeId:swapped.probeId}):await call('probe-circuit',{
          inputs:[circuits[1].A,circuits[1].B],samples:2,intervalMs:100,
          outputs:[{label:'AND',formula:'A & B',pin:circuits[7].output},{label:'OR',formula:'A | B',pin:circuits[1].output}]
        })
        assert.equal(swapped.accepted,true)
        assert.equal(swapped.measurement.bits,bits)
      }
      assert.equal(swapped.report.state,'mismatch',JSON.stringify(swapped.report))
      assert.equal(swapped.report.mismatchRows,2)
      assert.deepEqual(swapped.report.channels.map(c=>c.patterns.find(p=>p.kind==='matches_output')?.source),['OR','AND'])
      verified.push('logic_swapped_outputs')
      const device=(kind,a=0,b=0,c=0)=>[x-6+a,y+145+b+({and:0,or:6,smelter:12,house:22})[kind],z-5+c].join(' ')
      for(const kind of Object.keys(machines))send('execute positioned '+device(kind)+' run function mcp_blueprints:'+machines[kind])
      await confirm('smelter_base','if block '+device('smelter',0,2)+' minecraft:furnace')
      send('item replace block '+device('smelter',0,4)+' container.0 with minecraft:cobblestone 1')
      send('item replace block '+device('smelter',1,3)+' container.0 with minecraft:coal 1')
      const home=await call('import-blueprint',{file:'house.json'})
      await confirm('home_stairs','if block '+device('house',2,5,5)+' minecraft:oak_stairs if block '+device('house',2,6,5)+' minecraft:air if block '+device('house',2,7,5)+' minecraft:air')
      const built=await call('inspect-blueprint',{blueprintId:home.blueprintId,x:x-6,y:y+167,z:z-5})
      assert.equal(built.state,'satisfied',JSON.stringify(built.conflicts))
      assert.equal(built.matched,home.blocks)
      verified.push('home_interior')
      const signals=await call('simulate-circuit',{inputs:3,outputs:[{formula:'A AND B AND C'},{formula:'A OR B OR C'}]})
      for(const row of signals.rows){
        for(const kind of ['and','or']){
          for(let i=0;i<3;i++)send('setblock '+device(kind,2*i,1)+' minecraft:lever[face=floor,facing=north,powered='+(row.bits[i]==='1')+']')
        }
        await delay(1100)
        await confirm('multi_'+row.bits,['and','or'].map((kind,i)=>'if block '+device(kind,2,1,i===0?8:6)+' minecraft:redstone_lamp[lit='+(row.values[i]===1)+']').join(' '))
      }
      await delay(6000)
      await confirm('smelter_output','if items block '+device('smelter')+' container.0 minecraft:stone')
      const strip={preset:'marquee',x:x-6,y:y+5,z:z-13}
      const lights=await call('plan-project',strip)
      send('execute positioned '+pos(strip)+' run function mcp_projects:marquee')
      await confirm('lights','if block '+pos(lights.landmarks.lamp6)+' minecraft:redstone_lamp[lit=false]')
      send('setblock '+pos(lights.landmarks.switch)+' minecraft:lever[face=floor,facing=north,powered=true]')
      const probe=pos({...lights.landmarks.switch,x:strip.x+1})
      send('setblock '+probe+' minecraft:glass')
      send('setblock '+probe+' minecraft:air')
      await confirm('lights_on','if block '+pos(lights.landmarks.lamp6)+' minecraft:redstone_lamp[lit=true]')
    }
    const dest = { x: x + 8, y, z }
    const area = await call('observe-area', {radius: 4})
    const update = await call('observe-area', {radius: 4, observationId: area.observationId})
    assert.equal(update.changedCells,0)
    const view = await client.callTool({name:'get-bot-view', arguments:{width:160,distance:8,observationId:update.observationId}})
    assert.ok(!view.isError && view.content.some(c => c.type === 'image'))
    assert.equal(JSON.parse(view.content.find(c => c.type === 'text').text).observationId,update.observationId)
    const previousNavigation=await call('get-navigation-status')
    assert.equal(previousNavigation.state,mode==='native'?'arrived':'idle')
    const preview = await call('preview-route', {...dest,radius:10})
    assert.equal(preview.state,'found',JSON.stringify(preview))
    assert.equal(preview.steps,8)
    const afterPreview=await call('get-navigation-status')
    assert.equal(afterPreview.state,previousNavigation.state)
    assert.equal(afterPreview.routeId,previousNavigation.routeId)
    verified.push('observation','preview')
    let route = await call('navigate-to', { ...dest, range: 1, timeoutMs: 14000 })
    const deadline = Date.now() + 16000
    while (route.state === 'running' && Date.now() < deadline) {
      await delay(220)
      route = await call('get-navigation-status', { routeId: route.routeId })
    }
    assert.equal(route.state, 'arrived', JSON.stringify(route))
    assert.ok(route.remainingBlocks <= 1)
    await confirm('arrived', 'positioned ' + [dest.x + 0.5, y, z + 0.5].join(' ') + ' if entity @a[name=' + username + ',distance=..1.6]')
    session()
    let task = await call('run-task', {steps: [
      {kind: 'inventory', item: 'torch', minimum: 2},
      {kind: 'navigate', ...dest, range: 1, timeoutMs: 5000},
      {kind: 'position'}
    ]})
    for (let i = 0; i < 35 && task.state === 'running'; i++) {
      await delay(200)
      task = await call('get-task-status', {taskId: task.taskId})
    }
    assert.equal(task.state, 'completed', JSON.stringify(task))
    assert.equal(task.completed, 3)
    assert.equal(task.receipts[0].count, 2)
    verified.push('task')
    await call('save-task-template', {name:'stock', steps:[{kind:'inventory',item:'torch',minimum:2},{kind:'position'}]})
    const reviewed = await call('preview-task-template', {name:'stock'})
    const run = {previewId:reviewed.previewId,confirm:true}
    let receipt = await call('run-task-template',run)
    for (let i=0; i<25 && receipt.state==='running'; i++) {
      await delay(100)
      receipt = await call('get-task-status',{taskId:receipt.taskId})
    }
    assert.equal(receipt.state,'completed')
    assert.equal(receipt.receipts[0].count,2)
    assert.ok((await client.callTool({name:'run-task-template', arguments:run})).isError)
    verified.push('template')
    if (mode === 'native') {
      send('title ' + username + ' title "MCPReady"')
      send('title ' + username + ' actionbar "MCPBar"')
      send('scoreboard objectives setdisplay sidebar receipt')
      send('bossbar add mcp:qa "MCPGoal"')
      send('bossbar set mcp:qa players ' + username)
      let hud
      for (let i = 0; i < 25; i++) {
        await delay(120)
        hud = await call('get-hud')
        if (hud.lastSeen.title?.text === 'MCPReady' && hud.lastSeen.actionBar?.text === 'MCPBar' &&
            hud.sidebar?.rows.some(row => row.name === username && row.score === 2) &&
            hud.bossBars.some(bar => bar.title === 'MCPGoal')) break
        if (i === 24) assert.fail('Incomplete native HUD: ' + JSON.stringify(hud))
      }
      verified.push('hud')
    }
    if (mode === 'native' && actual === '26.4' && blueprints) {
      // Exercise the installed MCP over two independent stdio connections.
      // Only the fixture sets up positions and inventory; neither bot is OP.
      const peer = new Client({ name: 'survival-peer', version: '1' })
      const pipe = new StdioClientTransport({
        command: portable?.command ?? process.execPath,
        cwd: portable?.cwd ?? fileURLToPath(new URL('../', import.meta.url)),
        env: { ...portable?.env, MCP_BLUEPRINT_DIR: blueprints, MCP_ENGINEERING_ROOT: blueprints },
        stderr: 'pipe',
        args: [portable?.entry ?? 'dist/main.js', '--host', '127.0.0.1', '--port', String(port),
          '--username', 'SitePeer', '--auth', 'offline', '--version', version, '--connection-mode', mode,
          '--instance-id', 'assistant', '--instance-root', blueprints]
      })
      let log = ''
      pipe.stderr.on('data', data => { log += data })
      const other = async (name, args = {}) => {
        const result = await peer.callTool({ name, arguments: args }, undefined, { timeout: 18000 })
        assert.ok(!result.isError, name + ': ' + result.content[0]?.text)
        return result.structuredContent
      }
      try {
        await peer.connect(pipe)
        await server.wait(/SitePeer joined the game/, 45000)
        await delay(2300)
        const origin = { x: x + 21, y, z: z + 21 }
        for (const [index, name] of [username, 'SitePeer'].entries()) {
          send('tp ' + name + ' ' + [origin.x + index * 3 + 0.5, y, origin.z - 1.5].join(' '))
          send('give ' + name + ' minecraft:bricks 4')
        }
        await delay(1400)
        const parts = Array.from({ length: 8 }, (_, i) => ({ x: i % 4, y: Math.floor(i / 4), z: 0, block: 'bricks' }))
        const { blueprintId } = await call('import-blueprint', { parts })
        const { orders } = await call('split-work-order', { ...origin, blueprintId, title: 'Two builders', axis: 'x', zones: 2 })
        const workers = [call, other]
        for (const [index, order] of orders.entries()) {
          await workers[index]('manage-work-order', { action: 'claim', orderId: order.orderId })
        }
        const jobs = orders.map(({ x, y, z, blueprintId, orderId }) => ({ x, y, z, blueprintId, orderId }))
        const denied = await peer.callTool({ name: 'plan-blueprint-run', arguments: jobs[0] })
        assert.equal(denied.isError, true, 'Peer must not build in a claimed strip')
        const previews = await Promise.all(jobs.map((args, i) => workers[i]('plan-blueprint-run', args)))
        for (const preview of previews) assert.equal(preview.state, 'preview', JSON.stringify(preview))
        const receipts = await Promise.all(previews.map(({ runId }, i) => workers[i]('execute-blueprint-run', { runId, confirm: true })))
        for (const receipt of receipts) {
          assert.equal(receipt.state, 'completed', JSON.stringify(receipt))
          assert.equal(receipt.confirmed.length, 4)
        }
        await confirm('shared_wall', parts.map(p => 'if block ' + [origin.x + p.x, y + p.y, origin.z].join(' ') + ' minecraft:bricks').join(' '))
        for (const worker of workers) {
          const snapshot = await worker('list-work-orders')
          for (const { orderId } of orders) {
            const row = snapshot.orders.find(o => o.orderId === orderId)
            assert.equal(row.state, 'complete')
            assert.equal(row.matched, 4)
          }
        }
        verified.push('concurrent_build')
        // The left worker now completes two independent follow-up sites with one review.
        const trim = await call('import-blueprint', { parts: [{ x: 0, y: 0, z: 0, block: 'glass' }] })
        const spot = { x: origin.x - 2, y, z: origin.z, blueprintId: trim.blueprintId }
        const plots = await call('find-build-sites', { ...spot, radius: 2 })
        assert.deepEqual(plots.next.args, spot)
        assert.ok(plots.blocked > 0, 'The just-built wall is not a free plot')
        const watch = await call('watch-blueprint', { ...spot, samples: 10, intervalSeconds: 2 })
        assert.equal(watch.last.state, 'missing')
        assert.equal(watch.next.tool, 'queue-repair')
        const ids = []
        for (const dx of [-2, -1]) {
          const order = await call('queue-blueprint', { ...origin, x: origin.x + dx, blueprintId: trim.blueprintId, title: 'Glass trim ' + dx })
          await call('manage-work-order', { action: 'claim', orderId: order.orderId })
          ids.push(order.orderId)
        }
        send('give ' + username + ' minecraft:glass 2')
        await delay(450)
        const shift = await call('plan-work-shift', { orders: ids })
        assert.equal(shift.state, 'preview')
        const finished = await call('execute-work-shift', { shiftId: shift.shiftId, confirm: true })
        assert.equal(finished.state, 'completed', JSON.stringify(finished))
        assert.deepEqual(finished.steps.map(step => step.confirmed.length), [1, 1])
        await confirm('shift_trim', [-2, -1].map(dx => 'if block ' + [origin.x + dx, y, origin.z].join(' ') + ' minecraft:glass').join(' '))
        const final = await other('list-work-orders')
        assert.ok(ids.every(id => final.orders.some(o => o.orderId === id && o.state === 'complete')))
        verified.push('work_shift')
        const check = { watchId: watch.watchId }
        for (let i = 0; i < 20; i++) {
          if ((await call('get-blueprint-watch', check)).last.state === 'intact') break
          await delay(200)
        }
        const survey = await call('stop-blueprint-watch', check)
        assert.equal(survey.last.state, 'intact')
        assert.equal(survey.history[0].state, 'missing')
        assert.equal(survey.status, 'stopped')
        verified.push('site_search', 'watch_repaired')
        // A three-step hillside above the shared worksite. Fixture commands
        // create terrain only. The fitter must not place any blocks.
        const hill = { x: origin.x, y: y + 6, z: origin.z + 3 }
        const point = (i, k) => [hill.x + i, hill.y + k, hill.z].join(' ')
        for (let i = 0; i < 3; i++) send('setblock ' + point(i, i - 2) + ' minecraft:stone')
        await confirm('hill_ready', 'if block ' + point(2, 0) + ' minecraft:stone')
        await delay(400)
        const deck = await call('import-blueprint', { parts: parts.slice(0, 3) })
        const hillGuide = await call('interpret-project', { text: '坡地建造@' + point(0, 0).replaceAll(' ', ','), blueprintId: deck.blueprintId })
        assert.equal(hillGuide.tool, 'fit-blueprint-terrain')
        const fitted = await call(hillGuide.tool, hillGuide.args)
        assert.equal(fitted.fill, 3)
        assert.equal(fitted.floorY, hill.y + 1)
        assert.equal(fitted.next.args.y, hill.y - 1)
        assert.equal(fitted.materials.cobblestone, 3)
        const surveyHill = await call(fitted.next.tool, fitted.next.args)
        assert.equal(surveyHill.remaining, 6)
        assert.equal(surveyHill.conflictCount, 0)
        await confirm('hill_unmodified', 'if block ' + point(0, -1) + ' minecraft:air')
        verified.push('slope_foundation')
      } finally {
        const child = pipe._process
        if (child && child.exitCode === null) child.stdin.end()
        await peer.close()
        write('SitePeer.log', log)
        if (portable && child) assert.equal(child.exitCode, 0)
      }
    }
    // Avoid leaving an obstacle in the next player's route.
    send('setblock ' + chestPos + ' minecraft:air')
    const soak = soakMs ? await sampleSession(soakMs, call, progress) : undefined
    session()
    return { actual, protocol: registry.version.version, ids, verified, soak }
  } catch (err) {
    send('data get entity ' + username + ' Inventory')
    if (chestPos) send('data get block ' + chestPos + ' Items')
    await delay(400)
    try { await callText('list-inventory') } catch {}
    throw err
  } finally {
    write(username + '.log', trace + '\n' + stderr)
    const child = transport._process
    if (child && child.exitCode === null) child.stdin.end()
    await client.close()
    if (portable && child) assert.equal(child.exitCode, 0, 'Portable client did not exit normally')
  }
}
