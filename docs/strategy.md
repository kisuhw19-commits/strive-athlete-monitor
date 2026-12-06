# Strategy Notes (Light) — Strive Athlete Monitor

> Starter 레벨 개인 MVP. GTM·BMC·Battlecard 생략. 운영 전략만.

## 1. 1-문장 Positioning

> **Strive Athlete Monitor** — 1:1 레슨 코치가 선수 팀 복귀 후에도
> **Tier 기반 가변 데이터 수집**으로 **끊김 없이** 부하·컨디션·처방을 유지하도록 돕는 **개인용 선수 모니터링 도구**.

## 2. Value Proposition (JTBD 6-Part 압축)

| 축 | 내용 |
|---|---|
| For (누구) | 1:1 레슨 성과를 팀 복귀 후에도 지키고 싶은 Performance/Fitness Director (1인) |
| Who (상황) | 선수가 팀으로 돌아간 뒤 GPS 유무가 섞이는 환경 |
| Our product | 웹/모바일 Tier-aware 선수 모니터링 앱 |
| That (핵심 가치) | 모든 선수를 단일 지표 체계(ACWR + flags)로 보고 자동 처방 권고 제공 |
| Unlike (대체재) | 엑셀 수동 집계 / 팀 GPS 플랫폼(복귀 후 접근 불가) / 레거시 Stribe 앱 |
| Our product (차별) | **GPS 없어도 WHOOP·sRPE·테스트로 처방 품질 등급 유지**, confidence 태그로 책임 범위 투명화 |

## 3. SWOT (압축)

| S (강점) | W (약점) |
|---|---|
| 도메인 전문성·TP 논문 지식 베이스 보유 | 개인 개발, 리소스 제한 |
| 실제 VALD/GPS/WHOOP 환경 운영 경험 | WHOOP API 종속 리스크 |
| sports-science-advisor 공식 SoT 확보 | 선수 입력 피로도 미검증 |

| O (기회) | T (위협) |
|---|---|
| 1:1 코칭 복귀 후 연속성이라는 틈새 | WHOOP API 정책 변경 |
| Tier 모델이 데이터 결측 선수까지 포함 | 의료 범위 모호성(개인정보/건강정보) |

## 4. 운영 원칙 (MVP)

1. **데이터 결측을 1급 시민으로 취급** — Tier 모델 + confidence 태그는 모든 화면에 노출
2. **입력 피로도 상한선 명시** — 선수 일일 입력 ≤ 30초 (T2-T4), T1은 GPS 업로드 자동
3. **공식 단일화** — 모든 계산은 sports-science-advisor §5-§6에서만. UI는 "렌더링만"
4. **처방은 권고, 의료는 외부** — danger 플래그 트리거 시 "의료진 상담 권고" 명시
5. **Tier 승격 유인 UX** — "GPS 1일 추가하면 confidence high로 승격" 같은 힌트 노출
