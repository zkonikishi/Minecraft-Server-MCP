export type FailureKind = 'cancelled' | 'timeout' | 'network' | 'server-rejected' | 'authentication' | 'unknown';

const advice: Record<FailureKind, string> = {
  cancelled: 'Login cancelled. Start a new connection when ready.',
  timeout: 'Connection timed out. Check network availability and try again.',
  network: 'Check the configured host, port and network connection.',
  'server-rejected': 'The server rejected the connection. Check access and client version with the operator.',
  authentication: 'Sign in again using the selected account provider.',
  unknown: 'Connection failed. Check the server and client configuration.'
};

// Do not return provider responses, account details or user-controlled error text.
export function describeFailure(error: unknown, rejected = false) {
  const e = error as {code?: unknown; message?: unknown; name?: unknown} | null;
  const text = [e?.code, e?.name, e?.message, error].filter(v => typeof v === 'string').join(' ');
  let kind: FailureKind = 'unknown';
  if (rejected) kind = 'server-rejected';
  else if (/aborterror|cancel[le]*d|authorization_declined/i.test(text)) kind = 'cancelled';
  else if (/etimedout|timed?\s*out|expired_token/i.test(text)) kind = 'timeout';
  else if (/econnrefused|econnreset|enotfound|eai_again|enetunreach|ehostunreach|fetch failed/i.test(text)) kind = 'network';
  else if (/authentication failed|invalid_grant|invalid session|unauthorized/i.test(text)) kind = 'authentication';
  return {kind, advice: advice[kind]};
}
