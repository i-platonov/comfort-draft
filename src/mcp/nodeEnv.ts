/**
 * The design store persists itself to `localStorage`, which Node doesn't have. The headless
 * server keeps its project in memory and writes it to a file itself, so this stand-in just
 * swallows the store's own writes. Import this before anything that creates a store.
 */
const storage = {
  getItem: () => null,
  setItem: () => undefined,
  removeItem: () => undefined,
  clear: () => undefined,
  key: () => null,
  length: 0,
};

Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
