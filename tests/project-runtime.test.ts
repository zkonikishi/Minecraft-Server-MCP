import test from 'ava';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

test('game runtime belongs to the project and has no standalone Mineflayer installation', t => {
  const req = createRequire(import.meta.url);
  t.is(req.resolve('#game-runtime'), fileURLToPath(new URL('../game-runtime/index.js', import.meta.url)));
  const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
  t.false(Object.keys(lock.packages).some(k => /(^|\/)node_modules\/mineflayer$/.test(k)));
  t.is(req('minecraft-data')('26.3').version.version, 777);
});
