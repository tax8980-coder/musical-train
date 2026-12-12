/* =========================================================
   세무법인 지율 — 이용행태 측정 (관리자 통계 '이용 행태')
   -------------------------------------------------------
   재는 것은 네 가지뿐이고, 보내는 값은 **이름과 라벨**뿐이다.
     consult  상담 신청·전화 버튼을 눌렀다
     calc     계산기에서 결과를 실제로 받았다 (탭 이름)
     check    자가진단을 끝까지 했다 (항목 slug)
     download 자료를 내려받았다 — 이것만 서버가 직접 센다
   입력한 금액·이름·답변은 보내지 않는다. 쿠키·세션·방문자 식별도 하지 않는다.
   같은 화면에서 같은 이벤트는 한 번만 보낸다(실시간 계산이 여러 번 세지 않도록).
   실패는 조용히 무시한다.
   ========================================================= */
(function () {
  'use strict';
  if (window.__jiyulTrack) return;
  window.__jiyulTrack = true;

  var sent = {};
  function send(name, label) {
    var key = name + '|' + (label || '');
    if (sent[key]) return;
    sent[key] = true;
    try {
      var body = JSON.stringify({ name: name, label: label || '' });
      if (navigator.sendBeacon) {
        navigator.sendBeacon('/api/event', new Blob([body], { type: 'application/json' }));
      } else {
        fetch('/api/event', { method: 'POST', headers: { 'Content-Type': 'application/json' },
                              body: body, keepalive: true }).catch(function () {});
      }
    } catch (e) { /* 측정 실패가 화면을 막지 않게 한다 */ }
  }

  /* ---------- 1) 상담 신청 ---------- */
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    var href = a.getAttribute('href') || '';
    if (/^tel:/i.test(href)) { send('consult', 'tel'); return; }
    if (/docs\.google\.com\/forms/i.test(href)) { send('consult', 'form'); return; }
    if (/(^|\/)contact\.html/i.test(href)) { send('consult', 'contact'); return; }
  }, true);

  /* ---------- 2) 계산기 결과 ---------- */
  // 계산 버튼을 누른 것만으로는 세지 않는다. 결과 영역에 실제로 내용이 들어왔을 때 센다.
  var results = document.querySelectorAll('[id$="_result"], #jbResWrap, #scRes');
  if (results.length && window.MutationObserver) {
    Array.prototype.forEach.call(results, function (el) {
      var name = el.id === '#scRes' || el.id === 'scRes' ? 'check' : 'calc';
      var label = el.id === 'scRes' ? 'start'
                : el.id === 'jbResWrap' ? 'jongbuse'
                : el.id.replace(/_result$/, '');
      new MutationObserver(function () {
        if (el.hidden) return;
        var txt = (el.textContent || '').trim();
        if (txt.length > 20) send(name, label);
      }).observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
    });
  }

  /* ---------- 3) 연말정산 자가진단 결과 ---------- */
  // 항목 블록마다 결과 카드(.jy-res…)가 보이면 그 항목을 끝낸 것으로 본다.
  var pane = document.querySelector('.yc-pane:not([hidden])') || document.querySelector('.yc-pane');
  var ycRoot = document.querySelector('.yc-panes');
  if (ycRoot && window.MutationObserver) {
    new MutationObserver(function () {
      var open = document.querySelector('.yc-pane:not([hidden])') || pane;
      if (!open) return;
      var slug = open.getAttribute('data-slug') || '';
      var res = open.querySelector('[class*="jy-res"]');
      if (res && res.offsetParent !== null && (res.textContent || '').trim().length > 20) {
        send('check', slug);
      }
    }).observe(ycRoot, { childList: true, subtree: true, attributes: true,
                         attributeFilter: ['hidden', 'style', 'class'] });
  }
})();
