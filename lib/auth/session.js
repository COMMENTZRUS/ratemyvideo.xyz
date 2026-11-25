import { cookies } from "next/headers";
import {
  SESSION_TTL_SECONDS,
  signSessionToken,
  verifySessionToken,
} from "./sessionToken.js";

const COOKIE_NAME = "rmv_session";

export { signSessionToken, verifySessionToken };

export async function createSession(payload) {
  const jar = await cookies();
  jar.set(COOKIE_NAME, signSessionToken(payload), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: SESSION_TTL_SECONDS,
    path: "/",
  });
}

export async function clearSession() {
  const jar = await cookies();
  jar.delete(COOKIE_NAME);
}

export async function getSession() {
  const jar = await cookies();
  const value = jar.get(COOKIE_NAME)?.value;
  return verifySessionToken(value);
}
