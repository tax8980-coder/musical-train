/* =========================================================
   세무법인 지율 — 세무칼럼 (목록 blog.html / 본문 post.html)
   posts.json 기반. content_html 은 서버 빌드 시 이스케이프되어
   생성된 신뢰 가능한 HTML 입니다.
   ========================================================= */
(function () {
  'use strict';

  var $ = function (s, r) { return (r || document).querySelector(s); };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function fmtDate(iso) {
    if (!iso) return '';
    var m = String(iso).match(/(\d{4})-(\d{2})-(\d{2})/);
    return m ? (m[1] + '.' + m[2] + '.' + m[3] + '.') : esc(iso);
  }
  function fmtViews(n) {
    n = parseInt(n, 10);
    if (isNaN(n) || n < 0) n = 0;
    try { return n.toLocaleString('ko-KR'); } catch (e) { return String(n); }
  }
  // 공개 조회수 노출 시작일: 2026-11-01. 그 전까지는 화면에 조회수를 숨긴다
  // (서버는 계속 누적). 이 날짜가 지나면 자동으로 표시된다. (월 인덱스 10 = 11월)
  var SHOW_VIEWS = new Date() >= new Date(2026, 10, 1);
  // 세목(첫 태그) → 제목 앞 이모지. server.py POST_TAG_EMOJI 와 동일하게 유지할 것.
  var TAG_EMOJI = { '법인세': '🏢', '소득세': '💰', '부가가치세': '🧾', '조세특례제한법': '🎯', '양도소득세': '🏠', '상속세': '👪', '증여세': '🎁', '취득세': '🏗️', '원천세': '💵', '연말정산': '🧮', '노동법': '👷', '지방세': '🏛️', '국세기본법': '⚖️', '4대보험': '🛡️' };
  function postEmoji(p) {
    var ts = p.tags || [];
    for (var i = 0; i < ts.length; i++) { if (TAG_EMOJI[ts[i]]) return TAG_EMOJI[ts[i]]; }
    return '📄';
  }
  // opts.rank  : 인기 칼럼의 순위 번호(1부터). 없으면 이모지만.
  // opts.views : true 면 날짜 대신 조회수도 함께 보여준다.
  function card(p, opts) {
    opts = opts || {};
    // 매개변수 없는 대표 주소만 쓴다 — ?from=all 은 하는 일이 없으면서 중복 주소만 만들었다.
    var href = '/column/' + encodeURIComponent(p.slug);
    var tagtxt = (p.tags || []).join(' · ');
    var head = opts.rank
      ? '<span class="post-row__rank" aria-hidden="true">' + opts.rank + '</span>'
      : '<span class="post-row__emoji" aria-hidden="true">' + postEmoji(p) + '</span>';
    return '<li class="post-row"><a class="post-row__link" href="' + href + '">' +
      '<span class="post-row__title">' + head + esc(p.title) + '</span>' +
      '<span class="post-row__meta">' +
      (tagtxt ? '<span class="post-row__tags">' + esc(tagtxt) + '</span>' : '') +
      (opts.views && SHOW_VIEWS ? '<span class="post-row__views">조회 ' + fmtViews(p.views) + '</span>' : '') +
      '<time class="post-row__date" datetime="' + esc(p.date) + '">' + fmtDate(p.date) + '</time>' +
      '</span></a></li>';
  }

  /* ---------------- 세무칼럼 탭 (인기 / 최신 / 전체 / 카드뉴스) ----------------
     패널은 숨기기만 하고 DOM 에서 지우지 않는다 — 크롤러는 숨은 패널도 읽는다.
     주소의 ?tab= 으로 바로 열 수 있고, 탭을 바꾸면 주소도 같이 바뀐다. */
  // 같은 페이지 안에서 바뀌는 탭은 셋뿐이다. '카드뉴스'는 정렬 기준이 아니라
  // 콘텐츠 타입이라 /cardnews.html 로 실제 이동한다(가로채지 않는다).
  var TABS = ['popular', 'latest', 'all'];
  var tabsEl = $('#colTabs');
  function showTab(name, push) {
    if (TABS.indexOf(name) === -1) name = 'popular';
    Array.prototype.forEach.call(document.querySelectorAll('.col-tab'), function (b) {
      var on = b.getAttribute('data-tab') === name;
      b.classList.toggle('is-on', on);
      if (on) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    // 열 패널을 '먼저 보이게' 한 뒤에 나머지를 숨긴다.
    // 순서를 반대로 하면 둘 다 숨은 순간 문서가 짧아지고, 브라우저가 스크롤 위치를
    // 그때의 최대값으로 깎아 버려 탭을 누를 때마다 화면이 위로 튄다(실측 560→215px).
    var panes = document.querySelectorAll('.col-pane');
    Array.prototype.forEach.call(panes, function (p) {
      if (p.getAttribute('data-pane') === name) p.hidden = false;
    });
    Array.prototype.forEach.call(panes, function (p) {
      if (p.getAttribute('data-pane') !== name) p.hidden = true;
    });
    if (push) {
      try {
        history.replaceState(null, '', name === 'popular' ? '/' : ('/?tab=' + name));
      } catch (e) { /* 주소 갱신 실패는 화면에 영향 없음 */ }
    }
  }
  if (tabsEl) {
    // 탭은 진짜 링크다. 같은 페이지 안에서 바뀌는 셋만 이동을 막고 탭을 바꾼다.
    // '카드뉴스'는 data-tab 이 TABS 에 없으므로 가로채지 않고 링크 그대로 이동한다.
    // 새 탭으로 열기·가운데 클릭·단축키 조합도 가로채지 않는다.
    tabsEl.addEventListener('click', function (e) {
      var b = e.target.closest('.col-tab');
      if (!b) return;
      if (TABS.indexOf(b.getAttribute('data-tab')) === -1) return;
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      showTab(b.getAttribute('data-tab'), true);
    });
    showTab(new URLSearchParams(location.search).get('tab') || 'popular', false);
  }

  /* ---------------- 목록 페이지 ---------------- */
  var listEl = $('#blogList');
  if (listEl) {
    var PER_PAGE = 10;                // 한 페이지당 칼럼 수 (리스트형 10개씩)
    var emptyEl = $('#blogEmpty');
    var tagFilter = $('#tagFilter');
    var tagListEl = $('#tagList');
    var searchEl = $('#blogSearch');
    var countEl = $('#blogCount');
    var pagerEl = $('#blogPager');
    var quickWrap = $('#quickList');
    var quickEl = $('#quickTitles');
    var quickNav = $('#quickNav');
    var quickPageEl = $('#quickPage');
    var Q_PER = 5;
    var qPage = 1;
    var allPosts = [];
    var activeTag = '';
    var query = '';
    var page = 1;

    function renderQuick() {
      if (!quickEl) return;
      var total = allPosts.length;
      if (!total) { if (quickWrap) quickWrap.hidden = true; return; }
      if (quickWrap) quickWrap.hidden = false;
      var qPages = Math.max(1, Math.ceil(total / Q_PER));
      if (qPage > qPages) qPage = qPages;
      if (qPage < 1) qPage = 1;
      var start = (qPage - 1) * Q_PER;
      quickEl.innerHTML = allPosts.slice(start, start + Q_PER).map(function (p, i) {
        var href = '/column/' + encodeURIComponent(p.slug);
        return '<li class="quick-list__item"><a class="quick-list__link" href="' + href + '">' +
          '<span class="quick-list__no">' + (start + i + 1) + '</span>' +
          '<span class="quick-list__text">' + esc(p.title) + '</span>' +
          '<span class="quick-list__arrow" aria-hidden="true">→</span></a></li>';
      }).join('');
      if (quickNav) {
        if (qPages <= 1) { quickNav.hidden = true; }
        else {
          quickNav.hidden = false;
          if (quickPageEl) quickPageEl.textContent = qPage + ' / ' + qPages;
          var prev = quickNav.querySelector('[data-q="prev"]');
          var next = quickNav.querySelector('[data-q="next"]');
          if (prev) prev.disabled = qPage === 1;
          if (next) next.disabled = qPage === qPages;
        }
      }
    }

    function filtered() {
      var q = query.trim().toLowerCase();
      return allPosts.filter(function (p) {
        if (activeTag && (p.tags || []).indexOf(activeTag) === -1) return false;
        if (!q) return true;
        var hay = ((p.title || '') + ' ' + (p.summary || '') + ' ' + (p.tags || []).join(' ')).toLowerCase();
        return hay.indexOf(q) !== -1;
      });
    }

    function pageWindow(cur, pages) {
      var out = [], i;
      if (pages <= 7) {
        for (i = 1; i <= pages; i++) out.push(i);
        return out;
      }
      var set = { 1: 1, 2: 1 };
      set[pages] = 1; set[pages - 1] = 1;
      set[cur] = 1; set[cur - 1] = 1; set[cur + 1] = 1;
      var nums = Object.keys(set).map(Number).filter(function (n) { return n >= 1 && n <= pages; }).sort(function (a, b) { return a - b; });
      var prev = 0;
      nums.forEach(function (n) {
        if (n - prev > 1) out.push('…');
        out.push(n);
        prev = n;
      });
      return out;
    }

    function renderPager(cur, pages) {
      if (!pagerEl) return;
      if (pages <= 1) { pagerEl.hidden = true; pagerEl.innerHTML = ''; return; }
      pagerEl.hidden = false;
      var html = [];
      html.push('<button type="button" class="pager__btn" data-page="' + (cur - 1) + '"' + (cur === 1 ? ' disabled' : '') + ' aria-label="이전 페이지">‹ 이전</button>');
      pageWindow(cur, pages).forEach(function (n) {
        if (n === '…') { html.push('<span class="pager__gap" aria-hidden="true">…</span>'); return; }
        html.push('<button type="button" class="pager__num' + (n === cur ? ' is-active" aria-current="page"' : '"') + ' data-page="' + n + '">' + n + '</button>');
      });
      html.push('<button type="button" class="pager__btn" data-page="' + (cur + 1) + '"' + (cur === pages ? ' disabled' : '') + ' aria-label="다음 페이지">다음 ›</button>');
      pagerEl.innerHTML = html.join('');
    }

    function render(keepScroll) {
      var posts = filtered();
      var total = posts.length;
      var pages = Math.max(1, Math.ceil(total / PER_PAGE));
      if (page > pages) page = pages;
      if (page < 1) page = 1;

      if (countEl) countEl.textContent = total ? ('총 ' + total + '편' + (query || activeTag ? ' (검색 결과)' : '')) : '';

      if (!total) {
        listEl.innerHTML = '';
        if (emptyEl) {
          emptyEl.hidden = false;
          emptyEl.textContent = (query || activeTag) ? '검색 결과가 없습니다.' : '아직 등록된 칼럼이 없습니다.';
        }
        renderPager(1, 1);
        return;
      }
      if (emptyEl) emptyEl.hidden = true;
      var start = (page - 1) * PER_PAGE;
      listEl.innerHTML = posts.slice(start, start + PER_PAGE).map(card).join('');
      renderPager(page, pages);
      if (!keepScroll && listEl.scrollIntoView) {
        listEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }

    function buildTags() {
      var set = {};
      allPosts.forEach(function (p) { (p.tags || []).forEach(function (t) { set[t] = (set[t] || 0) + 1; }); });
      var tags = Object.keys(set);
      if (!tags.length || !tagFilter) return;
      var chips = ['<button type="button" class="chip is-active" data-tag="">전체</button>'];
      tags.forEach(function (t) {
        chips.push('<button type="button" class="chip" data-tag="' + esc(t) + '">' + esc(t) + ' <span class="chip__n">' + set[t] + '</span></button>');
      });
      tagListEl.innerHTML = chips.join('');
      tagFilter.hidden = false;
      tagListEl.addEventListener('click', function (e) {
        var btn = e.target.closest('.chip');
        if (!btn) return;
        activeTag = btn.getAttribute('data-tag') || '';
        page = 1;
        Array.prototype.forEach.call(tagListEl.querySelectorAll('.chip'), function (c) {
          c.classList.toggle('is-active', c === btn);
        });
        render(true);
      });
    }

    if (searchEl) {
      searchEl.addEventListener('input', function () {
        query = searchEl.value || '';
        page = 1;
        render(true);
      });
    }
    if (pagerEl) {
      pagerEl.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-page]');
        if (!btn || btn.disabled) return;
        var n = parseInt(btn.getAttribute('data-page'), 10);
        if (!isNaN(n)) { page = n; render(); }
      });
    }
    if (quickNav) {
      quickNav.addEventListener('click', function (e) {
        var b = e.target.closest('[data-q]');
        if (!b || b.disabled) return;
        qPage += (b.getAttribute('data-q') === 'next' ? 1 : -1);
        renderQuick();
      });
    }

    /* 인기 칼럼 — 조회수 내림차순, 같으면 최신순.
       최신 칼럼 — 발행일 내림차순. (서버 SSR 과 같은 규칙)
       인기는 10편을 그려 두고, 모바일에서는 CSS 가 6번째부터 숨겨 5편만 보인다
       (화면 폭에 따라 자바스크립트로 개수를 바꾸면 창 크기를 바꿀 때 어긋난다). */
    var HOT_N = 10, NEW_N = 10;
    // 인기 칼럼 기준 전환. 'month' = 최근 30일 사람 조회수(views30), 'all' = 전체 누적(views).
    var HOT_LEADS = {
      month: '최근 한 달 동안 가장 많이 읽은 칼럼 <span class="only-pc">10편</span><span class="only-mo">5편</span>입니다. 실제 방문자만 세며 매일 바뀝니다.',
      all: '지금까지 가장 많이 읽힌 칼럼 <span class="only-pc">10편</span><span class="only-mo">5편</span>입니다. 2026년 8월 집계를 시작한 뒤의 누적 조회수 기준입니다.'
    };
    function bindHotSwitch() {
      var sw = $('#hotSwitch');
      if (!sw || sw.dataset.bound) return;
      sw.dataset.bound = '1';
      sw.addEventListener('click', function (e) {
        var b = e.target.closest ? e.target.closest('.hot-switch__btn') : null;
        if (!b || !b.dataset.hot) return;
        var mode = b.dataset.hot;
        sw.querySelectorAll('.hot-switch__btn').forEach(function (x) {
          var on = x === b;
          x.classList.toggle('is-on', on);
          x.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        var lead = $('#hotLead');
        if (lead) lead.innerHTML = HOT_LEADS[mode] || HOT_LEADS.month;
        // 보일 쪽을 먼저 켜고 나서 숨긴다 — 둘 다 숨은 순간이 생기면 스크롤이 위로 튄다
        var show = $(mode === 'all' ? '#hotListAll' : '#hotList');
        var hide = $(mode === 'all' ? '#hotList' : '#hotListAll');
        if (show) show.hidden = false;
        if (hide) hide.hidden = true;
      });
    }
    function renderHotNew() {
      bindHotSwitch();
      // 인기 목록 두 벌. key 가 가리키는 조회수로 정렬하고, 뱃지도 그 수치를 보여 준다
      // (서버 _render_index_html 과 같은 규칙으로 유지할 것).
      function fillHot(sel, key) {
        var el = $(sel);
        if (!el) return;
        var list = allPosts.slice().sort(function (a, b) {
          var d = (parseInt(b[key], 10) || 0) - (parseInt(a[key], 10) || 0);
          return d !== 0 ? d : String(b.date || '').localeCompare(String(a.date || ''));
        }).slice(0, HOT_N);
        el.innerHTML = list.map(function (p, i) {
          var q = p;
          if (key !== 'views') { q = {}; for (var k in p) q[k] = p[k]; q.views = p[key] || 0; }
          return card(q, { rank: i + 1, views: true });
        }).join('') || '<li class="post-grid__loading">아직 등록된 칼럼이 없습니다.</li>';
      }
      // 두 기준 모두 사람 조회수(views_h / views30). 집계가 비어 있으면 글 화면 카운터로 물러선다.
      var hasH = allPosts.some(function (p) { return (parseInt(p.views_h, 10) || 0) > 0; });
      var has30 = allPosts.some(function (p) { return (parseInt(p.views30, 10) || 0) > 0; });
      fillHot('#hotList', has30 ? 'views30' : (hasH ? 'views_h' : 'views'));
      fillHot('#hotListAll', hasH ? 'views_h' : 'views');
      var newEl = $('#newList');
      if (newEl) {
        var recent = allPosts.slice().sort(function (a, b) {
          return String(b.date || '').localeCompare(String(a.date || ''));
        }).slice(0, NEW_N);
        newEl.innerHTML = recent.map(function (p) { return card(p); }).join('')
          || '<li class="post-grid__loading">아직 등록된 칼럼이 없습니다.</li>';
      }
    }

    fetch('/api/posts')
      .then(function (r) { return r.json(); })
      .then(function (data) {
        allPosts = (data && data.posts) || [];
        if (!allPosts.length) { listEl.innerHTML = ''; if (emptyEl) emptyEl.hidden = false; return; }
        buildTags();
        renderQuick();
        renderHotNew();
        render(true);
      })
      .catch(function () {
        listEl.innerHTML = '';
        if (emptyEl) { emptyEl.hidden = false; emptyEl.textContent = '칼럼을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.'; }
      });
  }

  /* ---------------- 본문 페이지 ---------------- */
  var articleEl = $('#article');
  if (articleEl && !listEl) {
    var pathMatch = location.pathname.match(/^\/column\/([^\/?#]+)$/);
    var slug = pathMatch ? decodeURIComponent(pathMatch[1]) : (new URLSearchParams(location.search).get('slug') || '');
    var box = $('.container', articleEl);

    function fail(msg) {
      box.innerHTML = '<p class="article__error">' + esc(msg) + '</p>' +
        '<p><a class="btn btn--outline btn--sm" href="/">← 칼럼 목록으로</a></p>';
    }

    if (!slug) { fail('잘못된 접근입니다. 칼럼 목록에서 글을 선택해 주세요.'); return; }

    fetch('/api/posts/' + encodeURIComponent(slug))
      .then(function (r) {
        if (r.status === 404) throw new Error('not_found');
        return r.json();
      })
      .then(function (data) {
        var p = data && data.post;
        if (!p) throw new Error('no_post');

        document.title = p.title + ' | 세무 칼럼 · 세무법인 지율';
        var metaDesc = document.querySelector('meta[name="description"]');
        if (metaDesc && p.summary) metaDesc.setAttribute('content', p.summary);

        // SEO: 칼럼별 canonical·OG·Article 구조화데이터 갱신
        var canonicalUrl = 'https://taxin4u.com/column/' + encodeURIComponent(slug);
        var descText = p.summary || '세무법인 지율 손창용 세무사의 세무 칼럼.';
        function setAttr(id, attr, val) {
          var el = document.getElementById(id);
          if (el) el.setAttribute(attr, val);
        }
        setAttr('canonicalLink', 'href', canonicalUrl);
        setAttr('ogUrl', 'content', canonicalUrl);
        setAttr('ogTitle', 'content', p.title + ' | 세무법인 지율');
        setAttr('ogDesc', 'content', descText);
        try {
          // 서버(SSR)가 이미 Article 구조화데이터를 심어 두었으면 그대로 둔다.
          // 예전에는 무조건 하나 더 붙여서 한 페이지에 Article 이 둘이었다(2026-12-12 수정).
          var hasLd = Array.prototype.some.call(
            document.querySelectorAll('script[type="application/ld+json"]'),
            function (el) { return el.textContent.indexOf('"Article"') >= 0; });
          if (hasLd) throw new Error('ssr-ld-exists');
          var ld = {
            '@context': 'https://schema.org',
            '@type': 'Article',
            headline: p.title,
            description: descText,
            author: { '@type': 'Person', name: '손창용', jobTitle: '대표 세무사' },
            publisher: { '@type': 'Organization', name: '세무법인 지율' },
            datePublished: p.date || undefined,
            mainEntityOfPage: canonicalUrl,
            url: canonicalUrl,
            image: 'https://taxin4u.com/assets/images/og.png?v=4'
          };
          var s = document.createElement('script');
          s.type = 'application/ld+json';
          s.textContent = JSON.stringify(ld);
          document.head.appendChild(s);
        } catch (e) { /* 구조화데이터 실패는 본문에 영향 없음 */ }

        var tags = (p.tags || []).map(function (t) {
          return '<a class="post-card__tag" href="/">' + esc(t) + '</a>';
        }).join('');

        // 컨텍스트 노트: '어느 노트에서 왔는지'. 예전에는 주소에 ?from=<노트> 를 실었으나
        // 같은 칼럼에 주소가 여러 개 생겨 검색엔진이 중복으로 수집했다(2026-12-12 제거).
        // 이제는 **같은 사이트 안에서 넘어온 경우에만** referrer 의 경로로 노트를 알아낸다.
        // (서버 Referrer-Policy 가 strict-origin-when-cross-origin 이라 같은 출처면 전체
        //  주소가 넘어온다.) 알 수 없으면 대표 노트로 — 서버 SSR 이 그린 것과 같아진다.
        var notes = window.__NOTES || {};
        var ctx = null;
        try {
          var ref = document.referrer || '';
          if (ref && ref.indexOf(location.origin + '/') === 0) {
            var rs = decodeURIComponent(new URL(ref).pathname).replace(/^\/+|\/+$/g, '');
            if (rs && notes[rs]) ctx = { slug: rs, title: notes[rs] };
          }
        } catch (e) { /* referrer 를 못 읽어도 대표 노트로 간다 */ }
        if (!ctx) ctx = p.primary_hub || null;
        var hubTop = ctx ? ' <a class="article__back-hub" href="/' + encodeURIComponent(ctx.slug) + '">' + esc(ctx.title) + '</a>' : '';
        var moreBtn = ctx ? '<a class="btn btn--outline btn--sm" href="/' + encodeURIComponent(ctx.slug) + '">' + esc(ctx.title) + '에서 더 보기</a> ' : '';

        box.innerHTML =
          '<nav class="article__back"><a href="/">← 전체 세무칼럼 노트</a>' + hubTop +
          '<button class="btn btn--outline btn--sm" type="button" id="printArticleTop">🖨 인쇄 / PDF 저장</button></nav>' +
          '<header class="article__head">' +
          (tags ? '<div class="post-card__tags">' + tags + '</div>' : '') +
          '<h1 class="article__title">' + esc(p.title) + '</h1>' +
          '<div class="article__meta"><time datetime="' + esc(p.date) + '">' + fmtDate(p.date) + '</time>' +
          '<span class="article__author">세무법인 지율 · 손창용 세무사</span>' +
          (SHOW_VIEWS ? '<span class="article__views" id="articleViews" title="2026년 8월 집계 시작 이후 열람 수(사람 방문만)">조회 ' + fmtViews(p.views_h || p.views) + '</span>' : '') + '</div>' +
          '</header>' +
          '<div class="article__body prose">' + (p.content_html || '') + '</div>' +
          '<footer class="article__foot">' +
          '<a class="btn btn--outline btn--sm" href="/">← 전체 세무칼럼 노트로 바로 가기</a> ' +
          moreBtn +
          '<button class="btn btn--outline btn--sm" type="button" id="printArticle">🖨 인쇄 / PDF 저장</button> ' +
          '<a class="btn btn--primary btn--sm" href="/contact.html"><span class="only-pc">강의요청 및 상담문의하기</span><span class="only-mo">상담 문의하기</span></a>' +
          '</footer>';
        [document.getElementById('printArticle'), document.getElementById('printArticleTop')]
          .forEach(function (b) { if (b) b.addEventListener('click', function () { window.print(); }); });
        window.scrollTo(0, 0);

        // 함께 읽으면 좋은 칼럼: 태그 공유 많은 순 2편 + 네이버 블로그 링크 (서버 SSR과 동일)
        fetch('/api/posts')
          .then(function (r) { return r.json(); })
          .then(function (d) {
            var all = (d && d.posts) || [];
            var cur = p.tags || [];
            function shared(x) { return (x.tags || []).filter(function (t) { return cur.indexOf(t) >= 0; }).length; }
            var others = all.filter(function (q) { return q.slug !== p.slug; });
            others.sort(function (a, b) {
              var ds = shared(b) - shared(a);
              return ds !== 0 ? ds : String(b.date || '').localeCompare(String(a.date || ''));
            });
            var items = others.slice(0, 2).map(function (r2) {
              var rt = (r2.tags || []).join(' · ');
              return '<li class="related__item"><a class="related__link" href="/column/' + encodeURIComponent(r2.slug) + '">' +
                esc(r2.title) + '</a>' + (rt ? '<span class="related__tags">' + esc(rt) + '</span>' : '') + '</li>';
            }).join('');
            var naver = p.source || 'https://blog.naver.com/taxin4u';
            items += '<li class="related__blog"><a href="' + esc(naver) + '" target="_blank" rel="noopener noreferrer">네이버 블로그에서 더 많은 세무 칼럼 보기 →</a></li>';
            var sec = document.createElement('section');
            sec.className = 'related';
            sec.setAttribute('aria-label', '함께 읽으면 좋은 칼럼');
            sec.innerHTML = '<h2 class="related__title">📚 함께 읽으면 좋은 칼럼</h2><ul class="related__list">' + items + '</ul>';
            var foot = box.querySelector('.article__foot');
            if (foot) box.insertBefore(sec, foot); else box.appendChild(sec);

            // 「직접 계산해 보기」 — 칼럼 세목에 맞는 자가진단·계산기로 보낸다.
            // ※ 목록은 server.py 의 TOOL_LINKS 와 같은 순서·같은 문구로 유지할 것.
            var TOOLS = [
              [['연말정산'], '연말정산 자가진단', '/yearend-check.html', '배우자·부양가족·월세액 등 14개 항목을 예·아니오로 확인'],
              [['증여세'], '증여세 계산기', '/calculator.html#gift', '10년 합산·혼인출산공제·대납까지 반영'],
              [['상속세'], '상속세 계산기', '/calculator.html#inherit', '일괄공제·배우자공제·금융재산공제 반영'],
              [['부가가치세'], '부가가치세 계산기', '/calculator.html#vat', '간이과세와 일반과세 중 어느 쪽이 유리한지 비교'],
              [['소득세'], '종합소득세 계산기', '/calculator.html#income', '세액과 함께 장부의무·경비율까지 판정'],
              [['원천세', '4대보험', '노동법'], '월급 실수령액 계산기', '/calculator.html#pay', '4대보험과 근로소득 간이세액표로 계산'],
              [['종합부동산세', '재산세'], '종합부동산세 개정 시뮬레이터', '/jongbuse.html', '2026년 대비 2027·2028년 세액 비교']
            ];
            var FALLBACK = [
              ['세금계산기', '/calculator.html', '증여·상속·퇴직금·월급·부가세·종소세를 근거 조문과 함께'],
              ['창업 세무 가이드', '/start.html', '처음 사업을 시작하셨다면 첫해 일정부터']
            ];
            var tags = p.tags || [], ttl = p.title || '', picked = [];
            TOOLS.forEach(function (t) {
              var hit = t[0].some(function (k) { return tags.indexOf(k) >= 0 || ttl.indexOf(k) >= 0; });
              if (hit) picked.push([t[1], t[2], t[3]]);
            });
            if (!picked.length) picked = FALLBACK.slice();
            var tli = picked.slice(0, 3).map(function (t) {
              return '<li class="related__item"><a class="related__link" href="' + esc(t[1]) + '">' +
                esc(t[0]) + '</a><span class="related__tags">' + esc(t[2]) + '</span></li>';
            }).join('');
            var tsec = document.createElement('section');
            tsec.className = 'related';
            tsec.setAttribute('aria-label', '직접 계산해 보기');
            tsec.innerHTML = '<h2 class="related__title">🧮 직접 계산해 보기</h2><ul class="related__list">' + tli + '</ul>';
            if (foot) box.insertBefore(tsec, foot); else box.appendChild(tsec);
          })
          .catch(function () {});

        // 조회수 +1 은 기록만 하고, 화면 숫자는 목록과 동일하게(열기 전 값) 유지한다.
        // (증가분은 다음 방문부터 반영 → 목록·상세 표시 불일치 방지)
        fetch('/api/posts/' + encodeURIComponent(slug) + '/view', { method: 'POST' }).catch(function () {});
      })
      .catch(function (err) {
        if (String(err.message) === 'not_found') fail('요청하신 칼럼을 찾을 수 없습니다.');
        else fail('칼럼을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
      });
  }
})();
