import 'mineflayer-pathfinder';

// Preserve the installed movement class instead of shadowing it with a constructor-only stub.
declare module 'mineflayer-pathfinder' {
  interface Movements {
    liquidCost: number;
  }
}
