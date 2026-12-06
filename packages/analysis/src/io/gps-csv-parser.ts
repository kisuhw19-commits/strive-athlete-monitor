// GPS CSV 파서 — DAILY_GPS_DEMO.csv 한글 헤더 매핑 (§5.1 qa-strategy)
// 공식 11개 필드 매핑, quoted 쉼표 숫자, RPE "-" null, 미지 컬럼 수집, 에러 처리.
//
// 매핑 테이블(§5.1):
//   뛴 시간 (min)                             → session_duration_min
//   뛴 거리 (m)                               → total_distance_m        (쉼표 제거)
//   HSR 거리 (m)                              → hsr_distance_m
//   Sprint 거리 (m)                           → sprint_distance_m
//   Sprint 횟수 (times)                       → sprint_count            (integer)
//   Medium Acceleration 횟수 (times)          → mean_acc_count          (integer)
//   Medium Deceleration 횟수 (times)          → mean_dec_count          (integer)
//   ACD Load                                  → acd_load
//   최고 속도 (km/h)                          → peak_velocity_kmh
//   분당 뛴 거리 (m/min)                      → (computed, 저장 선택 — 매핑 대상 아님)
//   RPE                                       → rpe                     ("-" → null)

import { tokenizeCsv } from "./csv-tokenizer.js";
import { detectValdCsvType } from "./vald-detector.js";
import type {
  GpsCsvParseResult,
  GpsCsvRow,
} from "../types.js";

type GpsCsvField = keyof Omit<GpsCsvRow, "raw_row_index">;

const HEADER_MAP: Readonly<Record<string, GpsCsvField | "__computed__">> = {
  "뛴 시간 (min)": "session_duration_min",
  "뛴 거리 (m)": "total_distance_m",
  "HSR 거리 (m)": "hsr_distance_m",
  "Sprint 거리 (m)": "sprint_distance_m",
  "Sprint 횟수 (times)": "sprint_count",
  "Medium Acceleration 횟수 (times)": "mean_acc_count",
  "Medium Deceleration 횟수 (times)": "mean_dec_count",
  "ACD Load": "acd_load",
  "최고 속도 (km/h)": "peak_velocity_kmh",
  "분당 뛴 거리 (m/min)": "__computed__",
  "RPE": "rpe",
};

const INTEGER_FIELDS: ReadonlySet<GpsCsvField> = new Set<GpsCsvField>([
  "sprint_count",
  "mean_acc_count",
  "mean_dec_count",
]);

function parseCell(raw: string, field: GpsCsvField): number | null {
  const v = raw.trim();
  if (v === "" || v === "-") return null;
  // 쉼표 제거 (5,233.1 → 5233.1)
  const cleaned = v.replace(/,/g, "");
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return null;
  return INTEGER_FIELDS.has(field) ? Math.trunc(n) : n;
}

function emptyRow(idx: number): GpsCsvRow {
  return {
    session_duration_min: null,
    total_distance_m: null,
    hsr_distance_m: null,
    sprint_distance_m: null,
    sprint_count: null,
    mean_acc_count: null,
    mean_dec_count: null,
    acd_load: null,
    peak_velocity_kmh: null,
    rpe: null,
    raw_row_index: idx,
  };
}

export function parseGpsDailyCsv(csvText: string): GpsCsvParseResult {
  const unmapped_columns: string[] = [];
  const warnings: string[] = [];
  const errors: string[] = [];

  if (csvText.trim() === "") {
    errors.push("missing_header");
    return { rows: [], unmapped_columns, warnings, errors, detected_type: null };
  }

  const tokens = tokenizeCsv(csvText);
  if (tokens.length === 0) {
    errors.push("missing_header");
    return { rows: [], unmapped_columns, warnings, errors, detected_type: null };
  }

  const headers = tokens[0]!.map((h) => h.trim());

  // CSV-10: 다른 파일 (VALD) 감지 — GPS 매핑 컬럼이 하나도 없으면 VALD 쪽인지 체크
  const mappedHeaderCount = headers.filter(
    (h) => HEADER_MAP[h] != null,
  ).length;
  if (mappedHeaderCount === 0) {
    const vald = detectValdCsvType(headers);
    if (vald != null) {
      errors.push("not_gps_csv");
      return {
        rows: [],
        unmapped_columns: headers,
        warnings,
        errors,
        detected_type: vald,
      };
    }
    errors.push("missing_header");
    return {
      rows: [],
      unmapped_columns: headers,
      warnings,
      errors,
      detected_type: null,
    };
  }

  // 헤더 인덱스 매핑 테이블
  const indexMap: Partial<Record<GpsCsvField, number>> = {};
  for (let i = 0; i < headers.length; i++) {
    const h = headers[i]!;
    const mapTo = HEADER_MAP[h];
    if (mapTo == null) {
      unmapped_columns.push(h);
      continue;
    }
    if (mapTo === "__computed__") continue;  // 저장 선택 — skip
    indexMap[mapTo] = i;
  }

  const rows: GpsCsvRow[] = [];
  for (let r = 1; r < tokens.length; r++) {
    const cells = tokens[r]!;
    // 전체 빈 줄 skip
    if (cells.every((c) => c.trim() === "")) continue;
    const row = emptyRow(r);
    for (const [fieldKey, colIdx] of Object.entries(indexMap)) {
      if (colIdx == null) continue;
      const field = fieldKey as GpsCsvField;
      const raw = cells[colIdx];
      if (raw == null) {
        warnings.push(`row_${r}_missing_cell_${field}`);
        continue;
      }
      (row as unknown as Record<string, number | null>)[field] = parseCell(
        raw,
        field,
      );
    }
    rows.push(row);
  }

  if (rows.length === 0) {
    warnings.push("empty_data");
  }

  return { rows, unmapped_columns, warnings, errors, detected_type: null };
}
