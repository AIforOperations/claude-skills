import { cookies } from "next/headers";
import { cookieNameFor, readSessionToken, verifySessionToken, type Role } from "@/lib/auth";

export async function hasRole(role: Role): Promise<boolean> {
  const jar = await cookies();
  return verifySessionToken(jar.get(cookieNameFor(role))?.value, role);
}

// The name the signed-in person of the client's team gave at sign-in, or null when there is
// no valid client session. A client session always carries a name, so null means "sign in".
export async function clientName(): Promise<string | null> {
  const jar = await cookies();
  return readSessionToken(jar.get(cookieNameFor("client"))?.value, "client")?.name ?? null;
}
