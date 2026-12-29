// One view per extension and tab. No page scripts or user identifiers are needed.
(() => {
  const host = document.createElement('aside');
  host.setAttribute('aria-label', '키즈노트 다운로더');
  host.style.cssText = 'all:initial!important;position:fixed!important;bottom:16px!important;z-index:2147483646!important;width:min(326px, calc(100% - 32px))!important;display:block!important;';
  // Reserve room for Chrome's downloads bubble on short pages. Choose once
  // per run so resizing the viewport never moves the controls across the page.
  function placePanel() {
    const short = window.innerHeight < 640;
    host.style.setProperty('left', short ? '16px' : 'auto', 'important');
    host.style.setProperty('right', short ? 'auto' : '16px', 'important');
  }
  const shadow = host.attachShadow({mode:'open'});
  function add(parent, tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    parent.append(el);
    return el;
  }
  add(shadow, 'style', '', `
    *{box-sizing:border-box}
    [hidden]{display:none!important}
    section{--accent:#5141ce;font:13px/1.5 "Pretendard","Apple SD Gothic Neo","Malgun Gothic",system-ui,sans-serif;
      color:#191d35;background:white;padding:13px 15px 14px;border:1px solid #daddea;border-radius:14px;
      box-shadow:0 5px 22px #17204824;letter-spacing:-.2px;word-break:keep-all;font-variant-numeric:tabular-nums}
    .done{--accent:#057354}
    .error,.partial,.stopped,.pending{--accent:#994509}
    header,footer,button,.line{display:flex;align-items:center;gap:6px}
    strong{font-size:15px;letter-spacing:-.4px;flex:1}
    header:before{content:"";width:8px;height:8px;background:var(--accent);border-radius:50%;margin-right:2px}
    button{font:inherit;border:none;background:transparent;color:#535d74;cursor:pointer;
      justify-content:center;border-radius:7px;height:28px;min-width:28px;padding:0}
    button:hover{background:#f1f2f8}button:focus-visible{outline:2px solid var(--accent)}
    .close:before,.close:after,.fold:before{content:"";background:currentColor;height:1.5px;width:13px}
    .close:before,.close:after{position:absolute;transform:rotate(45deg)}
    .close:after{transform:rotate(-45deg)}
    .compact .fold:before{background:none;width:10px;height:10px;border:1.5px solid currentColor;border-radius:2px}
    .line{margin-top:6px;justify-content:space-between;color:#505b70;font-size:12px}
    .line b{color:var(--accent)}
    progress{appearance:none;display:block;width:100%;height:5px;border:0;border-radius:6px;overflow:hidden;margin-top:9px}
    progress::-webkit-progress-bar{background:#ecebf6}
    progress::-webkit-progress-value{background:var(--accent)}
    progress:indeterminate::-webkit-progress-bar{background:linear-gradient(90deg,#ecebf6 28%,#7868db 50%,#ecebf6 72%) 100% 0 / 230% 100%;animation:work 1.6s linear infinite}
    @keyframes work{to{background-position:-70% 0}}
    @media(prefers-reduced-motion:reduce){progress:indeterminate::-webkit-progress-bar{animation:none;background-position:50% 0}}
    footer{margin-top:10px;justify-content:space-between}
    footer b{font-weight:600}
    .stop{color:#a12939;border:1px solid #edc6cc;padding:0 10px;font-size:12px}
    .stats,.help{margin-top:5px;color:#535d74;font-size:12px}
    section{max-height:calc(100vh - 32px);overflow:auto;overscroll-behavior:contain}
    button:disabled{cursor:default;opacity:.6}
    .actions{display:flex;gap:6px;margin-top:12px}
    .actions button{flex:1;height:34px;font-size:13px;font-weight:600;background:#5141ce;color:white}
    .actions button:hover{background:#4434ba}
    .actions .retry:not([hidden]) + .folder{flex:0 0 100px;color:#424961;background:white;border:1px solid #d9ddea;font-size:12px}
    .links{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:9px 0 -6px;
      padding-top:5px;border-top:1px solid #eceef4}
    .links button{font-size:12px;color:#596478;gap:4px}
    .links button:hover{color:#4334b3;text-decoration:underline;background:none}
    .links svg{width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
    .links .review{gap:2px}
    .links .review[hidden]+.support{margin-left:auto}
    @media(max-width:300px){.links{flex-wrap:wrap}.links button{font-size:11px}}
    .compact{padding-block:8px}
    .compact strong{font-size:13px}
    .compact .mini{color:var(--accent);font-size:12px;font-weight:600}
    @media(max-width:360px){section{padding-inline:10px}.compact strong{font-size:12px}}
  `);
  const card = add(shadow, 'section');
  const header = add(card, 'header');
  const title = add(header, 'strong');
  title.setAttribute('role','status');
  const mini = add(header, 'span','mini');
  const fold = add(header, 'button','fold');
  const close = add(header, 'button','close');
  const body = add(card, 'div');
  const line = add(body, 'div', 'line');
  const stage = add(line, 'span');
  const pct = add(line, 'b');
  const bar = add(body, 'progress');
  bar.setAttribute('aria-label','다운로드 진행률');
  bar.max = 100;
  const footer = add(body, 'footer');
  const summary = add(footer, 'b');
  const stop = add(footer, 'button','stop','중지');
  const stats = add(body, 'div','stats');
  const help = add(body, 'div','help');
  const controls = add(body,'div','controls');
  const actions = add(controls,'div','actions');
  const retry = add(actions,'button','retry');
  const folder = add(actions,'button','folder','저장 폴더 열기');
  const links = add(controls,'div','links');
  const review = add(links,'button','review','리뷰 남기기');
  review.title='새 탭에서 크롬 웹스토어 열기';
  review.setAttribute('aria-label','리뷰 남기기 (새 탭에서 크롬 웹스토어 열기)');
  const support = add(links,'button','support','문제 신고');
  const coffee = add(links,'button','coffee','커피 한 잔');
  function icon(path) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 24 24');
    svg.setAttribute('aria-hidden','true');
    const line = document.createElementNS(svg.namespaceURI,'path');
    line.setAttribute('d',path);
    svg.append(line);
    return svg;
  }
  review.append(icon('M6 18 18 6M6 6h12v12'));
  coffee.prepend(icon('M4 9h13v5a6 6 0 0 1-6 6h-1a6 6 0 0 1-6-6zM17 10h1.5a3 3 0 0 1 0 6H17M7 3v2m4-3v3m4-2v2M3 22h16'));
  const feedback = add(controls,'div','help');
  feedback.setAttribute('role','status');
  // Never insert the report, mail link or payment image in the site's readable DOM.
  const detailHost = add(card,'div');
  const detail = detailHost.attachShadow({mode:'closed'});
  detailHost.hidden = true;
  detail.addEventListener('keydown',e=>{
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeDetail(true)}
  });
  let previousFocus;
  function closeDetail(restore=false) {
    detail.replaceChildren();
    detailHost.hidden = true;
    body.hidden = false;
    fold.hidden = false;
    if (restore) previousFocus?.focus();
    previousFocus = null;
  }
  function showDetail(button, result) {
    previousFocus = button;
    body.hidden = fold.hidden = true;
    detailHost.hidden = false;
    add(detail,'style','',`
      *{box-sizing:border-box}
      h3{font-size:14px;margin:0}p{font-size:12px;margin:6px 0;color:#505b70;overflow-wrap:anywhere}
      .row{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:10px 0 0}
      button,a{font:inherit;color:#414961;cursor:pointer;border:1px solid #daddea;
        border-radius:7px;padding:6px 10px;background:white;text-align:center;text-decoration:none}
      .back,.toggle{border:0;font-size:12px;color:#5141ce;padding:4px 0}
      textarea{display:block;width:100%;height:min(250px,38vh);resize:none;background:#f6f7fb;
        color:#25324a;border:1px solid #dee2ed;border-radius:8px;padding:9px;font-size:12px;line-height:1.55;font-family:inherit}
      button:hover{background:#f4f3fe}a{background:#5141ce;color:white;flex:1;border-color:#5141ce}
      img{display:block;width:min(204px,100%,50vh);height:auto;margin:8px auto 0}
      .caption{text-align:center}
    `);
    const heading=add(detail,'div','row');
    add(heading,'h3','',result.image?'카카오페이 송금 QR':'문제 신고');
    const back=add(heading,'button','back','돌아가기');
    back.onclick=()=>closeDetail(true);
    if (result.image) {
      const img=add(detail,'img');
      img.alt='개발자 카카오페이 QR 코드';
      img.draggable=false;
      img.src=result.image;
      add(detail,'p','caption','개발자에게 커피 한 잔');
    } else {
      const {draft,address}=result;
      const recipient=add(detail,'div','row');
      const addressText=add(recipient,'p','',address);
      addressText.style.userSelect='text';
      const copyAddress=add(recipient,'button','toggle','주소 복사');
      const area=add(detail,'textarea');
      if(draft.body.length<140)area.style.height='min(148px,38vh)';
      area.setAttribute('aria-label','신고 내용 미리보기');
      area.readOnly=true;
      area.value=draft.body;
      if(draft.full!==draft.body){
        const toggle=add(detail,'button','toggle','전체 정보 보기');
        toggle.onclick=()=>{
          const full=area.value===draft.body;
          area.value=full?draft.full:draft.body;
          toggle.textContent=full?'메일 요약 보기':'전체 정보 보기';
        };
      }
      const hint=add(detail,'p','',draft.omitted?'메일 요약에서 '+draft.omitted+'개 항목을 생략했습니다.':'보내기 전에 서버 주소 등 신고 내용을 확인하세요.');
      hint.setAttribute('role','status');
      add(detail,'p','','메일 앱이 열리지 않으면 주소와 내용을 복사해 웹메일에서 보내세요.');
      copyAddress.onclick=async e=>{
        if(!e.isTrusted)return;
        try{await navigator.clipboard.writeText(address);hint.textContent='받는 사람 주소를 복사했습니다.'}
        catch{window.getSelection().selectAllChildren(addressText);hint.textContent='선택한 주소를 복사하세요.'}
      };
      const row=add(detail,'div','row');
      const copy=add(row,'button','',draft.full===draft.body?'내용 복사':'전체 내용 복사');
      copy.onclick=async e=>{
        if(!e.isTrusted)return;
        try{await navigator.clipboard.writeText(draft.full);hint.textContent='신고 내용을 복사했습니다.'}
        catch{area.value=draft.full;area.select();hint.textContent='선택한 내용을 복사하세요.'}
      };
      const mail=add(row,'a','','메일 앱 열기');
      mail.href=draft.href;
      mail.onclick=e=>{if(!e.isTrusted)e.preventDefault()};
    }
    back.focus({preventScroll:true});
  }
  let pending = false;
  for(const [button,action] of [[folder,'folder'],[retry,'retry'],[support,'support'],[review,'review'],[coffee,'coffee']]){
    button.onclick=async e=>{
      if(!e.isTrusted || pending || button.hidden || dismissed || current?.phase==='running')return;
      const token=current.token;
      feedback.hidden=true;
      pending=button.disabled=true;
      try {
        const result=await chrome.runtime.sendMessage({kind:'KN_RESULT_ACTION',action,token});
        if (!result?.ok) throw Error();
        if(current?.token!==token || dismissed)return;
        if(action==='support'||action==='coffee')showDetail(button,result);
      } catch {
        if(current?.token!==token || dismissed)return;
        feedback.textContent=action==='folder'?'Chrome 다운로드 기록에서 폴더를 확인하세요.':'확장 프로그램 아이콘을 눌러 다시 시도하세요.';
        feedback.hidden=false;
      } finally {
        pending=button.disabled=false;
      }
    };
  }
  let current;
  let dismissed = false;
  function label(button, text) {
    button.title = text;
    button.setAttribute('aria-label', text);
  }
  label(close, '상태 표시 닫기');
  function collapse(value) {
    body.hidden = value;
    mini.hidden = !value;
    card.classList.toggle('compact',value);
    fold.setAttribute('aria-expanded',String(!value));
    label(fold,value ? '펼치기' : '접기');
  }
  fold.onclick = () => collapse(!body.hidden);
  close.onclick = () => { dismissed = true; closeDetail(); host.remove(); };
  stop.onclick = async event => {
    if (!event.isTrusted || current?.phase !== 'running') return;
    stop.disabled = true;
    try {
      const res = await chrome.runtime.sendMessage({kind:'KN_STATUS_STOP', token:current.token});
      if (res?.ok) return;
    } catch {}
    stop.disabled = false;
    help.hidden = false;
    help.textContent = '확장 프로그램 아이콘을 눌러 중지하세요.';
  };
  const fmt = number => number.toLocaleString('ko-KR');
  function render(s) {
    if (s?.kind !== 'KN_STATUS') return;
    if (s.token === current?.token && s.seq <= current.seq) return;
    if (s.phase === 'clear') {
      if (s.token === current?.token) { closeDetail(); host.remove(); dismissed = true; }
      return;
    }
    if (current?.token !== s.token) {
      closeDetail();
      feedback.hidden=true;
      placePanel();
      dismissed = false;
      collapse(false);
    }
    current = s;
    if (dismissed) return;
    const running = s.phase === 'running';
    const mode = s.mode === 'album' ? '앨범' : '알림장';
    const phases = {running:'다운로드 중', done:'다운로드 완료', partial:'일부 파일 저장 실패',
      stopped:'다운로드 중단', pending:'이어받기 필요', error:'다운로드 미완료'};
    card.className = s.phase + (body.hidden ? ' compact' : '');
    title.textContent = s.stopping ? '현재 파일 저장 후 중지' :
      s.retry && running ? '실패 파일 재시도 중' :
      s.phase === 'partial' ? '파일 ' + fmt(s.failures) + '개 저장 실패' :
      s.retry && s.phase === 'done' ? '재시도 완료' : mode + ' ' + phases[s.phase];
    const saved = '파일 ' + fmt(s.saved) + '개 저장';
    mini.textContent = s.failures ? '실패 ' + fmt(s.failures) + '개' : saved;
    stage.textContent = s.detail;
    line.hidden = !s.detail;
    bar.hidden = !running;
    stop.hidden = !running;
    stop.disabled = s.stopping;
    close.hidden = running;
    if (running && s.total > 0) {
      bar.value = Math.min(99,Math.floor(100*s.done/s.total));
      pct.textContent = bar.value + '%';
    } else {
      bar.removeAttribute('value');
      pct.textContent = '';
    }
    const totals = [saved];
    if (!s.retry && s.done) totals.push('게시물 ' + fmt(s.done) + '개 처리');
    if (s.skipped) totals.push(fmt(s.skipped) + '개 건너뜀');
    summary.textContent = totals.join(' · ');
    if (s.phase === 'done' && !s.saved && !s.skipped) {
      summary.textContent = s.done ? '저장할 파일이 없습니다.' : '선택한 기간에 게시물이 없습니다.';
    }
    const kinds = {photos:'사진',videos:'동영상',files:'첨부파일',text:'본문'};
    stats.textContent = Object.entries(kinds).filter(([k])=>s.counts?.[k])
      .map(([k,name])=>name+' '+fmt(s.counts[k])+'개').join(' · ');
    stats.hidden = running || !stats.textContent;
    controls.hidden = running;
    folder.hidden = !s.folder;
    retry.hidden = !s.failures;
    retry.textContent = '실패한 '+fmt(s.failures)+'개만 재시도';
    actions.hidden = folder.hidden && retry.hidden;
    review.hidden = !s.review;
    coffee.hidden = !s.coffee;
    help.textContent = s.failures && s.phase !== 'partial' ? '미저장 ' + fmt(s.failures) + '개'
      : ['pending','stopped'].includes(s.phase) ? '확장 프로그램에서 이어받을 수 있습니다.' : '';
    help.hidden = !help.textContent;
    if (!host.isConnected) document.documentElement.append(host);
  }
  chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender.id === chrome.runtime.id && !sender.tab) render(message);
  });
  chrome.runtime.sendMessage({kind:'KN_STATUS_READY'}).then(render).catch(()=>{});
})();
