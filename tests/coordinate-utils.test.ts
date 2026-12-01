import test from 'ava';
import { z } from 'zod';
import { coordinateFields } from '../src/tools/coordinate-utils.js';

const coordinates = z.object(coordinateFields);
test('shared coordinate schema accepts numeric strings', t => {
  t.deepEqual(coordinates.parse({ x: '10', y: '64.5', z: '-3' }), { x: 10, y: 64.5, z: -3 });
});

test('shared coordinate schema rejects nonfinite coordinates', t => {
  for (const key of ['x', 'y', 'z']) {
    for (const invalid of [NaN, Infinity, -Infinity, 'abc']) {
      t.false(coordinates.safeParse({ x: 1, y: 2, z: 3, [key]: invalid }).success);
    }
  }
});
