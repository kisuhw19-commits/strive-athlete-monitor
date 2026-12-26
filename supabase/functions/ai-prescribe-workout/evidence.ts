// 운동과 규칙에 붙이는 연구 근거 (명세 §6.7). AI 가 쓰지 않는다. 여기 있는 것만 프로그램이 붙인다.
// 넣을 때: 논문 초록을 직접 확인하고, 대상과 한계를 문장에 적는다.
// 시험: bun test supabase/functions/tests/ai-rx-purpose.test.ts
// deno-lint-ignore-file no-explicit-any
/** 강함 = 선수를 대상으로 그 운동을 확인한 메타분석·무작위 연구 / 중간 = 연구는 있으나 대상이나 운동이 다르거나 적음 / 약함 = 효과가 작거나 없음 */
export type Grade = "강함" | "중간" | "약함";
export interface Card { grade: Grade; text: string; doi: string }

export const CARDS = {
  nordic: { grade: "강함", text: "Nordic을 넣은 프로그램은 햄스트링 부상 비율이 약 절반이었습니다(여러 종목 8,459명).", doi: "10.1136/bjsports-2018-100045" },
  copenhagen: { grade: "강함", text: "코펜하겐을 꾸준히 한 남자 축구팀은 사타구니 문제 위험이 41% 낮았습니다(35팀, 프리시즌 주 3회·시즌 주 1회).", doi: "10.1136/bjsports-2017-098937" },
  copenhagenHold: { grade: "중간", text: "코펜하겐은 사타구니 문제 위험을 41% 낮췄습니다(남자 축구 35팀). 짧게 버티는 방식은 연구의 방법과 다를 수 있습니다.", doi: "10.1136/bjsports-2017-098937" },
  jump: { grade: "중간", text: "점프 훈련은 23세 미만 남자 축구 선수의 점프와 스프린트를 높였습니다(33개 연구, 1,499명).", doi: "10.1007/s40279-020-01337-1" },
  strength: { grade: "중간", text: "근력 훈련은 부상 위험을 낮췄습니다(무작위 연구 6개, 7,738명). 이 운동 하나를 확인한 것은 아닙니다.", doi: "10.1136/bjsports-2018-099078" },
  core: { grade: "중간", text: "코어 훈련은 균형과 점프를 높였습니다(22개 연구, 건강한 사람). 부상 예방을 확인한 것은 아닙니다.", doi: "10.5114/biolsport.2023.123319" },
  foam: { grade: "약함", text: "폼롤링은 근육통을 조금 줄였지만 전체 효과는 작았습니다(21개 연구).", doi: "10.3389/fphys.2019.00376" },
  stretch: { grade: "약함", text: "운동 뒤 스트레칭은 그냥 쉬는 것과 회복에 차이가 없었습니다(무작위 연구 11개).", doi: "10.3389/fphys.2021.677581" },
  // 규칙
  beforeMatch: { grade: "중간", text: "경기 3일 전에 강한 이심성 운동을 하면 햄스트링 근육통이 경기 전날까지 높았습니다(세미프로 18명).", doi: "10.1111/sms.13226" },
  decel: { grade: "중간", text: "감속 횟수는 다음 날 근육통 변화와 관련이 가장 컸습니다(대학 여자 선수 27명).", doi: "10.26603/001c.89890" },
  warmup: { grade: "중간", text: "훈련 전 예방 루틴인 FIFA 11+는 부상을 39% 줄였습니다(아마추어·준엘리트). 이 루틴을 확인한 것은 아닙니다.", doi: "10.1136/bjsports-2016-097066" },
} satisfies Record<string, Card>;
type CardId = keyof typeof CARDS;

/** 운동 이름으로 카드를 찾는다. 확실하지 않으면 붙이지 않는다 */
export function cardOf(item: any): CardId | null {
  const n = String(item?.name ?? "");
  if (/nordic/i.test(n)) return /reverse/i.test(n) ? null : "nordic"; // Reverse Nordic 은 대퇴사두 운동이라 다른 근거다
  if (/copenhagen/i.test(n)) return /plank|hold|short|iso/i.test(n) ? "copenhagenHold" : "copenhagen";
  if (/foam|roller/i.test(n)) return "foam";
  if (/stretch/i.test(n)) return /greatest|dynamic|active/i.test(n) ? null : "stretch"; // 움직이는 스트레칭은 다른 것이다
  if (/jump|\bhops?\b|\bbounds?\b|bounding|plyo/i.test(n)) return "jump";
  if (/plank|dead ?bug|bird ?dog|pallof|hollow|bear hold|suitcase/i.test(n)) return "core";
  if (item?.load_type === "weight") return "strength";
  return null;
}

/** 카드마다 해당 운동을 묶는다. 없는 운동은 없다고 밝힌다 */
export function evidenceOf(items: any[], rules: CardId[] = []) {
  const by = new Map<CardId, string[]>(), none: string[] = [];
  for (const i of items ?? []) {
    if (!i?.name) continue;
    const c = cardOf(i), at = c ? by.get(c) ?? [] : none;
    if (!at.includes(i.name)) at.push(i.name);
    if (c) by.set(c, at);
  }
  const order: Grade[] = ["강함", "중간", "약함"];
  const cards = [...by].map(([id, names]) => ({ names, ...CARDS[id] as Card })).sort((a, b) => order.indexOf(a.grade) - order.indexOf(b.grade));
  return { cards: [...cards, ...[...new Set(rules)].map((id) => ({ names: [id === "warmup" ? "루틴 전체" : "오늘의 양"], ...CARDS[id] as Card }))], none };
}

/** AI 글에 연구를 언급했는지. 논문을 주지 않았으므로 확인된 근거가 아니다 */
export const citesResearch = (...texts: unknown[]) => texts.some((t) => /연구(에|가|는|들|\s*결과)|논문|메타\s*분석|문헌|et al|doi/i.test(String(t ?? "")));
