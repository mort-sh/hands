/** Minimal external store compatible with React's useSyncExternalStore. */
export class Store<T> {
  private listeners = new Set<() => void>();

  constructor(private state: T) {}

  get = (): T => this.state;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  set(next: T): void {
    if (Object.is(next, this.state)) return;
    this.state = next;
    for (const fn of this.listeners) fn();
  }

  /** Shallow-merges a patch; notifies only if some field actually changed. */
  patch(p: Partial<T>): void {
    let changed = false;
    for (const k in p) {
      if (!Object.is(p[k], this.state[k])) {
        changed = true;
        break;
      }
    }
    if (changed) this.set({ ...this.state, ...p });
  }
}

/** Simple typed event emitter. */
export class Emitter<E extends Record<string, unknown>> {
  private map = new Map<keyof E, Set<(payload: never) => void>>();

  on<K extends keyof E>(type: K, fn: (payload: E[K]) => void): () => void {
    let set = this.map.get(type);
    if (!set) this.map.set(type, (set = new Set()));
    set.add(fn as (payload: never) => void);
    return () => set.delete(fn as (payload: never) => void);
  }

  emit<K extends keyof E>(type: K, payload: E[K]): void {
    const set = this.map.get(type);
    if (!set) return;
    for (const fn of set) (fn as (p: E[K]) => void)(payload);
  }
}
