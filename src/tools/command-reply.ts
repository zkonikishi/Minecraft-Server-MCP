import type { MessageStore, StoredMessage } from '../message-store.js';

const QUIET_MS = 250;
type Outcome = { kind: 'matched' | 'timeout' | 'interrupted'; messages: StoredMessage[] };
type Clock = {
  now: () => number;
  schedule: (callback: () => void, delay: number) => () => void;
};
type Session = {
  current: () => boolean;
  observeLoss: (interrupt: () => void) => () => void;
};
const realClock: Clock = {
  now: () => performance.now(),
  schedule: (callback, delay) => {
    const timer = setTimeout(callback, delay);
    return () => clearTimeout(timer);
  }
};

/** Collect only messages added after subscription; silence is relative to the most recent line. */
export function observeCommandReply(
  store: MessageStore, send: () => void, match: string | undefined, timeoutMs: number, clock: Clock = realClock, session?: Session
): Promise<Outcome> {
  const needle = match?.toLowerCase();
  const maximum = store.getMaxMessages();
  return new Promise((resolve, reject) => {
    const rows: { message: StoredMessage; matches: boolean }[] = [];
    const deadline = clock.now() + timeoutMs;
    let matching = 0, finished = false;
    let stopObserving: (() => void) | undefined;
    let stopSession: (() => void) | undefined;
    let cancelTimeout: (() => void) | undefined;
    let cancelQuiet: (() => void) | undefined;

    const cleanup = () => {
      finished = true;
      stopObserving?.();
      stopSession?.();
      cancelQuiet?.();
      cancelTimeout?.();
    };
    const finish = (kind: Outcome['kind']) => {
      if (finished) return;
      if (kind !== 'interrupted' && session && !session.current()) kind = 'interrupted';
      cleanup();
      resolve({ kind, messages: kind === 'interrupted' ? [] : rows.map(row => row.message) });
    };
    if (session) {
      if (!session.current()) { finish('interrupted'); return; }
      stopSession = session.observeLoss(() => finish('interrupted'));
      if (finished) { stopSession(); return; }
    }
    // Register first so even an immediate response is included; a same-ms prior message is not.
    stopObserving = store.observeAdded(message => {
      if (finished) return;
      if (session && !session.current()) { finish('interrupted'); return; }
      const at = clock.now();
      if (at >= deadline) { finish('timeout'); return; }
      const matches = !needle || message.content.toLowerCase().includes(needle);
      rows.push({ message, matches });
      if (matches) matching++;
      if (rows.length > maximum && rows.shift()?.matches) matching--;
      cancelQuiet?.();
      cancelQuiet = undefined;
      const quietBy = at + QUIET_MS;
      if (matching > 0 && quietBy < deadline) {
        const quiet = () => {
          const now = clock.now();
          if (now >= deadline) { finish('timeout'); return; }
          if (now < quietBy) { cancelQuiet = clock.schedule(quiet, Math.ceil(quietBy - now)); return; }
          finish('matched');
        };
        cancelQuiet = clock.schedule(quiet, QUIET_MS);
      }
    });
    cancelTimeout = clock.schedule(() => finish('timeout'), timeoutMs);
    try {
      send();
    } catch (error) {
      if (!finished) {
        cleanup();
        reject(error);
      }
    }
  });
}
