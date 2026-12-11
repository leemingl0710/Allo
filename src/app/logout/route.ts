import { signOut } from "@/auth";

/** 세션은 있지만 DB에 사용자가 없을 때(탈퇴, DB 교체 등) 세션을 지우고 로그인으로 보낸다 */
export async function GET() {
  await signOut({ redirectTo: "/login" });
}
