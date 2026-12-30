/** start_my_whoop_link 가 준 일회용 번호인지. 아니면 빌드 55 까지의 앱이 보낸 로그인 값(JWT)이다 */
export const isLinkState = (v: string): boolean => /^[0-9a-f]{64}$/.test(v);
