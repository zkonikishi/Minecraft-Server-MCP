import test from 'ava';
import { createRequire } from 'node:module';
import type { ServerConfig } from '../src/config.js';
import { viaRecipeOptions } from '../src/via-recipes.js';

const config: ServerConfig = {
  host:'127.0.0.1', port:25565, auth:'offline', username:'Test',
  connectionMode:'via-plugin', version:'1.20.6', backendVersion:'26.4'
};
const req = createRequire(import.meta.url);

test('Via recipe override is limited to the tested 1.20.6 translated routes', t => {
  for (const mode of ['native', 'via-proxy', 'via-server-mod'] as const) {
    t.deepEqual(viaRecipeOptions({...config, connectionMode:mode}, '1.20.6'), {});
  }
  for (const version of ['1.20.5','1.20.1','1.21.4','26.4',undefined]) {
    t.deepEqual(viaRecipeOptions(config, version), {});
  }
  for (const backendVersion of ['26.3','26.4.2','26.4.1-rc-1',undefined]) {
    t.deepEqual(viaRecipeOptions({...config, backendVersion}, '1.20.6'), {});
  }
  t.notDeepEqual(viaRecipeOptions({...config, backendVersion:'26.4.1'}, '1.20.6'), {});
});

test('766: the proxy adapter route uses the verified recipe schema only on 26.4.1', t => {
  const route = {...config, connectionMode:'via-proxy' as const, backendVersion:'26.4.1'};
  t.deepEqual(viaRecipeOptions(route, '1.20.6'), viaRecipeOptions(config, '1.20.6'));
  t.deepEqual(viaRecipeOptions(route, '1.21.11'), {});
  t.deepEqual(viaRecipeOptions({...route, backendVersion:'26.4'}, '1.20.6'), {});
  t.deepEqual(viaRecipeOptions({...route, connectionMode:'via-server-mod'}, '1.20.6'), {});
});

test('766: a translated stonecutting recipe leaves the next shaped recipe aligned', t => {
  const data = req('minecraft-data')('1.20.6');
  const original = JSON.stringify(data.protocol);
  const opts = viaRecipeOptions({...config, backendVersion:'26.4.1'}, '1.20.6');
  t.is(JSON.stringify(data.protocol), original);
  const parser = req('minecraft-protocol').createDeserializer({
    state:'play', version:'1.20.6', isServer:false, ...opts
  });
  const packet = Buffer.from('7702' +
    '0161130001010600000288050000' +
    '016200000202020000000001ac02000000', 'hex');
  const {data: decoded, metadata} = parser.parsePacketBuffer(packet);
  t.is(metadata.size, packet.length);
  const [first, second] = decoded.params.recipes;
  t.is(first.type, 'minecraft:stonecutting');
  t.is(first.data.result.itemCount, 2);
  t.is(second.type, 'minecraft:crafting_shaped');
  t.is(second.data.result.itemId, 300);
  t.throws(() => parser.parsePacketBuffer(packet.subarray(0, -1)));
});

test('766: unlocking stone preserves the smelting payload and next recipe', t => {
  const parser = req('minecraft-protocol').createDeserializer({
    state:'play', version:'1.20.6', isServer:false, ...viaRecipeOptions(config,'1.20.6')
  });
  const packet = Buffer.from('7702' +
    '063030313437360f00010101230000010100003dcccccdc801' +
    '0161130001010600000288050000','hex');
  const {data,metadata} = parser.parsePacketBuffer(packet);
  t.is(metadata.size,packet.length);
  const [smelt,cut]=data.params.recipes;
  t.is(smelt.type,'minecraft:smelting');
  t.is(smelt.data.cookTime,200);
  t.is(smelt.data.result.itemId,1);
  t.is(cut.type,'minecraft:stonecutting');
  t.throws(()=>parser.parsePacketBuffer(packet.subarray(0,-1)));
});
