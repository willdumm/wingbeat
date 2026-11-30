import Storage from 'expo-sqlite/kv-store';
import { readStored, removeStored } from '@/lib/stored-state';

jest.mock('expo-sqlite/kv-store', () => {
  const map = new Map<string, string>();
  return {
    __esModule: true,
    default: {
      map,
      getItemSync: jest.fn((k: string) => map.get(k) ?? null),
      setItemAsync: async (k: string, v: string) => { map.set(k, v); },
      multiRemove: async (keys: string[]) => { keys.forEach((k) => map.delete(k)); },
    },
  };
});

const store = Storage as unknown as { map: Map<string, string>; getItemSync: jest.Mock };
const parseCount = (stored: unknown) => (typeof stored === 'number' ? stored : 0);

test('a key is read from the store once, then from memory', () => {
  store.map.set('a', '3');
  expect(readStored('a', parseCount)).toBe(3);
  store.map.set('a', '4');
  expect(readStored('a', parseCount)).toBe(3);
  expect(store.getItemSync.mock.calls.filter(([k]) => k === 'a')).toHaveLength(1);
});

test('what doesn’t parse reads as the parse function’s default', () => {
  store.map.set('b', '{not json');
  expect(readStored('b', parseCount)).toBe(0);
});

test('a removed key is gone from the store and from memory', async () => {
  store.map.set('c', '5');
  expect(readStored('c', parseCount)).toBe(5);
  await removeStored(['c']);
  expect(store.map.has('c')).toBe(false);
  expect(readStored('c', parseCount)).toBe(0);
});
