import { createContext, useContext, useSyncExternalStore } from 'react';
import type { App } from '../app/app';
import type { Store } from '../engine/store';

export const AppContext = createContext<App | null>(null);

export function useApp(): App {
  const app = useContext(AppContext);
  if (!app) throw new Error('AppContext missing');
  return app;
}

/** Subscribes a component to a coarse engine store (never per-frame state). */
export function useStore<T>(store: Store<T>): T {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
