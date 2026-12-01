import test from 'ava';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);

test('26.2 spectator insertion preserves outgoing packet IDs and payloads', t => {
  const output = execFileSync(process.execPath, ['--test', fileURLToPath(new URL('../tools/serverbound-26.2-regression.mjs', import.meta.url))], {
    encoding: 'utf8', timeout: 30000, windowsHide: true
  });
  t.regex(output, /(?:pass 2|# pass 2)/);
});

for (const [script, count] of [['game-lifecycle-regression.js', 4], ['time-regression.js', 2], ['upstream-september-regression.js', 14]] as const) {
  test(`pinned Mineflayer passes ${script}`, t => {
    const output = execFileSync(process.execPath, ['--test', require.resolve(`#game-runtime/tools/${script}`)], {
      encoding: 'utf8', timeout: 30000, windowsHide: true
    });
    t.regex(output, new RegExp(`(?:pass ${count}|# pass ${count})`));
  });
}
test('native installer fails closed before overwriting unknown data', t => {
  const output = execFileSync(process.execPath, ['--test', fileURLToPath(new URL('../tools/data-install-regression.mjs', import.meta.url))], {
    encoding: 'utf8', timeout: 30000, windowsHide: true
  });
  t.regex(output, /(?:pass 1|# pass 1)/);
});

test('pinned Mineflayer clears replaced container lid state', t => {
  const output = execFileSync(process.execPath, [require.resolve('#game-runtime/tools/block-actions-regression.js')], {
    encoding: 'utf8', timeout: 30000, windowsHide: true
  });
  t.regex(output, /5 block-action regressions passed/);
});
