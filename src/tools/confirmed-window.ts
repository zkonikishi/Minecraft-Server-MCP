import { setTimeout as delay } from 'node:timers/promises';
import type { Bot } from '#game-runtime';

type Screen = NonNullable<Bot['currentWindow']>;

export function assertOpen(bot: Bot, screen: Screen) {
  if (bot.currentWindow !== screen || screen.selectedItem) {
    throw new Error('Window replaced or cursor occupied; inspect again');
  }
}

export async function syncScreen(bot: Bot, screen: Screen, balance?: () => boolean) {
  const ready = () => {
    if (bot.currentWindow !== screen) throw new Error('Window replaced; inspect again');
    return !screen.selectedItem;
  };
  // A transfer can still receive a full snapshot from an earlier click.
  // Never send a sync with an occupied cursor, or follow a replaced window.
  if (balance && !await awaitBalance(ready)) throw new Error('Cursor still occupied; inspect before retrying');
  assertOpen(bot, screen);
  await (bot as Bot & { _syncWindow: (screen: Screen) => Promise<void> })._syncWindow(screen);
  if (balance && !await awaitBalance(() => ready() && balance())) {
    throw new Error('Container transfer unconfirmed; inspect both inventories before retrying');
  }
  assertOpen(bot, screen);
}

/** A full-window snapshot can precede the final slot correction. Never repeat the click. */
export async function awaitBalance(matches: () => boolean) {
  for (let i = 0; i < 20; i++) {
    if (matches()) return true;
    await delay(50);
  }
  return matches();
}
