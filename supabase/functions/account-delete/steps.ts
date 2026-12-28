// 계정 삭제 순서. 실제 연결은 index.ts 가 넣어 주고, 시험은 supabase/functions/tests/account-delete.test.ts
//
//   1. 비밀번호 확인  2. 지울 수 있는 계정인지 확인  3. 저장 공간의 파일  4. 기록과 로그인 계정(한 번에)  5. WHOOP 연결 해제
//
// 4번까지는 하나라도 실패하면 멈춘다. 로그인 계정이 남아 있어 다시 시도할 수 있다.
// 5번은 실패해도 삭제는 끝난 것이다. 토큰이 이미 지워져 우리 쪽에서는 더 이상 기록을 가져오지 못한다.

export interface WhoopToken { access_token: string; refresh_token: string; token_expires_at: string }
export interface StoredFile { bucket: string; path: string }
export interface Answer { ok: boolean; error?: string; message?: string }
export interface Plan extends Answer { files?: StoredFile[]; whoop?: WhoopToken[] }

export interface Deps {
  checkPassword(password: string): Promise<"ok" | "wrong" | "error">;
  plan(): Promise<Plan | null>;
  removeFiles(bucket: string, paths: string[]): Promise<boolean>;
  deleteRecords(): Promise<Answer | null>;
  revokeWhoop(token: WhoopToken): Promise<boolean>;
  log(text: string): void;
}

export type Result = { status: number; body: Answer };
const fail = (status: number, error: string, message: string): Result => ({ status, body: { ok: false, error, message } });
const LATER = "삭제하지 못했습니다. 기록은 그대로 있습니다. 잠시 뒤 다시 시도해 주세요.";

export async function deleteAccount(password: unknown, d: Deps): Promise<Result> {
  if (typeof password !== "string" || !password) return fail(400, "password_required", "비밀번호를 입력해 주세요.");
  const checked = await d.checkPassword(password);
  if (checked === "wrong") return fail(400, "wrong_password", "비밀번호가 맞지 않습니다.");
  if (checked === "error") return fail(503, "try_later", "잠시 뒤 다시 시도해 주세요.");

  const plan = await d.plan();
  if (!plan) return fail(500, "plan_failed", LATER);
  if (!plan.ok) return fail(403, plan.error ?? "not_allowed", plan.message ?? LATER);

  const byBucket = new Map<string, string[]>();
  for (const f of plan.files ?? []) byBucket.set(f.bucket, [...(byBucket.get(f.bucket) ?? []), f.path]);
  for (const [bucket, paths] of byBucket) {
    for (let i = 0; i < paths.length; i += 100) {
      if (!await d.removeFiles(bucket, paths.slice(i, i + 100))) { d.log("files failed"); return fail(500, "files_failed", LATER); }
    }
  }

  const done = await d.deleteRecords();
  if (!done?.ok) { d.log("records failed"); return fail(done ? 403 : 500, done?.error ?? "delete_failed", done?.message ?? LATER); }

  for (const token of plan.whoop ?? []) {
    if (!await d.revokeWhoop(token).catch(() => false)) d.log("whoop revoke failed");
  }
  return { status: 200, body: { ok: true } };
}
