/** Just enough of a browser for the store and settings to load in Node. */
export class FakeStorage implements Storage {
  private map = new Map<string, string>();
  constructor(saved: Record<string, string> = {}) {
    Object.entries(saved).forEach(([k, v]) => this.map.set(k, v));
  }
  get length() {
    return this.map.size;
  }
  key = (i: number) => [...this.map.keys()][i] ?? null;
  getItem = (k: string) => this.map.get(k) ?? null;
  setItem = (k: string, v: string) => void this.map.set(k, String(v));
  removeItem = (k: string) => void this.map.delete(k);
  clear = () => this.map.clear();
}

const media = { matches: false, addEventListener() {}, removeEventListener() {} };
const stand = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
stand('localStorage', new FakeStorage());
stand('CSS', { escape: (s: string) => s });
stand('document', { documentElement: { classList: { add() {}, toggle() {} }, dataset: {}, style: {} }, querySelector: () => null });
stand('window', { innerWidth: 1280, innerHeight: 800, location: { search: '' }, screen: { width: 1280, height: 800 }, matchMedia: () => media });
