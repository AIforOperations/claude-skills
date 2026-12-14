// A very small stand-in for a React renderer, for tests that must click and type without a
// browser (the suite has no DOM). It calls the real components with working hooks, expands
// them into a tree of host elements, runs their effects, and re-renders after a state change.
// It covers only what this site's components use: useState, useRef, useCallback, useMemo,
// useEffect and useSyncExternalStore.
//
// Use, at the top of a test file:
//   vi.mock("react", async (orig) => {
//     const actual = await orig<typeof import("react")>();
//     const { hooksOver } = await import("./helpers/mini_react");
//     return { ...actual, ...hooksOver(actual) };
//   });
// Outside a mount() the hooks are React's own, so renderToStaticMarkup keeps working.
// This file must not import "react": the mock factory above loads it.

export type Host = { type: string; props: Record<string, unknown>; children: Node[] };
export type Node = Host | string;

type Slot = { value?: unknown; deps?: readonly unknown[]; cleanup?: unknown; setter?: unknown };
type Instance = { slots: Slot[] };
type Frame = { root: Root; inst: Instance; i: number };
type Fn = (...args: never[]) => unknown;

let frame: Frame | null = null;

function slot(): Slot {
  const f = frame!;
  const s = (f.inst.slots[f.i] ??= {});
  f.i += 1;
  return s;
}

function changed(a: readonly unknown[] | undefined, b: readonly unknown[] | undefined): boolean {
  if (!a || !b || a.length !== b.length) return true;
  return a.some((v, i) => !Object.is(v, b[i]));
}

export function hooksOver(actual: Record<string, unknown>) {
  const real = <T extends Fn>(name: string) => actual[name] as T;
  return {
    useState(initial: unknown) {
      if (!frame) return real<(i: unknown) => unknown>("useState")(initial);
      const root = frame.root;
      const s = slot();
      if (!("value" in s)) {
        s.value = typeof initial === "function" ? (initial as () => unknown)() : initial;
        s.setter = (next: unknown) => {
          const value = typeof next === "function" ? (next as (v: unknown) => unknown)(s.value) : next;
          if (Object.is(value, s.value)) return;
          s.value = value;
          root.dirty = true;
        };
      }
      return [s.value, s.setter];
    },
    useRef(initial: unknown) {
      if (!frame) return real<(i: unknown) => unknown>("useRef")(initial);
      const s = slot();
      if (!("value" in s)) s.value = { current: initial };
      return s.value;
    },
    useMemo(make: () => unknown, deps: readonly unknown[]) {
      if (!frame) return real<(m: () => unknown, d: readonly unknown[]) => unknown>("useMemo")(make, deps);
      const s = slot();
      if (!("value" in s) || changed(s.deps, deps)) {
        s.value = make();
        s.deps = deps;
      }
      return s.value;
    },
    useCallback(fn: unknown, deps: readonly unknown[]) {
      if (!frame) return real<(f: unknown, d: readonly unknown[]) => unknown>("useCallback")(fn, deps);
      const s = slot();
      if (!("value" in s) || changed(s.deps, deps)) {
        s.value = fn;
        s.deps = deps;
      }
      return s.value;
    },
    useEffect(effect: () => unknown, deps?: readonly unknown[]) {
      if (!frame) return real<(e: () => unknown, d?: readonly unknown[]) => unknown>("useEffect")(effect, deps);
      const s = slot();
      if ("value" in s && deps && !changed(s.deps, deps)) return undefined;
      s.value = true;
      s.deps = deps;
      frame.root.pending.push(() => {
        if (typeof s.cleanup === "function") (s.cleanup as () => void)();
        s.cleanup = effect();
      });
      return undefined;
    },
    useSyncExternalStore(subscribe: unknown, getSnapshot: () => unknown, getServerSnapshot?: () => unknown) {
      if (!frame) return real<(s: unknown, g: () => unknown, h?: () => unknown) => unknown>("useSyncExternalStore")(subscribe, getSnapshot, getServerSnapshot);
      return getSnapshot();
    },
  };
}

const FRAGMENT = Symbol.for("react.fragment");
type Element = { type: unknown; props: Record<string, unknown>; key?: string | null };
const isElement = (v: unknown): v is Element => !!v && typeof v === "object" && "type" in v && "props" in v;

export class Root {
  dirty = false;
  pending: (() => void)[] = [];
  tree: Node[] = [];
  private instances = new Map<string, Instance>();
  private seen = new Set<string>();

  constructor(private element: unknown) {
    this.update(true);
  }

  private expand(node: unknown, path: string): Node[] {
    if (node === null || node === undefined || typeof node === "boolean") return [];
    if (typeof node === "string" || typeof node === "number") return [String(node)];
    if (Array.isArray(node)) return node.flatMap((child, i) => this.expand(child, `${path}/${isElement(child) && child.key != null ? `k${child.key}` : i}`));
    if (!isElement(node)) throw new Error("mini_react: unsupported child");
    if (node.type === FRAGMENT) return this.expand(node.props.children, `${path}/f`);
    if (typeof node.type === "function") {
      const fn = node.type as (props: unknown) => unknown;
      const key = `${path}<${fn.name}>`;
      const inst = this.instances.get(key) ?? { slots: [] };
      this.instances.set(key, inst);
      this.seen.add(key);
      const outer = frame;
      frame = { root: this, inst, i: 0 };
      let out: unknown;
      try {
        out = fn(node.props);
      } finally {
        frame = outer;
      }
      return this.expand(out, key);
    }
    if (typeof node.type === "string") {
      return [{ type: node.type, props: node.props, children: this.expand(node.props.children, `${path}/${node.type}`) }];
    }
    throw new Error("mini_react: unsupported element type");
  }

  // Renders again while a handler or an effect has changed state.
  update(force = false): this {
    let rounds = 0;
    while ((force || this.dirty) && rounds < 50) {
      force = false;
      this.dirty = false;
      this.seen = new Set();
      this.tree = this.expand(this.element, "");
      for (const [key, inst] of this.instances) {
        if (this.seen.has(key)) continue;
        this.cleanup(inst);
        this.instances.delete(key);
      }
      const effects = this.pending;
      this.pending = [];
      for (const run of effects) run();
      rounds += 1;
    }
    if (rounds >= 50) throw new Error("mini_react: the render did not settle");
    return this;
  }

  private cleanup(inst: Instance): void {
    for (const s of inst.slots) {
      if (typeof s.cleanup === "function") (s.cleanup as () => void)();
      s.cleanup = undefined;
    }
  }

  unmount(): void {
    for (const inst of this.instances.values()) this.cleanup(inst);
    this.instances.clear();
    this.tree = [];
  }

  all(match: (node: Host) => boolean, from: Node[] = this.tree): Host[] {
    const out: Host[] = [];
    const walk = (nodes: Node[]) => {
      for (const n of nodes) {
        if (typeof n === "string") continue;
        if (match(n)) out.push(n);
        walk(n.children);
      }
    };
    walk(from);
    return out;
  }

  byId(id: string): Host {
    const found = this.all((n) => n.props.id === id);
    if (found.length !== 1) throw new Error(`mini_react: ${found.length} elements with id ${id}`);
    return found[0];
  }

  byClass(name: string, from?: Host): Host[] {
    return this.all((n) => hasClass(n, name), from ? from.children : this.tree);
  }
}

export function hasClass(node: Host, name: string): boolean {
  return typeof node.props.className === "string" && node.props.className.split(/\s+/).includes(name);
}

export function textOf(node: Node | Node[]): string {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(textOf).join("");
  return node.children.map(textOf).join("");
}

export function mount(element: unknown): Root {
  return new Root(element);
}

// Calls a handler the way the browser would, then settles the render.
export function fire(root: Root, node: Host, handler: string, event: unknown = {}): unknown {
  const fn = node.props[handler];
  if (typeof fn !== "function") throw new Error(`mini_react: no ${handler} on <${node.type}>`);
  const result = (fn as (e: unknown) => unknown)(event);
  root.update();
  return result;
}
