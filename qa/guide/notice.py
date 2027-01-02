# 선수 공지용 이미지 6장(iPhone 3, 안드로이드 3)을 만든다. 글은 frontend/guide.html 과 맞춘다.
# 실행: python3 qa/guide/notice.py [저장할 폴더]   필요: playwright(chromium), reportlab, opencv-python, pillow
import os, sys
O = sys.argv[1] if len(sys.argv) > 1 else '/tmp/notice'; os.makedirs(O, exist_ok=True); os.chdir(O)
from reportlab.graphics.barcode import qrencoder
from playwright.sync_api import sync_playwright
import cv2
def qr(u):
    q=qrencoder.QRCode(None,qrencoder.QRErrorCorrectLevel.M); q.addData(u); q.make(); n=q.getModuleCount(); S=n+8
    d=''.join(f'M{x+4} {y+4}h1v1h-1z' for y in range(n) for x in range(n) if q.isDark(y,x))
    return f'<svg class="qr" style="width:{S*6}px;height:{S*6}px" viewBox="0 0 {S} {S}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h{S}v{S}H0z"/><path d="{d}"/></svg>'
U='https://kisuhw19-commits.github.io/strive-athlete-monitor/frontend/guide.html?os='
CSS='''*{box-sizing:border-box;margin:0}body{width:1080px;height:1610px;background:#0F172A;color:#F1F5F9;font-family:'Pretendard','Inter','Noto Sans KR','Noto Sans CJK KR',sans-serif;word-break:keep-all;padding:64px 64px 52px;display:flex;flex-direction:column;line-height:1.42}
header{display:flex;justify-content:space-between;align-items:center;font-size:28px;font-weight:800;color:#B4FF39}header i{font-style:normal;color:#CBD5E1;font-weight:700}
h1{font-size:66px;line-height:1.2;margin:18px 0 34px;letter-spacing:-.01em}h1 em{font-style:normal;color:#B4FF39}
main{flex:1;display:flex;flex-direction:column;gap:26px;justify-content:space-between;min-height:0}section{background:#1E293B;border-radius:28px;padding:34px 38px}
h2{font-size:42px;line-height:1.25;margin-bottom:20px}ol{list-style:none;padding:0;counter-reset:n;display:grid;gap:17px}ol li{counter-increment:n;position:relative;padding-left:64px;font-size:35px}
ol li::before{content:counter(n);position:absolute;left:0;top:2px;width:46px;height:46px;border:2px solid #64748B;border-radius:50%;font-size:27px;font-weight:800;line-height:42px;text-align:center}
b{font-weight:800;color:#fff}.k{display:inline-block;border:2px solid #64748B;border-radius:12px;padding:0 13px;font-weight:700;font-size:32px;line-height:1.45}
small{display:block;font-size:29px;color:#CBD5E1;margin-top:4px}p.n{font-size:29px;color:#CBD5E1;margin-top:18px}ul{padding-left:36px;font-size:35px;display:grid;gap:13px}
.row{display:flex;gap:34px;align-items:center}.row div{flex:1;font-size:33px}.qr{width:245px;flex:none;border-radius:0}.warn{border:2px solid #B4FF39;background:none}'''
SIGN='''<section><h2>2. 가입</h2><ol><li>앱 로그인 화면 아래 <span class="k">회원가입</span>을 누릅니다.</li><li>코치에게 받은 <b>초대 코드</b>를 넣고 <span class="k">확인</span>을 누릅니다.</li><li>나머지 정보를 넣고 <span class="k">가입 완료</span>를 누릅니다.</li><li>코치가 승인하면 로그인하고 알림을 <b>허용</b>합니다.</li></ol></section>'''
def who(x): return f'''<section><h2>WHOOP</h2><ol><li>우리 앱 <b>내 정보</b> 탭에서 <span class="k">WHOOP 연결하기</span>를 누릅니다.</li><li><b>WHOOP 이메일과 비밀번호</b>로 로그인하고 허용합니다.</li><li>"WHOOP 연결됨"이 보이면 됐습니다.</li></ol><p class="n">{x}</p></section>'''
def last(app,tip,upd): return f'''<section class="warn"><h2 style="margin-bottom:8px;color:#B4FF39">잘 때 꼭 워치를 차 주세요</h2><p style="font-size:33px">풀고 자면 그날 수면과 회복 기록이 비어 있습니다.<br>충전은 자기 전이나 씻을 때 해 주세요.</p></section><section><h2>다음 날 아침에 확인</h2><ol><li>{app}에 어젯밤 수면이 있는지 봅니다.</li><li>우리 앱을 열고 <b>기록</b> 탭의 "수면과 심박"에 어젯밤 수면이 보이면 끝입니다.</li></ol></section>
<section><h2>매일 할 일</h2><ul><li><b>아침</b> &nbsp;오늘 탭 <span class="k">컨디션 입력하기</span></li><li><b>훈련·경기 뒤</b> &nbsp;오늘 탭 <span class="k">RPE 입력하기</span></li><li>아픈 곳은 컨디션 입력할 때 꼭 적어 주세요.</li></ul></section>
<section><h2>안 될 때</h2><ul><li>{tip}</li><li>{upd}</li><li>그래도 안 되면 화면을 캡처해서 코치에게 보내 주세요.</li></ul></section>'''
def link(o): return f'<section class="row">{qr(U+o)}<div><b>설치 링크는 함께 보낸 글에 있습니다.</b><small>다른 기기에서 보고 있다면 QR을 휴대폰 카메라로 찍으세요.</small></div></section>'
C={
'iPhone':[('앱 설치와 가입','''<section><h2>1. 앱 설치</h2><ol><li>안내 링크를 열고 <span class="k">TestFlight 설치</span>를 누릅니다.</li><li>설치가 끝나면 <b>안내로 돌아와</b> <span class="k">SH PERFORMANCE LAB 설치</span>를 누릅니다.</li><li>TestFlight에서 <b>동의</b>와 <b>설치</b>를 누릅니다.<small>iOS 17 이상에서 쓸 수 있습니다.</small></li></ol><p class="n"><b>TestFlight에서 코드를 넣으라고 나오면</b> 넣지 말고 닫은 뒤, 안내로 돌아와 <b>SH PERFORMANCE LAB 설치</b>를 다시 누르세요.</p></section>'''+SIGN+link('iphone')),
 ('워치 연결','''<section><h2>Apple Watch</h2><ol><li>iPhone <b>Watch</b> 앱 → <b>나의 시계 → 수면</b>에서 <b>Apple Watch로 수면 추적</b>을 켭니다.</li><li>우리 앱 <b>내 정보</b> 탭에서 <span class="k">Health 접근 허용 / 다시 읽기</span>를 누릅니다.</li><li><b>모두 켜기</b>를 누르고 <b>허용</b>을 누릅니다.</li></ol><p class="n"><b>창이 안 뜨면</b> iPhone <b>건강</b> 앱 → 오른쪽 위 <b>내 프로필 → 앱 → SH PERFORMANCE LAB</b>에서 <b>모두 켜기</b>를 누르세요.</p></section>'''+who('오류 화면이 나오면 앱으로 돌아와 "새 창으로 다시 연결하기"를 누르세요.')+'<p class="n" style="margin:0 6px">우리 앱 = SH PERFORMANCE LAB. 워치가 없으면 이 단계는 넘어가도 됩니다. Garmin 등 그 밖의 워치는 안내 링크를 봐 주세요.</p>'),
 ('확인과 매일 할 일',last('건강 앱(WHOOP은 WHOOP 앱)','워치 기록이 없으면 <b>내 정보</b> 탭에서 <b>지금 동기화</b>를 누르세요.','새 버전은 TestFlight에서 <b>업데이트</b>를 누르세요.'))],
'안드로이드':[('앱 설치와 가입','''<section><h2>1. 앱 설치</h2><ol><li>안내 링크를 열고 <span class="k">안드로이드 앱 다운로드</span>를 누릅니다.</li><li>받은 파일을 열고 <b>설치</b>를 누릅니다.</li><li>"출처를 알 수 없는 앱"이 나오면 <b>설정</b>에서 허용합니다.</li></ol><p class="n">갤럭시에서 막히면 <b>설정 → 보안 및 개인정보 보호 → 보안 위험 자동 차단</b>을 잠시 끄고 설치한 뒤 <b>꼭 다시 켜세요.</b></p></section>'''+SIGN+link('android')),
 ('워치 연결','''<section><h2>갤럭시 워치</h2><ol><li><b>삼성 헬스</b> 앱 → <b>더보기(점 3개) → 설정 → 헬스 커넥트</b>를 엽니다.</li><li><b>앱 권한 → 삼성 헬스</b>에서 <b>모두 허용</b>을 켭니다.</li><li>우리 앱 <b>내 정보</b> 탭에서 <span class="k">권한 허용</span>을 누르고 <b>모두 허용</b>합니다.</li></ol><p class="n"><b>창이 안 뜨면</b> 헬스 커넥트의 <b>앱 권한 → SH PERFORMANCE LAB</b>에서 <b>모두 허용</b>을 켜세요.</p><p class="n">안드로이드 13 이하는 Play 스토어에서 "헬스 커넥트"를 먼저 설치하세요. HRV와 안정시 심박은 안 들어올 수 있습니다.</p></section>'''+who('오류 화면이 나오면 안내 링크의 WHOOP 부분을 봐 주세요.')+'<p class="n" style="margin:0 6px">우리 앱 = SH PERFORMANCE LAB. 워치가 없으면 넘어가도 됩니다. Garmin 등 그 밖의 워치는 안내 링크를 봐 주세요.</p>'),
 ('확인과 매일 할 일',last('삼성 헬스(WHOOP은 WHOOP 앱)','워치 기록이 없으면 <b>삼성 헬스 권한</b>을 먼저 확인하세요.','새 버전은 앱을 지우지 말고 그대로 덮어 설치하세요.'))]}
with sync_playwright() as p:
    b=p.chromium.launch(); g=b.new_page(viewport=dict(width=1080,height=1610))
    for o,cs in C.items():
        for i,(t,h) in enumerate(cs,1):
            n='갤럭시·안드로이드' if o!='iPhone' else o
            H=1710 if (o,i)==('iPhone',1) or i==3 else 1610; g.set_viewport_size(dict(width=1080,height=H))
            g.set_content(f'<meta charset=utf-8><style>{CSS}</style><header><span>SH PERFORMANCE LAB</span><i>{i} / 3</i></header><h1><em>{n}</em><br>{t}</h1><main>{h}</main>'); g.wait_for_timeout(200)
            f=f'{o} {i} {t}.png'; g.screenshot(path=f)
            print(f,'남은 높이',g.evaluate(str(H)+"-52-Math.max(...[...document.querySelectorAll('main>*')].map(e=>e.getBoundingClientRect().bottom))"),cv2.QRCodeDetector().detectAndDecode(cv2.imdecode(__import__('numpy').fromfile(f,'uint8'),1))[0] if i==1 else '')
    b.close()
from PIL import Image; import glob
I=[Image.open(f) for f in sorted(glob.glob('iPhone*.png'))+sorted(glob.glob('안드*.png'))]; s=Image.new('RGB',(2040,1930))
for k,i in enumerate(I): s.paste(i.resize((672,958)),((k%3)*684,(k//3)*972))
s.save('_all.jpg')
