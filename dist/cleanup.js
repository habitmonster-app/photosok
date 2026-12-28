'use strict';
// 공간 확보: 갤러리의 큰 사진을 줄여 바꾸고, 비슷한 사진을 묶어 정리하고, 큰 동영상을 골라 지우거나 줄인다.
// 1.34: 스크린샷만 모아 지우기, 흐리거나 흔들린 사진 찾기, 정리 기록(PhotoSokHistory), 정리 성공 직후 별점 요청. 안드로이드 앱에서만 동작한다.
// - 사진 접근 권한은 이 기능을 쓸 때만 묻는다.
// - 줄인 사진은 원본과 같은 앨범에 새로 넣고(찍은 날짜·사진 정보 유지), 원본은 안드로이드 확인 창을 거쳐 휴지통으로 보낸다.
// - 휴지통 보내기를 취소하면 방금 만든 사본을 지워 사진이 두 벌로 남지 않게 한다.
// - 모든 비교와 처리는 기기 안에서만 한다.
(() => {
  const $ = id => document.getElementById(id);
  const bridge = window.PhotoSokNative;
  const MEDIA = new URL('../media/', document.baseURI).href;
  const trim = s => s.replace(/\.0$/, '');
  const fmt = b => b >= 1e9 ? trim((b / 1e9).toFixed(1)) + 'GB' : b >= 1e6 ? trim((b / 1e6).toFixed(b >= 1e8 ? 0 : 1)) + 'MB' : Math.max(1, Math.round(b / 1e3)) + 'KB';
  const THRESHOLDS = [1e6, 2e6, 4e6];
  const QUALITY = { keep: { edge: 8192, q: .85, label: '화질 그대로에 가깝게' }, small: { edge: 2560, q: .8, label: '더 작게 (긴 변 2,560px)' } };
  const RECENT = 2000;
  let dialog = null, tab = 'big', status = 'unknown', blocked = false;
  const big = { list: null, min: 2e6, quality: 'keep', selected: new Set(), running: false, stop: false };
  // sim: 비슷한 사진(연속 촬영 포함), dup: 똑같은 사진(같은 사진이 두 번 이상 저장된 것)만.
  const sim = { mode: 'sim', groups: null, running: false, stop: false, selected: new Set(), sizes: new Map() };
  const dup = { mode: 'dup', groups: null, running: false, stop: false, selected: new Set(), sizes: new Map() };
  const GROUPS = { sim, dup };
  // vid: 큰 동영상. 지울 것은 사람이 직접 고른다(처음엔 아무것도 고르지 않음).
  const VTHRESHOLDS = [50e6, 100e6, 300e6];
  const vid = { list: null, min: 100e6, selected: new Set(), status: 'unknown', blocked: false };
  // shots: 스크린샷. age = 며칠 지난 것만 보여 줄지(0 = 전부). 지울 것은 사람이 고른다.
  const SHOT_AGES = [0, 30, 365];
  const shots = { list: null, age: 30, selected: new Set() };
  // blur: 흐리거나 흔들린 사진. level strong = 많이 흐린 것만, mild = 조금 흐린 것도.
  const BLUR_LIMIT = { strong: 10, mild: 25 };
  // 1.39 첫 성공: 처음 공간 확보를 열면 정리할 게 있는 칸(큰 사진 → 스크린샷)을 찾아 열고, 미리 다 골라 둔다.
  // 한 번이라도 비우면(photosok-firstwin) 그 뒤로는 평소처럼 연다.
  const FIRST = 'photosok-firstwin';
  let first = false;
  const firstDone = () => { try { return localStorage.getItem(FIRST) === '1' || (window.PhotoSokHistory?.total() || 0) > 0; } catch (_) { return true; } };
  const blur = { items: null, level: 'strong', running: false, stop: false, selected: new Set(), scanned: 0 };
  const busy = () => big.running || sim.running || dup.running || blur.running;
  let trashResolve = null;

  // ---- 앱과 주고받기 ----
  const inApp = () => !!(bridge && typeof bridge.mediaStatus === 'function');
  const videoReady = () => inApp() && typeof bridge.videoStatus === 'function';
  function refreshStatus() {
    status = inApp() ? bridge.mediaStatus() : 'web';
    vid.status = videoReady() ? bridge.videoStatus() : status;
  }
  function onPermission(s, isBlocked, vs, vBlocked) {
    status = s; blocked = !!isBlocked;
    vid.status = vs || (videoReady() ? bridge.videoStatus() : s); vid.blocked = vBlocked == null ? blocked : !!vBlocked;
    // 오늘의 정리(daily.js)에서 권한을 물었을 수도 있다.
    try { window.dispatchEvent(new CustomEvent('photosok-media', { detail: { status: s, blocked: !!isBlocked } })); } catch (_) {}
    if (!dialog) return;
    render(); load();
  }
  function onTrash(ok) { const r = trashResolve; trashResolve = null; if (r) r(!!ok); }
  function askTrash(ids, videos) {
    return new Promise(resolve => {
      trashResolve = resolve;
      const r = videos ? bridge.trashVideos(JSON.stringify(ids)) : bridge.trash(JSON.stringify(ids));
      if (r !== 'asked') { trashResolve = null; resolve(false); }
    });
  }
  async function getJSON(path) { const r = await fetch(MEDIA + path); if (!r.ok) throw new Error(r.status); return r.json(); }

  // ---- 화면 ----
  function build() {
    dialog = document.createElement('dialog');
    dialog.id = 'cleanDialog'; dialog.className = 'fullsheet';
    dialog.innerHTML = `
      <div class="fs-head"><button type="button" class="icon-button" id="cleanClose" aria-label="공간 확보 닫기"><svg><use href="#i-back"/></svg></button><h2>공간 확보</h2></div>
      <div class="fs-tabs" role="tablist"><button type="button" role="tab" data-ctab="big">큰 사진</button>${videoReady() ? '<button type="button" role="tab" data-ctab="video">큰 동영상</button>' : ''}<button type="button" role="tab" data-ctab="shots">스크린샷</button><button type="button" role="tab" data-ctab="blur">흐린 사진</button><button type="button" role="tab" data-ctab="dup">똑같은 사진</button><button type="button" role="tab" data-ctab="sim">비슷한 사진</button></div>
      <div class="fs-body" id="cleanBody"></div>
      <div class="fs-bar" id="cleanBar" hidden></div>`;
    document.body.append(dialog);
    $('cleanClose').onclick = () => dialog.close();
    dialog.addEventListener('cancel', e => { if (busy()) { e.preventDefault(); big.stop = sim.stop = dup.stop = blur.stop = true; } });
    dialog.querySelectorAll('[data-ctab]').forEach(b => b.onclick = () => { if (busy()) return; tab = b.dataset.ctab; render(); load(); b.scrollIntoView({ block: 'nearest', inline: 'center' }); });
  }
  // 아이폰(1.37부터)에서는 안내 글의 '안드로이드'·'갤러리'를 아이폰 말로 바꾼다.
  const IOS = document.documentElement.classList.contains('ios-app');
  const OS_SWAP = [['안드로이드가 꼭 다시', '아이폰이 꼭 다시'], ['휴지통으로 보낼지 안드로이드가', '지울지 아이폰이'], ['갤러리를 살펴봐야', '사진 보관함을 살펴봐야'], ['갤러리의 동영상을', '사진 보관함의 동영상을'], ['갤러리 사진을 이미', '사진 보관함의 사진을 이미']];
  const os = s => (IOS ? OS_SWAP.reduce((t, [a, b]) => t.split(a).join(b), s) : s);
  function el(html) { const t = document.createElement('template'); t.innerHTML = os(html).trim(); return t.content.firstElementChild; }
  function setBar(html) { const bar = $('cleanBar'); bar.hidden = !html; bar.innerHTML = html || ''; return bar; }

  function render() {
    dialog.querySelectorAll('[data-ctab]').forEach(b => { const on = b.dataset.ctab === tab; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
    const body = $('cleanBody'); body.replaceChildren(); setBar('');
    if (tab === 'video' && status !== 'web' && status !== 'unsupported') return renderVideo(body);
    if (status === 'web') {
      body.append(el(`<div class="fs-empty"><div class="fs-badge"><svg><use href="#i-image"/></svg></div><h3>안드로이드 앱에서 쓸 수 있어요</h3><p>공간 확보는 휴대폰 갤러리의 사진을 직접 정리하는 기능이라 사진집사 앱에서만 동작해요.</p></div>`));
      return;
    }
    if (status === 'unsupported') {
      body.append(el(`<div class="fs-empty"><div class="fs-badge"><svg><use href="#i-image"/></svg></div><h3>안드로이드 11 이상에서 쓸 수 있어요</h3><p>원본을 안전하게 휴지통으로 보내는 기능이 안드로이드 11부터 있어서, 이 휴대폰에서는 쓸 수 없어요.</p></div>`));
      return;
    }
    if (status === 'denied' || status === 'unknown') {
      body.append(el(`<div class="fs-empty"><div class="fs-badge"><svg><use href="#i-lock"/></svg></div><h3>사진 접근을 허용해 주세요</h3>
        <p>큰 사진과 똑같은·비슷한 사진을 찾으려면 갤러리를 살펴봐야 해요. 이 기능에서만 쓰고, 사진은 휴대폰 밖으로 보내지 않아요.</p>
        <ul class="fs-points"><li>바꾸거나 지우기 전에 안드로이드가 꼭 다시 물어봐요.</li><li>원본은 휴지통으로 가서 30일 안에 되살릴 수 있어요.</li></ul>
        <button type="button" class="primary fs-main" id="cleanAllow">${blocked ? '설정에서 허용하기' : '사진 접근 허용하기'}</button></div>`));
      $('cleanAllow').onclick = () => blocked ? bridge.openAppSettings() : bridge.requestMedia();
      return;
    }
    if (status === 'partial') body.append(el(`<p class="fs-note">일부 사진만 허용돼 있어요. 고른 사진 안에서만 찾아요. 전체를 정리하려면 <button type="button" class="link-button" id="cleanMore">설정에서 ‘모두 허용’</button>을 골라주세요.</p>`));
    $('cleanMore')?.addEventListener('click', () => bridge.openAppSettings());
    if (first && (tab === 'big' || tab === 'shots')) body.append(el(`<p class="fs-first">처음이라 가장 쉬운 것부터 골라 뒀어요. 아래 버튼만 누르면 돼요.</p>`));
    if (tab === 'big') renderBig(body);
    else if (tab === 'shots') renderShots(body);
    else if (tab === 'blur') renderBlur(body);
    else renderGroups(body, GROUPS[tab]);
  }

  // ---- 큰 사진 줄이기 ----
  const candidates = () => (big.list || []).filter(p => p.mime === 'image/jpeg' && !p.mine && p.size >= big.min);
  function renderBig(body) {
    body.append(el(`<div class="fs-row" role="group" aria-label="찾을 사진 크기">${THRESHOLDS.map(t => `<button type="button" class="chip${t === big.min ? ' on' : ''}" data-min="${t}">${fmt(t)} 넘는 사진</button>`).join('')}</div>`));
    body.append(el(`<div class="fs-row" role="group" aria-label="줄이는 정도">${Object.entries(QUALITY).map(([k, v]) => `<button type="button" class="chip${k === big.quality ? ' on' : ''}" data-q="${k}">${v.label}</button>`).join('')}</div>`));
    body.querySelectorAll('[data-min]').forEach(b => b.onclick = () => { big.min = Number(b.dataset.min); big.selected = new Set(candidates().map(p => p.id)); render(); });
    body.querySelectorAll('[data-q]').forEach(b => b.onclick = () => { big.quality = b.dataset.q; render(); });
    if (!big.list) { body.append(el(`<p class="fs-loading">사진을 살펴보는 중…</p>`)); return; }
    const list = candidates();
    const total = list.reduce((s, p) => s + p.size, 0);
    const skipped = big.list.filter(p => p.size >= big.min && (p.mime !== 'image/jpeg' || p.mine)).length;
    body.append(el(`<div class="fs-summary"><strong>${list.length}장 · ${fmt(total)}</strong><span>${fmt(big.min)} 넘는 JPG 사진${skipped ? ` · HEIC·PNG 등 ${skipped}장은 제외` : ''}</span></div>`));
    if (!list.length) { body.append(el(`<p class="fs-note">줄일 큰 사진이 없어요.</p>`)); return; }
    body.append(el(`<p class="fs-note">찍은 날짜와 사진 정보는 그대로 두고 다시 저장해요. 더 작아지지 않는 사진은 건너뛰어요.</p>`));
    const sel = el(`<div class="fs-selrow"><span id="bigSelCount"></span><button type="button" class="link-button" id="bigSelAll"></button></div>`);
    body.append(sel);
    const grid = el(`<div class="fs-grid"></div>`);
    for (const p of list) {
      const cell = el(`<button type="button" class="fs-cell" data-id="${p.id}"><img loading="lazy" decoding="async" alt="" src="${MEDIA}thumb/${p.id}/200"><span class="fs-size">${fmt(p.size)}</span><span class="fs-check" aria-hidden="true"></span></button>`);
      cell.classList.toggle('on', big.selected.has(p.id));
      cell.onclick = () => { if (big.running) return; big.selected.has(p.id) ? big.selected.delete(p.id) : big.selected.add(p.id); cell.classList.toggle('on', big.selected.has(p.id)); syncBig(); };
      grid.append(cell);
    }
    body.append(grid);
    $('bigSelAll').onclick = () => { const all = list.every(p => big.selected.has(p.id)); big.selected = all ? new Set() : new Set(list.map(p => p.id)); grid.querySelectorAll('.fs-cell').forEach(c => c.classList.toggle('on', big.selected.has(Number(c.dataset.id)))); syncBig(); };
    syncBig();
  }
  function syncBig() {
    const list = candidates().filter(p => big.selected.has(p.id));
    const size = list.reduce((s, p) => s + p.size, 0);
    if ($('bigSelCount')) $('bigSelCount').textContent = list.length + '장 고름 · ' + fmt(size);
    if ($('bigSelAll')) $('bigSelAll').textContent = candidates().every(p => big.selected.has(p.id)) ? '모두 풀기' : '모두 고르기';
    const bar = setBar(`<button type="button" class="primary fs-main" id="bigGo"${list.length ? '' : ' disabled'}>${list.length}장 줄이기</button>`);
    bar.querySelector('#bigGo').onclick = runBig;
  }
  async function runBig() {
    const list = candidates().filter(p => big.selected.has(p.id));
    if (!list.length || big.running) return;
    big.running = true; big.stop = false;
    const q = QUALITY[big.quality];
    const done = []; let before = 0, after = 0, skipped = 0, failed = 0;
    const bar = setBar(`<div class="fs-progress"><progress id="bigProg" max="${list.length}" value="0"></progress><p id="bigProgText"></p><button type="button" class="small-button" id="bigStop">멈추기</button></div>`);
    bar.querySelector('#bigStop').onclick = () => { big.stop = true; };
    for (let i = 0; i < list.length && !big.stop; i++) {
      const p = list[i];
      $('bigProg').value = i; $('bigProgText').textContent = `${i + 1} / ${list.length}장 줄이는 중 · ${fmt(Math.max(0, before - after))} 확보 예정`;
      try {
        const blob = await (await fetch(MEDIA + 'full/' + p.id)).blob();
        const file = new File([blob], p.name || 'photo.jpg', { type: 'image/jpeg' });
        const r = await PhotoEngine.transform(file, { mode: 'resize', maxEdge: q.edge, quality: q.q, stripMetadata: true, format: 'image/jpeg' });
        if (!r?.blob || r.blob.size > blob.size * .8) { skipped++; continue; }
        const up = await PhotoSokApp.upload(r.blob, p.name || 'photo.jpg');
        const saved = JSON.parse(bridge.storeReplacement(up, String(p.id)));
        if (saved.status !== 'saved') { failed++; continue; }
        done.push({ orig: p.id, copy: saved.id, before: blob.size, after: saved.size });
        before += blob.size; after += saved.size;
      } catch (_) { failed++; }
      await new Promise(r => setTimeout(r, 0));
    }
    $('bigProg').value = list.length;
    if (!done.length) { big.running = false; toast(skipped ? '더 작아지는 사진이 없었어요. 바뀐 것은 없어요.' : '사진을 줄이지 못했어요.', !skipped); render(); return; }
    $('bigProgText').textContent = os('원본을 휴지통으로 보낼지 안드로이드가 물어봐요.');
    const ok = await askTrash(done.map(d => d.orig));
    big.running = false;
    if (!ok) {
      bridge.deleteOwn(JSON.stringify(done.map(d => d.copy)));
      toast('취소했어요. 원본은 그대로이고, 줄인 사본은 지웠어요.');
      render(); return;
    }
    const freed = before - after;
    try { window.dispatchEvent(new CustomEvent('photosok-cleaned', { detail: { freed } })); } catch (_) {}
    recordFreed(freed, 'big', done.length);
    big.list = big.list.filter(p => !done.some(d => d.orig === p.id));
    done.forEach(d => big.selected.delete(d.orig));
    showDone(freed, `${fmt(freed)} 확보했어요`, `${done.length}장을 줄였어요 (${fmt(before)} → ${fmt(after)}).${skipped ? ` ${skipped}장은 더 작아지지 않아 그대로 뒀어요.` : ''}${failed ? ` ${failed}장은 처리하지 못했어요.` : ''} 원본은 휴지통에 30일 동안 있어요.`);
  }
  // 비운 용량을 기록한다(첫 화면 합계 + 정리 기록 화면). kind: big·video·shots·blur·dup·sim
  function recordFreed(freed, kind, count) {
    try { localStorage.setItem(FIRST, '1'); } catch (_) {}
    first = false;
    if (window.PhotoSokHistory) { window.PhotoSokHistory.record(kind, count, freed); return; }
    try { const k = 'photosok-saved-total'; localStorage.setItem(k, String((Number(localStorage.getItem(k)) || 0) + freed)); window.dispatchEvent(new Event('photosok-saved')); } catch (_) {}
  }
  // 정리가 끝난 화면. 크게 비웠으면(10MB 이상) 이때 별점을 물어보고, 그 순간에는 광고 카드를 띄우지 않는다.
  function showDone(freed, title, text) {
    const body = $('cleanBody'); body.replaceChildren();
    const total = window.PhotoSokHistory ? window.PhotoSokHistory.total() : 0;
    body.append(el(`<div class="fs-empty"><div class="fs-badge ok"><svg><use href="#i-check"/></svg></div><h3>${title}</h3><p>${text}</p>${total > freed ? `<p class="fs-total">지금까지 모두 ${fmt(total)} 비웠어요</p>` : ''}${window.PhotoSokHistory ? '<button type="button" class="text-button" id="cleanHistory">정리 기록 보기</button>' : ''}</div>`));
    $('cleanHistory')?.addEventListener('click', () => window.PhotoSokHistory.open());
    const asked = window.PhotoSokReview ? window.PhotoSokReview.afterCleanup(freed) : false;
    if (!asked) window.PhotoSokAds?.afterSave(IOS ? '사진 앱' : '갤러리');
    window.PhotoSokComeback?.attach(body.querySelector('.fs-empty'));
    setBar(`<button type="button" class="primary fs-main" id="cleanAgain">계속 정리하기</button>`).querySelector('#cleanAgain').onclick = () => render();
  }

  // ---- 스크린샷 ----
  const DAY = 86400e3;
  const shotCandidates = () => (shots.list || []).filter(p => !shots.age || Date.now() - p.date >= shots.age * DAY);
  const AGE_LABEL = { 0: '모든 스크린샷', 30: '한 달 지난 것', 365: '1년 지난 것' };
  function renderShots(body) {
    body.append(el(`<div class="fs-row" role="group" aria-label="찾을 스크린샷">${SHOT_AGES.map(a => `<button type="button" class="chip${a === shots.age ? ' on' : ''}" data-age="${a}">${AGE_LABEL[a]}</button>`).join('')}</div>`));
    body.querySelectorAll('[data-age]').forEach(b => b.onclick = () => { shots.age = Number(b.dataset.age); const ok = new Set(shotCandidates().map(p => p.id)); shots.selected = new Set([...shots.selected].filter(id => ok.has(id))); render(); });
    if (!shots.list) { body.append(el(`<p class="fs-loading">스크린샷을 찾는 중…</p>`)); return; }
    const list = shotCandidates();
    const total = list.reduce((s, p) => s + p.size, 0);
    body.append(el(`<div class="fs-summary"><strong>${list.length}장 · ${fmt(total)}</strong><span>${shots.age ? `${AGE_LABEL[shots.age]} · 오래된 순서` : '모든 스크린샷 · 오래된 순서'}</span></div>`));
    if (!list.length) {
      body.append(el(`<p class="fs-note">${shots.list.length ? '이 기간에 해당하는 스크린샷이 없어요.' : '스크린샷이 없어요.'}</p>`));
      // 처음인데 지울 스크린샷도 없으면 '오늘의 정리 10장'으로 안내한다(누구나 사진은 있으니 첫 성공을 맛볼 수 있게).
      if (first && window.PhotoSokDaily) {
        const b = el(`<button type="button" class="primary fs-main fs-first-go">대신 오늘의 사진 10장 넘겨 보기</button>`);
        b.onclick = () => { dialog.close(); window.PhotoSokDaily.open(); };
        body.append(b);
      }
      return;
    }
    body.append(el(`<p class="fs-note">화면을 찍어 둔 사진만 모았어요. 지울 스크린샷을 눌러 고르세요.</p>`));
    body.append(el(`<div class="fs-selrow"><span id="shotSelCount"></span><button type="button" class="link-button" id="shotSelAll"></button></div>`));
    const grid = el(`<div class="fs-grid"></div>`);
    for (const p of list) {
      const cell = el(`<button type="button" class="fs-cell del" data-id="${p.id}"><img loading="lazy" decoding="async" alt="" src="${MEDIA}thumb/${p.id}/200"><span class="fs-size">${ymd(p.date)}</span><span class="fs-check" aria-hidden="true"></span></button>`);
      cell.classList.toggle('on', shots.selected.has(p.id));
      cell.onclick = () => { shots.selected.has(p.id) ? shots.selected.delete(p.id) : shots.selected.add(p.id); cell.classList.toggle('on', shots.selected.has(p.id)); syncShots(); };
      grid.append(cell);
    }
    body.append(grid);
    $('shotSelAll').onclick = () => { const all = list.every(p => shots.selected.has(p.id)); shots.selected = all ? new Set() : new Set(list.map(p => p.id)); grid.querySelectorAll('.fs-cell').forEach(c => c.classList.toggle('on', shots.selected.has(Number(c.dataset.id)))); syncShots(); };
    syncShots();
  }
  function syncShots() {
    const list = shotCandidates().filter(p => shots.selected.has(p.id));
    const size = list.reduce((s, p) => s + p.size, 0);
    if ($('shotSelCount')) $('shotSelCount').textContent = list.length ? list.length + '장 고름 · ' + fmt(size) : '0장 선택';
    if ($('shotSelAll')) $('shotSelAll').textContent = shotCandidates().every(p => shots.selected.has(p.id)) ? '모두 풀기' : '모두 고르기';
    const bar = setBar(`<button type="button" class="primary fs-main danger" id="shotTrash"${list.length ? '' : ' disabled'}>${list.length ? `${list.length}장 휴지통으로 · ${fmt(size)}` : '지울 스크린샷을 골라주세요'}</button>`);
    bar.querySelector('#shotTrash').onclick = trashShots;
  }
  async function trashShots() {
    const list = shotCandidates().filter(p => shots.selected.has(p.id)); if (!list.length) return;
    const ids = list.map(p => p.id), size = list.reduce((s, p) => s + p.size, 0);
    const ok = await askTrash(ids);
    if (!ok) { toast('취소했어요. 지운 사진은 없어요.'); return; }
    recordFreed(size, 'shots', ids.length);
    const gone = new Set(ids);
    shots.list = shots.list.filter(p => !gone.has(p.id)); shots.selected = new Set();
    showDone(size, `${fmt(size)} 확보했어요`, `${ids.length}장을 휴지통으로 보냈어요. 30일 안에는 되살릴 수 있어요.`);
  }

  // ---- 흐리거나 흔들린 사진 ----
  // 512px 썸네일을 3×3 칸으로 나눠, 칸마다 네 방향(가로·세로·대각선 둘)의 선명도를 잰다.
  // 한 방향이라도 뭉개져 있으면(흔들림) 그 칸은 흐린 칸. 가장 선명한 칸조차 흐려야 흐린 사진으로 본다
  // (배경만 흐린 인물 사진은 빼려고). 너무 어둡거나 밋밋한 사진은 판단하지 않는다.
  const blurCanvas = document.createElement('canvas');
  async function blurScore(id) {
    const img = new Image(); img.decoding = 'async'; img.src = MEDIA + 'thumb/' + id + '/512';
    await img.decode();
    const k = 512 / Math.max(img.naturalWidth, img.naturalHeight, 1);
    const w = Math.max(24, Math.round(img.naturalWidth * Math.min(1, k))), h = Math.max(24, Math.round(img.naturalHeight * Math.min(1, k)));
    blurCanvas.width = w; blurCanvas.height = h;
    const cx = blurCanvas.getContext('2d', { willReadFrequently: true }); cx.drawImage(img, 0, 0, w, h);
    const g = gray(cx, w, h);
    // 밝기 폭(아래 5% ~ 위 5%)
    const hist = new Uint32Array(256); for (let i = 0; i < g.length; i++) hist[Math.min(255, g[i] | 0)]++;
    let acc = 0, lo = 0, hi = 255; for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= g.length * .05) { lo = v; break; } }
    acc = 0; for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= g.length * .05) { hi = v; break; } }
    if (hi - lo < 30) return null;
    let best = 0;
    for (let ty = 0; ty < 3; ty++) for (let tx = 0; tx < 3; tx++) {
      const x0 = Math.max(1, Math.floor(tx * w / 3)), x1 = Math.min(w - 1, Math.floor((tx + 1) * w / 3));
      const y0 = Math.max(1, Math.floor(ty * h / 3)), y1 = Math.min(h - 1, Math.floor((ty + 1) * h / 3));
      const s = [0, 0, 0, 0], s2 = [0, 0, 0, 0]; let n = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const i = y * w + x, c = 2 * g[i];
        const d0 = c - g[i - 1] - g[i + 1], d1 = c - g[i - w] - g[i + w], d2 = (c - g[i - w - 1] - g[i + w + 1]) / 2, d3 = (c - g[i - w + 1] - g[i + w - 1]) / 2;
        s[0] += d0; s2[0] += d0 * d0; s[1] += d1; s2[1] += d1 * d1; s[2] += d2; s2[2] += d2 * d2; s[3] += d3; s2[3] += d3 * d3; n++;
      }
      if (!n) continue;
      let m = Infinity; for (let d = 0; d < 4; d++) m = Math.min(m, s2[d] / n - (s[d] / n) ** 2);
      if (m > best) best = m;
    }
    return best;
  }
  const isShot = p => /screenshot/i.test(p.path || '') || /screenshot/i.test(p.album || '') || /^screenshot/i.test(p.name || '');
  const blurList = () => (blur.items || []).filter(p => p.score < BLUR_LIMIT[blur.level]);
  function renderBlur(body) {
    if (!blur.items) {
      body.append(el(`<div class="fs-empty"><div class="fs-badge"><svg><use href="#i-focus"/></svg></div><h3>흐린 사진 찾기</h3><p>최근 사진 ${RECENT.toLocaleString('en-US')}장에서 초점이 안 맞거나 흔들려서 흐린 사진을 찾아요. 스크린샷과 너무 어두운 사진은 빼고 찾아요.</p></div>`));
      setBar(`<button type="button" class="primary fs-main" id="blurGo">흐린 사진 찾기</button>`).querySelector('#blurGo').onclick = findBlur;
      return;
    }
    body.append(el(`<div class="fs-row" role="group" aria-label="흐린 정도">${['strong', 'mild'].map(l => `<button type="button" class="chip${l === blur.level ? ' on' : ''}" data-blur="${l}">${l === 'strong' ? '많이 흐린 것만' : '조금 흐린 것도'}</button>`).join('')}</div>`));
    body.querySelectorAll('[data-blur]').forEach(b => b.onclick = () => { blur.level = b.dataset.blur; const ok = new Set(blurList().map(p => p.id)); blur.selected = new Set([...blur.selected].filter(id => ok.has(id))); render(); });
    const list = blurList();
    const total = list.reduce((s, p) => s + p.size, 0);
    body.append(el(`<div class="fs-summary"><strong>${list.length}장 · ${fmt(total)}</strong><span>최근 ${blur.scanned.toLocaleString('en-US')}장에서 찾았어요</span></div>`));
    if (!list.length) {
      body.append(el(`<p class="fs-note">${blur.level === 'strong' ? '많이 흐린 사진이 없어요. ‘조금 흐린 것도’를 눌러 보세요.' : '흐린 사진이 없어요.'}</p>`));
      setBar(`<button type="button" class="small-button fs-main" id="blurAgain">다시 찾기</button>`).querySelector('#blurAgain').onclick = findBlur;
      return;
    }
    body.append(el(`<p class="fs-note">가장 흐린 사진부터 보여 줘요. 자동 판정이라 틀릴 수 있으니, 지울 사진만 눌러 고르세요.</p>`));
    body.append(el(`<div class="fs-selrow"><span id="blurSelCount"></span><button type="button" class="link-button" id="blurSelAll"></button></div>`));
    const grid = el(`<div class="fs-grid"></div>`);
    for (const p of list) {
      const cell = el(`<button type="button" class="fs-cell del" data-id="${p.id}"><img loading="lazy" decoding="async" alt="" src="${MEDIA}thumb/${p.id}/200"><span class="fs-size">${ymd(p.date)}</span><span class="fs-check" aria-hidden="true"></span></button>`);
      cell.classList.toggle('on', blur.selected.has(p.id));
      cell.onclick = () => { blur.selected.has(p.id) ? blur.selected.delete(p.id) : blur.selected.add(p.id); cell.classList.toggle('on', blur.selected.has(p.id)); syncBlur(); };
      grid.append(cell);
    }
    body.append(grid);
    $('blurSelAll').onclick = () => { const all = list.every(p => blur.selected.has(p.id)); blur.selected = all ? new Set() : new Set(list.map(p => p.id)); grid.querySelectorAll('.fs-cell').forEach(c => c.classList.toggle('on', blur.selected.has(Number(c.dataset.id)))); syncBlur(); };
    syncBlur();
  }
  function syncBlur() {
    const list = blurList().filter(p => blur.selected.has(p.id));
    const size = list.reduce((s, p) => s + p.size, 0);
    if ($('blurSelCount')) $('blurSelCount').textContent = list.length ? list.length + '장 고름 · ' + fmt(size) : '0장 선택';
    if ($('blurSelAll')) $('blurSelAll').textContent = blurList().every(p => blur.selected.has(p.id)) ? '모두 풀기' : '모두 고르기';
    const bar = setBar(`<button type="button" class="primary fs-main danger" id="blurTrash"${list.length ? '' : ' disabled'}>${list.length ? `${list.length}장 휴지통으로 · ${fmt(size)}` : '지울 사진을 골라주세요'}</button>`);
    bar.querySelector('#blurTrash').onclick = trashBlur;
  }
  async function findBlur() {
    if (busy()) return;
    blur.running = true; blur.stop = false;
    const body = $('cleanBody'); body.replaceChildren(el(`<p class="fs-loading" id="blurProgText">사진을 불러오는 중…</p>`));
    const bar = setBar(`<div class="fs-progress"><progress id="blurProg" max="1" value="0"></progress><button type="button" class="small-button" id="blurStop">멈추기</button></div>`);
    bar.querySelector('#blurStop').onclick = () => { blur.stop = true; };
    try {
      const list = (await getJSON('list/recent/' + RECENT + '.json')).filter(p => p.w >= 400 && p.h >= 400 && !isShot(p) && !p.mine);
      $('blurProg').max = list.length;
      const items = []; let scanned = 0;
      for (let i = 0; i < list.length && !blur.stop; i++) {
        try { const score = await blurScore(list[i].id); scanned++; if (score != null && score < BLUR_LIMIT.mild) items.push({ ...list[i], score }); } catch (_) {}
        if (i % 10 === 0) { $('blurProg').value = i; $('blurProgText').textContent = `${i} / ${list.length}장 살펴보는 중…`; await new Promise(r => setTimeout(r, 0)); }
      }
      blur.items = items.sort((a, b) => a.score - b.score); blur.scanned = scanned; blur.selected = new Set();
    } catch (_) { toast('사진을 불러오지 못했어요. 다시 시도해주세요.', true); }
    blur.running = false;
    render();
  }
  async function trashBlur() {
    const list = blurList().filter(p => blur.selected.has(p.id)); if (!list.length) return;
    const ids = list.map(p => p.id), size = list.reduce((s, p) => s + p.size, 0);
    const ok = await askTrash(ids);
    if (!ok) { toast('취소했어요. 지운 사진은 없어요.'); return; }
    recordFreed(size, 'blur', ids.length);
    const gone = new Set(ids);
    blur.items = blur.items.filter(p => !gone.has(p.id)); blur.selected = new Set();
    showDone(size, `${fmt(size)} 확보했어요`, `${ids.length}장을 휴지통으로 보냈어요. 30일 안에는 되살릴 수 있어요.`);
  }

  // ---- 큰 동영상 ----
  const vcandidates = () => (vid.list || []).filter(v => v.size >= vid.min);
  const ymd = t => { const d = new Date(t); return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`; };
  const dur = ms => { const s = Math.round(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, ss = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`; };
  const canShrink = () => !!(window.PhotoSokVideo && typeof bridge?.videoShrinkFromGallery === 'function');
  function renderVideo(body) {
    if (vid.status === 'denied' || vid.status === 'unknown') {
      body.append(el(`<div class="fs-empty"><div class="fs-badge"><svg><use href="#i-lock"/></svg></div><h3>동영상 접근을 허용해 주세요</h3>
        <p>큰 동영상을 찾으려면 갤러리의 동영상을 살펴봐야 해요. 이 기능에서만 쓰고, 동영상은 휴대폰 밖으로 보내지 않아요.</p>
        <ul class="fs-points"><li>지우기 전에 안드로이드가 꼭 다시 물어봐요.</li><li>지운 동영상은 휴지통으로 가서 30일 안에 되살릴 수 있어요.</li></ul>
        <button type="button" class="primary fs-main" id="vidAllow">${vid.blocked ? '설정에서 허용하기' : '동영상 접근 허용하기'}</button></div>`));
      $('vidAllow').onclick = () => vid.blocked ? bridge.openAppSettings() : bridge.requestMedia();
      return;
    }
    if (vid.status === 'partial') {
      body.append(el(`<p class="fs-note">일부 동영상만 허용돼 있어요. 고른 동영상 안에서만 찾아요. 전체를 정리하려면 <button type="button" class="link-button" id="vidMore">설정에서 ‘모두 허용’</button>을 골라주세요.</p>`));
      $('vidMore').onclick = () => bridge.openAppSettings();
    }
    body.append(el(`<div class="fs-row" role="group" aria-label="찾을 동영상 크기">${VTHRESHOLDS.map(t => `<button type="button" class="chip${t === vid.min ? ' on' : ''}" data-vmin="${t}">${fmt(t)} 넘는 동영상</button>`).join('')}</div>`));
    body.querySelectorAll('[data-vmin]').forEach(b => b.onclick = () => { vid.min = Number(b.dataset.vmin); const ok = new Set(vcandidates().map(v => v.id)); vid.selected = new Set([...vid.selected].filter(id => ok.has(id))); render(); });
    if (!vid.list) { body.append(el(`<p class="fs-loading">동영상을 살펴보는 중…</p>`)); return; }
    const list = vcandidates();
    const total = list.reduce((s, v) => s + v.size, 0);
    body.append(el(`<div class="fs-summary"><strong>동영상 ${list.length}개 · ${fmt(total)}</strong><span>${fmt(vid.min)} 넘는 동영상 · 용량 큰 순서</span></div>`));
    if (!list.length) { body.append(el(`<p class="fs-note">지울 큰 동영상이 없어요.</p>`)); return; }
    body.append(el(`<p class="fs-note">${canShrink() ? '지울 동영상을 눌러 고르세요. ‘줄이기’를 누르면 화질을 조금 낮춘 작은 사본을 새로 만들고, 원본은 그대로 둬요.' : '지울 동영상을 눌러 고르세요.'}</p>`));
    const box = el(`<div class="fs-vlist"></div>`);
    for (const v of list) {
      const row = el(`<div class="fs-vrow" data-id="${v.id}">
        <button type="button" class="fs-vpick"><span class="fs-vthumb"><img loading="lazy" decoding="async" alt="" src="${MEDIA}vthumb/${v.id}/200"><span class="fs-vdur">${dur(v.duration || 0)}</span><span class="fs-check" aria-hidden="true"></span></span>
          <span class="fs-vinfo"><strong>${fmt(v.size)}</strong><span>${ymd(v.date)}${v.w && v.h ? ` · ${Math.max(v.w, v.h) >= 3800 ? '4K' : Math.min(v.w, v.h) + 'p'}` : ''}</span></span></button>
        ${canShrink() ? '<button type="button" class="small-button fs-vshrink">줄이기</button>' : ''}</div>`);
      const pick = row.querySelector('.fs-vpick');
      const sync = () => { const on = vid.selected.has(v.id); row.classList.toggle('on', on); pick.setAttribute('aria-pressed', on); };
      pick.onclick = () => { vid.selected.has(v.id) ? vid.selected.delete(v.id) : vid.selected.add(v.id); sync(); syncVideo(); };
      row.querySelector('.fs-vshrink')?.addEventListener('click', () => shrinkVideo(v));
      sync(); box.append(row);
    }
    body.append(box);
    syncVideo();
  }
  function syncVideo() {
    const list = vcandidates().filter(v => vid.selected.has(v.id));
    const size = list.reduce((s, v) => s + v.size, 0);
    const bar = setBar(`<button type="button" class="primary fs-main danger" id="vidTrash"${list.length ? '' : ' disabled'}>${list.length ? `${list.length}개 휴지통으로 · ${fmt(size)}` : '지울 동영상을 골라주세요'}</button>`);
    bar.querySelector('#vidTrash').onclick = trashVideos;
  }
  function shrinkVideo(v) {
    try {
      window.PhotoSokVideo.open();
      if (bridge.videoShrinkFromGallery(String(v.id)) !== 'ok') throw new Error('open');
    } catch (_) { toast('동영상을 열지 못했어요.', true); }
  }
  async function trashVideos() {
    const list = vcandidates().filter(v => vid.selected.has(v.id)); if (!list.length) return;
    const ids = list.map(v => v.id), size = list.reduce((s, v) => s + v.size, 0);
    const ok = await askTrash(ids, true);
    if (!ok) { toast('취소했어요. 지운 동영상은 없어요.'); return; }
    recordFreed(size, 'video', ids.length);
    const gone = new Set(ids);
    vid.list = vid.list.filter(v => !gone.has(v.id)); vid.selected = new Set();
    showDone(size, `${fmt(size)} 확보했어요`, `${ids.length}개를 휴지통으로 보냈어요. 30일 안에는 되살릴 수 있어요.`);
  }

  // ---- 똑같은 사진 / 비슷한 사진 ----
  const COPY = {
    sim: { badge: 'i-sparkle', title: '비슷한 사진 찾기', intro: n => `최근 사진 ${n}장에서 연속 촬영이나 같은 사진을 찾아 묶어요. 가장 선명한 한 장은 남기고 나머지를 고를 수 있어요.`, none: '비슷한 사진이 없어요.', star: '★는 가장 선명해서 남기는 사진이에요. 사진을 눌러 지울지 고를 수 있어요.' },
    dup: { badge: 'i-image', title: '똑같은 사진 찾기', intro: n => `최근 사진 ${n}장에서 똑같은 사진이 두 번 이상 저장된 것만 찾아요. 조금이라도 다른 사진은 묶지 않아요.`, none: '똑같은 사진이 없어요.', star: '★는 남기는 사진이에요(가장 크고 먼저 저장된 것). 나머지는 똑같은 사본이에요.' },
  };
  function renderGroups(body, st) {
    const c = COPY[st.mode];
    if (!st.groups) {
      body.append(el(`<div class="fs-empty"><div class="fs-badge"><svg><use href="#${c.badge}"/></svg></div><h3>${c.title}</h3><p>${c.intro(RECENT.toLocaleString('en-US'))}</p></div>`));
      setBar(`<button type="button" class="primary fs-main" id="grpGo">${c.title}</button>`).querySelector('#grpGo').onclick = () => findGroups(st);
      return;
    }
    const groups = st.groups;
    const extra = groups.reduce((s, g) => s + g.items.length - 1, 0);
    body.append(el(`<div class="fs-summary"><strong>${groups.length}묶음 · ${extra}장</strong><span>최근 ${st.scanned.toLocaleString('en-US')}장에서 찾았어요</span></div>`));
    if (!groups.length) { body.append(el(`<p class="fs-note">${c.none}</p>`)); setBar(`<button type="button" class="small-button fs-main" id="grpAgain">다시 찾기</button>`).querySelector('#grpAgain').onclick = () => findGroups(st); return; }
    body.append(el(`<p class="fs-note">${c.star}</p>`));
    for (const g of groups) {
      const d = new Date(g.items[0].date);
      const box = el(`<section class="fs-group"><p class="fs-gtitle">${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')} · ${g.items.length}장</p><div class="fs-strip"></div></section>`);
      const strip = box.querySelector('.fs-strip');
      for (const p of g.items) {
        const keep = p.id === g.best;
        const cell = el(`<button type="button" class="fs-cell del" data-id="${p.id}"><img loading="lazy" decoding="async" alt="" src="${MEDIA}thumb/${p.id}/200">${keep ? '<span class="fs-star">★ 남김</span>' : ''}<span class="fs-check" aria-hidden="true"></span></button>`);
        cell.classList.toggle('on', st.selected.has(p.id));
        cell.onclick = () => { if (st.running) return; st.selected.has(p.id) ? st.selected.delete(p.id) : st.selected.add(p.id); cell.classList.toggle('on', st.selected.has(p.id)); syncGroups(st); };
        strip.append(cell);
      }
      body.append(box);
    }
    syncGroups(st);
  }
  function syncGroups(st) {
    const ids = [...st.selected];
    const size = ids.reduce((s, id) => s + (st.sizes.get(id) || 0), 0);
    const bar = setBar(`<button type="button" class="primary fs-main danger" id="grpTrash"${ids.length ? '' : ' disabled'}>${ids.length}장 휴지통으로 · ${fmt(size)}</button>`);
    bar.querySelector('#grpTrash').onclick = () => trashGroups(st);
  }
  async function trashGroups(st) {
    const ids = [...st.selected]; if (!ids.length) return;
    const size = ids.reduce((s, id) => s + (st.sizes.get(id) || 0), 0);
    const ok = await askTrash(ids);
    if (!ok) { toast('취소했어요. 지운 사진은 없어요.'); return; }
    recordFreed(size, st.mode, ids.length);
    // 지운 사진은 두 탭 결과 모두에서 뺀다.
    const gone = new Set(ids);
    for (const t of [sim, dup]) {
      if (!t.groups) continue;
      t.groups = t.groups.map(g => {
        const items = g.items.filter(p => !gone.has(p.id));
        // 남기던 사진(★)을 지웠으면, 남은 것 중에서 새로 남길 사진을 고르고 그 사진은 선택에서 뺀다.
        const best = items.some(p => p.id === g.best) ? g.best : [...items].sort(pickBest(t.mode === 'dup'))[0]?.id;
        if (best != null) t.selected.delete(best);
        return { ...g, items, best };
      }).filter(g => g.items.length > 1);
      ids.forEach(id => t.selected.delete(id));
    }
    showDone(size, `${fmt(size)} 확보했어요`, `${ids.length}장을 휴지통으로 보냈어요. 30일 안에는 되살릴 수 있어요.`);
  }

  // 작은 썸네일로 사진 지문(dHash 64비트)과 선명도를 구한다.
  const hashCanvas = document.createElement('canvas'); hashCanvas.width = 9; hashCanvas.height = 8;
  const sharpCanvas = document.createElement('canvas'); sharpCanvas.width = 64; sharpCanvas.height = 64;
  const TILE = 32;
  const tileCanvas = document.createElement('canvas'); tileCanvas.width = TILE; tileCanvas.height = TILE;
  function gray(ctx, w, h) { const d = ctx.getImageData(0, 0, w, h).data, g = new Float32Array(w * h); for (let i = 0; i < w * h; i++) g[i] = d[i * 4] * .299 + d[i * 4 + 1] * .587 + d[i * 4 + 2] * .114; return g; }
  async function fingerprint(id, withTile) {
    const img = new Image(); img.decoding = 'async'; img.src = MEDIA + 'thumb/' + id + '/96';
    await img.decode();
    const hx = hashCanvas.getContext('2d', { willReadFrequently: true }); hx.drawImage(img, 0, 0, 9, 8);
    const g = gray(hx, 9, 8); let a = 0, b = 0;
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { const bit = g[y * 9 + x] > g[y * 9 + x + 1] ? 1 : 0, k = y * 8 + x; if (k < 32) a |= bit << k; else b |= bit << (k - 32); }
    const sx = sharpCanvas.getContext('2d', { willReadFrequently: true }); sx.drawImage(img, 0, 0, 64, 64);
    const s = gray(sx, 64, 64); let sum = 0, sum2 = 0, n = 0;
    for (let y = 1; y < 63; y++) for (let x = 1; x < 63; x++) { const i = y * 64 + x, l = 4 * s[i] - s[i - 1] - s[i + 1] - s[i - 64] - s[i + 64]; sum += l; sum2 += l * l; n++; }
    let tile = null;
    if (withTile) {
      const tx = tileCanvas.getContext('2d', { willReadFrequently: true }); tx.drawImage(img, 0, 0, TILE, TILE);
      const d = tx.getImageData(0, 0, TILE, TILE).data; tile = new Uint8Array(TILE * TILE * 3);
      for (let i = 0, j = 0; i < d.length; i += 4) { tile[j++] = d[i]; tile[j++] = d[i + 1]; tile[j++] = d[i + 2]; }
    }
    return { a: a >>> 0, b: b >>> 0, sharp: sum2 / n - (sum / n) ** 2, tile };
  }
  const pop = v => { v -= (v >>> 1) & 0x55555555; v = (v & 0x33333333) + ((v >>> 2) & 0x33333333); return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24; };
  const ham = (x, y) => pop(x.a ^ y.a) + pop(x.b ^ y.b);
  // 똑같은 사진인지: 작게 줄인 색 그림이 거의 그대로여야 한다. 평균 차이가 아주 작고, 어느 한 곳도 크게 다르지 않아야 한다
  // (같은 장면이라도 사람이 조금 움직였거나 초점이 다르면 그 자리가 크게 달라져서 빠진다). 다시 저장하며 생긴 미세한 화질 차이는 허용한다.
  function tileDiff(x, y) {
    let sum = 0, max = 0;
    for (let i = 0; i < x.length; i++) { const d = Math.abs(x[i] - y[i]); sum += d; if (d > max) max = d; }
    return { mean: sum / x.length, max };
  }
  function roughSame(p, q) {
    if (!p.tile || !q.tile) return false;
    const d = tileDiff(p.tile, q.tile);
    return d.mean <= 2.5 && d.max <= 40;
  }
  // 작은 그림에서는 흔들린 사진과 선명한 사진이 똑같아 보일 수 있어서, 후보만 더 크게(256px) 다시 비교한다.
  const DETAIL = 256;
  const detailCanvas = document.createElement('canvas'); detailCanvas.width = DETAIL; detailCanvas.height = DETAIL;
  const details = new Map();
  async function detail(id) {
    if (details.has(id)) return details.get(id);
    const img = new Image(); img.decoding = 'async'; img.src = MEDIA + 'thumb/' + id + '/512';
    await img.decode();
    const cx = detailCanvas.getContext('2d', { willReadFrequently: true }); cx.drawImage(img, 0, 0, DETAIL, DETAIL);
    const d = cx.getImageData(0, 0, DETAIL, DETAIL).data, rgb = new Uint8Array(DETAIL * DETAIL * 3);
    for (let i = 0, j = 0; i < d.length; i += 4) { rgb[j++] = d[i]; rgb[j++] = d[i + 1]; rgb[j++] = d[i + 2]; }
    const g = gray(cx, DETAIL, DETAIL); let sum = 0, sum2 = 0, n = 0;
    for (let y = 1; y < DETAIL - 1; y++) for (let x = 1; x < DETAIL - 1; x++) { const i = y * DETAIL + x, l = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - DETAIL] - g[i + DETAIL]; sum += l; sum2 += l * l; n++; }
    const v = { rgb, sharp: sum2 / n - (sum / n) ** 2 };
    // 큰 그림은 장당 약 200KB라 최근 것 150장까지만 기억한다(휴대폰 메모리 보호).
    details.set(id, v); if (details.size > 150) details.delete(details.keys().next().value); return v;
  }
  async function sameImage(p, q) {
    if (!roughSame(p, q)) return false;
    try {
      const [x, y] = [await detail(p.id), await detail(q.id)];
      const d = tileDiff(x.rgb, y.rgb), ratio = Math.min(x.sharp, y.sharp) / Math.max(x.sharp, y.sharp, 1e-6);
      return d.mean <= 3 && ratio >= .9;
    } catch (_) { return false; }
  }
  // 남길 사진 고르기: 똑같은 사진은 가장 큰(원본에 가까운) 것, 같으면 먼저 저장된 것. 비슷한 사진은 가장 선명한 것.
  const pickBest = exact => exact
    ? (x, y) => y.w * y.h - x.w * x.h || y.size - x.size || x.date - y.date || x.id - y.id
    : (x, y) => y.sharp - x.sharp || y.w * y.h - x.w * x.h || y.size - x.size;
  async function findGroups(st) {
    if (busy()) return;
    const exact = st.mode === 'dup';
    st.running = true; st.stop = false;
    const body = $('cleanBody'); body.replaceChildren(el(`<p class="fs-loading" id="simProgText">사진을 불러오는 중…</p>`));
    const bar = setBar(`<div class="fs-progress"><progress id="simProg" max="1" value="0"></progress><button type="button" class="small-button" id="simStop">멈추기</button></div>`);
    bar.querySelector('#simStop').onclick = () => { st.stop = true; };
    details.clear();
    try {
      const list = (await getJSON('list/recent/' + RECENT + '.json')).filter(p => p.w > 0 && p.h > 0);
      $('simProg').max = list.length;
      const prints = [];
      for (let i = 0; i < list.length && !st.stop; i++) {
        try { prints.push({ ...list[i], ...(await fingerprint(list[i].id, exact)) }); } catch (_) {}
        if (i % 10 === 0) { $('simProg').value = i; $('simProgText').textContent = `${i} / ${list.length}장 비교 중…`; await new Promise(r => setTimeout(r, 0)); }
      }
      // 묶기(비슷한 사진): 같은 사진(지문 거의 같음) 또는 5분 안에 찍은 비슷한 사진. 가로세로 비율이 다르면 묶지 않는다.
      // 묶기(똑같은 사진): 찍은 시간과 상관없이 지문이 거의 같고, 색 그림까지 거의 그대로인 사진만.
      const parent = prints.map((_, i) => i);
      const find = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
      if (exact && !st.stop) { $('simProg').value = 0; $('simProg').max = prints.length; $('simProgText').textContent = '똑같은 사진 묶는 중…'; }
      outer: for (let i = 0; i < prints.length; i++) {
        if (exact && i % 50 === 0) { if (st.stop) break outer; $('simProg').value = i; await new Promise(r => setTimeout(r, 0)); }
        for (let j = i + 1; j < prints.length; j++) {
        const p = prints[i], q = prints[j];
        if (Math.abs(p.w / p.h - q.w / q.h) > .03) continue;
        const d = ham(p, q);
        if (exact) { if (d <= 8 && find(i) !== find(j) && await sameImage(p, q)) parent[find(j)] = find(i); continue; }
        const near = Math.abs(p.date - q.date) <= 5 * 60e3;
        if (d <= 3 || (near && d <= 10)) parent[find(j)] = find(i);
        }
      }
      const byRoot = new Map();
      prints.forEach((p, i) => { const r = find(i); if (!byRoot.has(r)) byRoot.set(r, []); byRoot.get(r).push(p); });
      const groups = [...byRoot.values()].filter(g => g.length > 1).map(g => {
        // 똑같은 사진은 가장 큰(원본에 가까운) 것, 같으면 먼저 저장된 것을 남긴다.
        const best = [...g].sort(pickBest(exact))[0];
        return { items: g.sort((x, y) => x.date - y.date), best: best.id };
      }).sort((x, y) => y.items[0].date - x.items[0].date);
      st.sizes = new Map(prints.map(p => [p.id, p.size]));
      st.selected = new Set(groups.flatMap(g => g.items.filter(p => p.id !== g.best).map(p => p.id)));
      st.groups = groups; st.scanned = prints.length;
    } catch (e) { toast('사진을 불러오지 못했어요. 다시 시도해주세요.', true); }
    details.clear();
    st.running = false;
    render();
  }

  // ---- 불러오기 ----
  async function load() {
    if (tab === 'video') {
      if (vid.list || !(vid.status === 'granted' || vid.status === 'partial')) return;
      try { vid.list = await getJSON('vlist/' + VTHRESHOLDS[0] + '.json'); }
      catch (_) { vid.list = []; toast('동영상을 불러오지 못했어요.', true); }
      if (dialog.open && tab === 'video') render();
      return;
    }
    if (!(status === 'granted' || status === 'partial')) return;
    if (tab === 'shots' && !shots.list) {
      // 오래된 것부터 보여 준다(지울 만한 것이 먼저 보이게).
      try { shots.list = (await getJSON('list/shots/0.json')).sort((a, b) => a.date - b.date); }
      catch (_) { shots.list = []; toast('사진을 불러오지 못했어요.', true); }
      if (first) {
        // 한 달 지난 것이 없으면 모든 스크린샷으로 넓히고, 다 골라 둔다.
        if (!shotCandidates().length) shots.age = 0;
        shots.selected = new Set(shotCandidates().map(p => p.id));
      }
      if (dialog.open && tab === 'shots') render();
      return;
    }
    if (tab === 'big' && !big.list) {
      try {
        big.list = await getJSON('list/big/' + THRESHOLDS[0] + '.json');
        big.selected = new Set(candidates().map(p => p.id));
      } catch (_) { big.list = []; toast('사진을 불러오지 못했어요.', true); }
      // 처음인데 줄일 큰 사진이 없으면 스크린샷 칸으로 옮겨 간다.
      if (first && dialog.open && tab === 'big' && !candidates().length) { tab = 'shots'; render(); load(); return; }
      if (dialog.open && tab === 'big') render();
    }
  }
  // opts.ask: 처음 소개에서 바로 온 경우, 앱 안 '허용하기' 단계 없이 곧바로 사진 접근을 묻는다.
  function open(startTab, opts) {
    if (!dialog) build();
    first = !startTab && !firstDone();
    if (first) { tab = 'big'; big.min = THRESHOLDS[0]; }
    if (startTab) tab = startTab;
    refreshStatus();
    if (opts?.ask && inApp() && (status === 'denied' || status === 'unknown') && !blocked) { try { bridge.requestMedia(); } catch (_) {} }
    // 권한을 새로 받았거나 사진이 바뀌었을 수 있으니 열 때마다 다시 살펴본다.
    if (!big.running) big.list = null;
    vid.list = null; shots.list = null;
    if (tab === 'video' && !videoReady()) tab = 'big';
    render();
    dialog.showModal();
    load();
  }
  // 설정 화면에서 돌아오면 권한 상태를 다시 확인한다.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !dialog?.open || !inApp()) return;
    const before = status + vid.status; refreshStatus();
    if (before !== status + vid.status) { blocked = vid.blocked = false; render(); load(); }
  });

  // askTrash: 오늘의 정리도 같은 휴지통 확인 창을 쓴다.
  window.PhotoSokCleanup = Object.freeze({ open, onPermission, onTrash, askTrash: ids => askTrash(ids) });
})();
