import test from 'ava';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { artifact, hosts, checkHashes, ready, loginBlock, block, pass } = require('../scripts/portable-qa/gates.cjs');

test('portable artifact and platform fingerprints are independent gates', t => {
  t.notThrows(() => checkHashes(artifact.sha256, hosts.Folia.sha256, 'Folia'));
  t.throws(() => checkHashes(artifact.sha256, hosts.Paper.sha256, 'Folia'));
  t.throws(() => checkHashes('wrong', hosts.Folia.sha256, 'Folia'));
  t.throws(() => checkHashes(artifact.sha256, hosts.Folia.sha256, 'unknown'));
});

test('Done alone, wrong build and wildcard listeners do not constitute readiness', t => {
  const boot = '[bootstrap] Loading Folia 26.3-30-ver/26.3.x for Minecraft 26.3\n';
  const done = 'Done (14.2s)!';
  const local = [{ address: '127.0.0.1' }];
  t.true(ready(boot + done, 'Folia', local));
  t.false(ready(done, 'Folia', local));
  t.false(ready(boot, 'Folia', local));
  t.false(ready(boot.replace('-30-', '-300-') + done, 'Folia', local));
  t.false(ready(boot + done, 'Paper', local));
  t.false(ready(boot + done, 'Folia', []));
  t.false(ready(boot + done, 'Folia', [...local, { address: '0.0.0.0' }]));
});

test('server login evidence is player-bound and floors negative coordinates after stripping ANSI', t => {
  const line = '[Folia Region Scheduler Thread #0/INFO]: PortableProbe[/127.0.0.1:50001] logged in with entity id 3 at ([minecraft:overworld]\u001b[33m-6.5\u001b[0m, -60.0, 5.5)';
  t.deepEqual(loginBlock(line), [-7, -60, 5]);
  t.deepEqual(block('Current position: (-7, -60, 5)'), loginBlock(line));
  t.is(loginBlock(line.replace('PortableProbe', 'AnotherPlayer')), null);
  t.is(loginBlock('PortableProbe joined the game'), null);
  t.throws(() => block('Current position: unknown'));
});

test('successful observations cannot conceal forced exit or an occupied port', t => {
  const r = { observationsComplete: true, clientExit: 0, hostExit: 0, clientForced: false, hostForced: false, portReleased: true };
  t.true(pass(r));
  for (const delta of [{ clientExit: 1 }, { clientForced: true }, { hostForced: true }, { hostExit: null },
    { portReleased: false }, { observationsComplete: false }, { failure: 'mismatch' }]) {
    t.false(pass({ ...r, ...delta }));
  }
});
