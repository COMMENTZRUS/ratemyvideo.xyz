import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { getUserById } from "@/lib/db/repositories";

export async function GET() {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const user = await getUserById(session.userId);
  if (!user) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  return NextResponse.json({
    ok: true,
    user: {
      id: user.id,
      email: user.email || "",
      privyUserId: user.privy_user_id || user.privyUserId,
    },
  });
}
