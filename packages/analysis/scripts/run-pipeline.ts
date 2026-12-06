// Team batch pipeline runner CLI.
//
// 사용:
//   tsx packages/analysis/scripts/run-pipeline.ts --team fc-strive --date 2026-11-25
//   tsx packages/analysis/scripts/run-pipeline.ts  (team: 전체, date: today UTC)
//
// 전제: .env.local 에 SUPABASE_URL + SUPABASE_SERVICE_KEY 설정.

import {
  SupabasePlayerDataStore,
  supabaseConfigFromEnv,
  TeamPipelineRunner,
} from "../src/index.ts";

function parseArgs(argv: string[]): { teamId: string | null; date: string } {
  let teamId: string | null = null;
  let date = new Date().toISOString().slice(0, 10);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--team") teamId = argv[++i] ?? null;
    else if (a === "--date") date = argv[++i] ?? date;
  }
  return { teamId, date };
}

async function main(): Promise<void> {
  const { teamId, date } = parseArgs(process.argv.slice(2));
  const cfg = supabaseConfigFromEnv();
  if (!cfg.serviceKey) {
    console.error("ERROR: SUPABASE_SERVICE_KEY 필요 (RLS bypass).");
    process.exit(1);
  }
  const store = new SupabasePlayerDataStore(cfg);
  const runner = new TeamPipelineRunner(store);

  console.log(`[pipeline] team=${teamId ?? "(all)"} date=${date} — running...`);
  const t0 = Date.now();
  const summary = await runner.runForDate(teamId, date);
  const ms = Date.now() - t0;

  console.log("");
  console.log(
    `[pipeline] done in ${ms}ms · total=${summary.total_players} ok=${summary.succeeded} skipped=${summary.skipped} failed=${summary.failed}`,
  );
  for (const r of summary.results) {
    if (r.status === "ok") {
      console.log(`  ✓ ${r.player_id.padEnd(12)}  tier=${r.tier}  rx=${r.prescription}`);
    } else if (r.status === "skipped") {
      console.log(`  · ${r.player_id.padEnd(12)}  skipped (${r.reason})`);
    } else {
      console.log(`  ✗ ${r.player_id.padEnd(12)}  failed: ${r.error}`);
    }
  }
  if (summary.failed > 0) process.exit(2);
}

main().catch((err) => {
  console.error("FATAL", err);
  process.exit(1);
});
