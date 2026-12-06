import { describe, expect, it } from "vitest";
import { detectValdCsvType, parseGpsDailyCsv, tokenizeCsv } from "../src/index.js";

// DAILY_GPS_DEMO.csv 원본 (명세 §5.1) — 쉼표 포함 숫자는 "..." 로 감쌈
const GPS_HEADER =
  '뛴 시간 (min),뛴 거리 (m),HSR 거리 (m),Sprint 거리 (m),Sprint 횟수 (times),Medium Acceleration 횟수 (times),Medium Deceleration 횟수 (times),ACD Load,최고 속도 (km/h),분당 뛴 거리 (m/min),RPE';

const GPS_ROW =
  '75.5,"5,233.1",420.3,150.0,12,45,38,2129,31.2,69.3,7';

describe("CSV tokenizer — quoted 필드 처리", () => {
  it("쉼표 포함 quoted 필드 분리", () => {
    const t = tokenizeCsv('a,"5,233.1",b');
    expect(t[0]).toEqual(["a", "5,233.1", "b"]);
  });

  it("이스케이프된 큰따옴표", () => {
    const t = tokenizeCsv('a,"He said ""hi""",b');
    expect(t[0]).toEqual(["a", 'He said "hi"', "b"]);
  });

  it("CRLF / LF 모두 지원", () => {
    const t = tokenizeCsv("a,b\r\nc,d\nе,f");
    expect(t).toHaveLength(3);
    expect(t[0]).toEqual(["a", "b"]);
    expect(t[1]).toEqual(["c", "d"]);
  });
});

describe("parseGpsDailyCsv — CSV-01 ~ CSV-10 시나리오 (§5.2)", () => {
  it("CSV-01: 원본 순서, 모든 컬럼 정상 매핑", () => {
    const r = parseGpsDailyCsv(`${GPS_HEADER}\n${GPS_ROW}`);
    expect(r.errors).toEqual([]);
    expect(r.rows).toHaveLength(1);
    const row = r.rows[0]!;
    expect(row.session_duration_min).toBe(75.5);
    expect(row.total_distance_m).toBe(5233.1);  // 쉼표 제거
    expect(row.hsr_distance_m).toBe(420.3);
    expect(row.sprint_distance_m).toBe(150.0);
    expect(row.sprint_count).toBe(12);
    expect(row.mean_acc_count).toBe(45);
    expect(row.mean_dec_count).toBe(38);
    expect(row.acd_load).toBe(2129);
    expect(row.peak_velocity_kmh).toBe(31.2);
    expect(row.rpe).toBe(7);
    expect(r.unmapped_columns).toEqual([]);
  });

  it("CSV-02: ACD Load 를 첫 컬럼으로 이동해도 헤더 기반 매핑으로 정상", () => {
    const header =
      'ACD Load,뛴 시간 (min),뛴 거리 (m),HSR 거리 (m),Sprint 거리 (m),Sprint 횟수 (times),Medium Acceleration 횟수 (times),Medium Deceleration 횟수 (times),최고 속도 (km/h),분당 뛴 거리 (m/min),RPE';
    const row = '2129,75.5,"5,233.1",420.3,150.0,12,45,38,31.2,69.3,7';
    const r = parseGpsDailyCsv(`${header}\n${row}`);
    expect(r.rows[0]!.acd_load).toBe(2129);
    expect(r.rows[0]!.session_duration_min).toBe(75.5);
    expect(r.rows[0]!.rpe).toBe(7);
  });

  it("CSV-03: 모든 컬럼 역순도 정상", () => {
    const header = GPS_HEADER.split(",").reverse().join(",");
    const row = GPS_ROW.split(/,(?=(?:(?:[^"]*"){2})*[^"]*$)/)
      .reverse()
      .join(",");
    const r = parseGpsDailyCsv(`${header}\n${row}`);
    expect(r.rows[0]!.session_duration_min).toBe(75.5);
    expect(r.rows[0]!.acd_load).toBe(2129);
    expect(r.rows[0]!.rpe).toBe(7);
  });

  it("CSV-04: 필수 컬럼(ACD Load) 제거 → acd_load=null, 나머지 정상", () => {
    const header =
      '뛴 시간 (min),뛴 거리 (m),HSR 거리 (m),Sprint 거리 (m),Sprint 횟수 (times),Medium Acceleration 횟수 (times),Medium Deceleration 횟수 (times),최고 속도 (km/h),분당 뛴 거리 (m/min),RPE';
    const row = '75.5,"5,233.1",420.3,150.0,12,45,38,31.2,69.3,7';
    const r = parseGpsDailyCsv(`${header}\n${row}`);
    expect(r.rows[0]!.acd_load).toBeNull();
    expect(r.rows[0]!.session_duration_min).toBe(75.5);
    expect(r.rows[0]!.rpe).toBe(7);
  });

  it("CSV-05: 미지 컬럼 추가 → unmapped_columns 에 포함", () => {
    const header = `${GPS_HEADER},실험 측정값 (xyz)`;
    const row = `${GPS_ROW},99.9`;
    const r = parseGpsDailyCsv(`${header}\n${row}`);
    expect(r.unmapped_columns).toEqual(["실험 측정값 (xyz)"]);
    expect(r.rows[0]!.rpe).toBe(7);
    expect(r.errors).toEqual([]);
  });

  it("CSV-06: 쉼표 포함 숫자 파싱 성공", () => {
    const r = parseGpsDailyCsv(`${GPS_HEADER}\n${GPS_ROW}`);
    expect(r.rows[0]!.total_distance_m).toBe(5233.1);
  });

  it('CSV-07: RPE "-" 값 → null 처리', () => {
    const row = '75.5,"5,233.1",420.3,150.0,12,45,38,2129,31.2,69.3,-';
    const r = parseGpsDailyCsv(`${GPS_HEADER}\n${row}`);
    expect(r.rows[0]!.rpe).toBeNull();
  });

  it("CSV-08: 빈 CSV (헤더만) → rows=[], warning empty_data", () => {
    const r = parseGpsDailyCsv(GPS_HEADER);
    expect(r.rows).toEqual([]);
    expect(r.warnings).toContain("empty_data");
    expect(r.errors).toEqual([]);
  });

  it("CSV-09: 완전 빈 입력 → missing_header 에러", () => {
    const r = parseGpsDailyCsv("");
    expect(r.errors).toContain("missing_header");
    expect(r.rows).toEqual([]);
  });

  it("CSV-10: VALD CMJ 파일이 들어오면 not_gps_csv 에러 + detected_type=CMJ", () => {
    const valdHeader =
      "Test Type,Jump Height (Imp-Mom) [cm],Peak Power (W),Date";
    const valdRow = "CMJ,38.2,4500,2026-11-22";
    const r = parseGpsDailyCsv(`${valdHeader}\n${valdRow}`);
    expect(r.errors).toContain("not_gps_csv");
    expect(r.detected_type).toBe("CMJ");
    expect(r.rows).toEqual([]);
  });
});

describe("parseGpsDailyCsv — 보조 케이스", () => {
  it("정수 필드는 Math.trunc 적용 (sprint_count '12.9' → 12)", () => {
    const row = '75.5,"5,233.1",420.3,150.0,12.9,45,38,2129,31.2,69.3,7';
    const r = parseGpsDailyCsv(`${GPS_HEADER}\n${row}`);
    expect(r.rows[0]!.sprint_count).toBe(12);
  });

  it("빈 셀은 null", () => {
    const row = '75.5,"5,233.1",420.3,150.0,,45,38,2129,31.2,69.3,7';
    const r = parseGpsDailyCsv(`${GPS_HEADER}\n${row}`);
    expect(r.rows[0]!.sprint_count).toBeNull();
  });

  it("전체 빈 줄은 skip", () => {
    const r = parseGpsDailyCsv(`${GPS_HEADER}\n\n${GPS_ROW}\n\n`);
    expect(r.rows).toHaveLength(1);
  });

  it("여러 행 파싱", () => {
    const row2 = '60.0,"3,100.5",250.0,80.0,8,30,25,1500,28.5,51.7,6';
    const r = parseGpsDailyCsv(`${GPS_HEADER}\n${GPS_ROW}\n${row2}`);
    expect(r.rows).toHaveLength(2);
    expect(r.rows[1]!.total_distance_m).toBe(3100.5);
    expect(r.rows[1]!.rpe).toBe(6);
  });

  it("raw_row_index 가 원본 행 번호 유지 (헤더=0, 첫 데이터=1)", () => {
    const r = parseGpsDailyCsv(`${GPS_HEADER}\n${GPS_ROW}`);
    expect(r.rows[0]!.raw_row_index).toBe(1);
  });

  it("'분당 뛴 거리' 컬럼은 저장 선택 — unmapped 에도 포함 안됨", () => {
    const r = parseGpsDailyCsv(`${GPS_HEADER}\n${GPS_ROW}`);
    expect(r.unmapped_columns).not.toContain("분당 뛴 거리 (m/min)");
  });
});

describe("detectValdCsvType — §5.3 VALD 자동 감지", () => {
  it("CMJ 시그니처 감지", () => {
    expect(detectValdCsvType(["Test Type", "Jump Height (Imp-Mom) [cm]"])).toBe("CMJ");
  });

  it("CMRJ 가 CMJ 보다 먼저 감지 (더 구체적)", () => {
    // 가령 CMRJ 파일은 CMJ 토큰도 가질 수 있음
    expect(
      detectValdCsvType([
        "Jump Height (Imp-Mom) [cm]",
        "Rebound RSI (Flight Time / Contact Time)",
      ]),
    ).toBe("CMRJ");
  });

  it("Nordic 시그니처", () => {
    expect(detectValdCsvType(["L Max Force (N)", "R Max Force (N)", "Test"])).toBe(
      "Nordic",
    );
  });

  it("IMTP 시그니처", () => {
    expect(detectValdCsvType(["Peak Vertical Force [N]"])).toBe("IMTP");
  });

  it("Forceframe 는 2개 토큰 모두 필요", () => {
    expect(detectValdCsvType(["Direction", "Shoulder IR/ER"])).toBe("Forceframe");
    expect(detectValdCsvType(["Direction"])).toBeNull();
  });

  it("30m sprint 시그니처", () => {
    expect(detectValdCsvType(["Split1", "Cumulative1", "Velocity1"])).toBe(
      "30m_sprint",
    );
  });

  it("GPS 헤더는 감지 안됨 (null)", () => {
    expect(detectValdCsvType(["뛴 시간 (min)", "ACD Load"])).toBeNull();
  });

  it("빈 배열 → null", () => {
    expect(detectValdCsvType([])).toBeNull();
  });
});
