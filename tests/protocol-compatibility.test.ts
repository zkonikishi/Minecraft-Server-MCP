import test from 'ava';
import minecraftData from 'minecraft-data';
import { applyProtocolCompatibility, getSupportedMinecraftVersions, NATIVE_PROTOCOL_TARGET_VERSION } from '../src/protocol-compatibility.js';

test('getSupportedMinecraftVersions includes 26.3 compatibility target', (t) => {
  const modules = {
    mineflayerVersion: {
      testedVersions: ['1.21.11'],
      latestSupportedVersion: '1.21.11'
    },
    minecraftData: {
      versionsByMinecraftVersion: {
        pc: {
          '1.21.11': {
            minecraftVersion: '1.21.11',
            version: 774,
            dataVersion: 4671,
            majorVersion: '1.21'
          },
          [NATIVE_PROTOCOL_TARGET_VERSION]: {
            minecraftVersion: NATIVE_PROTOCOL_TARGET_VERSION,
            version: 777,
            dataVersion: 5023,
            majorVersion: NATIVE_PROTOCOL_TARGET_VERSION
          }
        }
      },
      versions: {
        pc: [
          {
            minecraftVersion: '1.21.11',
            version: 774,
            dataVersion: 4671,
            majorVersion: '1.21'
          }
        ]
      },
      data: {
        pc: {
          '1.21.11': { blocks: {} },
          [NATIVE_PROTOCOL_TARGET_VERSION]: { blocks: {} }
        }
      },
      registry: {
        pc: {
          '1.21.11': { blocks: {} },
          [NATIVE_PROTOCOL_TARGET_VERSION]: { blocks: {} }
        }
      },
      supportedVersions: {
        pc: ['1.21.11']
      },
      postNettyVersionsByProtocolVersion: {
        pc: {
          774: [
            {
              minecraftVersion: '1.21.11',
              version: 774,
              dataVersion: 4671,
              majorVersion: '1.21'
            }
          ],
          777: [
            {
              minecraftVersion: NATIVE_PROTOCOL_TARGET_VERSION,
              version: 777,
              dataVersion: 5023,
              majorVersion: NATIVE_PROTOCOL_TARGET_VERSION
            }
          ]
        }
      }
    },
    minecraftProtocol: {
      supportedVersions: ['1.21.11']
    }
  };
  applyProtocolCompatibility({
    modules
  });
  const supportedVersions = getSupportedMinecraftVersions(modules);

  t.true(supportedVersions.includes(NATIVE_PROTOCOL_TARGET_VERSION));
  t.true(supportedVersions.includes('1.21.11'));
  t.is(supportedVersions.filter((version) => version === NATIVE_PROTOCOL_TARGET_VERSION).length, 1);
  t.true(Object.prototype.hasOwnProperty.call(modules.minecraftData.registry.pc, NATIVE_PROTOCOL_TARGET_VERSION));
  t.true(modules.mineflayerVersion.latestSupportedVersion === NATIVE_PROTOCOL_TARGET_VERSION);
  t.true(modules.minecraftData.supportedVersions.pc.includes(NATIVE_PROTOCOL_TARGET_VERSION));
});

test('compatibility refuses to alias 26.3 to an older registry', (t) => {
  const modules = {
    mineflayerVersion: { testedVersions: ['1.21.11'], latestSupportedVersion: '1.21.11' },
    minecraftData: {
      versionsByMinecraftVersion: { pc: {} },
      versions: { pc: [] },
      data: { pc: {} },
      registry: { pc: { '1.21.11': { blocks: {} } } },
      supportedVersions: { pc: ['1.21.11'] },
      postNettyVersionsByProtocolVersion: { pc: {} }
    },
    minecraftProtocol: { supportedVersions: ['1.21.11'] }
  };

  const error = t.throws(() => applyProtocolCompatibility({ modules }));
  t.regex(error.message, /protocol 777/);
  t.deepEqual(modules.mineflayerVersion.testedVersions, ['1.21.11']);
  t.false(Object.prototype.hasOwnProperty.call(modules.minecraftData.registry.pc, NATIVE_PROTOCOL_TARGET_VERSION));
});

test('applying compatibility does not duplicate protocol lists', (t) => {
  const modules = {
    mineflayerVersion: {
      testedVersions: ['1.21.11', NATIVE_PROTOCOL_TARGET_VERSION],
      latestSupportedVersion: NATIVE_PROTOCOL_TARGET_VERSION
    },
    minecraftData: {
      versionsByMinecraftVersion: {
        pc: {
          '1.21.11': {
            minecraftVersion: '1.21.11',
            version: 774,
            dataVersion: 4671,
            majorVersion: '1.21'
          },
          [NATIVE_PROTOCOL_TARGET_VERSION]: {
            minecraftVersion: NATIVE_PROTOCOL_TARGET_VERSION,
            version: 777,
            dataVersion: 5023,
            majorVersion: NATIVE_PROTOCOL_TARGET_VERSION
          }
        }
      },
      versions: {
        pc: [
          {
            minecraftVersion: '1.21.11',
            version: 774,
            dataVersion: 4671,
            majorVersion: '1.21'
          },
          {
            minecraftVersion: NATIVE_PROTOCOL_TARGET_VERSION,
            version: 777,
            dataVersion: 5023,
            majorVersion: NATIVE_PROTOCOL_TARGET_VERSION
          }
        ]
      },
      data: {
        pc: {
          '1.21.11': { blocks: {} },
          [NATIVE_PROTOCOL_TARGET_VERSION]: { blocks: {} }
        }
      },
      registry: {
        pc: {
          '1.21.11': { blocks: {} },
          [NATIVE_PROTOCOL_TARGET_VERSION]: { blocks: {} }
        }
      },
      supportedVersions: {
        pc: ['1.21.11', NATIVE_PROTOCOL_TARGET_VERSION]
      },
      postNettyVersionsByProtocolVersion: {
        pc: {
          777: [
            {
              minecraftVersion: NATIVE_PROTOCOL_TARGET_VERSION,
              version: 777,
              dataVersion: 5023,
              majorVersion: NATIVE_PROTOCOL_TARGET_VERSION
            }
          ]
        }
      }
    },
    minecraftProtocol: {
      version: {
        supportedVersions: ['1.21.11', NATIVE_PROTOCOL_TARGET_VERSION]
      },
      supportedVersions: ['1.21.11', NATIVE_PROTOCOL_TARGET_VERSION]
    }
  };
  applyProtocolCompatibility({
    modules
  });

  const supportedVersions = getSupportedMinecraftVersions(modules);
  t.is(supportedVersions.filter((version) => version === NATIVE_PROTOCOL_TARGET_VERSION).length, 1);
  t.is(supportedVersions.length, 2);
});

test('supported versions query includes 26.3 after default apply', (t) => {
  applyProtocolCompatibility();
  const versions = getSupportedMinecraftVersions();
  t.true(versions.includes(NATIVE_PROTOCOL_TARGET_VERSION));
  t.true((versions.filter((version) => version === NATIVE_PROTOCOL_TARGET_VERSION).length) >= 1);
  t.true(minecraftData.versionsByMinecraftVersion.pc?.[NATIVE_PROTOCOL_TARGET_VERSION]?.minecraftVersion === NATIVE_PROTOCOL_TARGET_VERSION);
  t.true(minecraftData.supportedVersions.pc.includes(NATIVE_PROTOCOL_TARGET_VERSION));
});

test('26.2 entity metadata serializer ids match the native registry order', (t) => {
  applyProtocolCompatibility();
  const protocol = JSON.stringify(minecraftData('26.2').protocol);

  t.true(protocol.includes('"22":"cat_sound_variant"'));
  t.true(protocol.includes('"24":"cow_sound_variant"'));
  t.true(protocol.includes('"29":"pig_sound_variant"'));
  t.true(protocol.includes('"31":"chicken_sound_variant"'));
  t.true(protocol.includes('"34":"painting_variant"'));
  t.false(protocol.includes('"30":"painting_variant"'));
});

test('native 26.4 is available without teaching protocol 778 to the legacy codec', t => {
  applyProtocolCompatibility();
  t.notThrows(() => applyProtocolCompatibility({ targetVersion: '26.4' }));
  t.true(getSupportedMinecraftVersions().includes('26.4'));
  t.is(minecraftData('26.4').version.version, 778);
  t.throws(() => applyProtocolCompatibility({targetVersion:'26.5'}), {message:/Unsupported native target/});
});
