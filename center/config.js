// 센터용 Supabase 주소와 공개 키(publishable). 이 키는 화면에 드러나도 되는 키이고, 자료는 로그인과 DB 권한 규칙이 지킨다.
// 구단용 주소를 넣지 않는다. service_role·secret 키는 어떤 경우에도 넣지 않는다.
// 주소 끝에 ?demo 를 붙이면 이 설정을 쓰지 않고 가상 회원으로만 작동한다(연습용, 저장되지 않음).
window.CENTER_CONFIG = { url: 'https://ujddfrkvilnzoaomgfiz.supabase.co', anonKey: 'sb_publishable_3v1g32GdjHXLq5HoTKEtug_yR04D40P' };
