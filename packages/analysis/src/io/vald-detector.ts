// VALD CSV 타입 자동 감지 — qa-strategy §5.3
// 헤더 토큰 존재 여부로 CMJ/CMRJ/Nordic/IMTP/Forceframe/30m_sprint 분류.
//
// 감지 테이블 (§5.3):
//   CMJ.csv        : "Jump Height (Imp-Mom) [cm]"
//   CMRJ.csv       : "Rebound RSI (Flight Time / Contact Time)"
//   Nordboard.csv  : "L Max Force (N)" + Test 컬럼값
//   IMTP.csv       : "Peak Vertical Force [N]" + Test Type=IMTP
//   Forceframe.csv : "Direction" + "Shoulder IR/ER"
//   30m.csv        : "Split1" / "Cumulative1" / "Velocity1"
//
// 우선순위: CMJ/CMRJ 가 공통 토큰을 가질 수 있어 CMRJ 를 먼저 체크 (더 특수한 조건).
// Nordic/IMTP 는 셀값 조건이 있으나 MVP 에서는 헤더 토큰만으로 1차 식별.

import type { ValdTestType } from "../types.js";

type Signature = {
  type: ValdTestType;
  requires: ReadonlyArray<string>;  // 모두 포함되어야 매칭
};

// 순서 중요 — 더 구체적인 것을 먼저
const SIGNATURES: ReadonlyArray<Signature> = [
  { type: "CMRJ",       requires: ["Rebound RSI (Flight Time / Contact Time)"] },
  { type: "CMJ",        requires: ["Jump Height (Imp-Mom) [cm]"] },
  { type: "Forceframe", requires: ["Direction", "Shoulder IR/ER"] },
  { type: "Nordic",     requires: ["L Max Force (N)"] },
  { type: "IMTP",       requires: ["Peak Vertical Force [N]"] },
  { type: "30m_sprint", requires: ["Split1", "Cumulative1", "Velocity1"] },
];

function headerSet(headers: ReadonlyArray<string>): Set<string> {
  return new Set(headers.map((h) => h.trim()));
}

export function detectValdCsvType(
  headers: ReadonlyArray<string>,
): ValdTestType | null {
  const set = headerSet(headers);
  for (const sig of SIGNATURES) {
    if (sig.requires.every((r) => set.has(r))) return sig.type;
  }
  return null;
}
