import test from 'ava';
import { describeFailure } from '../src/connection-failure.js';

test('classify login failures without retaining provider details', t => {
  for (const [code, kind] of Object.entries({
    AbortError: 'cancelled', ETIMEDOUT: 'timeout', ENOTFOUND: 'network',
    invalid_grant: 'authentication', unrecognised: 'unknown'
  })) {
    const result = describeFailure({code, message: 'private-example'});
    t.is(String(result.kind), kind);
    t.false(JSON.stringify(result).includes('private-example'));
  }
  t.is(describeFailure('ETIMEDOUT', true).kind, 'server-rejected');
  t.is(describeFailure(new Error('timed out')).kind, 'timeout');
  t.is(describeFailure(null).kind, 'unknown');
});
