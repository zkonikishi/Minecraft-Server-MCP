import { randomUUID } from 'node:crypto';

export interface HeldAction {
  readonly id: string;
  readonly name: string;
  release(): void;
}

export interface ActiveAction {
  readonly id: string;
  readonly name: string;
  readonly exclusive: boolean;
  session: object;
}

export type AcquireResult =
  | { ok: true; action: ActiveAction }
  | { ok: false; reason: string };

/**
 * Coordinates one bot's actions.  State is keyed by the live bot object (or the
 * connection object while no bot exists), so independent bots never block one
 * another and replacing a bot never lets an old action release a new permit.
 */
export class ActionCoordinator {
  private readonly states = new WeakMap<object, Map<string, ActiveAction>>();

  private state(session: object): Map<string, ActiveAction> {
    let active = this.states.get(session);
    if (!active) {
      active = new Map();
      this.states.set(session, active);
    }
    return active;
  }

  acquire(session: object, name: string, exclusive: boolean): AcquireResult {
    const active = this.state(session);
    for (const other of active.values()) {
      if (exclusive || other.exclusive) {
        return { ok: false, reason: `${other.name} is running` };
      }
    }
    const action: ActiveAction = { id: randomUUID(), name, exclusive, session };
    active.set(action.id, action);
    return { ok: true, action };
  }

  /** Move an in-flight permit to the bot that resulted from its initial connection. */
  rebind(action: ActiveAction, session: object): boolean {
    if (action.session === session) return true;
    const target = this.state(session);
    for (const other of target.values()) {
      if (other === action) continue;
      if (action.exclusive || other.exclusive) return false;
    }
    this.remove(action);
    action.session = session;
    target.set(action.id, action);
    return true;
  }

  release(action: ActiveAction): void {
    // Remove only our own record from the state that currently owns it. A new
    // bot session has a different map, so an old finally cannot release it.
    this.remove(action);
  }

  private remove(action: ActiveAction): void {
    const active = this.states.get(action.session);
    if (active?.get(action.id) === action) active.delete(action.id);
  }

  activeNames(session: object): string[] {
    return [...(this.states.get(session)?.values() ?? [])].map(action => action.name);
  }
}
