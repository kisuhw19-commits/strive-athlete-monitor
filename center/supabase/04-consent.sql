-- 센터용 동의. 공통 파일 supabase/consent.sql 을 먼저 실행한다. 구단용 운영 DB 에 실행하지 않는다.
-- 센터는 AI 를 쓰지 않아 AI 항목이 없다. 나중에 AI 를 넣으면 item = 'ai' 문구를 먼저 추가한다.
-- 문구는 초안이다. 법률 전문가 확인 전에는 공개하지 않는다. 켜는 방법은 supabase/consent.sql 맨 아래와 같고 audience 만 'center' 다.
update public.consent_settings set audience = 'center';

insert into public.consent_documents (audience, item, version, required, sort, title, summary, body) values
('center', 'info', 1, true, 1, '개인정보 수집·이용', '이름, 생년월일, 이메일, 일정 등', '[
  {"k":"모으는 정보","v":"이름, 영문 이름, 생년월일, 이메일, 포지션, 등번호, 원 소속팀, 훈련·경기 일정, 휴대폰 시간대, 알림을 보내기 위한 기기 번호"},
  {"k":"쓰는 목적","v":"본인 확인, 회원 관리, 레슨과 일정 안내, 알림"},
  {"k":"보관 기간","v":"[보관 기간을 정해야 합니다] 또는 계정을 삭제할 때까지"},
  {"k":"동의하지 않으면","v":"동의하지 않을 수 있습니다. 다만 이 정보가 없으면 앱을 쓸 수 없습니다."}]'),
('center', 'health', 1, true, 2, '건강정보 수집·이용', '컨디션, 통증·부상, 수면, 심박, 체중, 훈련 기록', '[
  {"k":"모으는 정보","v":"피로도, 근육통, 통증 부위와 메모, 부상 기록, 수면, 심박수, HRV, 체중과 신체 기록, 훈련 강도(RPE), 훈련 심박 구간, GPS 이동 거리와 속도, 체력 측정 결과. WHOOP을 연결하면 회복 점수와 활동 기록도 모읍니다."},
  {"k":"쓰는 목적","v":"컨디션 확인, 훈련량 조절, 부상 관리"},
  {"k":"보관 기간","v":"[보관 기간을 정해야 합니다] 또는 계정을 삭제할 때까지"},
  {"k":"동의하지 않으면","v":"동의하지 않을 수 있습니다. 다만 이 정보가 없으면 앱을 쓸 수 없습니다."}]'),
('center', 'staff', 1, true, 3, '센터 스태프 열람', '담당 코치와 센터 운영자가 내 기록을 봅니다', '[
  {"k":"담당 코치","v":"컨디션 답변, 통증 메모, 수면, 심박, 체중, 훈련과 레슨 기록"},
  {"k":"센터 운영자","v":"위와 같은 기록을 보기만 합니다. 훈련 심박 구간과 코치 메모는 보이지 않습니다."},
  {"k":"동의하지 않으면","v":"동의하지 않을 수 있습니다. 다만 이 정보가 없으면 앱을 쓸 수 없습니다."}]')
on conflict (audience, item, version) do nothing;

-- 받은 운동에 회원이 남기는 답("아팠어요" 포함)도 기록이라 함께 막는다. 코치의 보내기와 취소, 읽음 표시는 막지 않는다
drop trigger if exists consent_guard on public.coach_messages;
create trigger consent_guard before update of reply on public.coach_messages
  for each row when (new.reply is not null) execute function public.consent_guard_player_write();
