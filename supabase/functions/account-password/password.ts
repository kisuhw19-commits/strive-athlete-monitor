// 비밀번호 규칙과 임시 비밀번호 — 네트워크 없는 순수 함수

export const MIN_LENGTH = 8;

/** 문제가 있으면 사용자에게 보여줄 문구, 없으면 null */
export function passwordProblem(next: unknown, current?: string): string | null {
  if (typeof next !== "string" || next.length < MIN_LENGTH) return `새 비밀번호는 ${MIN_LENGTH}자 이상이어야 합니다.`;
  if (next.length > 72) return "새 비밀번호는 72자 이하여야 합니다.";
  if (next.trim() !== next) return "비밀번호 앞뒤에 빈칸을 넣을 수 없습니다.";
  if (/^(.)\1+$/.test(next)) return "같은 글자만 반복한 비밀번호는 쓸 수 없습니다.";
  if (current && next === current) return "지금과 다른 비밀번호를 입력해 주세요.";
  return null;
}

// 헷갈리는 글자(0·o, 1·l·i)를 뺀 31자. 전화로 불러 주기 쉽게 5자씩 나눈다
const LETTERS = "abcdefghjkmnpqrstuvwxyz23456789";

export function temporaryPassword(): string {
  let out = "";
  while (out.length < 10) {
    for (const b of crypto.getRandomValues(new Uint8Array(16))) {
      // 31 의 배수까지만 써서 모든 글자가 같은 확률로 나오게 한다
      if (b < 248 && out.length < 10) out += LETTERS[b % 31];
    }
  }
  return `${out.slice(0, 5)}-${out.slice(5)}`;
}
