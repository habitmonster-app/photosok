'use strict';
// 첫 화면: 다크·일반 모드 전환, 4칸 기능 타일, 큰 숫자 결과 카드.
// 처리 엔진과 기존 화면 코드(app.js, submission.js)는 바꾸지 않고, 기존 버튼을 대신 눌러 준다.
(() => {
  const $ = id => document.getElementById(id);
  const root = document.documentElement;

  // ---- 화면 모드 ----
  const THEME_KEY = 'photosok-theme';
  function applyTheme(theme) {
    root.dataset.theme = theme;
    const dark = theme === 'dark';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#101213' : '#f3f4f2');
    $('themeToggle')?.setAttribute('aria-label', dark ? '일반 모드로 바꾸기' : '다크 모드로 바꾸기');
    try { window.PhotoSokNative?.setTheme?.(theme); } catch (_) {}
  }
  applyTheme(root.dataset.theme === 'light' ? 'light' : 'dark');
  $('themeToggle')?.addEventListener('click', () => {
    const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    try { localStorage.setItem(THEME_KEY, next); } catch (_) {}
  });

  // ---- 기능 타일 ----
  const tiles = [...document.querySelectorAll('.tool[data-tool]')];
  function currentTool() {
    try {
      if (state.mode === 'pdf') return 'pdf';
      return state.mode;
    } catch (_) { return 'compress'; }
  }
  function syncTiles() {
    const tool = currentTool();
    let busy = false;
    try { busy = !!state.busy; } catch (_) {}
    tiles.forEach(tile => {
      const on = tile.dataset.tool === tool;
      tile.classList.toggle('active', on);
      tile.setAttribute('aria-pressed', on);
      tile.disabled = busy && !on;
    });
  }
  // ---- 두 화면: 처음 화면(기능 목록) ↔ 작업 화면 ----
  // 기능을 누르면 작업 화면으로 넘어가고, 뒤로가기(화면 위 ‹, 안드로이드 뒤로)로 처음 화면에 돌아온다.
  const body = document.body;
  // 검사용: ?qa=classic 이면 예전처럼 한 화면에 모두 보인다 (자동 검사 스크립트 호환).
  const classic = /[?&]qa=classic/.test(location.search);
  if (classic) body.dataset.screen = 'classic';
  const titleOf = tile => tile?.querySelector('strong')?.textContent || '';
  function setScreen(screen, title) {
    if (classic) return;
    if (title) { $('workTitle').textContent = title; $('workTitle').dataset.ko = title; }
    if (body.dataset.screen === screen) return;
    body.dataset.screen = screen;
    window.scrollTo(0, 0);
  }
  function goWork(title) {
    if (body.dataset.screen !== 'work') { try { history.pushState({ photosok: 'work' }, ''); } catch (_) {} }
    setScreen('work', title);
  }
  function goHome() {
    if (body.dataset.screen !== 'work') return;
    if (history.state?.photosok === 'work') history.back(); else setScreen('home');
  }
  window.addEventListener('popstate', () => { if (body.dataset.screen === 'work') setScreen('home'); });
  $('workBack')?.addEventListener('click', goHome);
  window.PhotoSokScreen = Object.freeze({ goWork, goHome, get: () => body.dataset.screen });

  tiles.forEach(tile => tile.addEventListener('click', () => {
    const tool = tile.dataset.tool;
    if (tool === 'pdf') $('workflowPdf').click();
    else {
      $('workflowPhoto').click();
      document.querySelector(`.mode[data-mode="${tool}"]`)?.click();
    }
    syncTiles();
    goWork(titleOf(tile));
  }));

  // 꾸미기·글씨·가리기는 사진을 고르면 바로 편집 창이 열린다. 사진이 담기면 작업 화면으로 넘어간다.
  let pendingTitle = '';
  const directTool = (id, start) => $(id)?.addEventListener('click', () => {
    if (state.mode === 'pdf') $('workflowPhoto').click();
    pendingTitle = titleOf($(id));
    if (state.items.length) goWork(pendingTitle);
    start();
  });
  directTool('decoTile', () => window.PhotoSokDeco?.start());
  directTool('textTile', () => window.PhotoSokText?.start());
  directTool('maskTile', () => window.PhotoSokMask?.start());
  directTool('sharpTile', () => window.PhotoSokSharpen?.start());
  directTool('retouchTile', () => window.PhotoSokRetouch?.start());
  directTool('cameraTile', () => window.PhotoSokCamera?.startFree());
  directTool('stickerTile', () => window.PhotoSokStickerMaker?.start());
  $('cleanTile')?.addEventListener('click', () => window.PhotoSokCleanup?.open());
  $('specTile')?.addEventListener('click', () => {
    $('workflowPhoto').click();
    document.querySelector('.mode[data-mode="compress"]')?.click();
    syncTiles();
    goWork(titleOf($('specTile')));
    const d = $('specDetails'); if (d) { d.open = true; setTimeout(() => d.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80); }
  });
  // 공유받기·다른 경로로 사진이 담기면 작업 화면을 보여 준다.
  const queue = $('queueSection');
  if (queue) new MutationObserver(() => {
    if (!queue.hidden && body.dataset.screen !== 'work') {
      const t = pendingTitle || titleOf(tiles.find(t => t.dataset.tool === currentTool()));
      goWork(t);
    }
    pendingTitle = '';
  }).observe(queue, { attributes: true, attributeFilter: ['hidden'] });

  // 맨 위 큰 카드: 목표 용량을 고르고 바로 사진 고르기
  let heroTarget = 500000;
  document.querySelectorAll('[data-hero-target]').forEach(b => b.addEventListener('click', () => {
    heroTarget = Number(b.dataset.heroTarget);
    document.querySelectorAll('[data-hero-target]').forEach(x => x.classList.toggle('on', x === b));
  }));
  // 1.39: 맨 위 큰 버튼으로 사진을 고르면 '용량 줄이기'를 한 번 더 누르지 않아도 바로 줄인다(처음 성공까지 한 번 덜 누르기).
  let autoAt = 0;
  $('heroGo')?.addEventListener('click', () => {
    tiles.find(t => t.dataset.tool === 'compress')?.click();
    document.querySelector(`[data-target="${heroTarget}"]`)?.click();
    autoAt = Date.now();
    $('choose')?.click();
  });
  const autoRun = () => {
    if (!autoAt || Date.now() - autoAt > 10 * 60e3) return;
    autoAt = 0;
    const t0 = Date.now();
    const tick = () => {
      if (typeof state === 'undefined' || Date.now() - t0 > 20e3) return;
      const ready = state.items.length && !state.busy && state.mode === 'compress' && !$('process').disabled;
      if (!ready) return setTimeout(tick, 150);
      if (state.items.some(i => !i.result)) $('process').click();
    };
    setTimeout(tick, 150);
  };
  // 앱에서는 사진 고르기(gallery), 웹에서는 파일 담기(files)로 열린다.
  ['files', 'gallery'].forEach(id => $(id)?.addEventListener('change', autoRun));

  // ---- 큰 숫자 결과 카드 ----
  const fmt = bytes => bytes >= 1e9 ? (bytes / 1e9).toFixed(1).replace(/\.0$/, '') + 'GB' : bytes >= 1e6 ? (bytes / 1e6).toFixed(bytes >= 1e7 ? 0 : 1) + 'MB' : Math.max(1, Math.round(bytes / 1e3)) + 'KB';
  let lastHero = '';
  function setHero(label, valueHtml, ratio, caption) {
    // 같은 내용이면 다시 그리지 않는다 (화면 번역과 서로 고쳐 쓰는 일을 막음)
    const key = [label, valueHtml, ratio, caption].join('|');
    if (key === lastHero) return;
    lastHero = key;
    $('heroLabel').textContent = label;
    $('heroValue').innerHTML = valueHtml;
    $('heroBarWrap').hidden = ratio == null;
    if (ratio != null) $('heroBar').style.width = Math.max(3, Math.min(100, ratio * 100)) + '%';
    $('heroCaption').textContent = caption;
  }
  function syncHero() {
    let s, p;
    try { s = state; p = pdfState; } catch (_) { return; }
    if (s.mode === 'pdf' && p?.result) {
      const r = p.result;
      const before = s.items.reduce((sum, i) => sum + (i.file?.size || 0), 0);
      const after = r.blob.size;
      setHero(p.result.mode === 'preserve' ? 'PDF 완성 · 글자 유지' : 'PDF 완성',
        before ? `${fmt(before)} → <b>${fmt(after)}</b>` : `<b>${fmt(after)}</b>`,
        before ? after / before : null,
        `${r.pageCount}페이지 · ${r.mode === 'preserve' ? '용량 제한 없이 합쳤어요' : fmt(r.targetBytes) + ' 이하로 맞췄어요'}`);
      return;
    }
    const done = s.items.filter(i => i.result);
    if (s.mode !== 'pdf' && done.length) {
      const before = [...new Set(done.map(i => i.originalFile || i.file))].reduce((sum, f) => sum + f.size, 0);
      const after = done.reduce((sum, i) => sum + i.result.blob.size, 0);
      const pct = Math.round((1 - after / before) * 100);
      setHero(done.some(i => i.stale) ? '이전 설정의 결과' : '방금 결과', `${fmt(before)} → <b>${fmt(after)}</b>`, after / before,
        `${pct >= 0 ? pct + '% 줄었어요' : Math.abs(pct) + '% 커졌어요'} · ${done.length}장`);
      return;
    }
    if (s.items.length) {
      const total = s.items.reduce((sum, i) => sum + (i.file?.size || 0), 0);
      setHero('담은 파일', `<b>${s.items.length}</b>개 · ${fmt(total)}`, null,
        s.mode === 'pdf' ? '아래에서 PDF 용량을 고르고 만들어 보세요.' : '아래에서 조건을 고르고 바로 줄여 보세요.');
      return;
    }
    let saved = 0;
    try { saved = Number(localStorage.getItem('photosok-saved-total')) || 0; } catch (_) {}
    if (s.mode !== 'pdf' && saved >= 1000) {
      setHero('지금까지 비운 용량', `<b>${fmt(saved)}</b>`, null, '사진을 줄이고 정리해서 비운 용량을 모두 더했어요.');
      return;
    }
    setHero(s.mode === 'pdf' ? 'PDF로 모으기' : '사진 · PDF 용량 줄이기', '넣으면 <b>바로 가볍게</b>', null,
      '원하는 용량을 고르면 그 이하로 맞춰요. 원본은 그대로 남아요.');
  }

  let queued = false;
  const sync = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; syncTiles(); syncHero(); }); };
  new MutationObserver(sync).observe(document.querySelector('main'), { subtree: true, childList: true, attributes: true, characterData: true });
  document.addEventListener('photosok-saved', sync);
  sync();
})();

// 안드로이드 뒤로가기: 열린 창이 있으면 맨 위 창부터 닫는다 (Esc와 같은 동작).
window.PhotoSokBack = () => {
  const open = [...document.querySelectorAll('dialog[open]')];
  if (!open.length) {
    if (window.PhotoSokScreen?.get() === 'work') { window.PhotoSokScreen.goHome(); return true; }
    return false;
  }
  const d = open[open.length - 1];
  const ev = new Event('cancel', { cancelable: true });
  d.dispatchEvent(ev);
  if (!ev.defaultPrevented && d.open) d.close();
  return true;
};

// 1.37: 앱 버전 표시, 친구에게 알려주기, 의견 보내기(처음 화면 아래).
(() => {
  const $ = id => document.getElementById(id);
  const bridge = window.PhotoSokNative;
  const call = (name, ...a) => { try { return bridge && typeof bridge[name] === 'function' ? bridge[name](...a) : undefined; } catch (_) { return undefined; } };
  const t = s => (window.PhotoSokLang ? window.PhotoSokLang.t(s) : s);
  const PLAY = 'https://play.google.com/store/apps/details?id=com.habitmonster.photosok';
  const APPSTORE = 'https://apps.apple.com/app/id6833048126';
  const MAIL = 'kimdeyer001@gmail.com';
  const version = () => String(call('appVersion') || ($('appVersion')?.textContent || '').replace(/^v/, ''));
  if ($('appVersion')) { const v = call('appVersion'); if (v) $('appVersion').textContent = 'v' + String(v).replace(/ \(.*\)$/, ''); $('appVersion').classList.add('no-i18n'); }

  $('shareApp')?.addEventListener('click', async () => {
    window.PhotoSokStats?.log('share_app', {});
    const text = t('사진 용량 줄이기·폰 공간 비우기 앱 "사진집사" 써 봐. 무료고 사진을 서버에 안 올려.') +
      '\n\nAndroid: ' + PLAY + '\niPhone: ' + APPSTORE;
    if (call('shareText', text)) return;
    try { if (navigator.share) { await navigator.share({ text }); return; } } catch (_) { return; }
    try { await navigator.clipboard.writeText(text); window.toast?.(t('앱 주소를 복사했어요.')); } catch (_) {}
  });

  $('sendFeedback')?.addEventListener('click', () => {
    window.PhotoSokStats?.log('feedback_open', {});
    const device = call('deviceInfo') || navigator.userAgent.slice(0, 120);
    const subject = `[${(window.PhotoSokLang?.get?.() || 'ko') === 'ko' ? '사진집사' : 'Photo Butler'}] ${t('의견')} (v${version()})`;
    const body = `${t('불편한 점이나 원하는 기능을 적어 주세요. 화면을 캡처해 붙여 주시면 더 빨리 고칠 수 있어요.')}\n\n\n\n---\n${t('앱 버전')}: ${version()}\n${t('휴대폰')}: ${device}\n${t('언어')}: ${window.PhotoSokLang?.get?.() || 'ko'}`;
    location.href = `mailto:${MAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  });
})();
