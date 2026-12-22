// Team batch pipeline runner CLI.
//
// 사용:
//   tsx packages/analysis/scripts/run-pipeline.ts                       (전체 선수, 오늘 KST)
//   tsx packages/analysis/scripts/run-pipeline.ts --team mu16 --date 2026-12-22
//   tsx packages/analysis/scripts/run-pipeline.ts --days 2 --dry-run    (어제+오늘, 저장 안 함)
//
// 전제: 환경변수 SUPABASE_URL + SUPABASE_ANON_KEY + SUPABASE_SERVICE_KEY.
//
// ⚠ 저장소가 공개라 GitHub Actions 로그도 공개다. 선수 ID(실명 포함)·개별 결과·DB 응답 본문을
//   출력하지 않는다. 합계만 출력한다.

import {
  SupabasePlayerDataStore,
  supabaseConfigFromEnv,
  shiftDate,
  TeamPipelineRunner,
} from "../src/index.ts";

function kstToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date());
}

// 오류에서 요청 종류와 상태 코드만 남긴다. 그 밖의 문구는 개인정보가 섞일 수 있어 버린다.
function safeError(message: string): string {
  const m = /^supabase (GET|POST|PATCH) (\/rest\/v1\/[a-z0-9_/]+) → (\d{3})/.exec(message);
  if (m) return `${m[1]} ${m[2]} ${m[3]}`;
  const f = /^(compute[A-Za-z]+|resolve[A-Za-z]+):/.exec(message);
  return f ? `${f[1]} 오류` : "기타 오류";
}

function tally(keys: string[]): string {
  const c = new Map<string, number>();
  for (const k of keys) c.set(k, (c.get(k) ?? 0) + 1);
  return [...c].sort().map(([k, n]) => `${k}=${n}`).join(" ") || "-";
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const opt = (name: string): string | null => {
    const i = argv.indexOf(name);
    return i >= 0 ? (argv[i + 1] ?? null) : null;
  };
  const teamId = opt("--team");
  const end = opt("--date") ?? kstToday();
  const days = Math.min(28, Math.max(1, Number(opt("--days") ?? 1) || 1));
  const dryRun = argv.includes("--dry-run");

  const cfg = supabaseConfigFromEnv();
  if (!cfg.serviceKey) {
    console.error("ERROR: SUPABASE_SERVICE_KEY 필요 (RLS bypass).");
    process.exit(1);
  }
  const runner = new TeamPipelineRunner(new SupabasePlayerDataStore(cfg));

  let failed = 0;
  let total = 0;
  // 오래된 날짜부터 — 다음 날 분석이 전날 리포트(HRV 지속일 등)를 참조한다.
  for (let i = days - 1; i >= 0; i--) {
    const date = shiftDate(end, -i);
    const s = await runner.runForDate(teamId, date, { dryRun });
    failed += s.failed;
    total = s.total_players;
    console.log(
      `[pipeline]${dryRun ? " (저장 안 함)" : ""} date=${date} total=${s.total_players} ok=${s.succeeded} skipped=${s.skipped} failed=${s.failed}`,
    );
    const ok = s.results.flatMap((r) => (r.status === "ok" ? [r] : []));
    console.log(`  tier: ${tally(ok.map((r) => r.tier))}`);
    console.log(`  처방: ${tally(ok.map((r) => r.prescription))}`);
    console.log(`  제외: ${tally(s.results.flatMap((r) => (r.status === "skipped" ? [r.reason] : [])))}`);
    if (s.failed > 0) {
      console.log(`  실패: ${tally(s.results.flatMap((r) => (r.status === "failed" ? [safeError(r.error)] : [])))}`);
    }
  }
  if (total === 0) {
    console.error("ERROR: 분석 대상 선수가 0명입니다. 팀 ID 를 확인하세요.");
    process.exit(3);
  }
  if (failed > 0) process.exit(2);
}

main().catch((err) => {
  console.error("FATAL", safeError(err instanceof Error ? err.message : String(err)));
  process.exit(1);
});
