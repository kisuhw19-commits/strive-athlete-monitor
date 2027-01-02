# 설치 안내(frontend/guide.html)를 휴대폰 크기마다 눌러 보고, 인쇄용 PDF 를 만든다.
# 실행: python3 qa/guide/check.py [저장할 폴더]   필요: playwright(chromium)
import os,re,sys
R=os.path.abspath(os.path.join(os.path.dirname(__file__),'../..'))
from playwright.sync_api import sync_playwright
U='file://'+R+'/frontend/guide.html'; O=(sys.argv[1] if len(sys.argv)>1 else '/tmp/guide').rstrip('/')+'/'; os.makedirs(O,exist_ok=True)
AUD="("+open(R+'/qa/fit-audit.js').read().split('module.exports = ')[1].rstrip().rstrip(';')+")()"
UA=dict(ios='Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) Safari/604.1',android='Mozilla/5.0 (Linux; Android 15; SM-S921N) Chrome/140 Mobile',pc=None)
BAD=dict(ios='삼성|두 번|갤럭시 워치|헬스 커넥트|안드로이드 (앱|13)|출처를',android='TestFlight|Apple|건강 앱|iOS|새 창으로')
with sync_playwright() as p:
    b=p.chromium.launch()
    for n,ua in UA.items():
        for w in(320,390,1180):
            g=b.new_context(viewport=dict(width=w,height=844),user_agent=ua,device_scale_factor=1.5).new_page(); er=[]; g.on('pageerror',lambda e:er.append(str(e))); g.goto(U+'?code=TEAM-2026')
            if n=='pc':
                print(w,'고르기',g.inner_text('main').split('\n')[:12],g.evaluate(AUD)); w==390 and g.screenshot(path=O+'start.png',full_page=True); w==1180 and g.screenshot(path=O+'pc.png')
                g.click('.os a[href*=android]'); print(' 누르면',g.evaluate('[document.body.dataset.phone,location.search,document.querySelector("#code").textContent]')); continue
            for wt in('main','whoop','etc'):
                g.click(f'[data-set=watch][data-value={wt}]'); g.evaluate("document.querySelectorAll('details').forEach(d=>d.open=true)"); t=g.inner_text('main'); a=g.evaluate(AUD); m=re.findall(BAD[n],t.replace('갤럭시·안드로이드 안내로',''))
                if a or er or m: print('문제',n,w,wt,a[:4],er,m)
            g.evaluate("document.querySelectorAll('details').forEach(d=>d.open=false)"); g.click('[data-set=watch][data-value=main]'); w==390 and g.screenshot(path=f'{O}{n}.png',full_page=True)
    for o,name in(('iphone','iPhone'),('android','안드로이드')):
        g=b.new_page(); g.goto(U+'?os='+o); g.emulate_media(media='print'); g.evaluate("dispatchEvent(new Event('beforeprint'))"); g.pdf(path=f'{O}선수 안내 {name}.pdf',prefer_css_page_size=True,print_background=True)
    b.close()
