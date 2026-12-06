// YYYY-MM-DD 문자열 날짜 유틸. ISO 포맷은 사전순 비교가 날짜순이라 Date 객체 없이 단순 처리.

function parseYmd(d: string): Date {
  // UTC 로 파싱해 타임존 영향 제거
  const [y, m, day] = d.split("-").map((s) => parseInt(s, 10));
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(day)) {
    throw new Error(`invalid YYYY-MM-DD: ${d}`);
  }
  return new Date(Date.UTC(y!, m! - 1, day!));
}

function toYmd(dt: Date): string {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function shiftDate(base: string, offsetDays: number): string {
  const dt = parseYmd(base);
  dt.setUTCDate(dt.getUTCDate() + offsetDays);
  return toYmd(dt);
}

export function diffDays(laterDate: string, earlierDate: string): number {
  const a = parseYmd(laterDate).getTime();
  const b = parseYmd(earlierDate).getTime();
  return Math.round((a - b) / (1000 * 60 * 60 * 24));
}

// endDate 포함 과거 N일의 날짜 리스트 (가장 오래된 날짜가 index 0, 마지막이 endDate)
export function windowDates(endDate: string, days: number): string[] {
  if (days <= 0) return [];
  const list: string[] = [];
  for (let i = days - 1; i >= 0; i--) {
    list.push(shiftDate(endDate, -i));
  }
  return list;
}

export function compareDate(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
