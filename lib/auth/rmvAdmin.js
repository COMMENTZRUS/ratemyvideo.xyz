export function isRmvAdmin(privyUserId) {
  const raw = process.env.RMV_ADMIN_PRIVY_USER_IDS || "";
  if (!privyUserId || !raw.trim()) return false;
  return new Set(
    raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  ).has(privyUserId);
}
