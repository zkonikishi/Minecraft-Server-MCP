// Offline exporter. Never loads a server or writes to an existing installation.
import { readFileSync, mkdirSync, writeFileSync, lstatSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { dungeon } from '../dist/tools/dungeon.js'
import { generateBlueprint } from './blueprint-pack.mjs'

import { gzipSync } from 'node:zlib'
import nbt from 'prismarine-nbt'
import minecraftData from 'minecraft-data'
import { importBlueprint } from '../dist/tools/blueprint-model.js'

// Sponge v3: X is the fast axis, then Z, then Y. No entities or block NBT.
function schematic ({size, cells}) {
  const {x, y, z} = size
  const palette = new Map([['minecraft:air',0]])
  const indices = new Uint16Array(x*y*z)
  for (const cell of cells) {
    const name = 'minecraft:' + cell.block
    if (!palette.has(name)) palette.set(name,palette.size)
    indices[cell.x + x*(cell.z + z*cell.y)] = palette.get(name)
  }
  const bytes = []
  for (let index of indices) {
    while (index >= 128) {
      bytes.push((index & 127)-128)
      index >>>= 7
    }
    bytes.push(index)
  }
  const Schematic = nbt.comp({
    Version: nbt.int(3), DataVersion: nbt.int(minecraftData('26.4').version.dataVersion),
    Width: nbt.short(x), Height: nbt.short(y), Length: nbt.short(z),
    Offset: nbt.intArray([0,0,0]),
    Blocks: nbt.comp({
      Palette: nbt.comp(Object.fromEntries([...palette].map(([name,id])=>[name,nbt.int(id)]))),
      Data: nbt.byteArray(bytes)
    })
  })
  return gzipSync(nbt.writeUncompressed(nbt.comp({Schematic})))
}

export function exportDungeon (source, output) {
  const stat = lstatSync(source)
  if (!stat.isFile() || stat.size > 32768) throw Error('Use a local dungeon JSON file up to 32 KiB')
  const input = JSON.parse(readFileSync(source, 'utf8').replace(/^\uFEFF/, ''))
  const { design, plan } = dungeon(input)
  const { mythicMobsYaml, skillsYaml, itemsYaml, dropTablesYaml, ...bindings } = plan
  mkdirSync(output)
  const write = (file, data) => writeFileSync(join(output, file), data, {flag: 'wx'})
  write('blueprint.json', JSON.stringify(design.cells.map(({ x, y, z, block }) => ({ x, y, z, block }))))
  const file = plan.id + '.schem'
  write(file,schematic(design))
  if (importBlueprint({file},resolve(output)).blueprintId !== design.blueprintId) throw Error('Schematic round trip mismatch')
  const pack = generateBlueprint(join(output, 'blueprint.json'), join(output, 'datapack'))
  if (design.blueprintId !== pack.blueprintId) throw Error('Unexpected geometry mismatch')
  const name = 'MCP_' + plan.id
  const files = { mobs: mythicMobsYaml, skills: skillsYaml, items: itemsYaml, droptables: dropTablesYaml }
  const folder = join('MythicMobs','packs',name)
  const hasPack = Object.values(files).some(Boolean)
  if (hasPack) {
    for (const [sub, yaml] of Object.entries(files)) {
      if (!yaml) continue
      mkdirSync(join(output,folder,sub),{ recursive:true })
      write(join(folder,sub,name + '.yml'),yaml)
    }
    write(join(folder,'packinfo.yml'), "Name: " + name + "\nVersion: '1.0'\n")
  }
  write('bindings.json', JSON.stringify({ ...bindings, pack }, null, 2))
  if(plan.automation) write(plan.id+'.bridge.json', JSON.stringify(plan.automation,null,2))
  const describe = t => t.mob ? t.trigger + ' · ' + t.mob + ' × ' + t.count + ' (radius 0)' : t.trigger
  const xyz = p => [p.x, p.y, p.z].join(', ')
  write('README.md', [
    '# ' + plan.id + ' · MythicMobs / MythicDungeons', '',
    '仅在空白测试世界预览。数据包可能覆盖同坐标方块；不含插件或存档。请先备份。',
    '1. 空地放置未旋转的 blueprint.json，或自行安装 datapack 后手工替换命令中的 X Y Z：\n   `' + pack.command + '`。',
    '   WorldEdit 方案：复制 ' + file + ' 到 plugins/WorldEdit/schematics/，在新建的空白副本编辑世界依次用 //schem load ' + file + ' 和 //paste -a，检查最低角与坐标偏移。只选一种建造方式。',
    '2. ' + (hasPack ? '将 MythicMobs/packs/' + name + ' 作为新目录放入 plugins/MythicMobs/packs/，检查同名 ID，不要重复安装单独的 YML。' : '全部使用已有怪物。'),
    '   需要：' + plan.requirements.plugins.join(', ') + '。此包不含插件。',
    '   外部技能：' + (plan.requirements.skills.join(', ') || '无') + '；模型：' + (plan.requirements.models.join(', ') || '无') + '；MMOItems：' + (plan.requirements.mmoItems.join(', ') || '无') + '。',
    '   另需已有 ID：' + (plan.references.join(', ') || '无') + '。在测试服检查怪物是否能加载。',
    '3. 在 /md edit <副本名> 编辑世界中，入口相对坐标 ' + xyz(plan.entry.spawn) + '，站在方块中心朝 +X 使用 /md setspawn。默认不设大厅。若使用 /md setlobby，另需绑定 Start Dungeon，不能用 Dungeon Start 触发器替代。',
    ...(plan.automation ? [
      '4. 自动模式：安装 MCPDungeonBridge，将 '+plan.id+'.bridge.json 复制为 plugins/MCPDungeonBridge/plans/<副本名>.json；名字必须与地图名一致。使用全新经典副本，保留玩家背包，不启用大厅和掉落冷却，不另绑刷怪、结算或奖励。完整重启后进入实例。',
      '5. 队员需留在副本内至通关。奖励直接进背包，背包满时掉在队员脚下。领取后 /md leave，所有人离开销毁实例后可重开。'
    ] : [
    '4. 按下面的清单在编辑器中手动绑定，所有坐标都要加上粘贴原点。默认难度，每个触发器只执行一次。编辑完 /md leave，等待保存完成，在外部设置 /md setexit <副本名>，再 /md play <副本名>。', '',
    ...plan.bindings.map(b => '- 房间 ' + b.room + ' 波次 ' + b.wave + '，位置 ' + xyz(b.at) + '：' + describe(b.after) + ' → Mob Spawner · ' + b.mob + ' × ' + b.amount),
    ...(plan.reward ? ['- ' + describe(plan.reward.after) + ' → Loot Table Rewards，表名 ' + plan.reward.table + '，全队每人一次。请按本服配置核对 GiveLootAfterCompletion 和 GiveUntakenLoot，验证全员领取；奖励 GUI 未领完时不要提前传出。'] : []),
    '- ' + describe(plan.finish.after) + ' → Finish Dungeon，' + (plan.reward ? '延迟 ' + plan.finish.delayTicks + ' tick，关闭 Leave Dungeon 并另设领奖后出口，' : '') + '全队通关。出口标记 ' + xyz(plan.exit) + '，离开落点需另设。', '',
    'bindings.json 是人工配置清单，不能覆盖 functions.yml。请逐波验证计数、死亡重开和多人通关。'
    ])
  ].join('\n') + '\n')
  return { dungeonId: plan.id, rooms: plan.rooms, waves: plan.bindings.length, ...pack }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4) throw Error('Usage: node tools/dungeon-pack.mjs INPUT.json NEW_OUTPUT_DIR')
  console.log(JSON.stringify(exportDungeon(resolve(process.argv[2]), resolve(process.argv[3]))))
}
