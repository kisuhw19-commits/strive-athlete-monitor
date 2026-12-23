// 관리자 로그인 확인 — 토큰을 Supabase 인증 서버에 물어 진짜인지 확인한 뒤 이메일을 비교한다.
// 토큰 안의 이메일만 읽으면 누구나 꾸며 낼 수 있으므로 그렇게 하지 않는다. 확인하지 못하면 항상 막는다.

export interface AuthServer {
  url: string;
  anonKey: string;
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
}

export async function isAdminCaller(req: Request, adminEmail: string, server: AuthServer): Promise<boolean> {
  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!jwt || !adminEmail || !server.url || !server.anonKey) return false;
  try {
    const resp = await (server.fetch ?? fetch)(`${server.url}/auth/v1/user`, {
      headers: { apikey: server.anonKey, Authorization: `Bearer ${jwt}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok) return false;
    const user = await resp.json() as { email?: string; email_confirmed_at?: string | null };
    return !!user.email_confirmed_at && (user.email ?? "").toLowerCase() === adminEmail.toLowerCase();
  } catch {
    return false;
  }
}
