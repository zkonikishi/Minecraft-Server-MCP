// Offline exporter. Never loads a server or writes to an existing installation.
import { readFileSync, mkdirSync, writeFileSync, lstatSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { dungeon } from '../dist/tools/dungeon.js'
import { generateBlueprint } from './blueprint-pack.mjs'

export function exportDungeon (source, output) {
  const stat = lstatSync(source)
  if (!stat.isFile() || stat.size > 32768) throw Error('Use a local dungeon JSON file up to 32 KiB')
  const input = JSON.parse(readFileSync(source, 'utf8').replace(/^\uFEFF/, ''))
  const { design, plan } = dungeon(input)
  const { mythicMobsYaml, ...bindings } = plan
  mkdirSync(output)
  const write = (file, data) => writeFileSync(join(output, file), data, {flag: 'wx'})
  write('blueprint.json', JSON.stringify(design.cells.map(({ x, y, z, block }) => ({ x, y, z, block }))))
  const pack = generateBlueprint(join(output, 'blueprint.json'), join(output, 'datapack'))
  if (design.blueprintId !== pack.blueprintId) throw Error('Unexpected geometry mismatch')
  if (mythicMobsYaml) write('MCP_' + plan.id + '.yml', mythicMobsYaml)
  write('bindings.json', JSON.stringify({ ...bindings, pack }, null, 2))
  const describe = t => t.mob ? t.trigger + ' · ' + t.mob + ' × ' + t.count + ' (radius 0)' : t.trigger
  const xyz = p => [p.x, p.y, p.z].join(', ')
  write('README.md', [
    '# ' + plan.id + ' · MythicMobs / MythicDungeons', '',
    '仅在空白测试世界预览。数据包可能覆盖同坐标方块；不含插件或存档。请先备份。',
    '1. 空地放置未旋转的 blueprint.json，或自行安装 datapack 后手工替换命令中的 X Y Z：\n   `' + pack.command + '`。',
    '2. ' + (mythicMobsYaml ? '将生成的 YML 检查后新增到 plugins/MythicMobs/Mobs/，避免同名 ID。' : '全部使用已有怪物。'),
    '   另需已有 ID：' + (plan.references.join(', ') || '无') + '。在测试服检查怪物是否能加载。',
    '3. 在安装了这两款插件的 MythicDungeons 编辑器中手工绑定。坐标均加上原点；入口 ' + xyz(plan.entrance) + '。使用默认难度、每个触发器只执行一次。', '',
    ...plan.bindings.map(b => '- 房间 ' + b.room + ' 波次 ' + b.wave + '，位置 ' + xyz(b.at) + '：' + describe(b.after) + ' → Mob Spawner · ' + b.mob + ' × ' + b.amount),
    '- ' + describe(plan.finish.after) + ' → Finish Dungeon，全队通关。出口标记 ' + xyz(plan.exit) + '，离开落点需另设。', '',
    'bindings.json 是人工配置清单，不能覆盖 functions.yml。请逐波验证计数、死亡重开和多人通关。'
  ].join('\n') + '\n')
  return { dungeonId: plan.id, rooms: plan.rooms, waves: plan.bindings.length, ...pack }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4) throw Error('Usage: node tools/dungeon-pack.mjs INPUT.json NEW_OUTPUT_DIR')
  console.log(JSON.stringify(exportDungeon(resolve(process.argv[2]), resolve(process.argv[3]))))
}
