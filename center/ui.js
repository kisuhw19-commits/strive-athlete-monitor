// 아주 작은 화면 그리기 도구. h() 로 모양을 만들고 draw() 가 바뀐 곳만 고친다.
// 글은 모두 텍스트 노드로만 넣는다. 회원 이름이나 메모에 <b> 같은 글자가 있어도 HTML 로 해석되지 않는다.
(function (root) {
  const SVG = 'http://www.w3.org/2000/svg', flat = (a) => a.flat(9).filter((c) => c != null && c !== false && c !== true && c !== '');
  const h = (tag, props, ...kids) => ({ tag, props: props || {}, kids: flat(kids).map((c) => (typeof c === 'object' ? c : { text: String(c) })) });
  function make(v, svg) {
    if (v.text !== undefined) return document.createTextNode(v.text);
    const el = v.tag === 'svg' || svg ? document.createElementNS(SVG, v.tag) : document.createElement(v.tag);
    el._k = v.props.key; el._on = {}; el._p = {};
    fix(el, v); return el;
  }
  function set(el, k, val, was) {
    if (k === 'key') return;
    if (k.startsWith('on')) {
      const ev = k.slice(2).toLowerCase();
      if (!(ev in el._on)) el.addEventListener(ev, (e) => el._on[ev] && el._on[ev](e));
      el._on[ev] = val; return;
    }
    if (k === 'value') { if (el.value !== String(val ?? '')) el.value = val ?? ''; return; } // 한글 입력 중에 값이 같으면 건드리지 않는다
    if (val === was) return;
    if (k === 'disabled') { el.disabled = !!val; return; }
    if (val == null || val === false) el.removeAttribute(k === 'cls' ? 'class' : k);
    else if (k === 'cls') el.setAttribute('class', val);
    else el.setAttribute(k, val === true ? '' : val);
  }
  function fix(el, v) {
    const p = v.props;
    for (const k of Object.keys(el._p)) if (!(k in p)) set(el, k, null, el._p[k]);
    kids(el, v.kids, el.namespaceURI === SVG);
    for (const k of Object.keys(p)) set(el, k, p[k], el._p[k]); // select 의 value 는 option 이 생긴 뒤에 넣어야 한다
    el._p = p;
  }
  function kids(el, list, svg) {
    list.forEach((v, i) => {
      const old = el.childNodes[i];
      if (!old) { el.appendChild(make(v, svg)); return; }
      if (v.text !== undefined) { if (old.nodeType === 3) { if (old.data !== v.text) old.data = v.text; } else el.replaceChild(make(v), old); return; }
      if (old.nodeType !== 1 || old.localName !== v.tag || old._k !== v.props.key) el.replaceChild(make(v, svg), old); else fix(old, v);
    });
    while (el.childNodes.length > list.length) el.removeChild(el.lastChild);
  }
  root.CenterUI = { h, draw: (box, ...v) => kids(box, flat(v)) };
})(window);
