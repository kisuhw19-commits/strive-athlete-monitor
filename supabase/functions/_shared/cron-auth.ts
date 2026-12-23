// 서버 전용 Edge Function 의 호출자 확인.
// 허용: service_role 키(수동 실행) 또는 DB 예약이 보내는 x-cron-secret (morning-schedule.sql)
// 공개된 anon 키로는 실행되지 않는다. config.toml 에서 verify_jwt=false 인 함수는 반드시 호출해야 한다.

interface RpcClient {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
}

export async function isServerCaller(req: Request, supa: RpcClient, serviceKey: string): Promise<boolean> {
  const bearer = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (serviceKey && bearer === serviceKey) return true;
  const secret = req.headers.get("x-cron-secret") ?? "";
  if (!secret) return false;
  const { data, error } = await supa.rpc("verify_cron_secret", { p_secret: secret });
  return !error && data === true;
}

/** body.player_ids 가 있으면 그 선수만. 없으면 null = 전체 */
export function requestedPlayers(body: unknown): string[] | null {
  const ids = (body as { player_ids?: unknown } | null)?.player_ids;
  return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : null;
}
