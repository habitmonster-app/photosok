'use strict';
// 동영상 용량 줄이기: 보낼 곳의 용량 한도를 고르면 그 안에 들어가도록 동영상을 다시 만든다(MP4 · H.264 + AAC).
// - 실제 변환은 앱(안드로이드 Media3, 아이폰 AVFoundation)이 휴대폰 안에서 한다. 동영상은 밖으로 보내지 않는다.
// - 몇 픽셀·어느 화질로 만들지는 여기서 정한다(두 앱이 같은 규칙을 쓰게).
// - 만든 결과가 한도를 넘으면 화질을 조금 낮춰 최대 두 번 더 만든다.
// - 한도가 넉넉하면 원본 해상도(최대 1080p)를 그대로 두고, 그 용량에서 낼 수 있는 가장 좋은 화질로 만든다.
(() => {
  const $ = id => document.getElementById(id);
  const bridge = window.PhotoSokNative;
  const supported = () => !!(bridge && typeof bridge.videoPick === 'function');
  const trim = s => s.replace(/\.0$/, '');
  const fmt = b => b >= 1e9 ? trim((b / 1e9).toFixed(1)) + 'GB' : b >= 1e6 ? trim((b / 1e6).toFixed(b >= 1e8 ? 0 : 1)) + 'MB' : Math.max(1, Math.round(b / 1e3)) + 'KB';
  const clock = ms => { const s = Math.max(1, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

  // 보낼 곳별 한도. 이름은 쓰임새만 적는다(서비스마다 한도가 바뀔 수 있어서).
  const PRESETS = [
    { bytes: 10e6, label: '메신저·커뮤니티' },
    { bytes: 25e6, label: '이메일 첨부' },
    { bytes: 50e6, label: '지원서·과제 제출' },
    { bytes: 100e6, label: '넉넉하게 · 화질 우선' },
  ];
  const MAX_TRIES = 3;            // 처음 1번 + 넘치면 2번 더
  const HEADROOM = 0.94;          // MP4 머리 정보·인코더 오차를 위한 여유
  const MIN_VIDEO = 150e3;        // 이보다 낮으면 알아보기 어렵다
  const SIDES = [1080, 720, 540, 480, 360, 240]; // 짧은 쪽 길이 후보
  const BPP = 0.06;               // 1픽셀·1프레임에 필요한 최소 비트(이보다 낮으면 한 단계 작게)

  const st = { src: null, target: 25e6, custom: false, keepAudio: true, running: false, loading: false, tries: 0, factor: 1, spec: null, result: null, sizes: [] };
  let dialog = null;

  // ---- 화질 계산 ----
  function audioRate(total) { return total > 3e6 ? 128e3 : total > 1e6 ? 96e3 : 64e3; }
  function plan(src, target, keepAudio, factor) {
    const sec = Math.max(1, src.durationMs / 1000);
    const total = target * 8 * HEADROOM / sec;
    const audio = keepAudio && src.hasAudio ? audioRate(total) : 0;
    let video = (total - audio) * factor;
    const minBytes = Math.ceil((MIN_VIDEO + audio) * sec / 8 / HEADROOM);
    if (video < MIN_VIDEO) return { tooSmall: true, minBytes };
    // 원본보다 화질을 높일 수는 없으니 원본 비트레이트를 넘지 않게
    const srcVideo = src.bitrate ? Math.max(300e3, src.bitrate - (src.hasAudio ? 128e3 : 0)) : Infinity;
    const capped = video >= srcVideo;
    video = Math.min(video, srcVideo);
    const fps = Math.min(Math.max(src.fps || 30, 15), 60);
    const short0 = Math.min(src.width, src.height) || 1080;
    const ratio = Math.max(src.width, src.height) / short0 || 16 / 9;
    const sides = [Math.min(short0, 1080), ...SIDES.filter(s => s < Math.min(short0, 1080))];
    let side = sides[sides.length - 1];
    for (const s of sides) { if (video / (s * s * ratio * fps) >= BPP) { side = s; break; } }
    const even = n => Math.max(2, Math.round(n / 2) * 2);
    const longSide = even(side * ratio), shortSide = even(side);
    const landscape = src.width >= src.height;
    return {
      width: landscape ? longSide : shortSide, height: landscape ? shortSide : longSide,
      videoBitrate: Math.round(video), audioBitrate: audio, keepAudio: keepAudio && src.hasAudio,
      side: shortSide, capped, minBytes,
    };
  }
  const qualityWord = side => side >= 1000 ? '선명한 화질' : side >= 700 ? '보통 화질' : side >= 480 ? '작은 화면용' : '아주 작게';

  // ---- 앱에서 오는 알림 ----
  function onLoading() { st.loading = true; render(); }
  function onPicked(meta) {
    st.loading = false;
    if (!meta) { render(); return; }
    if (!meta.durationMs || !meta.width) { st.src = null; render(); toast('이 동영상은 열 수 없어요. 다른 동영상을 골라주세요.', true); return; }
    st.src = meta; st.result = null; st.sizes = [];
    if (!st.custom) st.target = suggestTarget(meta.size);
    open(); render();
  }
  function suggestTarget(size) {
    const fit = PRESETS.filter(p => p.bytes < size);
    return fit.length ? (fit.find(p => p.bytes === 25e6) || fit[fit.length - 1]).bytes : PRESETS[0].bytes;
  }
  function onProgress(p) {
    if (!st.running) return;
    const pct = Math.max(0, Math.min(99, Math.round(p * 100)));
    const bar = $('vidProg'); if (bar) bar.value = pct;
    const txt = $('vidProgText'); if (txt) txt.textContent = st.tries > 1 ? `${pct}% · 한도에 맞추려고 한 번 더 만드는 중` : `${pct}% 만드는 중`;
  }
  function onDone(r) {
    if (!st.running) return;
    st.sizes.push(r.size);
    if (r.size > st.target && st.tries < MAX_TRIES) {
      // 넘쳤으면 넘친 만큼 화질을 낮춰 다시
      st.factor *= Math.min(0.97, (st.target / r.size) * 0.97);
      const next = plan(st.src, st.target, st.keepAudio, st.factor);
      if (!next.tooSmall) { encode(next); return; }
    }
    st.running = false;
    st.result = { size: r.size, thumb: r.thumb || st.src.thumb, spec: st.spec, over: r.size > st.target, tries: st.tries };
    try { localStorage.setItem('photosok-saved-total', String((Number(localStorage.getItem('photosok-saved-total')) || 0) + Math.max(0, st.src.size - r.size))); } catch (_) {}
    render();
  }
  function onError(code) {
    st.loading = false;
    if (!st.running && code !== 'read') return;
    st.running = false;
    render();
    const msg = {
      read: '동영상을 읽지 못했어요. 다른 동영상을 골라주세요.',
      novideo: '영상이 없는 파일이에요. 다른 동영상을 골라주세요.',
      cancelled: '멈췄어요. 원본은 그대로예요.',
    }[code] || '동영상을 만들지 못했어요. 앱을 켜 둔 채로 다시 시도해주세요.';
    toast(msg, code !== 'cancelled');
  }
  function openShared() {
    let meta = null;
    try { meta = JSON.parse(bridge.videoTakeShared() || 'null'); } catch (_) {}
    if (meta) { open(); onPicked(meta); }
  }

  // ---- 동작 ----
  function pick() { if (st.running) return; try { bridge.videoPick(); } catch (_) { toast('동영상을 고르는 창을 열지 못했어요.', true); } }
  function outName() {
    const stem = (st.src.name || 'video').replace(/\.[^.]+$/, '').slice(0, 60) || 'video';
    return `${stem}_${fmt(st.target)}.mp4`;
  }
  function start() {
    const p = plan(st.src, st.target, st.keepAudio, 1);
    if (p.tooSmall || st.running) return;
    st.running = true; st.tries = 0; st.factor = 1; st.sizes = []; st.result = null;
    render();
    encode(p);
  }
  function encode(p) {
    st.tries++; st.spec = p;
    onProgress(0);
    try {
      const r = bridge.videoEncode(JSON.stringify({ width: p.width, height: p.height, videoBitrate: p.videoBitrate, audioBitrate: p.audioBitrate || 64000, keepAudio: p.keepAudio, name: outName() }));
      if (r === 'failed') throw new Error('start');
    } catch (_) { onError('encode'); }
  }
  function stop() { try { bridge.videoCancel(); } catch (_) {} st.running = false; render(); toast('멈췄어요. 원본은 그대로예요.'); }
  function save() {
    let r = {};
    try { r = JSON.parse(bridge.videoSave() || '{}'); } catch (_) {}
    if (r.status === 'saved') {
      toast(`${r.where || '기기'}에 저장했어요.`);
      window.PhotoSokAds?.afterSave(r.where || '');
    } else toast(r.message || '저장하지 못했어요. 저장 공간을 확인하고 다시 시도해주세요.', true);
  }
  function share() {
    let r = {};
    try { r = JSON.parse(bridge.videoShare() || '{}'); } catch (_) {}
    if (r.status !== 'shared') toast(r.message || '공유 창을 열지 못했어요.', true);
  }

  // ---- 화면 ----
  function el(html) { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; }
  function build() {
    dialog = document.createElement('dialog');
    dialog.id = 'videoDialog'; dialog.className = 'fullsheet';
    dialog.innerHTML = `
      <div class="fs-head"><button type="button" class="icon-button" id="vidClose" aria-label="동영상 용량 줄이기 닫기"><svg><use href="#i-back"/></svg></button><h2>동영상 용량 줄이기</h2></div>
      <div class="fs-body" id="vidBody"></div>
      <div class="fs-bar" id="vidBar" hidden></div>`;
    document.body.append(dialog);
    $('vidClose').onclick = () => close();
    dialog.addEventListener('cancel', e => { if (st.running) { e.preventDefault(); toast('만드는 중이에요. 그만두려면 ‘멈추기’를 눌러주세요.'); } });
  }
  function open() { if (!dialog) build(); if (!dialog.open) dialog.showModal(); render(); }
  function close() {
    if (st.running) { toast('만드는 중이에요. 그만두려면 ‘멈추기’를 눌러주세요.'); return; }
    dialog.close();
  }
  function setBar(html) { const bar = $('vidBar'); bar.hidden = !html; bar.innerHTML = html || ''; return bar; }

  function render() {
    if (!dialog) return;
    const body = $('vidBody'); body.replaceChildren(); setBar('');
    if (st.loading) { body.append(el(`<p class="fs-loading">동영상을 불러오는 중…</p>`)); return; }
    if (!st.src) return renderIntro(body);
    body.append(srcCard());
    if (st.running) return renderRunning(body);
    if (st.result) return renderResult(body);
    renderChoose(body);
  }
  function renderIntro(body) {
    body.append(el(`<div class="fs-empty"><div class="fs-badge vid-badge"><svg><use href="#i-video"/></svg></div><h3>보낼 곳 한도에 맞춰 줄여요</h3>
      <p>메신저·이메일·제출 사이트의 용량 한도를 고르면, 동영상을 그 안에 들어가게 다시 만들어요.</p>
      <ul class="fs-points"><li>휴대폰 안에서만 처리해요. 동영상을 어디에도 올리지 않아요.</li><li>한도가 넉넉하면 해상도는 그대로, 화질은 최대한 좋게.</li><li>결과가 한도를 넘으면 알아서 다시 맞춰요(최대 3번).</li><li>MP4로 저장해 어디서나 열려요. 원본은 그대로 남아요.</li></ul>
      <button type="button" class="primary fs-main" id="vidPick">동영상 고르기</button></div>`));
    $('vidPick').onclick = pick;
  }
  function srcCard() {
    const s = st.src;
    const card = el(`<div class="vid-src">${s.thumb ? `<img alt="" src="${s.thumb}">` : '<span class="vid-thumb-empty"><svg><use href="#i-video"/></svg></span>'}<div><strong class="filename"></strong><span>${clock(s.durationMs)} · ${s.width}×${s.height} · ${fmt(s.size)}</span></div>${st.running ? '' : '<button type="button" class="link-button" id="vidChange">바꾸기</button>'}</div>`);
    card.querySelector('.filename').textContent = s.name || 'video';
    card.querySelector('#vidChange')?.addEventListener('click', pick);
    return card;
  }
  function renderChoose(body) {
    const s = st.src;
    body.append(el(`<p class="vid-q">어디에 보낼 건가요?</p>`));
    const grid = el(`<div class="vid-presets" role="group" aria-label="용량 한도"></div>`);
    for (const p of PRESETS) {
      const on = !st.custom && st.target === p.bytes;
      const b = el(`<button type="button" class="vid-preset${on ? ' on' : ''}" aria-pressed="${on}"><strong>${fmt(p.bytes)}</strong><small>${p.label}</small></button>`);
      b.onclick = () => { st.custom = false; st.target = p.bytes; render(); };
      grid.append(b);
    }
    body.append(grid);
    const custom = el(`<div class="vid-custom"><button type="button" class="custom-toggle" aria-expanded="${st.custom}">다른 한도 입력 <span>＋</span></button><div class="custom-input"${st.custom ? '' : ' hidden'}><label for="vidCustom">용량 한도</label><div><input id="vidCustom" type="number" min="1" max="4000" step="1" inputmode="numeric" value="${Math.round(st.target / 1e6)}"><span>MB 이하</span></div><small>1 ~ 4,000MB · 1MB = 1,000,000바이트</small></div></div>`);
    custom.querySelector('.custom-toggle').onclick = () => { st.custom = !st.custom; render(); if (st.custom) $('vidCustom')?.focus(); };
    custom.querySelector('input')?.addEventListener('change', e => { const v = Math.max(1, Math.min(4000, Number(e.target.value) || 25)); st.target = v * 1e6; render(); });
    body.append(custom);
    if (s.hasAudio) {
      const row = el(`<label class="check-row vid-audio"><input type="checkbox" id="vidMute"${st.keepAudio ? '' : ' checked'}><span>소리 빼기<small>소리가 필요 없으면 그만큼 화질이 좋아져요</small></span></label>`);
      row.querySelector('input').onchange = e => { st.keepAudio = !e.target.checked; render(); };
      body.append(row);
    }
    const p = plan(s, st.target, st.keepAudio, 1);
    let go = true;
    if (s.size <= st.target) {
      body.append(el(`<div class="vid-est ok"><strong>이미 ${fmt(st.target)}보다 작아요</strong><span>지금 그대로 보내도 돼요. 더 작게 하려면 낮은 한도를 골라주세요.</span></div>`));
      go = false;
    } else if (p.tooSmall) {
      body.append(el(`<div class="vid-est warn"><strong>${clock(s.durationMs)} 길이는 ${fmt(st.target)}에 담기 어려워요</strong><span>너무 흐려져서 알아보기 힘들어요. ${fmt(p.minBytes)} 이상을 고르거나 소리를 빼 보세요.</span></div>`));
      go = false;
    } else {
      const keep = p.side >= Math.min(s.width, s.height, 1080);
      body.append(el(`<div class="vid-est"><strong>${p.side}p · ${qualityWord(p.side)}</strong><span>${keep ? '해상도는 그대로 두고 화질만 맞춰요.' : `한도에 맞추려고 화면 크기를 ${p.width}×${p.height}로 줄여요.`}</span>${p.keepAudio ? '' : '<span>소리 없이 만들어요.</span>'}</div>`));
    }
    body.append(el(`<p class="fs-note">처리하는 동안 앱을 켜 두세요. 휴대폰에 따라 1분짜리 영상에 수십 초쯤 걸려요.</p>`));
    const bar = setBar(`<button type="button" class="primary fs-main" id="vidGo"${go ? '' : ' disabled'}>${fmt(st.target)} 이하로 줄이기</button>`);
    bar.querySelector('#vidGo').onclick = start;
  }
  function renderRunning(body) {
    body.append(el(`<div class="vid-est"><strong>${fmt(st.target)} 이하로 만드는 중</strong><span>다 될 때까지 앱을 켜 두세요. 화면은 꺼지지 않게 해 둘게요.</span></div>`));
    const bar = setBar(`<div class="fs-progress"><progress id="vidProg" max="100" value="0"></progress><p id="vidProgText">0% 만드는 중</p><button type="button" class="small-button" id="vidStop">멈추기</button></div>`);
    bar.querySelector('#vidStop').onclick = stop;
  }
  function renderResult(body) {
    const r = st.result, s = st.src;
    const pct = Math.round((1 - r.size / s.size) * 100);
    body.append(el(`<div class="vid-done">
      <span class="vid-done-badge${r.over ? ' warn' : ''}"><svg><use href="#${r.over ? 'i-close' : 'i-check'}"/></svg></span>
      <p class="vid-done-size">${fmt(s.size)} <svg><use href="#i-arrow"/></svg> <b>${fmt(r.size)}</b></p>
      <div class="hero-bar"><div style="width:${Math.max(3, Math.min(100, r.size / s.size * 100))}%"></div></div>
      <p class="vid-done-cap">${r.over ? `한도보다 조금 커요 · 한도 ${fmt(st.target)}` : `${pct}% 줄었어요 · ${fmt(st.target)} 안에 들어가요`}</p>
      <p class="vid-done-meta">${r.spec.width}×${r.spec.height} · MP4${r.spec.keepAudio ? '' : ' · 소리 없음'}${r.tries > 1 ? ` · ${r.tries}번 만에 맞춤` : ''}</p></div>`));
    if (r.over) body.append(el(`<p class="fs-note">조금 더 낮은 한도를 고르거나 소리를 빼고 다시 만들어 보세요.</p>`));
    const again = el(`<button type="button" class="link-button vid-again">다른 한도로 다시 만들기</button>`);
    again.onclick = () => { st.result = null; render(); };
    body.append(again);
    const bar = setBar(`<div class="vid-actions"><button type="button" class="small-button" id="vidShare">바로 보내기</button><button type="button" class="primary" id="vidSave">저장하기</button></div>`);
    bar.querySelector('#vidSave').onclick = save;
    bar.querySelector('#vidShare').onclick = share;
  }

  // ---- 처음 화면 연결 ----
  function wire() {
    const tile = $('videoTile');
    if (!tile) return;
    if (!supported()) { tile.hidden = true; return; }
    tile.hidden = false;
    tile.addEventListener('click', () => { open(); if (!st.src) pick(); });
    openShared();
  }
  window.PhotoSokVideo = Object.freeze({ open, onLoading, onPicked, onProgress, onDone, onError, openShared, _plan: plan });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire); else wire();
})();
