import test from 'ava';
import {registry,requireBlocks,families,commandIssue,checkLine,target,hasBlock} from '../src/version-rules.js';
import {catalog,recommend} from '../src/tools/catalog.js';
import {deepClient} from '../src/version-family.js';
import {importBlueprint} from '../src/tools/blueprint-model.js';
import {OPERATION_NAMES,accessDecision} from '../src/operation-policy.js';
import {applyProtocolCompatibility,getSupportedMinecraftVersions} from '../src/protocol-compatibility.js';

const old={server:'1.21',client:'26.4.1',via:true};
test('patch registry is independent of 778, protocol and world version retained',t=>{
  applyProtocolCompatibility({targetVersion:'26.4.1'});
  const current=registry('26.4.1');
  t.is(current.version.version,779);t.is(current.version.dataVersion,5141);
  t.is(registry('26.4').version.version,778);t.is(registry('26.4').version.dataVersion,5136);
  t.true(deepClient({version:'26.4.1',protocolVersion:779}));
  t.false(deepClient({version:'26.4.1',protocolVersion:778}));
  t.false(deepClient({version:'26.4',protocolVersion:779}));
  t.true(getSupportedMinecraftVersions().includes('26.4.1'));
  t.deepEqual(Object.values(families()).flat().sort(),getSupportedMinecraftVersions().sort());
});
test('via rules use the backend for commands and the intersection for palettes',t=>{
  const actual=target({host:'localhost',port:25565,username:'Test',auth:'offline',version:'26.4.1',connectionMode:'via-plugin',backendVersion:'1.21'});
  t.deepEqual(actual,old);
  t.throws(()=>requireBlocks(old,['packed_ice_bricks']));
  t.throws(()=>requireBlocks({...old,server:'26.4.1',client:'1.21'},['packed_ice_bricks']));
  t.notThrows(()=>requireBlocks(old,['minecraft:stone','oak_stairs[facing=west]']));
  t.false(hasBlock('1.21','oak_stairs[facing=up]'));
  t.false(hasBlock('1.21','oak_stairs[facing=west,facing=north]'));
  t.throws(()=>checkLine({...old,server:undefined},'say test'));
  t.throws(()=>registry('26.4.100'));
});
for(const line of ['/waypoint list','minecraft:waypoint list','/execute as @s run waypoint list',
  '/setblock ~ ~ ~ packed_ice_bricks','/fill 1 2 3 4 5 6 minecraft:packed_ice_bricks',
  '/execute as @s run setblock ~ ~ ~ packed_ice_bricks','give @s packed_ice_bricks','summon frostbite',
  'execute positioned 0 64 0 run function mcp_projects:demo']){
  test('older backend blocks '+line,t=>{
    t.throws(()=>checkLine(old,line));
    t.is(commandIssue('26.4.1',line),null);
  });
}
test('old vanilla commands and text are not mistaken for newer commands',t=>{
  t.is(commandIssue('1.21','say /waypoint list'),null);
  t.is(commandIssue('1.21','/setblock ~ ~ ~ minecraft:stone'),null);
  t.is(commandIssue('1.21','gamemode survival'),null);
  t.truthy(commandIssue('1.21','say a\n/waypoint list'));
});
test('catalog returns attributed links, no mirrored files or duplicate operations',t=>{
  t.is(catalog.length,16);t.is(new Set(catalog.map(c=>c.url)).size,catalog.length);
  for(const c of catalog){
    t.regex(c.url,/^https:\/\/www\.schemcraft\.com\/schematics\/[a-z0-9-]+$/);
    t.true(c.free);t.is(c.author,'BuildSchem');t.regex(c.license,/^CC BY/);
    t.true(c.size.split('x').map(Number).reduce((a,b)=>a*b)>32768);
  }
  t.is(new Set(OPERATION_NAMES).size,OPERATION_NAMES.length);
  for(const name of ['recommend-blueprints','check-version'])t.true(accessDecision('restricted',name).allowed);
  t.is(recommend('unrecognized kind').choices.length,0);
});
for(const query of ['书房','现代别墅','中式住宅','城堡','塔','桥','仓库','音乐厅','火车站','帆船','红石']){
  test('selectable offline designs for '+query,t=>{
    const options=recommend(query,old).choices;
    t.true(options.length>=3);
    const local=options.flatMap(c=>'choice' in c?[importBlueprint(c.choice.args)]:[]);
    t.true(local.length>=2);
    t.is(new Set(local.map(bp=>bp.blueprintId)).size,local.length);
    for(const bp of local)t.notThrows(()=>requireBlocks(old,new Set(bp.cells.map(c=>c.block))));
    t.is(recommend(query,old,1).choices.length,1);
  });
}
