// AI 에 보내기 전 두 가지를 지킨다.
//   1) AI 이용에 동의하지 않은 선수의 기록은 보내지 않는다 (get_ai_consent, supabase/consent.sql)
//   2) 이름과 선수 ID 대신 번호(P01)를 보내고, 답을 받은 뒤 이름으로 되돌린다
// 확인하지 못하면 보내지 않는다. 코치가 별명처럼 등록되지 않은 말로 적은 이름은 알아볼 수 없다.

export type ConsentPlayer = { id: string; team_id: string | null; name: string | null; aliases?: (string | null)[]; pending?: boolean; ai: boolean };

/** AI 에 필요 없는 개인정보. 이름을 번호로 바꿔도 남지 않게 통째로 뺀다 */
const DROP = new Set(["display_name", "name_english", "csv_name", "email", "birthdate", "birth_date", "origin_team", "jersey", "phone", "user_id", "athlete_name", "player_name", "whoop_user_id"]);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** 성을 뺀 이름 뒤에 올 수 있는 말. "지수가", "민준이는" */
const AFTER = "(?=(?:이|가|은|는|을|를|의|도|랑|이랑|과|와|만|한테|에게|이가|이는|이를|이의|이도|이만|이한테|선수|군)*(?:[^가-힣]|$))";
export const NOT_AGREED = "(AI 이용에 동의하지 않은 선수)";

export class AiPrivacy {
  readonly allowed: ConsentPlayer[];
  readonly blocked: ConsentPlayer[];
  private alias = new Map<string, string>();
  private back = new Map<string, ConsentPlayer>();
  private said = new Map<string, string>();
  private find: RegExp | null = null;

  constructor(players: ConsentPlayer[]) {
    this.allowed = players.filter((p) => p.ai === true);
    this.blocked = players.filter((p) => p.ai !== true);
    this.allowed.forEach((p, i) => {
      const a = `P${String(i + 1).padStart(2, "0")}`;
      this.alias.set(p.id, a);
      this.back.set(a, p);
    });
    // 같은 말이 여러 선수를 가리키면 후보를 모두 적는다
    const words = new Map<string, { to: Set<string>; kind: "id" | "name" | "given" }>();
    const add = (word: string | null | undefined, p: ConsentPlayer, kind: "id" | "name" | "given") => {
      const w = word?.trim();
      if (!w || w.length < 2) return;
      const key = w.toLowerCase(), had = words.get(key);
      if (had) had.to.add(this.alias.get(p.id) ?? NOT_AGREED);
      else words.set(key, { to: new Set([this.alias.get(p.id) ?? NOT_AGREED]), kind });
    };
    for (const p of players) {
      add(p.id, p, "id");
      const tail = p.id.split("-").slice(1);
      if (tail.length === 1 && tail[0].length >= 3) add(tail[0], p, "name");
      for (const n of [p.name, ...(p.aliases ?? [])]) {
        add(n, p, "name");
        const core = n?.replace(/\(.*?\)/g, "").trim();
        if (core && core !== n) add(core, p, "name");
        // 세 글자 한글 이름은 성을 빼고도 부른다
        if (core && /^[가-힣]{3}$/.test(core)) add(core.slice(1), p, "given");
      }
    }
    const parts: string[] = [];
    for (const [w, { to, kind }] of [...words].sort((a, b) => b[0].length - a[0].length)) {
      const list = [...to];
      this.said.set(w.replace(/\s+/g, ""), list.length === 1 ? list[0] : `이름이 같은 선수(${list.join(", ")})`);
      // "김 가상"처럼 성을 띄어 써도 찾는다
      const body = (kind === "name" && /^[가-힣]{3}$/.test(w) ? [w[0], w.slice(1)] : w.split(/\s+/)).map(esc).join("\\s*");
      parts.push(kind === "given" ? `(?<![가-힣])${body}${AFTER}` : /^[\x00-\x7f]+$/.test(w) ? `(?<![A-Za-z0-9])${body}(?![A-Za-z0-9])` : body);
    }
    // 긴 말부터 한 번에 찾는다. 바꾼 자리를 다시 바꾸지 않는다
    this.find = parts.length ? new RegExp(parts.join("|"), "gi") : null;
  }

  canUse(id: string): boolean { return this.alias.has(id); }
  aliasOf(id: string): string | undefined { return this.alias.get(id); }

  /** AI 로 가는 글: 이름과 ID → 번호 */
  hide(text: string): string {
    return this.find ? text.replace(this.find, (m) => this.said.get(m.toLowerCase().replace(/\s+/g, "")) ?? NOT_AGREED) : text;
  }

  /** AI 가 부른 도구의 입력: 번호 → 선수 ID */
  toId(text: string): string {
    return text.replace(/(?<![A-Za-z0-9])P(\d{2,})(?!\d)/gi, (m) => this.back.get(m.toUpperCase())?.id ?? m);
  }

  /** 코치에게 보일 글: 번호 → 이름 */
  show(text: string): string {
    return text.replace(/(?<![A-Za-z0-9])P(\d{2,})(?!\d)/g, (m) => { const p = this.back.get(m); return p ? p.name ?? p.id : m; });
  }

  /** 객체 안의 모든 글에 적용 */
  deep<T>(value: T, f: (s: string) => string): T {
    const walk = (v: any): any => typeof v === "string" ? f(v) : Array.isArray(v) ? v.map(walk)
      : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)])) : v;
    return walk(value);
  }

  /** 도구 결과에서 동의하지 않은 선수의 줄을 빼고 인원을 다시 센다 */
  filter<T>(value: T): T {
    const walk = (v: any): any => {
      if (Array.isArray(v)) return v.filter((x) => !(typeof x?.player_id === "string" && !this.canUse(x.player_id))).map(walk);
      if (!v || typeof v !== "object") return v;
      const o: Record<string, any> = {};
      for (const [k, x] of Object.entries(v)) if (!DROP.has(k)) o[k] = walk(x);
      if (Array.isArray(o.players)) {
        const n = (f: (p: any) => boolean) => o.players.filter(f).length;
        if ("player_count" in o) o.player_count = o.players.length;
        if ("submitted_count" in o) o.submitted_count = n((p) => p.has_data === true);
        if ("injured_count" in o) o.injured_count = n((p) => p.injury_reported === true);
      }
      return o;
    };
    return walk(value);
  }
}

/** 동의 상태를 읽는다. 못 읽으면 오류를 던진다 (모르는 채로 보내지 않는다) */
export async function loadAiPrivacy(rpc: (fn: string, args: Record<string, unknown>) => Promise<unknown>): Promise<AiPrivacy> {
  const r = await rpc("get_ai_consent", {}) as { ok?: boolean; players?: ConsentPlayer[] } | null;
  if (r?.ok !== true || !Array.isArray(r.players)) throw new Error("consent_check_failed");
  return new AiPrivacy(r.players);
}
