// A stand-in for next/headers cookies(), so tests run the real session code against the
// cookies the real login route set. cookies() hands back the jar as it is when it is called,
// so two requests started one after the other each keep their own person's cookie.

type Jar = Map<string, string>;

// Kept on globalThis: after vi.resetModules() the mocked next/headers loads a second copy of
// this file, and both copies must see the same jar.
const state = globalThis as { __test_cookie_jar?: Jar };

export function useJar(jar: Jar = new Map()): Jar {
  state.__test_cookie_jar = jar;
  return jar;
}

export async function cookies() {
  const jar = state.__test_cookie_jar ?? new Map<string, string>();
  return {
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
  };
}

// The cookies a response set, as a jar.
export function jarFrom(res: Response): Jar {
  const jar: Jar = new Map();
  for (const line of res.headers.getSetCookie()) {
    const pair = line.split(";")[0];
    const eq = pair.indexOf("=");
    jar.set(pair.slice(0, eq), decodeURIComponent(pair.slice(eq + 1)));
  }
  return jar;
}

// Runs one request as the person whose jar this is.
export function as<T>(jar: Jar, request: () => Promise<T>): Promise<T> {
  state.__test_cookie_jar = jar;
  return request();
}
