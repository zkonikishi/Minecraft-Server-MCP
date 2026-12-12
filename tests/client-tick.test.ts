import test from 'ava';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import { mock } from 'node:test';
import minecraftData from 'minecraft-data';

const require = createRequire(import.meta.url);
const inject = require('../game-runtime/lib/plugins/physics.js');
const { Vec3 } = require('runtime-vec3');

for (const version of ['1.8.8', '1.21.11', '26.2']) {
  test.serial(version + ': movement heartbeat respects tick boundaries and configuration', t => {
    const writes: string[] = [];
    const registry = minecraftData(version);
    const wire = Object.assign(new EventEmitter(), {
      state: 'play', write: (name: string) => writes.push(name)
    });
    let loaded = true;
    const bot = Object.assign(new EventEmitter(), {
      version, registry, isAlive: true, supportFeature: registry.supportFeature, _client: wire,
      blockAt: () => loaded ? {} : null,
      entity: { position: new Vec3(0, 64, 0), velocity: new Vec3(0, 0, 0) }
    });
    inject(bot, { physicsEnabled: false });
    let now = 2000;
    let step!: () => void;
    try {
      mock.method(performance, 'now', () => now);
      mock.method(globalThis, 'setInterval', (fn: () => void) => { step = fn; return null; });
      bot.emit('login');
      wire.emit('position', { x: 2, y: 64, z: 3, yaw: 0, pitch: 0, teleportId: 1, flags: 0 });
      const tick = () => { now += 50; step(); };
      tick();
      if (version === '1.8.8') {
        t.false(writes.includes('tick_end'));
        t.true(writes.includes('position_look'));
        return;
      }
      t.deepEqual(writes.splice(0), ['teleport_confirm', 'position_look', 'tick_end']);
      tick();
      t.deepEqual(writes.splice(0), ['position', 'tick_end']);
      loaded = false;
      tick();
      t.deepEqual(writes.splice(0), ['tick_end']);
      wire.state = 'configuration';
      tick();
      t.deepEqual(writes, []);
    } finally {
      mock.restoreAll();
      bot.emit('end');
    }
  });
}
