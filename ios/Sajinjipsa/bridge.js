'use strict';
// 아이폰 앱 연결. 안드로이드 앱과 같은 이름(window.PhotoSokNative)·같은 함수로 만들어서
// 웹앱(native.js, ads.js)을 고치지 않고 그대로 쓴다.
// 안드로이드는 앱 함수가 곧바로 값을 돌려주므로, 아이폰에서도 그렇게 되도록 prompt()로 앱에 묻는다
// (앱이 답을 줄 때까지 웹 코드는 기다린다). 표시는 되지 않는다.
(() => {
  if (window.PhotoSokNative) return;
  const MARK = '__photosok_bridge__';
  const call = (m, a) => {
    const r = window.prompt(MARK, JSON.stringify({ m, a }));
    if (r == null || r === '') return undefined;
    try { return JSON.parse(r); } catch (_) { return undefined; }
  };
  const api = {};
  ['begin', 'append', 'save', 'share', 'setLang', 'setTheme', 'takeShared', 'setBanner', 'adBreak', 'showRewarded',
   'adFreeUntil', 'adsAvailable', 'adPrivacyRequired', 'showAdPrivacy', 'shutter',
   'videoPick', 'videoEncode', 'videoCancel', 'videoSave', 'videoShare', 'videoTakeShared', 'videoClear',
   'askReview', 'setFreedTotal', 'takeLaunch',
   // 1.37: 공간 확보·오늘의 정리·주간 알림(사진 보관함), 의견 보내기·친구에게 알려주기, 사용 기록
   'mediaStatus', 'videoStatus', 'requestMedia', 'openAppSettings', 'trash', 'trashVideos', 'storeReplacement', 'deleteOwn',
   'videoShrinkFromGallery', 'setDaily', 'weeklyStatus', 'setWeekly', 'openNotifySettings',
   'appVersion', 'deviceInfo', 'shareText', 'logEvent', 'statsOn',
   // 1.39: 다시 오기 알림, 광고 없는 시간 더하기
   'comebackStatus', 'setComeback', 'planComeback', 'grantAdFree'].forEach(m => { api[m] = (...a) => call(m, a); });
  window.PhotoSokNative = Object.freeze(api);
  document.documentElement.classList.add('ios-app');
})();
