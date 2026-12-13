#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Jiyul Tax Corp - landing page server (Python standard library only)

- Serves the static landing page (index.html, assets/)
- POST /api/leads      : stores an inquiry into the server-side SQLite `leads` table
- GET  /api/leads      : lead list (JSON)  [admin token required]
- GET  /api/leads.csv  : lead list (CSV, UTF-8 BOM for Excel) [admin token required]
- PATCH /api/leads/<id>: update status / assignee / memo        [admin token required]

Run:
    python server.py            # http://127.0.0.1:8080
    python server.py 9000       # custom port

Admin endpoints:
    set the JIYUL_ADMIN_TOKEN environment variable, then send it as
    the X-Admin-Token header (or ?token=... query string).

NOTE: this is a draft. See the disclaimer at the bottom of the landing page
      before running it as a production service.
"""

import csv
import hashlib
import http.cookies
import io
import json
import os
import re
import sqlite3
import sys
import threading
import time
from datetime import datetime, timezone, timedelta
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from urllib.parse import urlparse, parse_qs, quote, unquote

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, "data")
# 리드 DB 저장 위치. 클라우드에서는 재시작에도 남도록 영속 디스크 경로를
# JIYUL_DATA_DIR 로 지정하세요(예: /var/data). 미지정 시 프로젝트의 data/ 사용.
LEADS_DIR = os.environ.get("JIYUL_DATA_DIR", DATA_DIR)
DB_PATH = os.path.join(LEADS_DIR, "leads.db")
SCHEMA_PATH = os.path.join(BASE_DIR, "schema.sql")

KST = timezone(timedelta(hours=9))

# 공개 조회수 노출 시작일(KST). 이 시점 전까지는 서버에서 조회수를 계속 누적만 하고
# 화면(칼럼 카드·본문)에는 숨긴다. 이후 자동으로 노출된다. blog.js에도 동일 기준 존재.
PUBLIC_VIEWS_START = datetime(2026, 11, 1, tzinfo=KST)


def public_views_visible():
    """공개 화면에 조회수를 표시할지 여부(2026-11-01 KST부터 True)."""
    return datetime.now(KST) >= PUBLIC_VIEWS_START


ADMIN_TOKEN = os.environ.get("JIYUL_ADMIN_TOKEN", "").strip()

# 대표 도메인 정규화: 아래 호스트로 접속하면 CANONICAL_URL 로 301 리다이렉트.
# (여기에 없는 호스트 — 예: onrender.com, localhost, taxin4u.com 자신 — 은 그대로 서비스)
CANONICAL_URL = os.environ.get("JIYUL_CANONICAL_URL", "https://taxin4u.com").rstrip("/")
REDIRECT_HOSTS = {
    h.strip().lower()
    for h in os.environ.get(
        "JIYUL_REDIRECT_HOSTS", "www.taxin4u.com,taxin4u.co.kr,www.taxin4u.co.kr"
    ).split(",")
    if h.strip()
}

MAX_BODY_BYTES = 64 * 1024
ALLOWED_STATUS = ("신규", "연락완료", "상담진행", "수임", "보류")
DEFAULT_STATUS = "신규"

# must match the <option value="..."> list in index.html
ALLOWED_INQUIRY_TYPES = (
    "법인 세무·기장",
    "개인 종합소득세·양도소득세",
    "상속·증여·가업승계",
    "세액공제·경정청구",
    "세무조사·조세불복",
    "강의·집필 문의",
    "기타",
)

EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$")

POSTS_PATH = os.path.join(BASE_DIR, "data", "posts.json")
_posts_cache = {"mtime": None, "data": {"posts": []}}

# 조회수 스냅샷: 저장소에 커밋되는 파일. 컨테이너 임시 DB가 재배포로 초기화돼도
# 부팅 시 이 값으로 조회수를 복원한다. (스케줄 워크플로가 주기적으로 갱신·커밋)
VIEWS_JSON_PATH = os.path.join(BASE_DIR, "data", "views.json")

# 방문 통계 스냅샷(집계값). 조회수와 동일하게 재배포에도 보존.
STATS_JSON_PATH = os.path.join(BASE_DIR, "data", "stats.json")
STATS_SALT = os.environ.get("JIYUL_STATS_SALT", "jiyul-stats-2026")

# User-Agent 분류 시그니처(소문자 부분일치). AI를 먼저 검사(예: applebot-extended → AI).
_AI_BOT_SIGS = [
    ("gptbot", "GPTBot"), ("chatgpt-user", "ChatGPT-User"), ("oai-searchbot", "OAI-SearchBot"),
    ("claudebot", "ClaudeBot"), ("claude-web", "Claude-Web"), ("anthropic-ai", "anthropic-ai"),
    ("perplexity", "PerplexityBot"), ("google-extended", "Google-Extended"),
    ("bytespider", "Bytespider"), ("ccbot", "CCBot"), ("amazonbot", "Amazonbot"),
    ("applebot-extended", "Applebot-Extended"), ("meta-external", "Meta-ExternalAgent"),
    ("cohere", "cohere-ai"), ("diffbot", "Diffbot"), ("youbot", "YouBot"),
    ("imagesift", "ImagesiftBot"), ("timpibot", "Timpibot"), ("omgili", "omgili"),
    ("petalbot", "PetalBot"), ("gemini", "Google-Gemini"),
]
_SEARCH_BOT_SIGS = [
    ("googlebot", "Googlebot"), ("bingbot", "Bingbot"), ("yeti", "Naver-Yeti"),
    ("daum", "Daum"), ("yandex", "YandexBot"), ("duckduckbot", "DuckDuckBot"),
    ("applebot", "Applebot"), ("seznambot", "SeznamBot"), ("baiduspider", "Baiduspider"),
    ("facebookexternalhit", "facebook"), ("twitterbot", "Twitterbot"),
    ("slackbot", "Slackbot"), ("kakao", "Kakao"), ("naver", "Naver"),
]
_GENERIC_BOT_KEYS = ("bot", "crawler", "spider", "slurp", "python-requests",
                     "curl", "wget", "scan", "http-client", "go-http", "okhttp", "headless")

ADMIN_COOKIE = "jiyul_admin"


def _admin_cookie_value():
    """관리자 로그인 쿠키 값(토큰 원문 대신 해시). 토큰 변경 시 기존 로그인 무효화."""
    return hashlib.sha256(("admin-auth|" + ADMIN_TOKEN + "|" + STATS_SALT).encode("utf-8")).hexdigest()


def render_login_html(error=False):
    """관리자 로그인 페이지."""
    err = ('<p class="err">비밀번호가 올바르지 않습니다.</p>' if error else "")
    return (
        "<!doctype html><html lang=ko><head><meta charset=utf-8>"
        "<meta name=viewport content='width=device-width, initial-scale=1'>"
        "<meta name=robots content='noindex, nofollow'><title>관리자 로그인 · 세무법인 지율</title><style>"
        "body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;"
        "font-family:Pretendard,system-ui,sans-serif;background:#F7F9FC;color:#1F2937;padding:20px}"
        ".box{background:#fff;border:1px solid #E2E8F0;border-radius:14px;padding:28px 26px;width:100%;max-width:360px;box-shadow:0 6px 24px rgba(30,58,95,.06)}"
        "h1{font-size:18px;margin:0 0 4px;color:#1E3A5F}.sub{color:#5B6B7F;font-size:13px;margin:0 0 18px}"
        "label{display:block;font-size:13px;color:#5B6B7F;margin-bottom:6px}"
        "input{width:100%;box-sizing:border-box;padding:11px 12px;font-size:15px;border:1px solid #CBD5E1;border-radius:9px;margin-bottom:14px}"
        "input:focus{outline:none;border-color:#3B82F6;box-shadow:0 0 0 3px rgba(59,130,246,.15)}"
        "button{width:100%;padding:11px;font-size:15px;font-weight:700;color:#fff;background:#3B82F6;border:0;border-radius:9px;cursor:pointer}"
        "button:hover{background:#2F6FE0}.err{color:#dc2626;font-size:13px;margin:0 0 12px}"
        "</style></head><body><form class=box method=post action='/admin/login'>"
        "<h1>관리자 로그인</h1><p class=sub>세무법인 지율 · 방문 통계</p>" + err +
        "<label for=pw>비밀번호</label>"
        "<input id=pw type=password name=password autocomplete=current-password autofocus required>"
        "<button type=submit>로그인</button></form></body></html>"
    )


_REF_SEARCH = [  # (host 부분일치, 라벨)  — 검색엔진
    ("google", "구글"), ("search.naver", "네이버"), ("m.search.naver", "네이버"),
    ("bing", "빙"), ("search.daum", "다음"), ("yahoo", "야후"),
    ("duckduckgo", "DuckDuckGo"), ("yandex", "Yandex"), ("zum.", "ZUM"),
]
_REF_SNS = [  # SNS·외부 매체
    ("blog.naver", "네이버블로그"), ("cafe.naver", "네이버카페"), ("m.blog.naver", "네이버블로그"),
    ("facebook", "페이스북"), ("instagram", "인스타그램"), ("threads", "스레드"),
    ("youtube", "유튜브"), ("youtu.be", "유튜브"), ("t.co", "X(트위터)"), ("twitter", "X(트위터)"),
    ("x.com", "X(트위터)"), ("kakao", "카카오"), ("band.us", "밴드"), ("t.me", "텔레그램"),
    ("linkedin", "링크드인"),
]
_REF_QUERY_KEYS = ("q", "query", "wd", "keyword", "kw", "p", "text")


def classify_ref(ref):
    """Referer → (type, site, keyword). type: '검색'|'SNS'|'직접'|'기타'|'내부'."""
    if not ref:
        return ("직접", "직접 유입/앱/북마크", None)
    try:
        u = urlparse(ref)
        host = (u.hostname or "").lower()
        qs = parse_qs(u.query)
    except Exception:  # noqa: BLE001
        return ("기타", "기타", None)
    if not host:
        return ("기타", "기타", None)
    if "taxin4u" in host:
        return ("내부", None, None)  # 내부 이동은 집계 제외
    for key, label in _REF_SNS:
        if key in host:
            return ("SNS", label, None)
    for key, label in _REF_SEARCH:
        if key in host:
            kw = None
            for qk in _REF_QUERY_KEYS:
                if qk in qs and qs[qk][0].strip():
                    kw = qs[qk][0].strip()[:80]
                    break
            return ("검색", label, kw)
    return ("기타", host[:60], None)


def classify_ua(ua):
    """User-Agent → (category, name). category: 'ai'|'search'|'bot'|'human'."""
    u = (ua or "").lower()
    if not u:
        return ("bot", "empty-ua")
    for sig, name in _AI_BOT_SIGS:
        if sig in u:
            return ("ai", name)
    for sig, name in _SEARCH_BOT_SIGS:
        if sig in u:
            return ("search", name)
    for k in _GENERIC_BOT_KEYS:
        if k in u:
            return ("bot", "generic")
    return ("human", None)


def canon_page_path(path):
    """통계용 경로 정규화.

    홈이 '/' 와 '/index.html' 두 키로 쪼개져 인기페이지·체류시간이 따로 잡히던
    문제를 막는다. 쿼리(?tab= 등)와 앵커를 떼고 홈 표기를 '/' 하나로 모은다.
    기록 시점과 집계 시점 양쪽에서 부르므로 옛 데이터도 합쳐져 보인다."""
    p = str(path or "")
    for sep in ("?", "#"):
        i = p.find(sep)
        if i != -1:
            p = p[:i]
    if not p.startswith("/"):
        p = "/" + p
    if p.lower() in ("/", "/index.html", "/index.htm"):
        return "/"
    return p


def record_visit(path, ip, ua, ref=""):
    """컨텐츠 페이지 GET 1건을 일자별 집계에 반영. 실패는 조용히 무시(서비스 영향 없음)."""
    try:
        path = canon_page_path(path)
        day = datetime.now(KST).strftime("%Y-%m-%d")
        cat, bot = classify_ua(ua)
        conn = get_conn()
        try:
            def bump(category, name, n=1):
                conn.execute(
                    "INSERT INTO stat_counts (day, category, name, hits) VALUES (?,?,?,?) "
                    "ON CONFLICT(day,category,name) DO UPDATE SET hits = hits + ?",
                    (day, category, name, n, n),
                )
            if cat == "human":
                bump("pv", "total")
                bump("page", path[:120])
                vhash = hashlib.sha256(
                    (STATS_SALT + "|" + day + "|" + (ip or "")).encode("utf-8")
                ).hexdigest()[:16]
                cur = conn.execute(
                    "INSERT OR IGNORE INTO visitor_seen (day, vhash) VALUES (?,?)", (day, vhash)
                )
                if cur.rowcount:
                    bump("visitor", "unique")
                # 유입 경로/검색어 (사람 방문만)
                rtype, rsite, kw = classify_ref(ref)
                if rtype != "내부":
                    bump("reftype", rtype)
                    if rsite:
                        bump("refsite", rtype + " · " + rsite)
                    if kw:
                        bump("kw", kw)
            elif cat == "ai":
                bump("ai", bot)
                bump("ai", "__total__")
                # AI 봇이 어떤 페이지(칼럼 URL)를 읽었는지 — name='봇|경로'
                bump("aipage", (bot or "unknown") + "|" + path[:100])
            elif cat == "search":
                bump("search", bot)
                bump("search", "__total__")
            else:
                bump("bot", bot or "unknown")
            conn.commit()
        finally:
            conn.close()
    except Exception:  # noqa: BLE001
        pass


DWELL_MAX_SEC = 1800   # 1건당 상한 30분 (탭 방치 등 이상치 차단)
DWELL_MIN_SEC = 1      # 1초 미만은 무시


# 측정하는 이용행태. 이름을 여기 적힌 것으로 제한해 아무 값이나 쌓이지 않게 한다.
EVENT_NAMES = {
    "consult",    # 상담 신청·전화 버튼을 눌렀다
    "calc",       # 계산기에서 결과를 받았다
    "check",      # 자가진단을 끝까지 했다
    "download",   # 자료실 파일을 내려받았다
}


def record_event(name, label="", ua=""):
    """이용행태 1건을 일자별로 적립.

    stat_counts 에 category='event', name='<이름>|<라벨>' 로 넣는다(스키마 변경 없음).
    쌓이는 것은 **이름·라벨·횟수뿐**이다 — 누가 눌렀는지, 무엇을 입력했는지,
    IP·쿠키·세션 같은 것은 일절 저장하지 않는다. 사람 방문만 센다."""
    name = str(name or "").strip()
    if name not in EVENT_NAMES:
        return
    if ua:
        cat, _bot = classify_ua(ua)
        if cat != "human":
            return
    label = re.sub(r"[^A-Za-z0-9가-힣._\-/ ]", "", str(label or ""))[:60]
    try:
        day = datetime.now(KST).strftime("%Y-%m-%d")
        conn = get_conn()
        try:
            for key in ({name, name + "|" + label} if label else {name}):
                conn.execute(
                    "INSERT INTO stat_counts (day, category, name, hits) VALUES (?,?,?,1) "
                    "ON CONFLICT(day,category,name) DO UPDATE SET hits = hits + 1",
                    (day, "event", key[:100]),
                )
            conn.commit()
        finally:
            conn.close()
    except Exception:  # noqa: BLE001
        pass


def record_dwell(path, ua, seconds):
    """사람 방문자의 페이지 체류시간(초)을 일자별 합계/건수로 적립.
    stat_counts 에 category='dwell', name='sum|<경로>' / 'cnt|<경로>' 및
    전체합계 'sum|__all__' / 'cnt|__all__' 로 저장한다(스키마 변경 없음)."""
    try:
        sec = int(seconds)
    except (TypeError, ValueError):
        return
    if sec < DWELL_MIN_SEC:
        return
    sec = min(sec, DWELL_MAX_SEC)
    cat, _bot = classify_ua(ua)
    if cat != "human":          # 크롤러는 체류시간 개념이 없음
        return
    path = canon_page_path(path)
    try:
        day = datetime.now(KST).strftime("%Y-%m-%d")
        conn = get_conn()
        try:
            def bump(name, n):
                conn.execute(
                    "INSERT INTO stat_counts (day, category, name, hits) VALUES (?,?,?,?) "
                    "ON CONFLICT(day,category,name) DO UPDATE SET hits = hits + ?",
                    (day, "dwell", name, n, n),
                )
            p100 = path[:100]
            bump("sum|" + p100, sec)
            bump("cnt|" + p100, 1)
            bump("sum|__all__", sec)
            bump("cnt|__all__", 1)
            conn.commit()
        finally:
            conn.close()
    except Exception:  # noqa: BLE001
        pass


# ---------------------------------------------------------------- 방문자 의견
# 모든 메뉴 끝의 「도움됐어요 / 아쉬워요」 (2026-12-13).
# 숫자는 stat_counts 에 category='fb', name='up|<페이지키>' / 'down|<페이지키>' /
# 'why|<이유>|<페이지키>' 로 일자별 적립 → 기존 통계 스냅샷(data/stats.json)으로 재배포에도 보존.
# 선택을 바꾸면(👍→👎 등) 'unup|키' / 'undown|키' 를 1 올린다(취소 횟수). 실제 수 = up − unup.
#   스냅샷은 (일자,이름)별 MAX 로 합치므로 값을 깎으면 복원 때 되살아난다 → 항상 '올리기만' 하는 방식.
# 페이지키: 경로 + (창업가이드 '?tab=탭', 계산기 '#탭'). 누가 눌렀는지는 저장하지 않는다.
FB_REASONS = {"hard": "어려워요", "more": "정보가 부족해요", "wrong": "틀린 내용이 있어요", "etc": "기타"}
FB_DAILY_CAP = 60          # IP 하나가 하루에 남길 수 있는 의견 수 상한
_FB_KEY_RE = re.compile(r"^(/[A-Za-z0-9._\-/]{0,90}?)(\?tab=[a-z]{1,20}|#[a-z]{1,20})?$")
START_TAB_LABELS = {
    "start": "창업 가이드", "entity": "개인 vs 법인", "fund": "창업 지원금", "bank": "사업용 계좌·카드",
    "book": "장부·증빙", "vat": "부가가치세", "etax": "전자세금계산서", "cash": "현금영수증",
    "income": "소득세", "payroll": "원천세·4대보험", "corp": "법인세", "industry": "업종별",
}
CALC_TAB_LABELS = {
    "vat": "부가가치세", "income": "종합소득세", "gift": "증여세", "inherit": "상속세", "retire": "퇴직금",
    "exec": "임원 퇴직금", "pay": "월급 실수령액", "loss": "결손금 소급공제",
}


def fb_page_key(raw):
    """브라우저가 보낸 페이지키를 검증·정규화. 실제 있는 페이지가 아니면 None."""
    m = _FB_KEY_RE.match(str(raw or "").strip())
    if not m:
        return None
    base, suffix = canon_page_path(m.group(1)), m.group(2) or ""
    if base in _STATIC_PAGE_LABELS:
        if suffix.startswith("?tab=") and (base != "/start.html" or suffix[5:] not in START_TAB_LABELS):
            return None
        if suffix.startswith("#") and (base != "/calculator.html" or suffix[1:] not in CALC_TAB_LABELS):
            return None
        return base + suffix
    if suffix:
        return None
    mc = re.match(r"^/column/([A-Za-z0-9\-_]+)$", base)
    if mc:
        return base if _slug_exists(mc.group(1)) else None
    if re.match(r"^/(cardnews|yearend-check)/[A-Za-z0-9\-_]+$", base):
        return base
    if base.strip("/") in HUB_BY_SLUG:
        return base
    return None


def fb_label(key, title_map):
    """페이지키 → 관리자 화면용 이름."""
    if "?tab=" in key:
        base, _, tab = key.partition("?tab=")
        return _page_label(base, title_map) + " · " + START_TAB_LABELS.get(tab, tab)
    if "#" in key:
        base, _, tab = key.partition("#")
        return _page_label(base, title_map) + " · " + CALC_TAB_LABELS.get(tab, tab)
    if key == "/start.html":
        return _page_label(key, title_map) + " · 창업 가이드"
    return _page_label(key, title_map)


def fb_counts(base):
    """공개용: 한 페이지(경로)에 딸린 모든 키의 누적 👍/👎 수. {키: {up, down}}"""
    out = {}
    try:
        conn = get_conn()
        try:
            for r in conn.execute(
                "SELECT name, SUM(hits) s FROM stat_counts WHERE category='fb' "
                "AND (name LIKE 'up|%' OR name LIKE 'down|%' OR name LIKE 'unup|%' OR name LIKE 'undown|%') "
                "GROUP BY name"
            ):
                kind, _, key = r["name"].partition("|")
                kb = key.split("?", 1)[0].split("#", 1)[0]
                if kb != base:
                    continue
                c = out.setdefault(key, {"up": 0, "down": 0})
                if kind.startswith("un"):
                    c[kind[2:]] -= int(r["s"])
                else:
                    c[kind] += int(r["s"])
            for c in out.values():
                c["up"], c["down"] = max(c["up"], 0), max(c["down"], 0)
        finally:
            conn.close()
    except Exception:  # noqa: BLE001
        pass
    return out


def record_feedback(raw_key, vote, reason, ip, ua, prev=""):
    """의견 1건 적립. 반환: (ok, 메시지코드). 사람 방문만.
    IP·페이지·하루 한 표. 다른 쪽을 누르면 표를 옮긴다(prev = 브라우저가 기억하는 이전 선택)."""
    key = fb_page_key(raw_key)
    if not key:
        return False, "bad-page"
    cat, _bot = classify_ua(ua)
    if cat != "human":
        return False, "bot"
    if vote not in ("up", "down", "why"):
        return False, "bad-vote"
    if vote == "why" and reason not in FB_REASONS:
        return False, "bad-reason"
    day = datetime.now(KST).strftime("%Y-%m-%d")
    ihash = hashlib.sha256((STATS_SALT + "|fb|" + day + "|" + (ip or "")).encode("utf-8")).hexdigest()[:16]
    vhash = hashlib.sha256((STATS_SALT + "|fb|" + day + "|" + (ip or "") + "|" + key).encode("utf-8")).hexdigest()[:16]
    try:
        conn = get_conn()
        try:
            def bump(name):
                conn.execute(
                    "INSERT INTO stat_counts (day, category, name, hits) VALUES (?,?,?,1) "
                    "ON CONFLICT(day,category,name) DO UPDATE SET hits = hits + 1",
                    (day, "fb", name[:120]),
                )
            row = conn.execute("SELECT vote, reason FROM feedback_seen WHERE day=? AND vhash=?",
                               (day, vhash)).fetchone()
            if vote == "why":
                # 이유는 오늘 이 페이지에 👎 를 누른 사람만, 1번만
                if not row or row["vote"] != "down" or row["reason"]:
                    return False, "no-down"
                conn.execute("UPDATE feedback_seen SET reason=? WHERE day=? AND vhash=?", (reason, day, vhash))
                bump("why|" + reason + "|" + key)
                conn.commit()
                return True, "ok"
            if row:
                if row["vote"] == vote:
                    return False, "dup"
                # 오늘 이미 누른 표를 다른 쪽으로 옮김
                bump("un" + row["vote"] + "|" + key)
                bump(vote + "|" + key)
                conn.execute("UPDATE feedback_seen SET vote=?, reason=NULL WHERE day=? AND vhash=?",
                             (vote, day, vhash))
                conn.commit()
                return True, "switched"
            n = conn.execute("SELECT COUNT(*) c FROM feedback_seen WHERE day=? AND ihash=?",
                             (day, ihash)).fetchone()["c"]
            if n >= FB_DAILY_CAP:
                return False, "cap"
            conn.execute("INSERT INTO feedback_seen (day, vhash, ihash, vote) VALUES (?,?,?,?)",
                         (day, vhash, ihash, vote))
            if prev in ("up", "down") and prev != vote:
                # 지난날 누른 표를 오늘 바꿈 — 그 표를 빼고 새 표를 더한다(IP·페이지·하루 1번만 가능)
                bump("un" + prev + "|" + key)
            bump(vote + "|" + key)
            conn.commit()
            return True, "ok"
        finally:
            conn.close()
    except Exception:  # noqa: BLE001
        return False, "error"


def _seed_stats_from_snapshot(conn):
    """재배포로 DB가 초기화돼도 data/stats.json 집계로 방문 통계를 복원(값별 MAX)."""
    try:
        with open(STATS_JSON_PATH, encoding="utf-8") as fp:
            snap = json.load(fp)
    except (OSError, ValueError):
        return
    rows = snap.get("rows") if isinstance(snap, dict) else None
    if not isinstance(rows, list):
        return
    for r in rows:
        try:
            day, cat, name, hits = r["day"], r["category"], r["name"], int(r["hits"])
        except (KeyError, TypeError, ValueError):
            continue
        conn.execute(
            "INSERT INTO stat_counts (day, category, name, hits) VALUES (?,?,?,?) "
            "ON CONFLICT(day,category,name) DO UPDATE SET hits = MAX(stat_counts.hits, excluded.hits)",
            (day, cat, name, hits),
        )
    conn.commit()


def export_stats():
    """전체 집계를 리스트로 내보내기(스냅샷 백업용)."""
    try:
        conn = get_conn()
        try:
            rows = [
                {"day": r["day"], "category": r["category"], "name": r["name"], "hits": int(r["hits"])}
                for r in conn.execute("SELECT day, category, name, hits FROM stat_counts")
            ]
            return {"rows": rows}
        finally:
            conn.close()
    except Exception:  # noqa: BLE001
        return {"rows": []}


_STATIC_PAGE_LABELS = {
    "/": "홈 · 세무칼럼 목록",
    "/index.html": "홈 · 세무칼럼 목록",
    "/intro.html": "업무분야(세무사·업무소개)",
    "/resources.html": "자료실",
    "/faq.html": "자주 묻는 질문",
    "/contact.html": "상담 문의",
    "/post.html": "칼럼(구 주소)",
    "/media.html": "언론·강의",
    "/cardnews.html": "카드뉴스",
    "/calculator.html": "세금계산기",
    "/jongbuse.html": "종합부동산세 개정 시뮬레이터",
    "/yearend-check.html": "연말정산 자가진단",
    "/start.html": "창업 세무 가이드",
}

# 옛 자동생성 slug → 정리된 slug. /column/<옛slug> 요청은 새 주소로 301 이동한다.
# (자동동기화가 SLUG_MAP 없이 만든 임시 slug를 사람이 읽기 좋은 주소로 정리한 뒤 링크·색인 보존)
SLUG_REDIRECTS = {
    "ot-2026-2026-4-9-3b5868d0": "inclusive-wage-fixed-ot-2026",
    "post-3b6868d0": "financial-income-comprehensive-tax-refund",
    "2-127-10-3b6868d0": "two-workplaces-separate-accounting-127-10",
    "2024-67238-3b8868d0": "onerous-gift-acquisition-tax-2024du67238",
    "post-3b8868d0": "support-conditioned-gift-civil-vs-tax",
}

# ---------------- 세목별 허브(대표) 페이지 ----------------
# 하이브리드(C): 각 허브는 대표 태그로 자동 채우되, include로 특정 칼럼을 강제 포함,
# exclude로 태그가 걸려도 제외할 수 있다. posts.json 은 최신순 정렬이라 그 순서를 유지.
HUBS = [
    {
        "slug": "corporate-tax",
        "title": "법인세 노트",
        "lead": "법인세 신고·세무조정, 적격합병·이월결손금·세액공제 승계 등 법인 세무의 실무 쟁점을 법령과 판례에 근거해 풀어 쓴 칼럼을 모았습니다.",
        "desc": "법인세 신고·세무조정·적격합병·세액공제 등 법인 세무 실무를 법령과 판례로 정리한 세무법인 지율 손창용 세무사의 칼럼 모음.",
        "tags": ["법인세"], "include": [], "exclude": [],
    },
    {
        "slug": "income-tax",
        "title": "소득세 노트",
        "lead": "종합소득세·근로소득·금융소득종합과세·사업소득 등 개인 소득세의 신고와 절세 쟁점을 법령과 예규로 풀어 쓴 칼럼을 모았습니다.",
        "desc": "종합소득세·근로소득·금융소득종합과세·사업소득 등 개인 소득세 실무를 정리한 세무법인 지율 손창용 세무사의 칼럼 모음.",
        "tags": ["소득세"], "include": [], "exclude": [],
    },
    {
        "slug": "vat",
        "title": "부가가치세 노트",
        "lead": "부가가치세 신고·매입세액공제·세금계산서·대손세액공제 등 부가세 실무 쟁점을 정리한 칼럼을 모았습니다.",
        "desc": "부가가치세 신고·매입세액공제·세금계산서·대손세액공제 등 부가세 실무를 정리한 세무법인 지율 손창용 세무사의 칼럼 모음.",
        "tags": ["부가가치세"], "include": [], "exclude": [],
    },
    {
        "slug": "tax-credit",
        "title": "세액공제·감면 노트",
        "lead": "통합고용세액공제·통합투자세액공제·연구인력개발비(R&D)·창업중소기업감면·중소기업특별세액감면 등 조세특례제한법상 세액공제·감면을 다룬 칼럼을 모았습니다.",
        "desc": "통합고용·통합투자·R&D·창업중소기업감면 등 조세특례제한법 세액공제·감면을 정리한 세무법인 지율 손창용 세무사의 칼럼 모음.",
        "tags": ["조세특례제한법"], "include": [], "exclude": [],
    },
    {
        "slug": "transfer-inheritance-gift",
        "title": "양도·상속·증여세 노트",
        "lead": "양도소득세 비과세·중과·취득시기와 상속·증여세 신고·절세, 가업승계·유류분·신탁 등 재산의 처분과 이전에 관한 쟁점을 모았습니다.",
        "desc": "양도소득세와 상속·증여세, 가업승계·유류분·신탁 등 재산의 처분·이전 쟁점을 정리한 세무법인 지율 손창용 세무사의 칼럼 모음.",
        "tags": ["양도소득세", "상속세", "증여세"], "include": [], "exclude": [],
    },
    {
        "slug": "acquisition-tax",
        "title": "취득세 노트",
        "lead": "부동산·주식 등 자산 취득에 따른 취득세와 관련 지방세 쟁점을 정리한 칼럼을 모았습니다.",
        "desc": "자산 취득에 따른 취득세와 관련 지방세 쟁점을 정리한 세무법인 지율 손창용 세무사의 칼럼 모음.",
        "tags": ["취득세"], "include": ["testamentary-trust-not-tax-saving"], "exclude": [],
    },
]
HUB_BY_SLUG = {h["slug"]: h for h in HUBS}

# 통합·정리로 사라진 옛 허브 slug → 새 허브. /<옛slug> 요청은 301로 새 주소로 이동.
HUB_REDIRECTS = {
    "capital-gains": "transfer-inheritance-gift",
    "inheritance-gift": "transfer-inheritance-gift",
}


def _post_in_hub(post, hub):
    slug = post.get("slug", "")
    if slug in hub.get("exclude", []):
        return False
    if slug in hub.get("include", []):
        return True
    return bool(set(hub.get("tags", [])) & set(post.get("tags") or []))


def _hub_posts(hub, posts):
    return [p for p in posts if _post_in_hub(p, hub)]


# ── 칼럼별 '세목 노트' 배정 (대표 노트 = breadcrumb·상단/하단 링크의 단일 소스) ──
# HUBS 가 '노트 구조'라면, 이 표는 '각 칼럼을 어느 노트에 넣을지'의 배정이다.
# 값은 허브 slug. 새 칼럼은 여기 한 줄만 추가하면 대표 노트가 확정된다.
# (여기 없는 칼럼은 아래 _PRIMARY_HUB_ORDER 자동규칙으로 임시 배정 → 확인 후 한 줄 추가)
POST_NOTE = {
    "gyeolhon-chulsan-jageum-1eok-woneul-jeungyeose": "transfer-inheritance-gift",
    "bumo-jutaek-musangeoju-jeungyeose": "transfer-inheritance-gift",      # 부동산 무상사용이익
    "sangsokse-singo-mueotbuteo-junbihaeya-halkkayo": "transfer-inheritance-gift",
    "bumoga-janyeoege-ssage-palmyeon-chwideukseneun": "transfer-inheritance-gift",  # 저가양도 증여간주
    "onerous-gift-acquisition-tax-2024du67238": "acquisition-tax",                  # 부담부증여 취득세
    "support-conditioned-gift-civil-vs-tax": "transfer-inheritance-gift",           # 부담부증여(증여 중심)
    "financial-income-comprehensive-tax-refund": "tax-credit",
    "two-workplaces-separate-accounting-127-10": "tax-credit",
    "worker-succession-headcount-2022du53921": "tax-credit",
    "company-car-purchase-method-2026": "corporate-tax",
    "jibun-eopi-beopin-gan-tujahago-suikman-nanwo": "corporate-tax",        # 익명조합 투자 법인세·원천징수
    "company-house-shareholder-2014du43301": "corporate-tax",                # 대주주 거주 사택과 업무무관부동산
    "company-house-ceo-expenses": "corporate-tax",                           # 대표이사 사택 비용 손금불산입
    # 2026-08-21 배정 (자동추정이 조특법 태그 때문에 세액공제·감면으로 잘못 잡히던 칼럼 포함)
    "jasansujeungiik-semujojeong-bangbeope-ttara": "corporate-tax",          # 자산수증이익 세무조정
    "beteunameseo-ttein-oegukingyeyakjase-1": "corporate-tax",               # 베트남 외국인계약자세
    "daepyoja-gajigeupgeum-wae-bangchihamyeon-an": "corporate-tax",          # 대표자 가지급금
    "baeuja-janyeoege-jigeuphan-geupyeo-biyongeuro": "corporate-tax",        # 가족 인건비 필요경비
    "saeopyong-sinyongkadeuro-gyeoljehamyeon": "vat",                        # 사업용 신용카드 매입세액
    "georaecheoga-segeumgyesanseoreul-balgeuphaji": "vat",                   # 세금계산서 미발급
    "2026-sejegaepyeonan-jungsimeuro-1sedae-1jutaek": "transfer-inheritance-gift",  # 1세대 1주택 비과세(1편)
    "2026-sejegaepyeonan-jungsimeuro-goga-1jutaek": "transfer-inheritance-gift",    # 고가 1주택 양도세(2편)
    "bumoga-ihonhaetdamyeon-jeungyeojaesangongje": "transfer-inheritance-gift",     # 증여재산공제
    "baeuja-jeungyeo-hu-iiksogak-daebeopwon-3gae": "income-tax",             # 이익소각 의제배당
    "seongsilsingohwakinbiyong-seaekgongje": "tax-credit",                   # 성실신고확인비용 세액공제
    "2026nyeon-tonghapgoyongseaekgongjeui": "tax-credit",                    # 통합고용세액공제
    "tonghapgoyongseaekgongje-sangsigeunroja": "tax-credit",                 # 통합고용 상시근로자 판정
    "testamentary-trust-not-tax-saving": "transfer-inheritance-gift",
    "presale-right-acquisition-date-2024du54560": "transfer-inheritance-gift",
    "temp-2house-3house-sell-one-2024du55426": "transfer-inheritance-gift",
    "bad-debt-vat-credit-2year": "vat",                                             # 대손세액공제
    "tax-credit-carryover-merger-conversion": "tax-credit",
    "e-filing-tax-credit-agent-2026": "tax-credit",
    "employment-credit-fulltime-worker-2026": "tax-credit",
    # 세목 노트 없음(미배정): ai-…(AI 활용법), inclusive-wage-…(원천세·노동법)
}

# 미배정(새) 칼럼용 자동 기본 배정 우선순위. 조특법(세액공제·감면)을 최우선으로 둔다.
_PRIMARY_HUB_ORDER = [
    "tax-credit", "corporate-tax", "income-tax", "vat",
    "transfer-inheritance-gift", "acquisition-tax",
]


def _primary_hub_for(post):
    """칼럼의 대표 세목 노트. POST_NOTE 배정이 우선, 없으면 태그 기반 자동 배정."""
    assigned = POST_NOTE.get(post.get("slug"))
    if assigned and assigned in HUB_BY_SLUG:
        return HUB_BY_SLUG[assigned]
    for hslug in _PRIMARY_HUB_ORDER:
        h = HUB_BY_SLUG.get(hslug)
        if h and _post_in_hub(post, h):
            return h
    for h in HUBS:   # 우선순위 목록에 없는 허브 폴백
        if _post_in_hub(post, h):
            return h
    return None


# 허브 칩·브레드크럼·홈 섹션 공용 스타일(styles.css 버전과 무관하게 인라인 주입).
HUB_INLINE_CSS = (
    "<style>"
    ".hub-chips{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 14px}"
    ".hub-chip{display:inline-block;padding:7px 14px;border-radius:999px;font-size:.92rem;font-weight:600;"
    "color:#1E3A5F;background:#EAF1FA;border:1px solid #D3E0F0;text-decoration:none;transition:background .15s,border-color .15s}"
    ".hub-chip:hover{background:#D8E6F7;border-color:#B9D0EC}"
    ".hub-chip.is-active{background:#1E3A5F;color:#fff;border-color:#1E3A5F}"
    ".hub-chip__n{opacity:.6;font-weight:700;margin-left:3px}"
    ".hub-chip.is-active .hub-chip__n{opacity:.9}"
    ".article__back-hub{margin-left:12px;padding-left:12px;border-left:1px solid #d3ddea;color:#2A5A9A;font-weight:600;text-decoration:none}"
    '.article__back-hub::before{content:"📂 ";font-weight:400}'
    ".article__back-hub:hover{text-decoration:underline}"
    ".hub-breadcrumb{font-size:.9rem;color:#5b6b7f;margin:0 0 12px}"
    ".post-figure{margin:20px 0;text-align:center}"
    ".post-figure img{max-width:100%;height:auto;border:1px solid #e3e8ef;border-radius:8px}"
    ".post-figure figcaption{margin-top:8px;font-size:.86rem;color:#6b7280;line-height:1.5}"
    ".hub-breadcrumb a{color:#2A5A9A;text-decoration:none}.hub-breadcrumb a:hover{text-decoration:underline}"
    ".hub-home{margin:2px 0 20px}"
    ".hub-home__title{font-size:1rem;font-weight:700;color:#1E3A5F;margin:0 0 10px}"
    # 모바일에서는 '세목별로 모아 보기' 칩 묶음을 숨긴다 — 작은 화면에서 네 줄을
    # 차지해 정작 칼럼 목록이 한참 아래로 밀렸다(2026-11-07). 숨기기만 하므로
    # HTML 에는 그대로 남아 크롤러는 6개 노트 링크를 계속 읽는다.
    "@media (max-width:767px){.hub-home{display:none}}"
    ".related{margin:34px 0 6px;padding-top:22px;border-top:1px solid #e5e7eb}"
    ".related__title{font-size:23px;font-weight:700;line-height:1.4;letter-spacing:-.01em;color:#1E3A5F;margin:0 0 14px}"
    "@media (max-width:767px){.related__title{font-size:20px}}"
    ".related__list{list-style:none;padding:0;margin:0;display:flex;flex-direction:column;gap:11px}"
    ".related__link{color:#1E3A5F;font-weight:600;text-decoration:none}"
    ".related__link:hover{text-decoration:underline}"
    ".related__tags{display:block;margin-top:3px;font-size:.85rem;color:#5b6b7f}"
    ".related__blog{margin-top:6px}"
    ".related__blog a{color:#2A5A9A;font-weight:600;text-decoration:none}"
    ".related__blog a:hover{text-decoration:underline}"
    "@media print{.related{display:none !important}}"
    ".post-list{list-style:none;padding:0;margin:0;display:flex;flex-direction:column}"
    ".post-row{border-top:1px solid #eef1f5}"
    ".post-row:last-child{border-bottom:1px solid #eef1f5}"
    ".post-row__link{display:block;padding:15px 4px;text-decoration:none}"
    ".post-row__title{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;font-size:18px;font-weight:700;line-height:1.45;color:#1E3A5F}"
    ".post-row__link:hover .post-row__title{color:#2A5A9A}"
    ".post-row__emoji{margin-right:7px}"
    ".post-row__meta{display:flex;flex-wrap:wrap;align-items:center;gap:4px 12px;margin-top:7px;font-size:.86rem}"
    ".post-row__tags{color:#2A5A9A;font-weight:600}"
    ".post-row__date{color:#5b6b7f}"
    "@media (max-width:767px){.post-row__title{font-size:16px}.post-row__link{padding:14px 2px}}"
    # 인기 칼럼 기준 전환(최근 한 달 / 전체). 고른 쪽은 위 탭(.col-tab.is-on)과 같은 남색으로 채워
    # 한눈에 구분되게 한다 — 테두리만 바꾸면 두 버튼이 똑같아 보인다.
    ".hot-switch{display:flex;gap:6px;margin:0 0 10px}"
    ".hot-switch__btn{padding:6px 14px;border-radius:999px;border:1px solid #D3E0F0;"
    "background:#EAF1FA;color:#1E3A5F;font-size:.84rem;font-weight:700;cursor:pointer;line-height:1.5}"
    ".hot-switch__btn:hover{background:#D8E6F7}"
    ".hot-switch__btn.is-on,.hot-switch__btn.is-on:hover{background:#1E3A5F;border-color:#1E3A5F;color:#fff}"
    "@media (max-width:767px){.hot-switch__btn{padding:6px 12px;font-size:.8rem}}"
    "</style>"
)


def _page_label(path, title_map):
    """방문 통계 경로 → 사람이 읽는 한글 라벨."""
    if path in _STATIC_PAGE_LABELS:
        return _STATIC_PAGE_LABELS[path]
    m = re.match(r"^/column/([A-Za-z0-9\-_]+)$", path)
    if m:
        return title_map.get(m.group(1), path)
    hp = path.strip("/")
    if hp in HUB_BY_SLUG:
        return "세목별 · " + HUB_BY_SLUG[hp]["title"]
    return path


_public_stats_cache = {"at": 0.0, "data": None}
_PUBLIC_STATS_TTL = 600  # 10분


def build_public_stats():
    """홈 화면에 노출하는 공개용 요약.

    관리자 대시보드와 달리 **사람 기준 누적 조회수·방문자 수만** 내보낸다.
    크롤러 수·체류시간·인기 페이지·유입 경로 등은 공개하지 않는다.
    집계가 무거우므로 10분 캐시."""
    now = time.time()
    c = _public_stats_cache
    if c["data"] is not None and now - c["at"] < _PUBLIC_STATS_TTL:
        return c["data"]
    out = {"pv": 0, "visitors": 0, "since": ""}
    try:
        conn = get_conn()
        try:
            r = conn.execute(
                "SELECT COALESCE(SUM(CASE WHEN category='pv' THEN hits END),0) pv, "
                "       COALESCE(SUM(CASE WHEN category='visitor' THEN hits END),0) vs, "
                "       MIN(day) d FROM stat_counts WHERE category IN ('pv','visitor')"
            ).fetchone()
            out["pv"] = int(r["pv"] or 0)
            out["visitors"] = int(r["vs"] or 0)
            out["since"] = r["d"] or ""
        finally:
            conn.close()
    except Exception:  # noqa: BLE001
        pass
    c["at"], c["data"] = now, out
    return out


def build_stats(days=None):
    """관리자 대시보드용 집계 요약.
    days=None 이면 기록 시작일부터 전체 누적, 숫자면 최근 N일."""
    since = ((datetime.now(KST) - timedelta(days=days - 1)).strftime("%Y-%m-%d")
             if days else "0000-00-00")
    out = {
        "days": days, "since": since, "first_day": "",
        "pv": 0, "visitors": 0, "ai": 0, "search": 0, "bot": 0,
        "ai_by_bot": [], "search_by_bot": [], "ai_pages": [], "top_pages": [], "daily": [],
        "dwell_avg": 0, "dwell_samples": 0, "dwell_pages": [],
        "events": [], "event_detail": [],
        "ref_types": [], "ref_sites": [], "keywords": [],
        "feedback": [], "fb_up": 0, "fb_down": 0,
    }
    try:
        conn = get_conn()
    except Exception:  # noqa: BLE001
        return out
    try:
        def q(sql, args=()):
            return conn.execute(sql, args).fetchall()

        first = q("SELECT MIN(day) d FROM stat_counts WHERE day>=?", (since,))[0]["d"]
        out["first_day"] = first or ""
        out["pv"] = (q("SELECT COALESCE(SUM(hits),0) s FROM stat_counts WHERE category='pv' AND day>=?", (since,))[0]["s"])
        out["visitors"] = (q("SELECT COALESCE(SUM(hits),0) s FROM stat_counts WHERE category='visitor' AND day>=?", (since,))[0]["s"])
        out["ai"] = (q("SELECT COALESCE(SUM(hits),0) s FROM stat_counts WHERE category='ai' AND name='__total__' AND day>=?", (since,))[0]["s"])
        out["search"] = (q("SELECT COALESCE(SUM(hits),0) s FROM stat_counts WHERE category='search' AND name='__total__' AND day>=?", (since,))[0]["s"])
        out["bot"] = (q("SELECT COALESCE(SUM(hits),0) s FROM stat_counts WHERE category='bot' AND day>=?", (since,))[0]["s"])
        out["ai_by_bot"] = [(r["name"], r["s"]) for r in q(
            "SELECT name, SUM(hits) s FROM stat_counts WHERE category='ai' AND name!='__total__' AND day>=? GROUP BY name ORDER BY s DESC", (since,))]
        out["search_by_bot"] = [(r["name"], r["s"]) for r in q(
            "SELECT name, SUM(hits) s FROM stat_counts WHERE category='search' AND name!='__total__' AND day>=? GROUP BY name ORDER BY s DESC", (since,))]
        title_map = {p.get("slug"): p.get("title") for p in load_posts().get("posts", [])}
        # 인기 페이지 — 경로를 정규화(홈 '/'+'/index.html' 합산)한 뒤 상위 15개를 고른다.
        # SQL LIMIT 를 먼저 걸면 합치기 전 순위로 잘리므로 전부 받아 와서 합친다.
        page_hits = {}
        for r in q("SELECT name, SUM(hits) s FROM stat_counts WHERE category='page' AND day>=? GROUP BY name", (since,)):
            cp = canon_page_path(r["name"])
            page_hits[cp] = page_hits.get(cp, 0) + int(r["s"])
        out["top_pages"] = [(_page_label(p, title_map), n) for p, n in
                            sorted(page_hits.items(), key=lambda kv: kv[1], reverse=True)[:15]]
        # AI 봇별로 읽은 페이지: 봇 총조회수 내림차순 → 봇 안에서는 조회수 내림차순
        ai_pages = {}
        for r in q("SELECT name, SUM(hits) s FROM stat_counts WHERE category='aipage' AND day>=? "
                   "GROUP BY name", (since,)):
            bot_name, sep, apath = r["name"].partition("|")
            if not sep or not apath:
                continue
            per = ai_pages.setdefault(bot_name, {})
            cp = canon_page_path(apath)
            per[cp] = per.get(cp, 0) + int(r["s"])
        out["ai_pages"] = sorted(
            ((b, sum(per.values()),
              [(_page_label(p, title_map), p, n)
               for p, n in sorted(per.items(), key=lambda kv: kv[1], reverse=True)[:20]])
             for b, per in ai_pages.items()),
            key=lambda t: t[1], reverse=True)

        # 평균 체류시간(사람 방문) — dwell: 'sum|경로' / 'cnt|경로'
        dwell_sum, dwell_cnt = {}, {}
        for r in q("SELECT name, SUM(hits) s FROM stat_counts WHERE category='dwell' AND day>=? GROUP BY name", (since,)):
            kind, sep, dpath = r["name"].partition("|")
            if not sep:
                continue
            key = dpath if dpath == "__all__" else canon_page_path(dpath)
            tgt = dwell_sum if kind == "sum" else dwell_cnt
            tgt[key] = tgt.get(key, 0) + int(r["s"])
        tot_s, tot_c = dwell_sum.get("__all__", 0), dwell_cnt.get("__all__", 0)
        out["dwell_avg"] = int(round(tot_s / tot_c)) if tot_c else 0
        out["dwell_samples"] = tot_c
        rows = []
        for dpath, c in dwell_cnt.items():
            if dpath == "__all__" or c < 3:      # 표본 3건 미만은 평균이 의미 없어 제외
                continue
            rows.append((_page_label(dpath, title_map), dpath, int(round(dwell_sum.get(dpath, 0) / c)), c))
        out["dwell_pages"] = sorted(rows, key=lambda r: r[3], reverse=True)[:15]

        # 이용 행태(event) — 'consult|tel' 처럼 이름|라벨 로 들어 있다.
        EV_LABEL = {"consult": "상담 신청", "calc": "계산기 사용", "check": "자가진단",
                    "download": "자료 내려받기"}
        EV_SUB = {"tel": "전화 버튼", "form": "상담 신청서", "contact": "상담 페이지",
                  "v": "부가가치세", "s": "종합소득세", "g": "증여세", "i": "상속세",
                  "r": "퇴직금", "x": "임원 퇴직금", "p": "월급 실수령액", "l": "결손금 소급공제",
                  "jongbuse": "종합부동산세", "start": "세무사가 필요한가"}
        # 연말정산 자가진단 항목은 items.json 의 이름을 그대로 쓴다(slug 가 그대로 보이지 않게).
        for _it in load_yearend_items():
            if _it.get("slug"):
                EV_SUB.setdefault(_it["slug"], _it.get("nav") or _it.get("title") or _it["slug"])
        ev_tot, ev_sub = {}, []
        for r in q("SELECT name, SUM(hits) s FROM stat_counts WHERE category='event' AND day>=? GROUP BY name ORDER BY s DESC", (since,)):
            nm, sep, lb = r["name"].partition("|")
            if not sep:
                ev_tot[nm] = int(r["s"])
            else:
                ev_sub.append((EV_LABEL.get(nm, nm), EV_SUB.get(lb, lb), int(r["s"])))
        out["events"] = [(EV_LABEL.get(k, k), v) for k, v in
                         sorted(ev_tot.items(), key=lambda kv: kv[1], reverse=True)]
        out["event_detail"] = sorted(ev_sub, key=lambda t: t[2], reverse=True)[:20]

        # 방문자 의견 — 'up|키' / 'down|키' / 'why|이유|키'
        fb = {}
        for r in q("SELECT name, SUM(hits) s FROM stat_counts WHERE category='fb' AND day>=? GROUP BY name", (since,)):
            parts = r["name"].split("|", 2)
            if parts[0] in ("up", "down", "unup", "undown") and len(parts) >= 2:
                key = "|".join(parts[1:])
                kind = parts[0]
                sign = -1 if kind.startswith("un") else 1
                fb.setdefault(key, {"up": 0, "down": 0, "why": {}})[kind.replace("un", "", 1) if sign < 0 else kind] += sign * int(r["s"])
            elif parts[0] == "why" and len(parts) == 3:
                w = fb.setdefault(parts[2], {"up": 0, "down": 0, "why": {}})["why"]
                w[parts[1]] = w.get(parts[1], 0) + int(r["s"])
        rows = []
        for key, v in fb.items():
            v["up"], v["down"] = max(v["up"], 0), max(v["down"], 0)
            tot = v["up"] + v["down"]
            if not tot:
                continue
            why = ", ".join("%s %d" % (FB_REASONS.get(k, k), n) for k, n in
                            sorted(v["why"].items(), key=lambda kv: kv[1], reverse=True))
            rows.append((fb_label(key, title_map), key, v["up"], v["down"],
                         int(round(v["up"] * 100 / tot)), why))
        out["feedback"] = sorted(rows, key=lambda t: (t[2] + t[3], t[2]), reverse=True)
        out["fb_up"] = sum(t[2] for t in rows)
        out["fb_down"] = sum(t[3] for t in rows)

        out["ref_types"] = [(r["name"], r["s"]) for r in q(
            "SELECT name, SUM(hits) s FROM stat_counts WHERE category='reftype' AND day>=? GROUP BY name ORDER BY s DESC", (since,))]
        out["ref_sites"] = [(r["name"], r["s"]) for r in q(
            "SELECT name, SUM(hits) s FROM stat_counts WHERE category='refsite' AND day>=? GROUP BY name ORDER BY s DESC LIMIT 15", (since,))]
        out["keywords"] = [(r["name"], r["s"]) for r in q(
            "SELECT name, SUM(hits) s FROM stat_counts WHERE category='kw' AND day>=? GROUP BY name ORDER BY s DESC LIMIT 20", (since,))]
        daily = {}
        for r in q("SELECT day, category, name, hits FROM stat_counts WHERE day>=?", (since,)):
            d = daily.setdefault(r["day"], {"pv": 0, "visitor": 0, "ai": 0, "search": 0})
            if r["category"] == "pv":
                d["pv"] += r["hits"]
            elif r["category"] == "visitor":
                d["visitor"] += r["hits"]
            elif r["category"] == "ai" and r["name"] == "__total__":
                d["ai"] += r["hits"]
            elif r["category"] == "search" and r["name"] == "__total__":
                d["search"] += r["hits"]
        out["daily"] = sorted(([day] + [v["pv"], v["visitor"], v["ai"], v["search"]] for day, v in daily.items()), reverse=True)[:14]
    finally:
        conn.close()
    return out


def _period_links(cur):
    """통계 기간 전환 링크(전체 / 최근 30일 / 최근 7일)."""
    out = []
    for label, days in (("전체", None), ("30일", 30), ("7일", 7)):
        href = "/admin/stats" + ("?days=%d" % days if days else "")
        if cur == days:
            out.append('<b style="color:var(--navy)">' + label + "</b>")
        else:
            out.append('<a href="%s" style="color:var(--blue)">%s</a>' % (href, label))
    return " / ".join(out)


def _fmt_dwell(sec):
    """초 → '1분 23초' / '45초'."""
    sec = int(sec or 0)
    if sec <= 0:
        return "-"
    m, sc = divmod(sec, 60)
    return ("%d분 %d초" % (m, sc)) if m else ("%d초" % sc)


def render_stats_html(s):
    """관리자 통계 대시보드(자체 완결 HTML)."""
    def rows_html(pairs, empty="데이터 없음"):
        if not pairs:
            return '<tr><td colspan="2" class="empty">' + empty + "</td></tr>"
        return "".join(
            "<tr><td>" + _esc_html(n) + '</td><td class="num">' + format(int(h), ",d") + "</td></tr>"
            for n, h in pairs
        )

    def dwell_rows_html(rows):
        if not rows:
            return ('<tr><td colspan="3" class="empty">아직 기록이 없습니다'
                    '(수집 시작 이후 방문분부터 쌓입니다).</td></tr>')
        return "".join(
            "<tr><td>" + _esc_html(label) + "<span class=path>" + _esc_html(dpath) + "</span></td>"
            + '<td class=num>' + _fmt_dwell(avg) + "</td>"
            + '<td class=num>' + format(int(cnt), ",d") + "</td></tr>"
            for label, dpath, avg, cnt in rows
        )

    def ai_pages_html(groups):
        if not groups:
            return ('<tr><td colspan="2" class="empty">아직 기록이 없습니다. '
                    'AI 크롤러가 방문하면 이 표에 쌓입니다.</td></tr>')
        out = []
        for bot_name, total, rows in groups:
            out.append('<tr class=grp><td>' + _esc_html(bot_name)
                       + '</td><td class=num>' + format(int(total), ",d") + "</td></tr>")
            for label, apath, hits in rows:
                out.append("<tr><td>" + _esc_html(label)
                           + "<span class=path>" + _esc_html(apath) + "</span></td>"
                           + '<td class=num>' + format(int(hits), ",d") + "</td></tr>")
        return "".join(out)

    daily_rows = "".join(
        "<tr><td>" + _esc_html(r[0]) + "</td>"
        + '<td class="num">' + format(int(r[1]), ",d") + "</td>"
        + '<td class="num">' + format(int(r[2]), ",d") + "</td>"
        + '<td class="num">' + format(int(r[3]), ",d") + "</td>"
        + '<td class="num">' + format(int(r[4]), ",d") + "</td></tr>"
        for r in s["daily"]
    ) or '<tr><td colspan="5" class="empty">데이터 없음</td></tr>'

    fb_rows = "".join(
        "<tr><td>" + _esc_html(label) + "<span class=path>" + _esc_html(key) + "</span></td>"
        + '<td class="num">' + format(int(up), ",d") + "</td>"
        + '<td class="num">' + format(int(down), ",d") + "</td>"
        + '<td class="num">' + str(int(pct)) + "%</td>"
        + "<td>" + _esc_html(why or "-") + "</td></tr>"
        for label, key, up, down, pct, why in s.get("feedback", [])
    ) or '<tr><td colspan="5" class="empty">아직 남겨진 의견이 없습니다.</td></tr>'

    return (
        "<!doctype html><html lang=ko><head><meta charset=utf-8>"
        "<meta name=viewport content='width=device-width, initial-scale=1'>"
        "<meta name=robots content='noindex, nofollow'>"
        "<title>방문 통계 · 세무법인 지율</title><style>"
        ":root{--navy:#1E3A5F;--blue:#3B82F6;--line:#E2E8F0;--sub:#5B6B7F}"
        "*{box-sizing:border-box}body{margin:0;font-family:Pretendard,system-ui,sans-serif;background:#F7F9FC;color:#1F2937;padding:20px}"
        ".wrap{max-width:960px;margin:0 auto}h1{font-size:20px;margin:0 0 4px}.meta{color:var(--sub);font-size:13px;margin-bottom:18px}"
        ".cards{display:grid;grid-template-columns:repeat(5,1fr);gap:12px;margin-bottom:22px}"
        "@media(max-width:900px){.cards{grid-template-columns:repeat(3,1fr)}}"
        "@media(max-width:640px){.cards{grid-template-columns:repeat(2,1fr)}}"
        ".card{background:#fff;border:1px solid var(--line);border-radius:12px;padding:14px}"
        ".card .k{color:var(--sub);font-size:13px}.card .v{font-size:26px;font-weight:800;color:var(--navy);margin-top:4px}"
        ".card.ai .v{color:var(--blue)}"
        "section{background:#fff;border:1px solid var(--line);border-radius:12px;padding:14px 16px;margin-bottom:16px}"
        "h2{font-size:15px;margin:0 0 10px;color:var(--navy)}"
        "table{width:100%;border-collapse:collapse;font-size:14px}th,td{text-align:left;padding:7px 8px;border-bottom:1px solid var(--line)}"
        "th{color:var(--sub);font-weight:600;font-size:12px}td.num,th.num{text-align:right;font-variant-numeric:tabular-nums}"
        "tr.grp td{background:#F1F6FC;font-weight:700;color:var(--navy)}"
        ".path{display:block;font-size:11px;color:var(--sub);font-weight:400;margin-top:2px;word-break:break-all}"
        ".empty{color:var(--sub);text-align:center;padding:14px}.note{color:var(--sub);font-size:12px;line-height:1.7}"
        "a.logout{font-size:13px;color:var(--sub);text-decoration:none;border:1px solid var(--line);padding:6px 12px;border-radius:8px}"
        "a.logout:hover{background:#fff}"
        "</style></head><body><div class=wrap>"
        "<div style='display:flex;justify-content:space-between;align-items:baseline;gap:12px;flex-wrap:wrap'>"
        "<h1>방문 통계 <span style='font-weight:500;color:var(--sub);font-size:14px'>· 세무법인 지율</span></h1>"
        "<a class=logout href='/admin/logout'>로그아웃</a></div>"
        "<p class=meta>" + (("최근 " + str(s["days"]) + "일") if s["days"] else "전체 누적")
        + " (" + _esc_html(s["first_day"] or "-") + " ~ 오늘) · 서버 기준 집계"
        + " &nbsp;·&nbsp; 기간: " + _period_links(s["days"]) + "</p>"
        "<div class=cards>"
        "<div class=card><div class=k>페이지뷰(사람)</div><div class=v>" + format(int(s["pv"]), ",d") + "</div></div>"
        "<div class=card><div class=k>순 방문자(추정)</div><div class=v>" + format(int(s["visitors"]), ",d") + "</div></div>"
        "<div class='card ai'><div class=k>AI 크롤러 조회</div><div class=v>" + format(int(s["ai"]), ",d") + "</div></div>"
        "<div class=card><div class=k>검색 크롤러 조회</div><div class=v>" + format(int(s["search"]), ",d") + "</div></div>"
        "<div class=card><div class=k>평균 체류시간(사람)</div><div class=v>" + _fmt_dwell(s["dwell_avg"])
        + "</div><div style='color:var(--sub);font-size:12px;margin-top:2px'>표본 "
        + format(int(s["dwell_samples"]), ",d") + "건</div></div>"
        "</div>"
        "<section><h2>AI 크롤러별 조회 (GPTBot·ClaudeBot·PerplexityBot 등)</h2>"
        "<table><thead><tr><th>봇</th><th class=num>조회수</th></tr></thead><tbody>" + rows_html(s["ai_by_bot"], "아직 AI 크롤러 방문 없음") + "</tbody></table></section>"
        "<section><h2>AI별로 읽은 페이지 (어떤 AI가 어떤 칼럼을 읽었나)</h2>"
        "<table><thead><tr><th>봇 / 페이지</th><th class=num>조회수</th></tr></thead><tbody>"
        + ai_pages_html(s["ai_pages"]) + "</tbody></table>"
        "<p class=note style='margin-top:10px'>※ 회색 줄이 봇 이름·합계, 그 아래가 해당 봇이 읽은 페이지입니다(봇별 상위 20개). "
        "이 항목은 <b>2026-08-20부터</b> 수집을 시작했으므로 그 이전 AI 방문은 위의 봇별 합계에만 잡힙니다.</p></section>"
        "<section><h2>검색 크롤러별 조회 (Googlebot·Naver Yeti·Bingbot 등)</h2>"
        "<table><thead><tr><th>봇</th><th class=num>조회수</th></tr></thead><tbody>" + rows_html(s["search_by_bot"]) + "</tbody></table></section>"
        "<section><h2>페이지별 평균 체류시간 (사람 방문)</h2>"
        "<table><thead><tr><th>페이지</th><th class=num>평균 체류</th><th class=num>표본</th></tr></thead><tbody>"
        + dwell_rows_html(s["dwell_pages"]) + "</tbody></table>"
        "<p class=note style='margin-top:10px'>※ 브라우저가 페이지를 떠날 때 보내는 값으로, 탭이 가려진 시간은 빼고 계산합니다. 1건당 최대 30분까지만 반영하며, 표본 3건 이상인 페이지만 표시합니다.</p></section>"
        "<section><h2>이용 행태 (사람 방문)</h2>"
        "<table><thead><tr><th>행동</th><th class=num>횟수</th></tr></thead><tbody>"
        + rows_html(s["events"], "아직 집계된 행동이 없습니다") + "</tbody></table>"
        + ("<h3 style='margin:16px 0 8px;font-size:1rem'>자세히</h3>"
           "<table><thead><tr><th>행동</th><th>대상</th><th class=num>횟수</th></tr></thead><tbody>"
           + "".join("<tr><td>" + _esc_html(a) + "</td><td>" + _esc_html(b)
                     + "</td><td class=num>" + format(c, ",") + "</td></tr>"
                     for a, b, c in s["event_detail"]) + "</tbody></table>"
           if s["event_detail"] else "")
        + "<p class=note style='margin-top:10px'>※ 상담 신청·전화 버튼 클릭, 계산기에서 결과를 받은 횟수, "
          "자가진단을 끝낸 횟수, 자료를 내려받은 횟수입니다. <b>이름·횟수만</b> 쌓이며 입력한 금액이나 "
          "답변, 방문자를 식별할 수 있는 값은 저장하지 않습니다. 같은 화면에서 같은 행동은 한 번만 셉니다. "
          "자료 내려받기는 실제 전송된 것만 서버가 직접 셉니다.</p></section>"
        "<section><h2>방문자 의견 (👍 도움됐어요 · 👎 아쉬워요)</h2>"
        "<table><thead><tr><th>페이지</th><th class=num>👍</th><th class=num>👎</th><th class=num>만족</th><th>아쉬운 이유</th></tr></thead><tbody>"
        + fb_rows + "</tbody></table>"
        "<p class=note style='margin-top:10px'>※ 모든 메뉴 끝의 의견 상자에서 받은 값입니다(2026-12-13부터). 창업가이드·계산기는 탭별로 따로 셉니다. "
        "같은 사람(IP)이 같은 페이지에 하루 한 번만 남길 수 있고, 누가 눌렀는지는 저장하지 않습니다. "
        "숫자는 방문자에게도 버튼 옆에 공개됩니다.</p></section>"
        "<section><h2>인기 페이지 (사람 방문)</h2>"
        "<table><thead><tr><th>페이지</th><th class=num>페이지뷰</th></tr></thead><tbody>" + rows_html(s["top_pages"]) + "</tbody></table></section>"
        "<section><h2>유입 경로 (사람 방문)</h2>"
        "<table><thead><tr><th>구분</th><th class=num>방문</th></tr></thead><tbody>" + rows_html(s["ref_types"]) + "</tbody></table></section>"
        "<section><h2>유입 매체별 (검색엔진·SNS)</h2>"
        "<table><thead><tr><th>매체</th><th class=num>방문</th></tr></thead><tbody>" + rows_html(s["ref_sites"]) + "</tbody></table></section>"
        "<section><h2>검색어 (유입 키워드)</h2>"
        "<table><thead><tr><th>검색어</th><th class=num>유입</th></tr></thead><tbody>" + rows_html(s["keywords"], "집계된 검색어 없음") + "</tbody></table>"
        "<p class=note style='margin-top:10px'>※ 구글·네이버는 개인정보 보호로 검색어를 사이트에 넘기지 않아, 여기엔 일부(빙·다음 등)만 잡힙니다. <b>전체 검색어</b>는 구글 서치콘솔(실적→검색어)·네이버 서치어드바이저(리포트→검색어)에서 확인하세요.</p></section>"
        "<section><h2>일자별 추이 (최근 14일)</h2>"
        "<table><thead><tr><th>날짜</th><th class=num>페이지뷰</th><th class=num>순방문</th><th class=num>AI</th><th class=num>검색</th></tr></thead><tbody>" + daily_rows + "</tbody></table></section>"
        "<p class=note>· 페이지뷰/순방문은 사람(브라우저) 방문 기준, AI·검색은 크롤러 User-Agent 기준입니다.<br>"
        "· AI 크롤러 조회는 서버에서만 집계됩니다(구글 애널리틱스 등 JS 분석은 크롤러를 못 잡음).<br>"
        "· 순 방문자는 당일 IP 해시로 추정하며, IP 원문은 저장하지 않습니다. 재배포 후 당일 순방문은 일시적으로 과다 집계될 수 있습니다.<br>"
        "· 데이터는 스냅샷(data/stats.json)으로 재배포에도 보존됩니다.</p>"
        "</div></body></html>"
    )

# 자료실: 세무 서식 등 다운로드 파일 폴더 (git 저장소에 포함 → 영구 보존)
FILES_DIR = os.path.join(BASE_DIR, "files")


def _human_size(num):
    num = float(num)
    for unit in ("B", "KB", "MB", "GB"):
        if num < 1024.0 or unit == "GB":
            return "%d B" % int(num) if unit == "B" else "%.1f %s" % (num, unit)
        num /= 1024.0
    return "%.1f GB" % num


# 자료실 구분. 파일명에 '보도자료'가 들어가면 자동으로 보도자료로 보고,
# 예외만 FILE_CATEGORY 에 적는다(POST_NOTE 와 같은 방식).
FILE_CATEGORIES = [("form", "계약서 및 서식"), ("press", "보도자료")]
FILE_CATEGORY_LABEL = dict(FILE_CATEGORIES)
FILE_CATEGORY = {}


def _file_category(name):
    hit = FILE_CATEGORY.get(name)
    if hit in FILE_CATEGORY_LABEL:
        return hit
    return "press" if "보도자료" in name else "form"


def list_files():
    """files/ 폴더의 다운로드 파일 목록(가나다/이름순). 숨김(.)·시스템(_) 파일 및 README 제외."""
    out = []
    try:
        names = os.listdir(FILES_DIR)
    except OSError:
        return out
    for name in names:
        if name.startswith(".") or name.startswith("_") or name.upper().startswith("README"):
            continue
        path = os.path.join(FILES_DIR, name)
        if not os.path.isfile(path):
            continue
        try:
            st = os.stat(path)
        except OSError:
            continue
        base, ext = os.path.splitext(name)
        out.append({
            "name": name,
            "title": base,
            "ext": ext.lstrip(".").lower(),
            "size": st.st_size,
            "size_text": _human_size(st.st_size),
            "modified": datetime.fromtimestamp(st.st_mtime, KST).isoformat(timespec="seconds"),
        })
    out.sort(key=lambda f: f["name"].lower())
    # 카드뉴스 세트가 원문으로 지목한 파일에는 그 세트로 가는 링크를 붙인다.
    # 매핑의 유일한 출처는 data/cardnews.json 의 files[] 이므로 따로 관리할 목록이 없다.
    by_file = {}
    for cset in load_cardnews():
        for ref in cset.get("files") or []:
            if ref.get("name"):
                by_file[ref["name"]] = {"slug": cset.get("slug"), "title": cset.get("title")}
    for f in out:
        hit = by_file.get(f["name"])
        if hit:
            f["cardnews"] = hit
        f["category"] = _file_category(f["name"])
        f["category_label"] = FILE_CATEGORY_LABEL[f["category"]]
    return out


MEDIA_JSON = os.path.join(BASE_DIR, "data", "media.json")
CARDNEWS_JSON = os.path.join(BASE_DIR, "data", "cardnews.json")


def _youtube_id(url):
    """유튜브 URL에서 11자리 영상 ID 추출(watch/youtu.be/embed/shorts)."""
    m = re.search(r"(?:v=|youtu\.be/|embed/|shorts/|/live/)([A-Za-z0-9_-]{11})", url or "")
    return m.group(1) if m else ""


def load_media():
    """data/media.json → 언론·강의 영상 목록(유튜브 썸네일 자동 생성). 없으면 빈 목록."""
    try:
        with open(MEDIA_JSON, encoding="utf-8") as fp:
            data = json.load(fp)
    except (OSError, ValueError):
        return []
    out = []
    for m in (data.get("media") or []):
        if not m.get("url") or not m.get("title"):
            continue
        vid = _youtube_id(m.get("url", ""))
        item = dict(m)
        item["youtube_id"] = vid
        # 지정 thumb(비유튜브: KBS 등 og:image) 우선, 없으면 유튜브 ID로 자동 생성
        item["thumb"] = m.get("thumb") or (("https://img.youtube.com/vi/" + vid + "/hqdefault.jpg") if vid else "")
        out.append(item)
    out.sort(key=lambda x: x.get("date") or "", reverse=True)   # 최신순(날짜 없는 항목은 뒤로)
    return out


def load_cardnews():
    """data/cardnews.json → 카드뉴스 세트 목록(최신순). 없으면 빈 목록.
    각 세트: slug, title, subtitle, summary, date, tags, dir, cards[{file, alt}], columns[]."""
    try:
        with open(CARDNEWS_JSON, encoding="utf-8") as fp:
            data = json.load(fp)
    except (OSError, ValueError):
        return []
    sets = data if isinstance(data, list) else (data.get("cardnews") or [])
    out = []
    for c in sets:
        if not c.get("title") or not c.get("cards"):
            continue
        out.append(c)
    out.sort(key=lambda x: x.get("date") or "", reverse=True)
    return out


def load_posts():
    """data/posts.json 을 mtime 기준으로 캐싱해 로드. 없으면 빈 목록."""
    try:
        mtime = os.path.getmtime(POSTS_PATH)
    except OSError:
        return {"posts": []}
    if _posts_cache["mtime"] != mtime:
        try:
            with open(POSTS_PATH, encoding="utf-8") as fp:
                _posts_cache["data"] = json.load(fp)
            _posts_cache["mtime"] = mtime
        except (OSError, ValueError):
            return {"posts": []}
    return _posts_cache["data"]

_receipt_lock = threading.Lock()

# very simple in-memory throttle: max N submissions per IP per window
_rate_lock = threading.Lock()
_rate_log = {}
RATE_LIMIT = 5
RATE_WINDOW_SEC = 600

# 세무칼럼 조회수 중복 집계 방지: 같은 IP+slug는 이 시간(초) 안에서 1회만 카운트
_view_lock = threading.Lock()
_view_seen = {}
VIEW_DEDUP_SEC = 3600


# ---------------------------------------------------------------- database
def get_conn():
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def _seed_views_from_snapshot(conn):
    """재배포로 DB가 초기화돼도 저장소의 data/views.json 값으로 조회수를 복원.
    기존 값보다 큰 경우에만 반영해, 살아있는(더 최신) 카운트를 낮추지 않는다."""
    try:
        with open(VIEWS_JSON_PATH, encoding="utf-8") as fp:
            snap = json.load(fp)
    except (OSError, ValueError):
        return
    if not isinstance(snap, dict):
        return
    now = datetime.now(KST).isoformat(timespec="seconds")
    for slug, views in snap.items():
        try:
            v = int(views)
        except (TypeError, ValueError):
            continue
        if v <= 0:
            continue
        conn.execute(
            "INSERT INTO post_views (slug, views, updated_at) VALUES (?, ?, ?) "
            "ON CONFLICT(slug) DO UPDATE SET "
            "views = MAX(post_views.views, excluded.views), updated_at = excluded.updated_at",
            (slug, v, now),
        )
    conn.commit()


def init_db():
    os.makedirs(LEADS_DIR, exist_ok=True)
    with open(SCHEMA_PATH, "r", encoding="utf-8") as fp:
        schema = fp.read()
    conn = get_conn()
    try:
        conn.executescript(schema)
        conn.commit()
        _seed_views_from_snapshot(conn)
        _seed_stats_from_snapshot(conn)
    finally:
        conn.close()


def next_receipt_no(conn, now_kst):
    """YY-MMDD-### : ### is a per-day sequence, zero padded to 3 digits."""
    prefix = now_kst.strftime("%y-%m%d")
    row = conn.execute(
        "SELECT receipt_no FROM leads WHERE receipt_no LIKE ? ORDER BY receipt_no DESC LIMIT 1",
        (prefix + "-%",),
    ).fetchone()
    seq = 1
    if row:
        try:
            seq = int(str(row["receipt_no"]).rsplit("-", 1)[1]) + 1
        except (ValueError, IndexError):
            seq = 1
    return "%s-%03d" % (prefix, seq)


def insert_lead(fields):
    """Insert one lead, returning its receipt number. Retries on receipt collision."""
    now_kst = datetime.now(KST)
    created_at = now_kst.isoformat(timespec="seconds")

    with _receipt_lock:
        conn = get_conn()
        try:
            for _ in range(20):
                receipt_no = next_receipt_no(conn, now_kst)
                try:
                    conn.execute(
                        """
                        INSERT INTO leads
                            (created_at, receipt_no, name, company, phone, email,
                             inquiry_type, message, privacy_agreed, agreed_at,
                             status, assignee, memo, source)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            created_at,
                            receipt_no,
                            fields["name"],
                            fields["company"],
                            fields["phone"],
                            fields["email"],
                            fields["inquiry_type"],
                            fields["message"],
                            1 if fields["privacy_agreed"] else 0,
                            fields["agreed_at"],
                            DEFAULT_STATUS,          # status
                            None,                    # assignee
                            None,                    # memo
                            fields["source"],
                        ),
                    )
                    conn.commit()
                    return receipt_no
                except sqlite3.IntegrityError:
                    conn.rollback()
                    continue
            raise RuntimeError("receipt number allocation failed")
        finally:
            conn.close()


# ---------------------------------------------------------------- validation
def _clean(value, limit):
    if value is None:
        return ""
    if not isinstance(value, str):
        value = str(value)
    value = value.replace("\x00", "").strip()
    return value[:limit]


def validate_payload(payload):
    """Server side validation. Returns (fields, errors)."""
    errors = {}

    name = _clean(payload.get("name"), 80)
    company = _clean(payload.get("company"), 120)
    phone_raw = _clean(payload.get("phone"), 20)
    email = _clean(payload.get("email"), 190)
    inquiry_type = _clean(payload.get("inquiry_type"), 60)
    message = _clean(payload.get("message"), 1000)
    agreed = payload.get("privacy_agreed")
    agreed_at = _clean(payload.get("agreed_at"), 40)
    source = _clean(payload.get("source"), 60) or "website-landing"

    digits = re.sub(r"\D", "", phone_raw)

    if len(name) < 2:
        errors["name"] = "name_too_short"
    if not (9 <= len(digits) <= 11):
        errors["phone"] = "phone_invalid"
    if not EMAIL_RE.match(email):
        errors["email"] = "email_invalid"
    if inquiry_type not in ALLOWED_INQUIRY_TYPES:
        errors["inquiry_type"] = "inquiry_type_invalid"
    if not (10 <= len(message) <= 1000):
        errors["message"] = "message_length_invalid"
    if agreed is not True and str(agreed).lower() not in ("true", "1", "on", "yes"):
        errors["privacy_agreed"] = "privacy_not_agreed"

    if not agreed_at:
        agreed_at = datetime.now(KST).isoformat(timespec="seconds")

    fields = {
        "name": name,
        "company": company or None,
        "phone": phone_raw,
        "email": email,
        "inquiry_type": inquiry_type,
        "message": message,
        "privacy_agreed": True,
        "agreed_at": agreed_at,
        "source": source,
    }
    return fields, errors


def rate_limited(ip):
    now = time.time()
    with _rate_lock:
        hits = [t for t in _rate_log.get(ip, []) if now - t < RATE_WINDOW_SEC]
        if len(hits) >= RATE_LIMIT:
            _rate_log[ip] = hits
            return True
        hits.append(now)
        _rate_log[ip] = hits
        # opportunistic cleanup
        if len(_rate_log) > 2000:
            for key in list(_rate_log.keys()):
                if all(now - t >= RATE_WINDOW_SEC for t in _rate_log[key]):
                    _rate_log.pop(key, None)
    return False


# ---------------------------------------------------------------- 조회수
def _slug_exists(slug):
    """posts.json 에 존재하는 slug 인지 검증(임의 slug 로 테이블 오염 방지)."""
    for p in load_posts().get("posts", []):
        if p.get("slug") == slug:
            return True
    return False


def get_views_map():
    """{slug: views} 전체 맵. DB 오류 시 빈 dict."""
    try:
        conn = get_conn()
        try:
            return {r["slug"]: r["views"] for r in conn.execute("SELECT slug, views FROM post_views")}
        finally:
            conn.close()
    except Exception:
        return {}


def get_page_views_map(days=None):
    """{slug: 사람 조회수}. stat_counts 의 category='page'(사람 방문만) 를 쓴다.

    days 를 주면 그 일수만큼만, 없으면 집계 시작(2026-08-07)부터 전부 더한다.
    **인기 칼럼의 두 기준은 반드시 이 한 함수에서 뽑는다** — 글 화면의 자체 카운터
    (post_views)는 배포 때 초기화·스냅샷 복원을 거쳐 수치가 들쭉날쭉해서, 섞어 쓰면
    '최근 한 달'이 '전체'보다 큰 칼럼이 생긴다(실제로 52편 중 16편이 그랬다).
    DB 오류 시 빈 dict → 호출부가 알아서 물러선다.
    """
    try:
        conn = get_conn()
        try:
            if days:
                since = (datetime.now(KST) - timedelta(days=days)).strftime("%Y-%m-%d")
                rows = conn.execute(
                    "SELECT name, SUM(hits) AS s FROM stat_counts "
                    "WHERE category='page' AND day>=? AND name LIKE '/column/%' GROUP BY name",
                    (since,),
                )
            else:
                rows = conn.execute(
                    "SELECT name, SUM(hits) AS s FROM stat_counts "
                    "WHERE category='page' AND name LIKE '/column/%' GROUP BY name"
                )
            out = {}
            for r in rows:
                slug = (r["name"] or "")[len("/column/"):].strip("/")
                if slug and "/" not in slug:
                    out[slug] = int(r["s"] or 0)
            return out
        finally:
            conn.close()
    except Exception:
        return {}


def get_post_views(slug):
    """slug 하나의 조회수. 없거나 오류면 0."""
    try:
        conn = get_conn()
        try:
            row = conn.execute("SELECT views FROM post_views WHERE slug = ?", (slug,)).fetchone()
            return int(row["views"]) if row else 0
        finally:
            conn.close()
    except Exception:
        return 0


def bump_post_views(slug):
    """조회수 +1 후 새 값을 반환. 실패 시 현재값(또는 0)."""
    now = datetime.now(KST).isoformat(timespec="seconds")
    try:
        conn = get_conn()
        try:
            conn.execute(
                "INSERT INTO post_views (slug, views, updated_at) VALUES (?, 1, ?) "
                "ON CONFLICT(slug) DO UPDATE SET views = views + 1, updated_at = excluded.updated_at",
                (slug, now),
            )
            conn.commit()
            row = conn.execute("SELECT views FROM post_views WHERE slug = ?", (slug,)).fetchone()
            return int(row["views"]) if row else 0
        finally:
            conn.close()
    except Exception:
        return get_post_views(slug)


def view_recently_counted(ip, slug):
    """최근 창 안에서 이미 집계했으면 True(이번엔 카운트 생략). 오래된 항목은 정리."""
    key = (ip or "unknown") + "|" + slug
    now = time.time()
    with _view_lock:
        last = _view_seen.get(key, 0)
        if now - last < VIEW_DEDUP_SEC:
            return True
        _view_seen[key] = now
        if len(_view_seen) > 5000:
            for k in [k for k, t in list(_view_seen.items()) if now - t >= VIEW_DEDUP_SEC]:
                _view_seen.pop(k, None)
    return False


# ------------------------------------------------ SSR (크롤러 대비 서버 렌더링)
# 홈(index.html)의 칼럼 목록과 본문(post.html)은 원래 자바스크립트로 그려져,
# JS를 실행하지 않는 크롤러(특히 네이버 Yeti)는 빈 페이지로 인식한다.
# 아래 함수들은 posts.json 내용을 HTML에 미리 심어 크롤러도 읽게 한다.
# (브라우저에서는 blog.js가 같은 내용을 다시 그려 검색·필터 기능이 그대로 동작한다.)
INDEX_PATH = os.path.join(BASE_DIR, "index.html")
POST_TEMPLATE_PATH = os.path.join(BASE_DIR, "post.html")
RESOURCES_PATH = os.path.join(BASE_DIR, "resources.html")
SITE_ORIGIN = CANONICAL_URL


def _read_text(path):
    with open(path, encoding="utf-8") as fp:
        return fp.read()


def _esc_html(s):
    return (
        str("" if s is None else s)
        .replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
        .replace('"', "&quot;").replace("'", "&#39;")
    )


def _fmt_date(iso):
    m = re.match(r"(\d{4})-(\d{2})-(\d{2})", str(iso or ""))
    return (m.group(1) + "." + m.group(2) + "." + m.group(3) + ".") if m else _esc_html(iso)


# 세목(첫 태그) → 제목 앞 이모지. blog.js 의 TAG_EMOJI 와 동일하게 유지할 것.
POST_TAG_EMOJI = {
    "법인세": "🏢", "소득세": "💰", "부가가치세": "🧾", "조세특례제한법": "🎯",
    "양도소득세": "🏠", "상속세": "👪", "증여세": "🎁", "취득세": "🏗️",
    "원천세": "💵", "연말정산": "🧮", "노동법": "👷", "지방세": "🏛️",
    "국세기본법": "⚖️", "4대보험": "🛡️",
}


def _post_emoji(post):
    for t in (post.get("tags") or []):
        if t in POST_TAG_EMOJI:
            return POST_TAG_EMOJI[t]
    return "📄"


def _render_post_cards(posts, views=None, ranked=False, show_views=False):
    """홈·허브 칼럼 목록(리스트형): 이모지+제목(2~3줄) · 세목 · 작성일자.
    칼럼 링크는 **매개변수 없는 대표 주소**(/column/<slug>)만 쓴다 — 예전에는 ?from=<노트> 를
    실어 '어느 노트에서 왔는지'를 표시했으나, 같은 칼럼에 주소가 여러 개 생겨(?from=all,
    ?from=tax-credit …) 검색엔진에 중복 주소로 수집됐다. 지금은 칼럼 쪽에서 referrer 로
    판단한다(assets/blog.js). 2026-12-12 변경.
    ranked: 이모지 대신 1,2,3… 순위 뱃지(인기 칼럼). show_views: 조회수도 표기.
    ※ 마크업은 assets/blog.js 의 card() 와 똑같이 유지할 것 — blog.js 가 이 HTML을 덮어쓴다."""
    out = []
    views = views or {}
    for i, p in enumerate(posts, 1):
        href = "/column/" + quote(p.get("slug", ""), safe="")
        tagtxt = " · ".join(p.get("tags") or [])
        head = ('<span class="post-row__rank" aria-hidden="true">%d</span>' % i) if ranked else (
            '<span class="post-row__emoji" aria-hidden="true">' + _post_emoji(p) + "</span>")
        vtxt = ""
        if show_views:
            n = int(p.get("views") or views.get(p.get("slug"), 0) or 0)
            vtxt = '<span class="post-row__views">조회 %s</span>' % format(n, ",")
        out.append(
            '<li class="post-row"><a class="post-row__link" href="' + href + '">'
            + '<span class="post-row__title">' + head + _esc_html(p.get("title")) + "</span>"
            + '<span class="post-row__meta">'
            + (('<span class="post-row__tags">' + _esc_html(tagtxt) + "</span>") if tagtxt else "")
            + vtxt
            + '<time class="post-row__date" datetime="' + _esc_html(p.get("date")) + '">'
            + _fmt_date(p.get("date")) + "</time></span></a></li>"
        )
    return "".join(out)


def _render_hub_chips(active_slug=None, posts=None):
    """세목별 허브로 이동하는 칩 내비게이션(각 칩에 칼럼 수 표기).
    맨 앞 '전체 세무칼럼 노트' 칩은 홈 전체 목록(/)으로 연결한다."""
    if posts is None:
        posts = load_posts().get("posts", [])
    parts = ['<nav class="hub-chips" aria-label="세목별 대표 페이지">']
    # 전체 세무칼럼 노트(홈 전체 목록). 홈(active_slug=None)에서는 활성 표시.
    all_active = active_slug is None
    parts.append(
        '<a class="hub-chip%s" href="/"%s>전체 세무칼럼 노트 <span class="hub-chip__n">%d</span></a>' % (
            " is-active" if all_active else "",
            ' aria-current="page"' if all_active else "",
            len(posts),
        )
    )
    for h in HUBS:
        active = (h["slug"] == active_slug)
        parts.append(
            '<a class="hub-chip%s" href="/%s"%s>%s <span class="hub-chip__n">%d</span></a>' % (
                " is-active" if active else "",
                h["slug"],
                ' aria-current="page"' if active else "",
                _esc_html(h["title"]),
                len(_hub_posts(h, posts)),
            )
        )
    parts.append("</nav>")
    return "".join(parts)


# 홈 안에서 바뀌는 탭은 셋뿐이다. 카드뉴스는 정렬 기준이 아니라 콘텐츠 타입이라
# 별도 페이지(/cardnews.html)로 두고, ?tab=cardnews 로 들어오면 그리로 301 보낸다.
COLUMN_TABS = ("popular", "latest", "all")


def _apply_index_tab(html, tab):
    """?tab= 으로 들어온 탭을 HTML 단계에서 미리 열어 둔다.

    탭은 <a href> 라서 자바스크립트가 꺼져 있어도 링크가 동작해야 하는데,
    정적 HTML 은 '인기 칼럼'이 열린 상태로 고정돼 있다. 여기서 활성 표시와
    hidden 속성을 옮겨, JS 없이도(=크롤러에게도) 누른 탭이 열린 채로 보인다."""
    if tab == "popular" or tab not in COLUMN_TABS:
        return html
    # 1) 활성 표시를 인기 → 선택한 탭으로 옮긴다
    html = html.replace(
        '<a class="col-tab is-on" href="/" data-tab="popular" aria-current="page">',
        '<a class="col-tab" href="/" data-tab="popular">', 1)
    for old, new_ in (
        ('<a class="col-tab" href="/?tab=latest" data-tab="latest">',
         '<a class="col-tab is-on" href="/?tab=latest" data-tab="latest" aria-current="page">'),
        ('<a class="col-tab" href="/?tab=all" data-tab="all">',
         '<a class="col-tab is-on" href="/?tab=all" data-tab="all" aria-current="page">'),
    ):
        if ('data-tab="%s"' % tab) in old:
            html = html.replace(old, new_, 1)
    # 2) 패널의 hidden 을 옮긴다(인기는 숨기고, 선택한 탭은 연다)
    panes = {"popular": "paneHot", "latest": "paneNew", "all": "paneAll"}
    html = html.replace(
        '<div class="col-pane" id="paneHot" data-pane="popular">',
        '<div class="col-pane" id="paneHot" data-pane="popular" hidden>', 1)
    pid = panes[tab]
    html = html.replace(
        '<div class="col-pane" id="%s" data-pane="%s" hidden>' % (pid, tab),
        '<div class="col-pane" id="%s" data-pane="%s">' % (pid, tab), 1)
    return html


def _render_index_html(tab="popular"):
    """홈 HTML의 자리표시자를 실제 칼럼 목록으로 치환해 반환."""
    html = _read_text(INDEX_PATH)
    posts = load_posts().get("posts", [])
    if not posts:
        return _apply_index_tab(html, tab)
    views = get_views_map()
    # 1) 탭별 목록 — '인기 칼럼'(조회수 상위 5) → '최신 칼럼'(10) → '전체 칼럼' 순서로
    #    자리표시자가 나오므로 replace(…, 1) 을 세 번 불러 앞에서부터 차례로 채운다.
    #    숨은 패널도 HTML 에는 그대로 들어가 크롤러가 읽는다.
    #    ※ 정렬 규칙은 blog.js 의 renderHotNew() 와 똑같이 유지할 것.
    # 인기는 10편을 심고, 모바일에서는 CSS 가 6번째부터 숨겨 5편만 보인다
    # (blog.js 의 HOT_N 과 같은 값을 유지할 것)
    HOT_N, NEW_N = 10, 10
    # 인기 칼럼 두 기준 — 같은 자(stat_counts 사람 조회수)로 재야 '한 달 ≤ 전체'가 성립한다
    pv_all = get_page_views_map()
    pv_30 = get_page_views_map(30)
    for p in posts:
        p.setdefault("views", int(views.get(p.get("slug"), 0)))
        p["views_h"] = int(pv_all.get(p.get("slug"), 0))
        p["views30"] = int(pv_30.get(p.get("slug"), 0))
    recent = sorted(posts, key=lambda p: str(p.get("date") or ""), reverse=True)
    # 조회수 내림차순, 같으면 최신순 — 날짜로 먼저 정렬한 뒤 안정정렬로 조회수를 얹는다
    # 집계가 비어 있으면(기록 전) 예전처럼 글 화면 카운터로 물러선다
    hot_key = "views_h" if pv_all else "views"
    hot = sorted(recent, key=lambda p: int(p.get(hot_key) or 0), reverse=True)[:HOT_N]
    hot30 = sorted(recent, key=lambda p: int(p.get("views30") or 0), reverse=True)[:HOT_N] \
        if pv_30 else list(hot)
    recent = recent[:NEW_N]

    def _as(plist, key):
        """조회수 뱃지는 p['views'] 를 먼저 보므로, 목록마다 그 기준 수치로 갈아끼운 사본을 넘긴다
        (blog.js 의 fillHot() 과 같은 처리)."""
        if key == "views":
            return plist
        out = []
        for p in plist:
            q = dict(p)
            q["views"] = int(p.get(key) or 0)
            out.append(q)
        return out

    for block in (
        _render_post_cards(_as(hot30, "views30" if pv_30 else "views"),
                           ranked=True, show_views=True),
        _render_post_cards(_as(hot, hot_key), ranked=True, show_views=True),
        _render_post_cards(recent, views),
        _render_post_cards(posts, views),
    ):
        html = html.replace(
            '<li class="post-grid__loading">칼럼을 불러오는 중입니다…</li>', block, 1)
    # 2) 숨김 처리된 '아직 등록된 칼럼이 없습니다.' 문구 제거
    #    (hidden 속성만으로는 텍스트 크롤러가 본문으로 읽어감. 칼럼이 있으므로 비운다)
    html = html.replace(">아직 등록된 칼럼이 없습니다.</p>", "></p>", 1)
    # 3) 세목별 허브 칩 + 공용 스타일 삽입(칼럼 목록 위, 크롤러 내부링크 제공)
    home_hub = (
        '<div class="hub-home"><p class="hub-home__title">세목별로 모아 보기</p>'
        + _render_hub_chips(None, posts) + "</div>"
    )
    html = html.replace(
        '<ul class="post-list" id="blogList"',
        home_hub + '<ul class="post-list" id="blogList"',
        1,
    )
    html = html.replace("</head>", HUB_INLINE_CSS + "</head>", 1)
    return _apply_index_tab(html, tab)


def _render_file_items(files):
    out = []
    for f in files:
        ext = (f.get("ext") or "").upper() or "FILE"
        href = "/files/" + quote(f.get("name", ""), safe="")
        meta = " · ".join(x for x in [ext, f.get("size_text"), _fmt_date(f.get("modified"))] if x)
        out.append(
            '<li class="file-item">'
            + '<span class="file-item__ext" aria-hidden="true">' + _esc_html(ext) + "</span>"
            + '<div class="file-item__body">'
            + '<span class="file-item__title">' + _esc_html(f.get("title")) + "</span>"
            + '<span class="file-item__meta">' + _esc_html(meta) + "</span>"
            + "</div>"
            + '<a class="btn btn--primary btn--sm file-item__dl" href="' + href + '" download>다운로드</a>'
            + (('<a class="file-item__cn" href="/cardnews/' + quote(f["cardnews"]["slug"], safe="")
                + '">카드뉴스로 보기</a>') if f.get("cardnews") else "")
            + "</li>"
        )
    return "".join(out)


RESOURCE_LEADS = {
    "form": "계약 실무에 바로 쓰실 수 있는 서식입니다. 사용 전에 개별 검토가 필요합니다.",
    "press": "관계부처 보도자료 원문입니다. 카드뉴스로 정리한 자료는 함께 연결해 두었습니다.",
}


def _render_resources_html(cat="form"):
    """자료실 HTML을 구분(계약서 및 서식 / 보도자료)별 목록으로 채워 반환."""
    if cat not in RESOURCE_LEADS:
        cat = "form"
    html = _read_text(RESOURCES_PATH)
    if cat != "form":
        # 선택한 탭으로 표시를 옮긴다(기본은 마크업에 박혀 있는 계약서 및 서식)
        html = html.replace(
            '<a class="col-tab is-on" href="/resources.html" data-cat="form" aria-current="page">계약서 및 서식</a>',
            '<a class="col-tab" href="/resources.html" data-cat="form">계약서 및 서식</a>', 1)
        html = html.replace(
            '<a class="col-tab" href="/resources.html?cat=%s" data-cat="%s">' % (cat, cat),
            '<a class="col-tab is-on" href="/resources.html?cat=%s" data-cat="%s" aria-current="page">' % (cat, cat), 1)
        html = html.replace(
            '<p class="col-pane__lead" id="fileLead">' + RESOURCE_LEADS["form"] + "</p>",
            '<p class="col-pane__lead" id="fileLead">' + _esc_html(RESOURCE_LEADS[cat]) + "</p>", 1)
    files = [f for f in list_files() if f.get("category") == cat]
    if not files:
        return html
    html = html.replace(
        '<li class="file-list__state" id="fileLoading">자료를 불러오는 중입니다…</li>',
        _render_file_items(files),
        1,
    )
    html = html.replace(">등록된 자료가 없습니다.</p>", "></p>", 1)
    return html


def _file_lastmod(path):
    """파일 수정일(YYYY-MM-DD, KST). 없으면 None."""
    try:
        return datetime.fromtimestamp(os.path.getmtime(path), KST).strftime("%Y-%m-%d")
    except OSError:
        return None


HUB_TEMPLATE_PATH = os.path.join(BASE_DIR, "hub.html")


def _render_hub_html(hub_slug):
    """세목별 허브 페이지: 소개문 + 해당 칼럼 카드 목록 + 고유 SEO 메타·구조화데이터."""
    hub = HUB_BY_SLUG.get(hub_slug)
    if not hub:
        raise KeyError(hub_slug)
    html = _read_text(HUB_TEMPLATE_PATH)
    posts = load_posts().get("posts", [])
    members = _hub_posts(hub, posts)
    views = get_views_map()
    canonical = SITE_ORIGIN + "/" + hub_slug
    full_title = _esc_html(hub["title"]) + " | 세무 칼럼 · 세무법인 지율"
    desc = _esc_html(hub["desc"])
    cards = _render_post_cards(members, views)
    if not members:
        cards = '<li class="post-grid__empty" style="list-style:none;color:#5b6b7f">이 주제의 칼럼을 준비 중입니다.</li>'

    ld_collection = {
        "@context": "https://schema.org", "@type": "CollectionPage",
        "name": hub["title"], "description": hub["desc"], "url": canonical,
        "isPartOf": {"@type": "WebSite", "name": "세무법인 지율", "url": SITE_ORIGIN + "/"},
        "hasPart": [
            {"@type": "Article", "headline": p.get("title"),
             "url": SITE_ORIGIN + "/column/" + quote(p.get("slug", ""), safe="")}
            for p in members
        ],
    }
    ld_bc = {
        "@context": "https://schema.org", "@type": "BreadcrumbList",
        "itemListElement": [
            {"@type": "ListItem", "position": 1, "name": "세무칼럼", "item": SITE_ORIGIN + "/"},
            {"@type": "ListItem", "position": 2, "name": hub["title"], "item": canonical},
        ],
    }
    jsonld = (
        '<script type="application/ld+json">' + json.dumps(ld_collection, ensure_ascii=False) + "</script>"
        + '<script type="application/ld+json">' + json.dumps(ld_bc, ensure_ascii=False) + "</script>"
    )

    for token, value in (
        ("{{HUB_FULL_TITLE}}", full_title),
        ("{{HUB_DESC}}", desc),
        ("{{HUB_CANONICAL}}", _esc_html(canonical)),
        ("{{HUB_TITLE}}", _esc_html(hub["title"])),
        ("{{HUB_LEAD}}", _esc_html(hub["lead"])),
        ("{{HUB_COUNT}}", str(len(members))),
        ("{{HUB_CHIPS}}", _render_hub_chips(hub_slug, posts)),
        ("{{HUB_CARDS}}", cards),
        ("{{HUB_CSS}}", HUB_INLINE_CSS),
        ("{{HUB_JSONLD}}", jsonld),
    ):
        html = html.replace(token, value)
    return html


CARDNEWS_TEMPLATE_PATH = os.path.join(BASE_DIR, "cardnews.html")


def _render_cardnews_html(set_slug):
    """카드뉴스 세트별 공유 주소(/cardnews/<slug>).
    메신저·SNS 미리보기가 그 세트의 제목·표지로 나오도록 메타태그를 바꿔 끼우고,
    페이지가 열리면 해당 세트 뷰어가 바로 뜨도록 window.__CN_OPEN 을 심는다."""
    item = next((c for c in load_cardnews() if c.get("slug") == set_slug), None)
    if not item:
        raise KeyError(set_slug)
    html = _read_text(CARDNEWS_TEMPLATE_PATH)
    canonical = SITE_ORIGIN + "/cardnews/" + quote(set_slug, safe="")
    title = item.get("title", "카드뉴스")
    sub = item.get("subtitle") or ""
    desc = item.get("summary") or sub
    full_title = _esc_html(title) + " | 카드뉴스 · 세무법인 지율"
    # 메신저 미리보기는 잘려 보이므로 1200x630 전용 이미지를 쓴다(make_cardnews_og.py 생성).
    # 페이스북 모바일의 정사각형 자르기까지 견디는 '가운데 표지' 배치. 파일명을 바꾸면
    # 카카오톡·페이스북 캐시가 새로 읽어 간다(og-card.jpg → og-cover.jpg, 2026-11-09).
    og_img = SITE_ORIGIN + item.get("dir", "") + "/og-cover.jpg"
    n = len(item.get("cards") or [])

    for old, new_ in (
        ("<title>카드뉴스 | 세무법인 지율 - 손창용 세무사</title>",
         "<title>" + full_title + "</title>"),
        ('<meta name="description" content="세무법인 지율 손창용 세무사가 세법 개정과 실무 쟁점을 '
         '카드 한 장씩으로 정리한 카드뉴스 모음입니다." />',
         '<meta name="description" content="' + _esc_html(desc) + '" />'),
        ('<link rel="canonical" href="https://taxin4u.com/cardnews.html" />',
         '<link rel="canonical" href="' + _esc_html(canonical) + '" />'),
        ('<meta property="og:title" content="카드뉴스 | 세무법인 지율" />',
         '<meta property="og:title" content="' + _esc_html(title) + ' (카드 ' + str(n) + '장)" />'),
        ('<meta property="og:description" content="세법 개정과 실무 쟁점을 카드 한 장씩으로 정리한 카드뉴스 모음." />',
         '<meta property="og:description" content="' + _esc_html(desc) + '" />'),
        ('<meta property="og:url" content="https://taxin4u.com/cardnews.html" />',
         '<meta property="og:url" content="' + _esc_html(canonical) + '" />'),
        ('<meta property="og:image" content="https://taxin4u.com/assets/images/og.png?v=4" />',
         '<meta property="og:image" content="' + _esc_html(og_img) + '" />'),
        ('<meta name="twitter:title" content="카드뉴스 | 세무법인 지율" />',
         '<meta name="twitter:title" content="' + _esc_html(title) + '" />'),
        ('<meta name="twitter:description" content="세법 개정과 실무 쟁점을 카드 한 장씩으로 정리한 카드뉴스 모음." />',
         '<meta name="twitter:description" content="' + _esc_html(desc) + '" />'),
        ('<meta name="twitter:image" content="https://taxin4u.com/assets/images/og.png?v=4" />',
         '<meta name="twitter:image" content="' + _esc_html(og_img) + '" />'),
    ):
        html = html.replace(old, new_, 1)

    html = html.replace(
        "</head>",
        "<script>window.__CN_OPEN=" + json.dumps(set_slug, ensure_ascii=False) + ";</script></head>", 1)

    # /cardnews/<slug> 는 한 단계 아래 경로라, cardnews.html 의 상대경로(assets/…, index.html …)가
    # /cardnews/assets/… 로 잘못 풀려 CSS·JS 가 404 가 된다. 정적 자원·메뉴 링크만 루트 기준으로 바꾼다
    # (스크립트 안의 문자열은 건드리지 않는다 — 카드 이미지 경로가 깨진다).
    html = html.replace('="assets/', '="/assets/')
    for _page in ("index", "intro", "media", "cardnews", "resources", "faq", "contact"):
        html = html.replace('href="%s.html"' % _page, 'href="/%s.html"' % _page)
    return html


YEAREND_TEMPLATE_PATH = os.path.join(BASE_DIR, "yearend-check.html")
YEAREND_ITEMS_PATH = os.path.join(BASE_DIR, "data", "yearend-check", "items.json")


def load_yearend_items():
    """연말정산 자가진단 항목 목록(data/yearend-check/items.json). 없으면 빈 목록."""
    try:
        with open(YEAREND_ITEMS_PATH, encoding="utf-8") as fp:
            return json.load(fp)
    except (OSError, ValueError):
        return []


def _render_yearend_html(slug):
    """연말정산 자가진단 항목별 공유 주소(/yearend-check/<slug>).
    메신저·SNS 미리보기가 그 항목의 제목·설명으로 나오도록 메타태그를 바꾸고,
    페이지가 열리면 그 항목이 바로 보이도록 window.__YC_OPEN 을 심는다.
    yearend-check.html 은 자원·링크를 모두 절대경로로 써서 경로 보정이 필요 없다."""
    item = next((c for c in load_yearend_items() if c.get("slug") == slug), None)
    if not item:
        raise KeyError(slug)
    html = _read_text(YEAREND_TEMPLATE_PATH)
    canonical = SITE_ORIGIN + "/yearend-check/" + quote(slug, safe="")
    title = item.get("title", "연말정산 자가진단")
    desc = item.get("lead") or ""
    for pat, new_ in (
        (r"<title>[^<]*</title>", "<title>" + _esc_html(title) + " | 2026 연말정산 · 세무법인 지율</title>"),
        (r'<meta name="description" content="[^"]*" />', '<meta name="description" content="' + _esc_html(desc) + '" />'),
        (r'<link rel="canonical" href="[^"]*" />', '<link rel="canonical" href="' + _esc_html(canonical) + '" />'),
        (r'<meta property="og:title" content="[^"]*" />', '<meta property="og:title" content="' + _esc_html(title) + ' | 세무법인 지율" />'),
        (r'<meta property="og:description" content="[^"]*" />', '<meta property="og:description" content="' + _esc_html(desc) + '" />'),
        (r'<meta property="og:url" content="[^"]*" />', '<meta property="og:url" content="' + _esc_html(canonical) + '" />'),
        (r'<meta name="twitter:title" content="[^"]*" />', '<meta name="twitter:title" content="' + _esc_html(title) + '" />'),
        (r'<meta name="twitter:description" content="[^"]*" />', '<meta name="twitter:description" content="' + _esc_html(desc) + '" />'),
    ):
        html = re.sub(pat, lambda _m, s=new_: s, html, count=1)
    # ---- 항목별 독립 콘텐츠 --------------------------------------------------
    # 예전에는 14개 항목 전체(본문 15,577자)를 그대로 실어 보내고 JS 로 하나만 보여 줬다.
    # 주소는 14개인데 내용은 같아, 검색엔진에는 같은 글이 14번 올라온 것으로 보였다.
    # 이제 그 항목의 pane 만 남긴다(나머지는 바로 위 yc-nav 링크로 간다).
    # 항목 블록은 서로를 참조하지 않는 독립 블록이라(각자 자기 <style>·<script> 를 가진다)
    # 떼어 내도 판정 로직은 그대로 돈다.
    html = _yearend_single_pane(html, slug)
    # 템플릿에 들어 있는 '연말정산 자가진단 전체'용 WebApplication 은 뺀다 —
    # 아래에서 이 항목용 WebApplication 을 따로 넣으므로 그냥 두면 한 페이지에 둘이 된다.
    html = re.sub(
        r'<script type="application/ld\+json">\s*\{[^<]*?"WebApplication"[^<]*?\}\s*</script>\s*',
        "", html, count=1)
    # 제목·머리말도 그 항목 것으로 바꾼다(H1 이 14개 주소에서 모두 같던 문제).
    html = html.replace(
        '<h1 class="sub-hero__title">연말정산 자가진단</h1>',
        '<h1 class="sub-hero__title">' + _esc_html(title) + "</h1>", 1)
    if desc:
        html = re.sub(
            r'<p class="sub-hero__lead">.*?</p>',
            lambda _m: '<p class="sub-hero__lead">' + _esc_html(desc) + "</p>",
            html, count=1, flags=re.S)
    ld = {
        "@context": "https://schema.org",
        "@type": "WebApplication",
        "name": title,
        "url": canonical,
        "description": desc,
        "applicationCategory": "FinanceApplication",
        "operatingSystem": "All",
        "inLanguage": "ko-KR",
        "isAccessibleForFree": True,
        "offers": {"@type": "Offer", "price": "0", "priceCurrency": "KRW"},
        "publisher": {"@id": SITE_ORIGIN + "/#org"},
        "isPartOf": {"@type": "WebApplication", "name": "연말정산 자가진단",
                     "url": SITE_ORIGIN + "/yearend-check.html"},
    }
    bc = [
        {"@type": "ListItem", "position": 1, "name": "연말정산 자가진단",
         "item": SITE_ORIGIN + "/yearend-check.html"},
        {"@type": "ListItem", "position": 2, "name": title, "item": canonical},
    ]
    head_add = ("<script>window.__YC_OPEN=" + json.dumps(slug, ensure_ascii=False) + ";</script>"
                + '<script type="application/ld+json">' + json.dumps(ld, ensure_ascii=False) + "</script>"
                + '<script type="application/ld+json">' + json.dumps(
                    {"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": bc},
                    ensure_ascii=False) + "</script>")
    return html.replace("</head>", head_add + "</head>", 1)


def _yearend_single_pane(html, slug):
    """yc-panes 구간에서 slug 하나의 pane 만 남긴다. 구간을 못 찾으면 원본 그대로."""
    a = html.find("<!-- YC:PANES -->")
    b = html.find("<!-- /YC:PANES -->")
    if a == -1 or b == -1 or b <= a:
        return html
    block = html[a:b]
    marker = '<div class="yc-pane" data-slug="'
    first = block.find(marker)
    if first == -1:
        return html
    head, rest = block[:first], block[first:]
    panes, i = [], 0
    while True:
        j = rest.find(marker, i + 1)
        panes.append(rest[i:(j if j != -1 else len(rest))])
        if j == -1:
            break
        i = j
    want = marker + slug + '"'
    keep = [p for p in panes if p.startswith(want)]
    if not keep:
        return html
    # 마지막 pane 뒤에 붙어 있던 닫는 태그(</div> 등)는 그대로 살려 둔다.
    tail = ""
    last = panes[-1]
    k = last.rfind("</div>")
    if k != -1 and keep[0] is not last:
        # 전체 panes 를 감싸던 </div> 는 마지막 조각 끝에 있다 — 남긴 pane 뒤로 옮긴다.
        tail = last[last.rfind("</section>") + len("</section>"):] if "</section>" in last else ""
    return html[:a] + head + keep[0] + tail + html[b:]


RSS_COUNT = 30


def _rfc822(date_str):
    """'YYYY-MM-DD' → RSS 가 요구하는 RFC-822 날짜. 못 읽으면 지금 시각."""
    try:
        d = datetime.strptime(str(date_str)[:10], "%Y-%m-%d").replace(tzinfo=KST)
    except Exception:
        d = datetime.now(KST)
    days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
              "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    return "%s, %02d %s %d 09:00:00 +0900" % (
        days[d.weekday()], d.day, months[d.month - 1], d.year)


def _render_rss_xml():
    """최신 칼럼 RSS 2.0 피드.

    네이버 서치어드바이저는 사이트맵과 별개로 RSS 를 받아 새 글을 빨리 수집한다.
    (구글은 사이트맵만으로 충분하지만 RSS 도 같이 읽는다.)
    posts.json 에서 매번 만들므로 새 칼럼이 올라오면 자동으로 들어간다."""
    o = SITE_ORIGIN
    posts = sorted(load_posts().get("posts", []),
                   key=lambda p: str(p.get("date") or ""), reverse=True)[:RSS_COUNT]
    now = _rfc822(posts[0].get("date") if posts else None)
    items = []
    for p in posts:
        link = o + "/column/" + quote(p.get("slug", ""), safe="")
        desc = (p.get("summary") or "").strip()
        cats = "".join("<category>" + _esc_html(t) + "</category>" for t in (p.get("tags") or []))
        items.append(
            "<item>"
            "<title>" + _esc_html(p.get("title") or "") + "</title>"
            "<link>" + _esc_html(link) + "</link>"
            "<guid isPermaLink=\"true\">" + _esc_html(link) + "</guid>"
            "<pubDate>" + _rfc822(p.get("date")) + "</pubDate>"
            "<dc:creator>손창용 세무사</dc:creator>"
            + cats +
            "<description>" + _esc_html(desc) + "</description>"
            "</item>")
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/">\n<channel>\n'
        "<title>세무법인 지율 세무칼럼</title>\n"
        "<link>" + o + "/</link>\n"
        "<description>세무학 박사 손창용 세무사가 법인세·상속증여·조세특례를 "
        "법령과 판례에 근거해 풀어 쓴 세무 칼럼입니다.</description>\n"
        "<language>ko</language>\n"
        "<lastBuildDate>" + now + "</lastBuildDate>\n"
        "<generator>jiyul-landing</generator>\n"
        '<atom:link href="' + o + '/rss.xml" rel="self" type="application/rss+xml" />\n'
        + "\n".join(items) +
        "\n</channel>\n</rss>\n")


def _render_sitemap_xml():
    """posts.json 기준으로 sitemap.xml 을 매번 생성(새 칼럼 자동 포함)."""
    o = SITE_ORIGIN
    posts = load_posts().get("posts", [])
    post_dates = [p.get("date") for p in posts if p.get("date")]
    home_mod = max(post_dates) if post_dates else _file_lastmod(INDEX_PATH)

    # 고정 페이지 (loc, changefreq, priority, lastmod)
    entries = [
        (o + "/", "weekly", "1.0", home_mod),
        (o + "/intro.html", "monthly", "0.9", _file_lastmod(os.path.join(BASE_DIR, "intro.html"))),
        (o + "/resources.html", "monthly", "0.7", _file_lastmod(RESOURCES_PATH)),
        (o + "/faq.html", "monthly", "0.7", _file_lastmod(os.path.join(BASE_DIR, "faq.html"))),
        (o + "/contact.html", "monthly", "0.8", _file_lastmod(os.path.join(BASE_DIR, "contact.html"))),
        (o + "/media.html", "monthly", "0.6", _file_lastmod(os.path.join(BASE_DIR, "media.html"))),
        (o + "/cardnews.html", "monthly", "0.6", _file_lastmod(os.path.join(BASE_DIR, "cardnews.html"))),
        (o + "/calculator.html", "monthly", "0.7", _file_lastmod(os.path.join(BASE_DIR, "calculator.html"))),
        (o + "/yearend-check.html", "monthly", "0.7", _file_lastmod(os.path.join(BASE_DIR, "yearend-check.html"))),
        (o + "/jongbuse.html", "monthly", "0.7", _file_lastmod(os.path.join(BASE_DIR, "jongbuse.html"))),
        (o + "/start.html", "monthly", "0.8", _file_lastmod(os.path.join(BASE_DIR, "start.html"))),
    ]
    # 세목별 허브(대표 페이지) — 홈 다음가는 우선순위
    for h in HUBS:
        entries.append((o + "/" + h["slug"], "weekly", "0.8", home_mod))
    # 연말정산 자가진단 항목별 주소
    _yc_mod = _file_lastmod(os.path.join(BASE_DIR, "yearend-check.html"))
    for it in load_yearend_items():
        entries.append((o + "/yearend-check/" + quote(it.get("slug", ""), safe=""), "monthly", "0.6", _yc_mod))
    # 카드뉴스 세트별 공유 주소
    for c in load_cardnews():
        entries.append((o + "/cardnews/" + quote(c.get("slug", ""), safe=""),
                        "monthly", "0.6", c.get("date") or home_mod))
    # 칼럼(동적)
    for p in posts:
        slug = p.get("slug", "")
        if not slug:
            continue
        entries.append(
            (o + "/column/" + quote(slug, safe=""), "yearly", "0.6", p.get("date"))
        )

    lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ]
    for loc, freq, pri, mod in entries:
        lines.append("  <url>")
        lines.append("    <loc>" + _esc_html(loc) + "</loc>")
        if mod:
            lines.append("    <lastmod>" + _esc_html(mod) + "</lastmod>")
        lines.append("    <changefreq>" + freq + "</changefreq>")
        lines.append("    <priority>" + pri + "</priority>")
        lines.append("  </url>")
    lines.append("</urlset>")
    return "\n".join(lines) + "\n"


def _related_posts(post, posts, n=2):
    """태그 공유가 많은 순으로 관련 칼럼 n편(동점·부족 시 최신순)."""
    cur = set(post.get("tags") or [])
    cur_slug = post.get("slug")
    others = [q for q in posts if q.get("slug") != cur_slug]
    others.sort(key=lambda q: (len(cur & set(q.get("tags") or [])), q.get("date", "")), reverse=True)
    return others[:n]


# 칼럼 태그 → 그 세목에서 바로 써 볼 수 있는 도구. 칼럼 하단에 최대 3개 보여 준다.
# (칼럼을 읽고 "그래서 내 경우엔 얼마인가"로 바로 넘어가게 하는 자리다.)
TOOL_LINKS = [
    ({"연말정산"}, "연말정산 자가진단", "/yearend-check.html",
     "배우자·부양가족·월세액 등 14개 항목을 예·아니오로 확인"),
    ({"증여세"}, "증여세 계산기", "/calculator.html#gift",
     "10년 합산·혼인출산공제·대납까지 반영"),
    ({"상속세"}, "상속세 계산기", "/calculator.html#inherit",
     "일괄공제·배우자공제·금융재산공제 반영"),
    ({"부가가치세"}, "부가가치세 계산기", "/calculator.html#vat",
     "간이과세와 일반과세 중 어느 쪽이 유리한지 비교"),
    ({"소득세"}, "종합소득세 계산기", "/calculator.html#income",
     "세액과 함께 장부의무·경비율까지 판정"),
    ({"원천세", "4대보험", "노동법"}, "월급 실수령액 계산기", "/calculator.html#pay",
     "4대보험과 근로소득 간이세액표로 계산"),
    ({"종합부동산세", "재산세"}, "종합부동산세 개정 시뮬레이터", "/jongbuse.html",
     "2026년 대비 2027·2028년 세액 비교"),
]
TOOL_FALLBACK = [
    ("세금계산기", "/calculator.html", "증여·상속·퇴직금·월급·부가세·종소세를 근거 조문과 함께"),
    ("창업 세무 가이드", "/start.html", "처음 사업을 시작하셨다면 첫해 일정부터"),
]


def _tools_for(p):
    """이 칼럼과 세목이 겹치는 도구 목록(최대 3개). 겹치는 게 없으면 대표 도구."""
    tags = set(p.get("tags") or [])
    title = str(p.get("title") or "")
    out = []
    for keys, name, href, note in TOOL_LINKS:
        if (tags & keys) or any(k in title for k in keys):
            out.append((name, href, note))
    if not out:
        out = list(TOOL_FALLBACK)
    return out[:3]


def _render_tools(p):
    """칼럼 하단 '직접 계산해 보기'. 자가진단·계산기로 가는 내부 링크."""
    lis = "".join(
        '<li class="related__item"><a class="related__link" href="' + _esc_html(href) + '">'
        + _esc_html(name) + "</a><span class=\"related__tags\">" + _esc_html(note) + "</span></li>"
        for name, href, note in _tools_for(p))
    return (
        '<section class="related" aria-label="직접 계산해 보기">'
        '<h2 class="related__title">🧮 직접 계산해 보기</h2>'
        '<ul class="related__list">' + lis + "</ul></section>"
    )


def _render_related(p, posts):
    """칼럼 하단 '함께 읽으면 좋은 칼럼': 관련 칼럼 2편(제목+세목태그) + 네이버 블로그 링크."""
    items = ""
    for r in _related_posts(p, posts, 2):
        rtags = " · ".join(r.get("tags") or [])
        items += (
            '<li class="related__item"><a class="related__link" href="/column/'
            + quote(r.get("slug", ""), safe="") + '">' + _esc_html(r.get("title")) + "</a>"
            + (('<span class="related__tags">' + _esc_html(rtags) + "</span>") if rtags else "")
            + "</li>"
        )
    naver = p.get("source") or "https://blog.naver.com/taxin4u"
    items += (
        '<li class="related__blog"><a href="' + _esc_html(naver)
        + '" target="_blank" rel="noopener noreferrer">네이버 블로그에서 더 많은 세무 칼럼 보기 →</a></li>'
    )
    return (
        '<section class="related" aria-label="함께 읽으면 좋은 칼럼">'
        '<h2 class="related__title">📚 함께 읽으면 좋은 칼럼</h2>'
        '<ul class="related__list">' + items + "</ul></section>"
    )


def _render_article(p, posts=None):
    tags = "".join(
        '<a class="post-card__tag" href="/">' + _esc_html(t) + "</a>"
        for t in (p.get("tags") or [])
    )
    date = p.get("date")
    # 컨텍스트 노트: 서버는 언제나 대표 노트(POST_NOTE)를 그린다.
    # 예전에는 ?from=<노트> 로 '온 곳'을 받았지만 중복 주소가 생겨 없앴다(2026-12-12).
    # 다른 노트에서 들어온 경우의 보정은 assets/blog.js 가 referrer 로 처리한다.
    ctx = _primary_hub_for(p)
    hub_top = (' <a class="article__back-hub" href="/' + ctx["slug"] + '">' + _esc_html(ctx["title"]) + "</a>") if ctx else ""
    more_btn = ('<a class="btn btn--outline btn--sm" href="/' + ctx["slug"] + '">'
                + _esc_html(ctx["title"]) + "에서 더 보기</a> ") if ctx else ""
    related = (_render_related(p, posts) if posts else "") + _render_tools(p)
    return (
        '<nav class="article__back"><a href="/">← 전체 세무칼럼 노트</a>' + hub_top + "</nav>"
        + '<header class="article__head">'
        + (('<div class="post-card__tags">' + tags + "</div>") if tags else "")
        + '<h1 class="article__title">' + _esc_html(p.get("title")) + "</h1>"
        + '<div class="article__meta"><time datetime="' + _esc_html(date) + '">' + _fmt_date(date) + "</time>"
        + '<span class="article__author">세무법인 지율 · 손창용 세무사</span></div>'
        + "</header>"
        + '<div class="article__body prose">' + (p.get("content_html") or "") + "</div>"
        + related
        + '<footer class="article__foot">'
        + '<a class="btn btn--outline btn--sm" href="/">← 전체 세무칼럼 노트로 바로 가기</a> '
        + more_btn
        + '<a class="btn btn--primary btn--sm" href="/contact.html"><span class="only-pc">강의요청 및 상담문의하기</span><span class="only-mo">상담 문의하기</span></a>'
        + "</footer>"
    )


def _post_image(post):
    """칼럼 대표 이미지: 본문에 그림이 있으면 그 첫 장, 없으면 사이트 공용 og 이미지.
    (59편 중 그림이 있는 칼럼은 4편뿐이라 나머지는 공용 이미지가 맞다.)"""
    m = re.search(r'<img[^>]+src="([^"]+)"', post.get("content_html") or "")
    if m:
        u = m.group(1)
        if u.startswith("http"):
            return u
        return SITE_ORIGIN + ("" if u.startswith("/") else "/") + u
    return SITE_ORIGIN + "/assets/images/og.png?v=4"


def _render_post_html(slug):
    """post.html 템플릿에 해당 칼럼의 제목·메타·본문·구조화데이터를 심어 반환."""
    html = _read_text(POST_TEMPLATE_PATH)
    all_posts = load_posts().get("posts", [])
    post = None
    for p in all_posts:
        if p.get("slug") == slug:
            post = p
            break
    if not post:
        return html  # 알 수 없는 slug: 템플릿 그대로(브라우저 JS가 안내 메시지 표시)

    title = post.get("title") or "세무 칼럼"
    summary = post.get("summary") or "세무법인 지율 손창용 세무사의 세무 칼럼."
    canonical = SITE_ORIGIN + "/column/" + quote(slug, safe="")
    desc = _esc_html(summary)
    full_title = _esc_html(title) + " | 세무 칼럼 · 세무법인 지율"

    replacements = [
        ("<title>세무 칼럼 | 세무법인 지율</title>", "<title>" + full_title + "</title>"),
        (
            '<meta name="description" content="세무법인 지율 손창용 세무사의 세무 칼럼." />',
            '<meta name="description" content="' + desc + '" />',
        ),
        (
            '<link rel="canonical" href="https://taxin4u.com/post.html" id="canonicalLink" />',
            '<link rel="canonical" href="' + canonical + '" id="canonicalLink" />',
        ),
        (
            '<meta property="og:title" content="세무 칼럼 | 세무법인 지율" id="ogTitle" />',
            '<meta property="og:title" content="' + _esc_html(title) + ' | 세무법인 지율" id="ogTitle" />',
        ),
        (
            '<meta property="og:description" content="세무법인 지율 손창용 세무사의 세무 칼럼." id="ogDesc" />',
            '<meta property="og:description" content="' + desc + '" id="ogDesc" />',
        ),
        (
            '<meta property="og:url" content="https://taxin4u.com/post.html" id="ogUrl" />',
            '<meta property="og:url" content="' + canonical + '" id="ogUrl" />',
        ),
    ]
    for old, new in replacements:
        html = html.replace(old, new, 1)

    ld = {
        "@context": "https://schema.org",
        "@type": "Article",
        "headline": title,
        "description": summary,
        # 글쓴이는 소개 페이지로 연결한다 — 검색엔진이 '누가 썼는지'를 사이트 안의
        # 실제 인물 페이지와 묶을 수 있게(E-E-A-T). @id 는 사이트 전체에서 같은 값.
        "author": {
            "@type": "Person",
            "@id": SITE_ORIGIN + "/intro.html#son",
            "name": "손창용",
            "jobTitle": "대표 세무사",
            "url": SITE_ORIGIN + "/intro.html",
        },
        "publisher": {
            "@type": "Organization",
            "@id": SITE_ORIGIN + "/#org",
            "name": "세무법인 지율",
            "url": SITE_ORIGIN + "/",
            "logo": {"@type": "ImageObject", "url": SITE_ORIGIN + "/assets/images/logo-brand.png"},
        },
        "mainEntityOfPage": canonical,
        "url": canonical,
        "image": _post_image(post),
        "inLanguage": "ko-KR",
    }
    if post.get("date"):
        ld["datePublished"] = post["date"]
        # 노션 동기화가 추가만 하고 수정 이력을 남기지 않으므로(= 발행 후 고쳐 쓰지 않는다)
        # 수정일은 발행일과 같게 둔다. 없는 날짜를 지어내지 않기 위해서다.
        ld["dateModified"] = post["date"]
    ld_tag = '<script type="application/ld+json">' + json.dumps(ld, ensure_ascii=False) + "</script>\n</head>"
    html = html.replace("</head>", ld_tag, 1)
    # 이동경로(홈 → 세목 노트 → 이 칼럼). 허브 페이지에는 이미 들어가 있고 칼럼에는 없었다.
    _bc_hub = _primary_hub_for(post)
    _bc = [{"@type": "ListItem", "position": 1, "name": "세무칼럼", "item": SITE_ORIGIN + "/"}]
    if _bc_hub:
        _bc.append({"@type": "ListItem", "position": 2, "name": _bc_hub["title"],
                    "item": SITE_ORIGIN + "/" + _bc_hub["slug"]})
    _bc.append({"@type": "ListItem", "position": len(_bc) + 1, "name": title, "item": canonical})
    html = html.replace("</head>", '<script type="application/ld+json">' + json.dumps(
        {"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": _bc},
        ensure_ascii=False) + "</script>\n</head>", 1)
    # 브레드크럼 스타일(허브 공용 CSS) 주입
    html = html.replace("</head>", HUB_INLINE_CSS + "</head>", 1)
    # 노트 slug→제목 맵 주입(클라이언트가 ?from=<노트>를 제목으로 표시)
    notes_js = "<script>window.__NOTES=" + json.dumps({h["slug"]: h["title"] for h in HUBS}, ensure_ascii=False) + ";</script>"
    html = html.replace("</head>", notes_js + "</head>", 1)

    marker = '<p class="article__loading" id="articleLoading">칼럼을 불러오는 중입니다…</p>'
    return html.replace(marker, _render_article(post, all_posts), 1)


# ---------------------------------------------------------------- handler
class Handler(SimpleHTTPRequestHandler):
    server_version = "JiyulLanding/1.0"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=BASE_DIR, **kwargs)

    # ---- helpers
    def _send_json(self, status, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _send_html(self, html, status=200):
        body = html.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _send_xml(self, xml, status=200):
        body = xml.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/xml; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _read_json(self):
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            return None, "bad_length"
        if length <= 0:
            return None, "empty_body"
        if length > MAX_BODY_BYTES:
            return None, "body_too_large"
        raw = self.rfile.read(length)
        try:
            # utf-8-sig: tolerate a leading BOM from some clients
            data = json.loads(raw.decode("utf-8-sig"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            return None, "invalid_json"
        if not isinstance(data, dict):
            return None, "invalid_json"
        return data, None

    def _is_admin(self, query):
        if not ADMIN_TOKEN:
            return False
        header_token = (self.headers.get("X-Admin-Token") or "").strip()
        query_token = (query.get("token", [""])[0] or "").strip()
        return header_token == ADMIN_TOKEN or query_token == ADMIN_TOKEN

    def _is_admin_session(self):
        """로그인 쿠키로 관리자 인증."""
        if not ADMIN_TOKEN:
            return False
        raw = self.headers.get("Cookie", "")
        if not raw:
            return False
        try:
            jar = http.cookies.SimpleCookie()
            jar.load(raw)
            m = jar.get(ADMIN_COOKIE)
            return bool(m) and m.value == _admin_cookie_value()
        except Exception:  # noqa: BLE001
            return False

    def _https(self):
        return (self.headers.get("X-Forwarded-Proto", "").lower() == "https")

    def _send_redirect(self, location, set_cookie=None):
        self.send_response(303)
        self.send_header("Location", location)
        if set_cookie:
            self.send_header("Set-Cookie", set_cookie)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _admin_cookie_header(self, logout=False):
        attrs = "; HttpOnly; SameSite=Lax; Path=/"
        if self._https():
            attrs += "; Secure"
        if logout:
            return ADMIN_COOKIE + "=; Max-Age=0" + attrs
        return ADMIN_COOKIE + "=" + _admin_cookie_value() + "; Max-Age=2592000" + attrs

    def _client_ip(self):
        # 프록시(Cloudflare/Cloudtype) 뒤에서는 원 IP가 헤더에 온다.
        for h in ("CF-Connecting-IP", "X-Forwarded-For", "X-Real-IP"):
            v = self.headers.get(h)
            if v:
                return v.split(",")[0].strip()
        return self.client_address[0] if self.client_address else "unknown"

    def _track_visit(self, parsed):
        """컨텐츠 페이지(/, *.html, /column/<slug>) GET만 방문 통계에 집계."""
        p = canon_page_path(parsed.path)
        is_page = (p == "/" or p.endswith(".html") or re.match(r"^/column/[A-Za-z0-9\-_]+$", p)
                   or p.strip("/") in HUB_BY_SLUG)
        if not is_page:
            return
        record_visit(p, self._client_ip(), self.headers.get("User-Agent", ""),
                     self.headers.get("Referer", ""))

    def _canonical_redirect(self):
        """www / .co.kr 등 비대표 호스트 → 대표 도메인으로 301. 처리 시 True."""
        host = (self.headers.get("Host") or "").split(":")[0].strip().lower()
        if host in REDIRECT_HOSTS:
            self.send_response(301)
            self.send_header("Location", CANONICAL_URL + self.path)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return True
        return False

    def end_headers(self):
        # light hardening for the static responses as well
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        # HTML 은 매번 서버에 확인하게 한다(no-cache = 바뀌었는지 묻고, 그대로면 304).
        # 지정이 없으면 브라우저가 Last-Modified 만 보고 옛 HTML 을 한동안 그냥 써서
        # ?v= 를 올린 새 JS 가 적용되지 않는다(2026-11-09 카드뉴스 링크복사 사례).
        buf = b"".join(getattr(self, "_headers_buffer", []) or []).lower()
        if b"content-type: text/html" in buf and b"cache-control:" not in buf:
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    # ---- routes
    def do_POST(self):
        if self._canonical_redirect():
            return
        parsed = urlparse(self.path)

        # ---- 관리자 로그인 (비밀번호 → 쿠키) ----
        if parsed.path == "/admin/login":
            if not ADMIN_TOKEN:
                self._send_redirect("/admin")
                return
            pw = ""
            try:
                length = int(self.headers.get("Content-Length") or 0)
                if 0 < length <= 4096:
                    body = self.rfile.read(length).decode("utf-8", "replace")
                    pw = (parse_qs(body).get("password", [""])[0] or "").strip()
            except Exception:  # noqa: BLE001
                pw = ""
            if pw and pw == ADMIN_TOKEN:
                self._send_redirect("/admin/stats", set_cookie=self._admin_cookie_header())
            else:
                self._send_redirect("/admin?e=1")
            return

        # ---- 방문자 의견(도움됐어요/아쉬워요) ----
        if parsed.path == "/api/feedback":
            data = {}
            try:
                length = int(self.headers.get("Content-Length") or 0)
                if 0 < length <= 512:
                    data = json.loads(self.rfile.read(length).decode("utf-8", "replace"))
            except Exception:  # noqa: BLE001
                data = {}
            if not isinstance(data, dict):
                data = {}
            ok, code = record_feedback(data.get("page"), str(data.get("vote") or ""),
                                       str(data.get("reason") or ""), self._client_ip(),
                                       self.headers.get("User-Agent", ""), str(data.get("prev") or ""))
            key = fb_page_key(data.get("page")) or ""
            base = key.split("?", 1)[0].split("#", 1)[0]
            cnt = fb_counts(base).get(key, {"up": 0, "down": 0}) if key else {"up": 0, "down": 0}
            self._send_json(200, {"ok": ok, "code": code, "counts": cnt})
            return

        # ---- 체류시간 수집(공개, 브라우저 sendBeacon) ----
        if parsed.path == "/api/event":
            try:
                length = int(self.headers.get("Content-Length") or 0)
                data = {}
                if 0 < length <= 512:
                    data = json.loads(self.rfile.read(length).decode("utf-8", "replace"))
                record_event(data.get("name"), data.get("label"),
                             self.headers.get("User-Agent", ""))
            except Exception:  # noqa: BLE001
                pass
            self._send_json(200, {"ok": True})
            return
        if parsed.path == "/api/dwell":
            try:
                length = int(self.headers.get("Content-Length") or 0)
                data = {}
                if 0 < length <= 512:
                    data = json.loads(self.rfile.read(length).decode("utf-8", "replace"))
                dpath = canon_page_path(str(data.get("path") or "")[:100])
                is_page = (dpath == "/" or dpath.endswith(".html")
                           or re.match(r"^/column/[A-Za-z0-9\-_]+$", dpath)
                           or dpath.strip("/") in HUB_BY_SLUG)
                if is_page:
                    record_dwell(dpath, self.headers.get("User-Agent", ""), data.get("sec"))
            except Exception:  # noqa: BLE001
                pass
            self._send_json(200, {"ok": True})
            return

        # ---- 세무칼럼 조회수 +1 (공개) ----
        m_view = re.match(r"^/api/posts/([A-Za-z0-9\-_]+)/view$", parsed.path)
        if m_view:
            slug = m_view.group(1)
            if not _slug_exists(slug):
                self._send_json(404, {"ok": False, "error": "post_not_found"})
                return
            if view_recently_counted(self._client_ip(), slug):
                # 최근에 이미 집계 — 현재값만 돌려주고 증가시키지 않음
                self._send_json(200, {"ok": True, "slug": slug, "views": get_post_views(slug), "counted": False})
                return
            self._send_json(200, {"ok": True, "slug": slug, "views": bump_post_views(slug), "counted": True})
            return

        if parsed.path != "/api/leads":
            self._send_json(404, {"ok": False, "error": "not_found"})
            return

        if rate_limited(self._client_ip()):
            self._send_json(429, {"ok": False, "error": "rate_limited"})
            return

        payload, err = self._read_json()
        if err:
            self._send_json(400, {"ok": False, "error": err})
            return

        fields, errors = validate_payload(payload)
        if errors:
            self._send_json(422, {"ok": False, "error": "validation_failed", "fields": errors})
            return

        try:
            receipt_no = insert_lead(fields)
        except Exception as exc:  # noqa: BLE001 - surface as a generic 500
            self.log_error("insert_lead failed: %s", exc)
            self._send_json(500, {"ok": False, "error": "storage_failed"})
            return

        self._send_json(201, {"ok": True, "receipt_no": receipt_no})

    def do_PATCH(self):
        parsed = urlparse(self.path)
        query = parse_qs(parsed.query)
        match = re.match(r"^/api/leads/(\d+)$", parsed.path)
        if not match:
            self._send_json(404, {"ok": False, "error": "not_found"})
            return
        if not self._is_admin(query):
            self._send_json(401, {"ok": False, "error": "unauthorized"})
            return

        payload, err = self._read_json()
        if err:
            self._send_json(400, {"ok": False, "error": err})
            return

        sets, values = [], []
        if "status" in payload:
            status = _clean(payload.get("status"), 20)
            if status not in ALLOWED_STATUS:
                self._send_json(422, {"ok": False, "error": "status_invalid"})
                return
            sets.append("status = ?")
            values.append(status)
        if "assignee" in payload:
            sets.append("assignee = ?")
            values.append(_clean(payload.get("assignee"), 80) or None)
        if "memo" in payload:
            sets.append("memo = ?")
            values.append(_clean(payload.get("memo"), 2000) or None)

        if not sets:
            self._send_json(422, {"ok": False, "error": "nothing_to_update"})
            return

        values.append(int(match.group(1)))
        conn = get_conn()
        try:
            cur = conn.execute("UPDATE leads SET " + ", ".join(sets) + " WHERE id = ?", values)
            conn.commit()
        finally:
            conn.close()

        if cur.rowcount == 0:
            self._send_json(404, {"ok": False, "error": "lead_not_found"})
            return
        self._send_json(200, {"ok": True})

    def do_GET(self):
        if self._canonical_redirect():
            return
        parsed = urlparse(self.path)
        query = parse_qs(parsed.query)

        # 방문 통계 집계(컨텐츠 페이지 GET). 서비스에 영향 없이 조용히 기록.
        self._track_visit(parsed)

        # ---- 관리자: 로그인 페이지 / 로그아웃 / 대시보드 ----
        if parsed.path in ("/admin", "/admin/", "/admin/login"):
            if not ADMIN_TOKEN:
                self._send_html(
                    "<!doctype html><meta charset=utf-8><body style='font-family:sans-serif;padding:24px;color:#1F2937'>"
                    "<h2>관리자 페이지 비활성</h2><p>서버에 <code>JIYUL_ADMIN_TOKEN</code> 환경변수를 설정하면 활성화됩니다.</p></body>"
                )
                return
            if self._is_admin_session() or self._is_admin(query):
                self._send_redirect("/admin/stats")
                return
            self._send_html(render_login_html(error=(query.get("e", [""])[0] == "1")))
            return

        if parsed.path == "/admin/logout":
            self._send_redirect("/admin", set_cookie=self._admin_cookie_header(logout=True))
            return

        # ---- 카드뉴스 세트별 공유 주소 (공개) ----
        m_cn = re.match(r"^/cardnews/([A-Za-z0-9\-_]+)$", parsed.path)
        if m_cn:
            try:
                self._send_html(_render_cardnews_html(m_cn.group(1)))
            except (KeyError, OSError):
                # 없는 세트 주소. 예전엔 목록(/cardnews.html)으로 303 보냈는데, 페이스북 앱은
                # 글 입력창에서 링크를 한 글자씩 지우는 동안 잘린 주소(/cardnews/dasedae-dag …)를
                # 새 링크로 다시 읽어, 목록 페이지 미리보기('카드뉴스 | 세무법인 지율')가 하나 더
                # 붙었다(2026-11-09 제보 — 링크가 두 번 복사된 것처럼 보임).
                # → 앞부분이 맞는 세트가 있으면 그 세트로 301(같은 카드 미리보기),
                #   없으면 404(미리보기를 만들지 않음). 사람에게는 목록을 그대로 보여 준다.
                part = m_cn.group(1)
                hit = next((c for c in load_cardnews()
                            if len(part) >= 4 and c.get("slug", "").startswith(part)), None)
                if hit:
                    self.send_response(301)
                    self.send_header("Location", "/cardnews/" + quote(hit["slug"], safe=""))
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                else:
                    try:
                        with open(os.path.join(BASE_DIR, "cardnews.html"), encoding="utf-8") as fp:
                            page = fp.read()
                        # 한 단계 아래 경로라 상대경로(assets/…, intro.html …)가 깨지므로 base 로 루트 기준
                        page = page.replace("<head>", '<head>\n<base href="/" />\n'
                                            '<meta name="robots" content="noindex" />', 1)
                    except OSError:
                        page = "<!doctype html><meta charset=utf-8><a href='/cardnews.html'>카드뉴스 목록</a>"
                    self._send_html(page, status=404)
            return

        # ---- 연말정산 자가진단 항목별 공유 주소 (공개) ----
        # 없는 항목은 카드뉴스와 같은 규칙: 앞부분(4자 이상)이 맞으면 301, 아니면 404(미리보기 안 만듦)
        m_yc = re.match(r"^/yearend-check/([A-Za-z0-9\-_]+)/?$", parsed.path)
        if m_yc:
            part = m_yc.group(1)
            try:
                self._send_html(_render_yearend_html(part))
            except (KeyError, OSError):
                hit = next((c for c in load_yearend_items()
                            if len(part) >= 4 and c.get("slug", "").startswith(part)), None)
                if hit:
                    self.send_response(301)
                    self.send_header("Location", "/yearend-check/" + quote(hit["slug"], safe=""))
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                else:
                    try:
                        page = _read_text(YEAREND_TEMPLATE_PATH).replace(
                            "<head>", '<head>\n<meta name="robots" content="noindex" />', 1)
                    except OSError:
                        page = "<!doctype html><meta charset=utf-8><a href='/yearend-check.html'>연말정산 자가진단</a>"
                    self._send_html(page, status=404)
            return

        if parsed.path == "/admin/stats":
            if not ADMIN_TOKEN:
                self._send_html(
                    "<!doctype html><meta charset=utf-8><body style='font-family:sans-serif;padding:24px;color:#1F2937'>"
                    "<h2>관리자 페이지 비활성</h2><p>서버에 <code>JIYUL_ADMIN_TOKEN</code> 환경변수를 설정하면 활성화됩니다.</p></body>"
                )
                return
            # 세션 쿠키 또는 ?token= (기존 방식 호환)
            if not (self._is_admin_session() or self._is_admin(query)):
                self._send_redirect("/admin")
                return
            try:
                days = int((query.get("days", [""])[0] or "0").strip())
            except ValueError:
                days = 0
            self._send_html(render_stats_html(build_stats(days if days > 0 else None)))
            return

        # ---- 방문자 의견 공개 숫자 (한 페이지의 모든 탭) ----
        if parsed.path == "/api/feedback":
            base = canon_page_path((query.get("base") or [""])[0][:100])
            self._send_json(200, {"ok": True, "counts": fb_counts(base)})
            return

        # ---- 홈 화면용 공개 요약 (토큰 없음, 사람 기준 누적만) ----
        if parsed.path == "/api/public-stats":
            self._send_json(200, {"ok": True, "stats": build_public_stats()})
            return

        # ---- 방문 통계 내보내기 (토큰 필요, 스냅샷 백업용) ----
        if parsed.path == "/api/stats":
            if not self._is_admin(query):
                self._send_json(401, {"ok": False, "error": "unauthorized"})
                return
            self._send_json(200, {"ok": True, "stats": export_stats()})
            return

        if parsed.path in ("/api/leads", "/api/leads.csv"):
            if not self._is_admin(query):
                self._send_json(401, {"ok": False, "error": "unauthorized"})
                return
            rows = self._fetch_leads(query)
            if parsed.path == "/api/leads":
                self._send_json(200, {"ok": True, "count": len(rows), "leads": rows})
            else:
                self._send_csv(rows)
            return

        # ---- 세무칼럼 (공개) ----
        if parsed.path == "/api/posts":
            data = load_posts()
            try:
                limit = int(query.get("limit", ["0"])[0])
            except ValueError:
                limit = 0
            tag = (query.get("tag", [""])[0] or "").strip()
            items = data.get("posts", [])
            if tag:
                items = [p for p in items if tag in p.get("tags", [])]
            # 목록에서는 본문 HTML 제외 (가벼운 응답)
            listed = [{k: v for k, v in p.items() if k != "content_html"} for p in items]
            if limit > 0:
                listed = listed[:limit]
            views = get_views_map()
            pv_all = get_page_views_map()
            pv_30 = get_page_views_map(30)
            for p in listed:
                p["views"] = int(views.get(p.get("slug"), 0))      # 글 화면 카운터
                p["views_h"] = int(pv_all.get(p.get("slug"), 0))   # 사람 조회수 누적
                p["views30"] = int(pv_30.get(p.get("slug"), 0))    # 사람 조회수 30일
            self._send_json(200, {"ok": True, "count": len(listed), "posts": listed})
            return

        m_post = re.match(r"^/api/posts/([A-Za-z0-9\-_]+)$", parsed.path)
        if m_post:
            data = load_posts()
            slug = m_post.group(1)
            for p in data.get("posts", []):
                if p.get("slug") == slug:
                    post = dict(p)  # 캐시 원본 보존
                    post["views"] = get_post_views(slug)
                    # 글 화면에 보여줄 조회수는 목록(인기 칼럼)과 같은 자 — 방문통계 누적.
                    # post_views 는 배포 때 초기화되므로 폴백용으로만 함께 보낸다.
                    post["views_h"] = int(get_page_views_map().get(slug, 0))
                    h = _primary_hub_for(p)   # 세목 허브(상단·하단 '세목별 목록' 링크용)
                    post["primary_hub"] = {"slug": h["slug"], "title": h["title"]} if h else None
                    self._send_json(200, {"ok": True, "post": post})
                    return
            self._send_json(404, {"ok": False, "error": "post_not_found"})
            return

        # ---- 자료실 파일 목록 (공개) ----
        if parsed.path == "/api/files":
            self._send_json(200, {"ok": True, "files": list_files()})
            return

        # ---- 언론·강의 영상 목록 (공개) ----
        if parsed.path == "/api/media":
            self._send_json(200, {"ok": True, "media": load_media()})
            return

        # ---- 카드뉴스 목록 (공개) ----
        if parsed.path == "/api/cardnews":
            self._send_json(200, {"ok": True, "cardnews": load_cardnews()})
            return

        # ---- 조회수 내보내기 (공개, 이미 카드에 노출되는 비민감 데이터) : 스냅샷 백업용 ----
        if parsed.path == "/api/views":
            self._send_json(200, {"ok": True, "views": get_views_map()})
            return

        if parsed.path.startswith("/api/"):
            self._send_json(404, {"ok": False, "error": "not_found"})
            return

        # ---- 자료실 다운로드 (공개, 첨부 강제 · 경로조작 차단, 목록 노출 금지) ----
        if parsed.path in ("/files", "/files/"):
            self._send_json(404, {"ok": False, "error": "not_found"})
            return
        if parsed.path.startswith("/files/"):
            self._serve_download(unquote(parsed.path[len("/files/"):]))
            return

        # ---- 홈 대표주소 통일: /index.html → / 301 ----
        # 홈이 두 주소로 노출되면 검색엔진 색인과 방문통계가 둘로 갈라진다.
        # canonical 은 이미 '/' 로 통일돼 있고, 여기서 주소 자체를 하나로 모은다.
        # 쿼리스트링(?tab= 등)은 그대로 넘겨 눌린 탭이 유지되게 한다.
        if parsed.path.lower() in ("/index.html", "/index.htm"):
            self.send_response(301)
            self.send_header("Location", "/" + (("?" + parsed.query) if parsed.query else ""))
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        # ---- 크롤러 대비 서버 렌더링(SSR): 홈 칼럼 목록·칼럼 본문을 HTML에 미리 심어 응답 ----
        # 실패 시에는 정적 파일을 그대로 서빙(브라우저 JS가 렌더)하여 사이트가 끊기지 않게 한다.
        if parsed.path == "/":
            want_tab = (query.get("tab", ["popular"])[0] or "popular").strip()
            # 카드뉴스는 홈의 탭이 아니라 별도 페이지다 — 옛 주소로 들어오면 301
            if want_tab == "cardnews":
                self.send_response(301)
                self.send_header("Location", "/cardnews.html")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            try:
                # ?tab= 으로 들어오면 그 탭이 열린 상태로 그려 준다(JS 없이도 링크가 동작)
                self._send_html(_render_index_html(want_tab))
                return
            except Exception as exc:  # noqa: BLE001
                self.log_error("SSR index failed: %s", exc)
        # ---- 옛 자동생성 slug → 정리된 slug 301 (링크·색인 보존) ----
        m_alias = re.match(r"^/column/([A-Za-z0-9\-_]+)$", parsed.path)
        if m_alias and m_alias.group(1) in SLUG_REDIRECTS:
            self.send_response(301)
            self.send_header("Location", "/column/" + quote(SLUG_REDIRECTS[m_alias.group(1)], safe=""))
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        # ---- 칼럼 본문: 경로형 /column/<slug> (대표 주소) ----
        m_col = re.match(r"^/column/([A-Za-z0-9\-_]+)$", parsed.path)
        if m_col:
            # 중복 주소 정리(2026-12-12): 칼럼 본문은 쿼리를 쓰지 않으므로, 무엇이 붙어 있든
            # 매개변수 없는 대표 주소로 301 한다. 예전 목록이 달던 ?from=all·?from=<허브> 와
            # 외부에서 붙여 오는 utm_*·fbclid 까지 한 주소로 모인다(canonical 보다 확실하고,
            # canonical 을 잘 안 보는 검색엔진에도 통한다). 리다이렉트를 따라가도 referrer 는
            # 유지되므로 '어느 노트에서 왔는지' 표시는 그대로 동작한다.
            if parsed.query:
                self.send_response(301)
                self.send_header("Location", "/column/" + quote(m_col.group(1), safe=""))
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            try:
                self._send_html(_render_post_html(m_col.group(1)))
                return
            except Exception as exc:  # noqa: BLE001
                self.log_error("SSR column failed: %s", exc)
        # ---- 옛 주소 /post.html?slug=X → /column/X 301 (기존 색인·링크 보존) ----
        if parsed.path == "/post.html":
            slug = (query.get("slug", [""])[0] or "").strip()
            target = ("/column/" + quote(slug, safe="")) if re.match(r"^[A-Za-z0-9\-_]+$", slug) else "/"
            self.send_response(301)
            self.send_header("Location", target)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if parsed.path == "/resources.html":
            try:
                self._send_html(_render_resources_html((parse_qs(parsed.query).get("cat") or ["form"])[0]))
                return
            except Exception as exc:  # noqa: BLE001
                self.log_error("SSR resources failed: %s", exc)
        # ---- 세목별 허브(대표) 페이지: /corporate-tax, /tax-credit 등 ----
        m_hub = re.match(r"^/([a-z0-9-]+)$", parsed.path)
        if m_hub and m_hub.group(1) in HUB_REDIRECTS:
            self.send_response(301)
            self.send_header("Location", "/" + HUB_REDIRECTS[m_hub.group(1)])
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if m_hub and m_hub.group(1) in HUB_BY_SLUG:
            try:
                self._send_html(_render_hub_html(m_hub.group(1)))
                return
            except Exception as exc:  # noqa: BLE001
                self.log_error("SSR hub failed: %s", exc)
        if parsed.path in ("/rss.xml", "/rss", "/feed", "/feed.xml"):
            try:
                self._send_xml(_render_rss_xml())
                return
            except Exception as exc:  # noqa: BLE001
                self.log_error("rss generation failed: %s", exc)
        if parsed.path == "/sitemap.xml":
            try:
                self._send_xml(_render_sitemap_xml())
                return
            except Exception as exc:  # noqa: BLE001
                self.log_error("sitemap generation failed: %s", exc)
                # 실패 시 정적 sitemap.xml 파일로 폴백

        super().do_GET()

    def _serve_download(self, name):
        """files/ 폴더의 파일을 첨부(다운로드)로 전송. 경로 조작 차단."""
        safe = os.path.basename(name)
        if (not safe) or safe != name or safe.startswith(".") or safe.startswith("_"):
            self._send_json(404, {"ok": False, "error": "not_found"})
            return
        real = os.path.realpath(os.path.join(FILES_DIR, safe))
        root = os.path.realpath(FILES_DIR)
        if os.path.commonpath([real, root]) != root or not os.path.isfile(real):
            self._send_json(404, {"ok": False, "error": "not_found"})
            return
        try:
            with open(real, "rb") as fp:
                data = fp.read()
        except OSError:
            self._send_json(404, {"ok": False, "error": "not_found"})
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/octet-stream")
        self.send_header("Content-Disposition", "attachment; filename*=UTF-8''%s" % quote(safe))
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
        # 자료 내려받기는 서버가 직접 센다(클릭이 아니라 실제 전송된 것만).
        record_event("download", safe, self.headers.get("User-Agent", ""))

    def _fetch_leads(self, query):
        status = (query.get("status", [""])[0] or "").strip()
        try:
            limit = min(max(int(query.get("limit", ["200"])[0]), 1), 1000)
        except ValueError:
            limit = 200

        sql = "SELECT * FROM leads"
        args = []
        if status:
            sql += " WHERE status = ?"
            args.append(status)
        sql += " ORDER BY id DESC LIMIT ?"
        args.append(limit)

        conn = get_conn()
        try:
            return [dict(r) for r in conn.execute(sql, args).fetchall()]
        finally:
            conn.close()

    def _send_csv(self, rows):
        cols = [
            "id", "created_at", "receipt_no", "name", "company", "phone", "email",
            "inquiry_type", "message", "privacy_agreed", "agreed_at",
            "status", "assignee", "memo", "source",
        ]
        buf = io.StringIO()
        writer = csv.DictWriter(buf, fieldnames=cols, extrasaction="ignore", lineterminator="\r\n")
        writer.writeheader()
        for row in rows:
            writer.writerow(row)
        body = ("﻿" + buf.getvalue()).encode("utf-8")

        self.send_response(200)
        self.send_header("Content-Type", "text/csv; charset=utf-8")
        self.send_header("Content-Disposition", 'attachment; filename="leads.csv"')
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt, *args):
        # ASCII only, so a cp949 console cannot break logging
        sys.stderr.write("[%s] %s\n" % (self.log_date_time_string(), fmt % args))


# ---------------- 노션 자동 동기화 (매주 월요일 05:00 KST) ----------------
def _seconds_until_monday_5am():
    now = datetime.now(KST)
    days_ahead = (0 - now.weekday()) % 7          # 월요일 = 0
    target = now.replace(hour=5, minute=0, second=0, microsecond=0) + timedelta(days=days_ahead)
    if target <= now:
        target += timedelta(days=7)
    return (target - now).total_seconds()


def _notion_sync_loop():
    import sync_notion
    while True:
        wait = _seconds_until_monday_5am()
        print("[notion-sync] 다음 동기화까지 %d시간 대기" % int(wait // 3600), flush=True)
        time.sleep(wait)
        try:
            n = sync_notion.sync()
            print("[notion-sync] 완료: 칼럼 %d건 반영" % n, flush=True)
        except Exception as e:                      # 실패해도 서버·기존 글 유지
            print("[notion-sync] 실패(기존 글 유지): %s" % e, flush=True)
        time.sleep(120)                             # 같은 시각 중복 발화 방지


def start_notion_sync():
    """서버측 주간 동기화. 무료 플랜은 서버 절전·디스크 초기화로 불안정하므로 기본 비활성.
    노션 동기화는 GitHub Actions(주간 크론)가 담당한다. JIYUL_SERVER_SYNC=1 이면 활성화."""
    if os.environ.get("JIYUL_SERVER_SYNC", "").strip() != "1":
        print("  sync  : 서버측 동기화 비활성(기본) — 노션 동기화는 GitHub Actions가 처리")
        return
    if not os.environ.get("NOTION_TOKEN", "").strip():
        print("  sync  : disabled (NOTION_TOKEN 미설정)")
        return
    threading.Thread(target=_notion_sync_loop, daemon=True).start()
    print("  sync  : 서버측 주간 동기화 활성화 (JIYUL_SERVER_SYNC=1)")


def main():
    # Windows 콘솔(cp949)에서도 한글 로그가 깨지지 않도록
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    # 로컬 기본은 127.0.0.1(안전). 클라우드 배포 시 HOST=0.0.0.0, PORT 는 플랫폼이 주입.
    host = os.environ.get("HOST", "127.0.0.1")
    # PORT 가 비어있거나 숫자가 아니면 8080 으로 안전하게 대체
    # (일부 플랫폼이 PORT 를 빈 값으로 주입하면 int() 에서 크래시 → 컨테이너 재시작 루프)
    _port_env = (os.environ.get("PORT") or "").strip()
    port = int(_port_env) if _port_env.isdigit() else 8080
    if len(sys.argv) > 1:
        try:
            port = int(sys.argv[1])
        except ValueError:
            print("usage: python server.py [port]")
            return 1

    try:
        init_db()
    except Exception as e:
        # DB 초기화 실패해도 사이트(정적/칼럼)는 정상 서비스. 상담 접수만 제한됨.
        print("  warn  : DB 초기화 실패(상담 접수 기능 제한) — %s" % e, flush=True)
    httpd = ThreadingHTTPServer((host, port), Handler)
    print("Jiyul landing server running")
    print("  bind  : %s:%d" % (host, port))
    print("  page  : http://%s:%d/" % (host, port))
    print("  db    : %s" % DB_PATH)
    if ADMIN_TOKEN:
        print("  admin : /api/leads?token=*** (enabled)")
    else:
        print("  admin : disabled (set JIYUL_ADMIN_TOKEN to enable /api/leads)")
    start_notion_sync()
    print("  stop  : Ctrl+C")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nstopped")
    finally:
        httpd.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
