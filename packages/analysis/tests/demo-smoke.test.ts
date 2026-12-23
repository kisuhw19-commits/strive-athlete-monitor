// CLI 데모가 에러 없이 돌아가고 기대한 선수 상태를 만들어내는지 스모크 테스트.
import { describe, expect, it } from "vitest";
import { runDemo, formatOverview } from "../../../demo/run-demo.js";

describe("demo/run-demo — smoke", () => {
  it("11명 선수, 실행 시 에러 없음", () => {
    const o = runDemo();
    expect(o.player_count).toBe(11);
    expect(o.team_id).toBe("FC Strive");
  });

  it("선수 B (급증) → ACWR danger 또는 caution", () => {
    const o = runDemo();
    const b = o.players.find((p) => p.player_id === "B-Chanhee")!;
    expect(["danger", "caution"]).toContain(b.acwr_label);
  });

  it("선수 D (통증 입력) → medical_consult_recommended", () => {
    const o = runDemo();
    const d = o.players.find((p) => p.player_id === "D-Mongyu")!;
    expect(d.medical_consult).toBe(true);
    expect(d.status_color).toBe("red");
  });

  it("선수 E (최소 입력) → T4, advisory_only", () => {
    const o = runDemo();
    const e = o.players.find((p) => p.player_id === "E-Woosung")!;
    expect(e.tier).toBe("T4");
    expect(e.confidence).toBe("advisory_only");
  });

  it("formatOverview — 콘솔 출력 문자열에 필수 키워드", () => {
    const o = runDemo();
    const out = formatOverview(o);
    expect(out).toContain("FC Strive");
    expect(out).toContain("A-Minjun");
    expect(out).toContain("B-Chanhee");
    expect(out).toContain("[Tier 분포]");
    expect(out).toContain("[처방 상태]");
  });

  it("데모 콘솔 출력 (실행 시 vitest stdout 에 보임)", () => {
    const o = runDemo();
    // eslint-disable-next-line no-console
    console.log(formatOverview(o));
    expect(o.player_count).toBe(11);
  });

  // ── 결정 분기 노출 (11개 중 핵심 분기가 각 선수에게서 발화되는지) ──
  it("선수 F → 부하 증가 확인, 훈련은 자동으로 줄이지 않음", () => {
    const o = runDemo();
    const f = o.players.find((p) => p.player_id === "F-Minsoo")!;
    expect(f.decision_path).toContain("load_increase_check");
    expect(f.load_check).toBe("increase");
    expect(f.prescription_state).toBe("regular");
    expect(f.status_color).toBe("yellow");
  });

  it("선수 G → acwr_under_training 분기", () => {
    const o = runDemo();
    const g = o.players.find((p) => p.player_id === "G-Taewoong")!;
    expect(g.decision_path).toContain("acwr_under_training");
    expect(g.prescription_state).toBe("regular");
  });

  it("선수 H → flags_ge_2 분기 (medical 없음)", () => {
    const o = runDemo();
    const h = o.players.find((p) => p.player_id === "H-Seungwoo")!;
    expect(h.decision_path).toContain("flags_ge_2");
    expect(h.prescription_state).toBe("off_day");
    expect(h.medical_consult).toBe(false);
  });

  it("선수 I → test_day 분기 (최우선)", () => {
    const o = runDemo();
    const i = o.players.find((p) => p.player_id === "I-Hyunwoo")!;
    expect(i.decision_path).toContain("test_day");
    expect(i.prescription_state).toBe("off_day");
  });

  it("선수 J → injury_mild_recovery 분기 (-20%)", () => {
    const o = runDemo();
    const j = o.players.find((p) => p.player_id === "J-Donghyun")!;
    expect(j.decision_path).toContain("injury_mild_recovery");
    expect(j.volume_adjustment_pct).toBe(-20);
    expect(j.medical_consult).toBe(true);
  });

  it("선수 K → medical + 복합 플래그 (medical trigger 확정)", () => {
    // medical_plus_flags_ge_2 분기는 prescription-regression R-05 fixture 로 검증.
    // 데모 K 는 persistent hrv_low 가 과거 baseline 부족으로 발동 어려워
    // recovery 로 떨어질 수 있음 — medical trigger 만 확정.
    const o = runDemo();
    const k = o.players.find((p) => p.player_id === "K-Sungmin")!;
    expect(k.medical_consult).toBe(true);
    expect(["recovery", "off_day"]).toContain(k.prescription_state);
    expect(k.flag_types.length).toBeGreaterThanOrEqual(2);
  });
});
