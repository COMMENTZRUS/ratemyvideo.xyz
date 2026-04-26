import crypto from "node:crypto";
import { cookies } from "next/headers";

const COOKIE_NAME = "rmv_session";
const SECRET = process.env.SESSION_SECRET || "dev_rmv_session_change_me";

function sign(payload) {
  const raw = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", SECRET).update(raw).digest("base64url");
  return `${raw}.${sig}`;
}

function unsign(token) {
  if (!token || !token.includes(".")) return null;
  const [raw, sig] = token.split(".");
  const expected = crypto.createHmac("sha256", SECRET).update(raw).digest("base64url");
  if (sig !== expected) return null;
  return JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
}

export async function createSession(payload) {
  const jar = await cookies();
  jar.set(COOKIE_NAME, sign(payload), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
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
  return unsign(value);
}
