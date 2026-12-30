export function isRmvAdmin(sessionOrPrivyUserId) {
  const raw = process.env.RMV_ADMIN_PRIVY_USER_IDS || "";
  if (!sessionOrPrivyUserId || !raw.trim()) return false;
  let privyUserId = "";
  if (typeof sessionOrPrivyUserId === "object") {
    if (sessionOrPrivyUserId.authSource && sessionOrPrivyUserId.authSource !== "creator") {
      return false;
    }
    privyUserId = String(sessionOrPrivyUserId.privyUserId || "").trim();
  } else {
    privyUserId = String(sessionOrPrivyUserId).trim();
  }
  if (!privyUserId) return false;
  return new Set(
    raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  ).has(privyUserId);
}
