'use strict';
// 사용 기록(1.37): 어떤 기능을 누르고, 어디까지 쓰고, 어디서 그만두는지 알기 위한 아주 작은 기록.
// - 앱(안드로이드·아이폰)에 파이어베이스 설정이 들어 있을 때만 보낸다(PhotoSokNative.statsOn). 웹·설정 없는 빌드는 아무것도 안 보낸다.
// - 사진, 파일 이름, 입력한 글씨는 절대 보내지 않는다. 이벤트 이름과 기능 이름·숫자(장 수, 비운 용량 MB)만.
// 처음 실행·재방문·머문 시간 같은 기본 값은 파이어베이스가 알아서 센다.
(() => {
  const bridge = window.PhotoSokNative;
  let on = false;
  try { on = !!(bridge && typeof bridge.logEvent === 'function' && bridge.statsOn()); } catch (_) {}
  function log(name, params) {
    if (!on) return;
    try { bridge.logEvent(String(name), JSON.stringify(params || {})); } catch (_) {}
  }
  window.PhotoSokStats = Object.freeze({ log, get on() { return on; } });
  if (!on) return;

  // 처음 화면의 기능을 눌렀을 때: 어떤 기능이 인기 있고 어떤 기능은 아무도 안 누르는지.
  const toolName = el => el.dataset.tool || (el.id || '').replace(/Tile$/, '') || 'other';
  document.addEventListener('click', e => {
    const t = e.target.closest?.('.tool-list .tool, #heroGo, [data-hero-target], #dailyCard0, #adFreeCard');
    if (!t) return;
    if (t.matches('.tool')) log('tool_open', { tool: toolName(t) });
    else if (t.id === 'heroGo') log('tool_open', { tool: 'hero' });
    else if (t.dataset.heroTarget) log('tool_open', { tool: 'hero_' + Math.round(Number(t.dataset.heroTarget) / 1000) + 'kb' });
    else if (t.id === 'dailyCard0') log('tool_open', { tool: 'daily' });
    else if (t.id === 'adFreeCard') log('ad_free_tap', {});
  }, true);
})();
