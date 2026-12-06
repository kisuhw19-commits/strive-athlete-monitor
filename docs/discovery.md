# Discovery Notes — Strive Athlete Monitor

> PRD 작성 전 압축 Discovery. 공식 Opportunity Solution Tree는 Starter 범위라 생략.
> 단일 사용자(Performance Director), 단일 목적(복귀 후 연속성 유지). 시장 분석은 참고 수준.

## 1. Problem Framing (JTBD 상위)

> **When** 1:1 레슨이 종료되고 선수가 소속팀으로 복귀했을 때,
> **I want to** 선수의 훈련 부하·컨디션·상태를 원격으로 계속 모니터링하고
> 필요 시 처방/조언을 내리고 싶다,
> **So I can** 레슨에서 쌓은 체력·기술 자본이 팀 환경에서 손실되거나
> 과부하로 부상으로 이어지지 않도록 지킬 수 있다.

## 2. Core Pain Points

| # | Pain | 현재 상태 | 해결 가정 |
|---|---|---|---|
| P1 | 복귀 후 데이터 블랙박스 | 팀 복귀 즉시 데이터 단절 | WHOOP + sRPE 최소 입력으로 끊김 없음 |
| P2 | GPS 환경이 선수마다 다름 | 어떤 선수는 GPS, 어떤 선수는 아무것도 없음 | Tier 모델로 모든 선수 커버 |
| P3 | 수동 분석 부담 | 엑셀 계산 수십 분 | ACWR·Monotony·Strain 자동 |
| P4 | 입력 피로도 | 레거시 Player 앱 폼이 과함 | 일일 30초 이내 입력 |
| P5 | 테스트 결과 산발 | VALD CSV가 폴더에 쌓임 | 선수 프로필에서 추세로 조회 |

## 3. 핵심 가정 (Top Assumptions)

| # | 가정 | 리스크 | 검증 방법 |
|---|---|---|---|
| A1 | 복귀 선수 중 과반이 T2-T3 Tier | 높음 — Tier 분포가 처방 품질 결정 | MVP 2주 운영 후 Tier 분포 측정 |
| A2 | 선수가 매일 30초 input 가능 | 중간 — 실패 시 데이터 품질 급락 | 일일 입력 compliance rate 추적 |
| A3 | WHOOP OAuth + API rate limit 감당 가능 | 중간 | 샌드박스 통합 PoC |
| A4 | 코치 혼자 N<20명 관리 가능 (단일 사용자) | 낮음 | 초기엔 N<10으로 시작 |

## 4. Opportunity → Solution 간이 매핑

| Opportunity | Solution (MVP) |
|---|---|
| "선수가 복귀 후에도 끊김 없이 부하 보임" | WHOOP OAuth + sRPE 폼 (Tier 자동 판정) |
| "코치가 아침에 5분 안에 오늘 처방 결정" | Tier-aware 일일 처방 카드 (ACWR·플래그·세션 권고) |
| "테스트 추세를 선수 단위로 조회" | 선수 프로필 내 테스트 타임라인 (CMJ·Nordic·30m·FMS·인바디) |
| "선수 일정이 코치/선수 양쪽에서 가시" | 간단한 월·주 캘린더 (경기·훈련·테스트·휴식 태그) |

## 5. 경쟁 맥락 (참고만 — 1문단씩)

- **Catapult VectorSports**: 엔터프라이즈 GPS + 분석 플랫폼. 팀 단위 계약·고가. 개인 복귀 선수 커버리지 없음. 우리는 Tier T2-T4를 커버하는 쪽.
- **Firstbeat Sports**: HRV·내적 부하 중심. 심박 스트랩 의존. WHOOP 대체재. 처방 자동화는 약함.
- **Kitman Labs**: 부상 리스크 애널리틱스, 클럽 전용. 원격 개인 선수 지원 모델 아님.

→ 결론: **1:1 → 팀 복귀 연속성** 포지션은 틈새. 개인 MVP라 경쟁 비교보다 사용자 자신의 운영 효율성이 핵심 KPI.
