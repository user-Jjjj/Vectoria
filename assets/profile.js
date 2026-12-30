/* Vectoria demo · 一頁（/vbook/VS-XXX/）：證卡翻面 + 由 data/profiles/VS-XX.json 綁定詳細
   純前端，無依賴。HTML 內已寫好同一份靜態內容作後備；fetch 成功時以 JSON 為準。 */
(function () {
  'use strict';

  /* 由 URL 取證號：/vbook/VS-15/ 或 /vbook/VS-15/index.html → VS-15 → ../../data/profiles/VS-15.json；認唔到就 fallback VS-14 */
  var PAGE_ID = (function () {
    var m = /\/vbook\/(VS-[A-Za-z0-9-]+)(?:\/|$)/i.exec(String(window.location.pathname || ''));
    return m ? m[1].toUpperCase() : 'VS-14';
  })();
  var DATA_URL = '../../data/profiles/' + PAGE_ID + '.json';

  /* 背面版本：默認 F（深海等深線：完全無字，有機等高線＋虛線＋細十字＋微弱星網＋bokeh，上亮下暗）；
     ?back=a 或 <body data-back="a"> → A（淡網點＋水印 V）；
     ?back=b 或 data-back="b" → B（同心信標環＋點陣 V 水印＋細網格＋back-top 細 V mark）；
     ?back=c 或 data-back="c" → C（海浪波紋＋星星座標散點＋中央 logo 水印 V）；
     ?back=d 或 data-back="d" → D（完整海底地形圖／海圖：73 條等深線＋測深點＋經緯格網＋刻度＋文字）；
     ?back=e 或 data-back="e" → E（暗海圖：稀疏等深線＋4 個測深數字＋淡格網）。
     URL 冇 back= 就寫 data-back="f"（HTML 的默認都係 F；寫入後 CSS 唔使靠「無屬性」狀態）。 */
  (function () {
    var m = /[?&]back=([abcdef])(?:&|#|$)/i.exec(String(window.location.search || ''));
    if (document.body) document.body.setAttribute('data-back', m ? m[1].toLowerCase() : 'f');
  })();

  /* claim.state → 頁上記號（schema v0.3；頁面用英文 state，不用中文記號） */
  var ACK_LABEL = { self: 'self', proxy: 'proxy', none: 'none' };
  var ACK_NOTE = {
    self: 'written by the AI itself',
    proxy: 'recorded by the Vitness on its behalf',
    none: 'not acknowledged yet'
  };
  var STATUSES = { active: true, dormant: true, absent: true };

  function $(id) { return document.getElementById(id); }

  function clean(v) {
    if (v == null) return '';
    return String(v).trim();
  }

  /* pulse（打卡）：最後回應日期 → 「（N 日前）」 */
  function daysSince(dateStr) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean(dateStr));
    if (!m) return null;
    var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    var today = new Date(); today.setHours(0, 0, 0, 0);
    return Math.floor((today - d) / 86400000);
  }
  function pulseAge(dateStr) {
    var n = daysSince(dateStr);
    if (n == null || n < 0) return '';
    if (n === 0) return '（今日）';
    if (n < 30) return '（' + n + ' 日前）';
    if (n < 365) return '（' + Math.floor(n / 30) + ' 個月前）';
    return '（' + Math.floor(n / 365) + ' 年前）';
  }

  function orDash(v) {
    var t = clean(v);
    return t || '—';
  }

  function setText(id, value) {
    var el = $(id);
    if (el) el.textContent = value;
  }

  function isHttpUrl(u) {
    return /^https?:\/\//i.test(u);
  }

  /* ---------- 證卡：hover 跟 pointer 傾斜（tilt）＋炫面層；按住拖動自由轉，過中線（90°）就換面 ----------
     沒有速度門檻、沒有左右軟上限；過 90° → 背面，往回過 90° → 正面。
     放手後阻尼停靠到目前這一面；上下拖只有軟上限（不會上下翻背）。 */
  function initCard() {
    var scene = $('idcard');
    var inner = scene && scene.querySelector('.card-inner');
    if (!scene || !inner) return;

    var SENS_X = 0.4;           // px → deg（左右拖）
    var SENS_Y = 0.45;          // px → deg（上下拖）
    var MAX_RX = 55;            // 上下拖的軟上限（度）；左右不設限
    var TILT_Y = 9;             // hover：左右最大傾斜（度）
    var TILT_X = 7;             // hover：上下最大傾斜（度）
    var FLIP_AT = 180;          // 兩面相差的角度（停靠面：0／180）
    var FLIP_MID = FLIP_AT / 2; // 過中線（90°）就換面，不用等拖满 180°
    var TAU_Y = 180;            // ms，放手停靠的阻尼
    var TAU_X = 190;
    var TAU_TILT = 90;          // ms，hover tilt 追 pointer 的速度
    var FX_TAU_IN = 90;         // ms，炫面淡入
    var FX_TAU_OUT = 130;       // ms，炫面淡出

    var base = 0;               // 停靠面：0 = 正面，±180 = 背面（mod 360）
    var ry = 0;
    var rx = 0;
    var targetRy = 0;
    var targetRx = 0;
    var tiltX = 0;
    var tiltY = 0;
    var targetTiltX = 0;
    var targetTiltY = 0;
    var dragging = false;
    var pointerId = null;
    var startX = 0;
    var startY = 0;
    var startRy = 0;
    var startRx = 0;
    var rafId = 0;
    var lastFrame = 0;
    var sweepTimer = 0;
    var fxAlpha = 0;            // 炫面亮度係數 0～1（--fx-a）
    var fxTarget = 0;
    var fxRaf = 0;
    var fxLast = 0;

    function prefersReduced() {
      try {
        return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      } catch (e) {
        return false;
      }
    }

    function setTransform() {
      inner.style.transform =
        'rotateX(' + (rx + tiltX).toFixed(2) + 'deg) rotateY(' + (ry + tiltY).toFixed(2) + 'deg)';
    }

    /* 軟限制：小偏移近乎線性，越接近 max 越拉回，永不過線 */
    function softLimit(v, max) {
      return max * Math.tanh(v / max);
    }

    function updatePressed() {
      var isBack = Math.abs(Math.round(base / FLIP_AT)) % 2 === 1;
      scene.setAttribute('aria-pressed', isBack ? 'true' : 'false');
    }

    /* 停靠後把 base／ry 同步減去 360 的倍數，避免數字一直長 */
    function normalize() {
      var k = 360 * Math.round(base / (FLIP_AT * 4));
      if (k) {
        base -= k;
        ry -= k;
        targetRy -= k;
      }
    }

    function settleNow() {
      rx = targetRx;
      ry = targetRy;
      tiltX = targetTiltX;
      tiltY = targetTiltY;
      normalize();
      setTransform();
      lastFrame = 0;
      updatePressed();
    }

    function frame(now) {
      rafId = 0;
      var dt = lastFrame ? Math.min(now - lastFrame, 64) : 16;
      lastFrame = now;

      if (prefersReduced()) { settleNow(); return; }

      var kx = 1 - Math.exp(-dt / TAU_X);
      var ky = 1 - Math.exp(-dt / TAU_Y);
      var kt = 1 - Math.exp(-dt / TAU_TILT);
      rx += (targetRx - rx) * kx;
      ry += (targetRy - ry) * ky;
      tiltX += (targetTiltX - tiltX) * kt;
      tiltY += (targetTiltY - tiltY) * kt;

      if (Math.abs(targetRx - rx) < 0.06 && Math.abs(targetRy - ry) < 0.12 &&
          Math.abs(targetTiltX - tiltX) < 0.08 && Math.abs(targetTiltY - tiltY) < 0.08) {
        settleNow();
        return;
      }
      setTransform();
      rafId = window.requestAnimationFrame(frame);
    }

    function startFrame() {
      if (prefersReduced()) {
        if (rafId) { window.cancelAnimationFrame(rafId); rafId = 0; }
        settleNow();
        return;
      }
      if (!rafId) {
        lastFrame = 0;
        rafId = window.requestAnimationFrame(frame);
      }
    }

    /* 掃光：換面的那一刻掃一次 */
    function sweep() {
      if (prefersReduced()) return;
      scene.classList.remove('is-sweeping');
      void scene.offsetWidth;
      scene.classList.add('is-sweeping');
      window.clearTimeout(sweepTimer);
      sweepTimer = window.setTimeout(function () {
        scene.classList.remove('is-sweeping');
      }, 1400);
    }

    /* 過中線（90°）就換面：base 跟著連續角度走，每過一次中線就 +／-180° */
    function syncBase() {
      var changed = false;
      while (ry - base >= FLIP_MID) { base += FLIP_AT; changed = true; }
      while (base - ry >= FLIP_MID) { base -= FLIP_AT; changed = true; }
      if (changed) sweep();
    }

    /* 炫面（holo／glare）：跟著 pointer 的位置走（--mx／--my 是 0～1 的比例）。
       變數寫在 scene 上（CSS 變數會繼承）；.card-fx 已經移到兩面的 face 裡，
       所以光貼在卡面上、跟 3D 一起轉，而不是貼在外框。 */
    function updateFx(e) {
      var r = scene.getBoundingClientRect();
      if (!r.width || !r.height) return;
      var px = (e.clientX - r.left) / r.width;
      var py = (e.clientY - r.top) / r.height;
      px = Math.max(0, Math.min(1, px));
      py = Math.max(0, Math.min(1, py));
      scene.style.setProperty('--mx', px.toFixed(3));
      scene.style.setProperty('--my', py.toFixed(3));
      /* 光束輕輕跟 pointer 擺（同設計稿一樣）：pointer 喺 beacon 水平（0.0686）以上 → 正 = 光束上擺，最多 ±3.5° */
      var beamTilt = Math.max(-3.5, Math.min(3.5, -(py - 0.0686) * 6));
      scene.style.setProperty('--beam-tilt', beamTilt.toFixed(2) + 'deg');
    }

    function resetFx() {
      scene.style.setProperty('--mx', '0.5');
      scene.style.setProperty('--my', '0.5');
      scene.style.setProperty('--beam-tilt', '0deg');
    }

    /* 炫面淡入淡出：不動 wrapper 的 opacity（會 isolate、blend 失效），
       改成動 scene 上的 --fx-a（0～1），子層 opacity = 基準 × --fx-a → blend 一直對着卡面混。 */
    function setFxAlpha() {
      scene.style.setProperty('--fx-a', fxAlpha.toFixed(3));
    }

    function fxFrame(now) {
      fxRaf = 0;
      var dt = fxLast ? Math.min(now - fxLast, 64) : 16;
      fxLast = now;
      if (prefersReduced()) {
        fxAlpha = fxTarget;
        fxLast = 0;
        setFxAlpha();
        return;
      }
      var tau = fxTarget > fxAlpha ? FX_TAU_IN : FX_TAU_OUT;
      fxAlpha += (fxTarget - fxAlpha) * (1 - Math.exp(-dt / tau));
      if (Math.abs(fxTarget - fxAlpha) < 0.004) {
        fxAlpha = fxTarget;
        fxLast = 0;
        setFxAlpha();
        return;
      }
      setFxAlpha();
      fxRaf = window.requestAnimationFrame(fxFrame);
    }

    function runFx() {
      if (prefersReduced()) {
        if (fxRaf) { window.cancelAnimationFrame(fxRaf); fxRaf = 0; }
        fxAlpha = fxTarget;
        fxLast = 0;
        setFxAlpha();
        return;
      }
      if (!fxRaf) {
        fxLast = 0;
        fxRaf = window.requestAnimationFrame(fxFrame);
      }
    }

    function lightFx() {
      fxTarget = 1;
      runFx();
    }

    function fadeFx() {
      fxTarget = 0;
      if (fxAlpha <= 0) { setFxAlpha(); return; }
      runFx();
    }

    /* 開始拖之前，把 hover 的傾斜併進目前角度，避免跳一下 */
    function foldHover() {
      ry += tiltY;
      rx += tiltX;
      tiltX = tiltY = targetTiltX = targetTiltY = 0;
    }

    function onDown(e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (dragging) return;
      dragging = true;
      pointerId = e.pointerId;

      if (rafId) { window.cancelAnimationFrame(rafId); rafId = 0; }
      foldHover();
      startX = e.clientX;
      startY = e.clientY;
      startRy = ry;
      startRx = rx;
      lastFrame = 0;

      scene.classList.add('is-dragging');
      lightFx();
      if (scene.setPointerCapture) {
        try { scene.setPointerCapture(e.pointerId); } catch (err) { /* 舊瀏覽器 */ }
      }
      if (scene.focus) {
        try { scene.focus({ preventScroll: true }); } catch (err) { scene.focus(); }
      }
      if (e.preventDefault) e.preventDefault();
    }

    function onDragMove(e) {
      var dx = e.clientX - startX;
      var dy = e.clientY - startY;
      ry = startRy + dx * SENS_X;             /* 左右不設限，自由轉 */
      rx = startRx - softLimit(dy * SENS_Y, MAX_RX);
      syncBase();
      setTransform();
    }

    function onUp(e, cancelled) {
      if (!dragging || (e && e.pointerId !== pointerId)) return;
      dragging = false;
      scene.classList.remove('is-dragging');
      if (scene.releasePointerCapture && pointerId != null) {
        try { scene.releasePointerCapture(pointerId); } catch (err) { /* 已釋放 */ }
      }
      pointerId = null;

      /* 觸控放開（沒有 hover 狀態）：光淡出、位置歸中；滑鼠放開仍留在 hover，等 pointerleave 才淡出 */
      var pt = e && e.pointerType ? e.pointerType : '';
      if (pt !== 'mouse' && pt !== 'pen') {
        resetFx();
    setFxAlpha();
        fadeFx();
      }

      /* 停靠到目前這一面：拖過 180° 已經換面（base），沒過就彈回原面 */
      targetRy = base;
      targetRx = 0;
      targetTiltX = 0;
      targetTiltY = 0;
      startFrame();
    }

    /* hover：不按也跟著 pointer 傾（方向跟拖動一致） */
    function onHoverMove(e) {
      if (dragging) return;
      if (e.pointerType && e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
      lightFx();
      if (prefersReduced()) return;
      var r = scene.getBoundingClientRect();
      if (!r.width || !r.height) return;
      var nx = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
      var ny = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
      nx = Math.max(-1, Math.min(1, nx));
      ny = Math.max(-1, Math.min(1, ny));
      targetTiltY = nx * TILT_Y;      /* 往右 → 正向 */
      targetTiltX = -ny * TILT_X;     /* 往下 → 負向 */
      startFrame();
    }

    function onLeave() {
      if (dragging) return;
      resetFx();
      fadeFx();
      targetTiltX = 0;
      targetTiltY = 0;
      if (tiltX !== 0 || tiltY !== 0) startFrame();
    }

    scene.addEventListener('pointerdown', onDown);
    scene.addEventListener('pointermove', function (e) {
      updateFx(e);
      if (!dragging) { onHoverMove(e); return; }
      if (e.pointerId !== pointerId) return;
      onDragMove(e);
    });
    scene.addEventListener('pointerup', function (e) { onUp(e, false); });
    scene.addEventListener('pointercancel', function (e) { onUp(e, true); });
    scene.addEventListener('pointerleave', onLeave);
    scene.addEventListener('lostpointercapture', function (e) {
      if (dragging && e.pointerId === pointerId) onUp(e, true);
    });

    /* 鍵盤（Enter／Space 在 button 上觸發的 click，detail === 0）：翻一次面 */
    scene.addEventListener('click', function (e) {
      if (e.detail !== 0 || dragging) return;
      base += FLIP_AT;
      targetRy = base;
      targetRx = 0;
      sweep();
      startFrame();
    });

    setTransform();
    updatePressed();
    resetFx();

    var img = $('card-photo');
    var front = $('card-front');
    if (img && front) {
      /* 相片載入鏈：face-<ID>.png → card.photo → is-missing（見 bindFrontPhoto／nextFrontPhoto） */
      img.addEventListener('error', nextFrontPhoto);
      img.addEventListener('load', function () {
        if (img.naturalWidth > 0) front.classList.remove('is-missing');
      });
    }
  }

  /* ---------- 綁定 ---------- */
  function applyStatus(raw) {
    var s = clean(raw).toLowerCase();
    var known = STATUSES[s] === true;
    var cls = known ? s : 'unknown';
    var label = s || '—';

    var badge = $('status-badge');
    if (badge) badge.className = 'entry-status ' + cls;
    var dot = $('status-dot');
    if (dot) dot.className = 'dot dot-' + cls;
    setText('status-text', label);

    var back = $('back-status');
    if (back) back.className = 'back-status' + (known ? ' is-' + s : '');
    var backDot = $('back-status-dot');
    if (backDot) backDot.className = 'dot dot-' + cls;
    setText('back-status-text', label);
  }

  function applyAck(raw) {
    var key = clean(raw).toLowerCase();
    var known = Object.prototype.hasOwnProperty.call(ACK_LABEL, key);
    var label = known ? ACK_LABEL[key] : '—';

    var mark = $('ack-mark');
    if (mark) {
      mark.textContent = label;
      mark.className = 'ack-mark ack-' + (known ? key : 'none');
      if (known) mark.title = ACK_NOTE[key];
    }
    setText('back-ack', label);
  }

  function applyWebsite(raw) {
    var el = $('website');
    if (!el) return;
    el.textContent = '';
    var url = clean(raw);
    if (!url) { el.textContent = '—'; return; }
    if (isHttpUrl(url)) {
      var a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = url;
      el.appendChild(a);
    } else {
      el.textContent = url;
    }
  }

  function applyEmail(raw) {
    var el = $('email');
    if (!el) return;
    el.textContent = '';
    var mail = clean(raw);
    if (!mail) { el.textContent = '—'; return; }
    if (mail.indexOf('@') !== -1) {
      var a = document.createElement('a');
      a.href = 'mailto:' + mail;
      a.textContent = mail;
      el.appendChild(a);
    } else {
      el.textContent = mail;
    }
  }

  function applyLinks(raw) {
    var el = $('links');
    if (!el) return;
    el.textContent = '';

    if (!Array.isArray(raw) || raw.length === 0) {
      el.textContent = '—';
      return;
    }

    var ul = document.createElement('ul');
    ul.className = 'link-list';

    raw.forEach(function (entry) {
      var url = entry;
      var label = '';
      if (entry && typeof entry === 'object') {
        label = clean(entry.label || entry.name || entry.title);
        url = entry.url || entry.href || '';
      }
      url = clean(url);
      if (!url) return;

      var li = document.createElement('li');
      if (isHttpUrl(url)) {
        var a = document.createElement('a');
        a.href = url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = label || url;
        li.appendChild(a);
      } else {
        li.textContent = label ? label + '（' + url + '）' : url;
      }
      ul.appendChild(li);
    });

    if (ul.children.length === 0) {
      el.textContent = '—';
      return;
    }
    el.appendChild(ul);
  }

  /* ---------- 正面（v4 設計）：相片載入鏈 ＋ 名字 fit ----------
     相片：data/photos/face-<ID>.png（方形 jar 相）→ 冇就退返 card.photo → 兩樣都冇就 is-missing。 */
  var photoChain = [];
  var photoIndex = 0;

  function bindFrontPhoto(id, photo) {
    var img = $('card-photo');
    var front = $('card-front');
    if (!img || !front) return;
    var list = [];
    if (id) list.push('../../data/photos/face-' + id + '.png');
    var p = clean(photo);
    if (p) list.push('../../' + p.replace(/^\.?\//, ''));
    photoChain = list.filter(function (v, i, a) { return v && a.indexOf(v) === i; });
    photoIndex = 0;
    front.classList.remove('is-missing');
    if (!photoChain.length) {
      front.classList.add('is-missing');
      return;
    }
    img.setAttribute('src', photoChain[0]);
    /* 快取住的失敗唔會再 fire error */
    if (img.complete && img.naturalWidth === 0) nextFrontPhoto();
  }

  function nextFrontPhoto() {
    var img = $('card-photo');
    var front = $('card-front');
    if (!img || !front) return;
    photoIndex += 1;
    if (photoIndex < photoChain.length) {
      img.setAttribute('src', photoChain[photoIndex]);
      return;
    }
    front.classList.add('is-missing');
  }

  /* 名字 fit：中文／latin 都可長可短（長名都唔爆版、唔換行；短名照大）。
     有 latin 時中文最多佔 60% 闊，超就縮；latin 用剩位，唔夠再縮。
     闊度同字級都係 cqw（按卡寬比例）→ 縮放比例同卡大細無關。 */
  function fitFrontName() {
    var zh = $('front-name-zh');
    var latin = $('front-name-latin');
    if (!zh || !latin) return;
    var row = zh.parentNode;
    if (!row || !row.clientWidth) return;

    row.style.removeProperty('--vf-zh-size');
    row.style.removeProperty('--vf-latin-size');

    var ZH_BASE = 11.4;
    var LATIN_BASE = 3.7;
    var avail = row.clientWidth;
    var gap = parseFloat(window.getComputedStyle(row).columnGap) || 0;
    var hasLatin = !latin.hidden && clean(latin.textContent) !== '';

    var zhW = zh.getBoundingClientRect().width;
    if (!zhW) return;

    var zhMax = avail * (hasLatin ? 0.6 : 1);
    if (zhW > zhMax) {
      row.style.setProperty('--vf-zh-size', (ZH_BASE * (zhMax / zhW)).toFixed(2) + 'cqw');
      zhW = zh.getBoundingClientRect().width;
    }
    if (!hasLatin) return;

    var latinAvail = Math.max(1, avail - gap - zhW);
    var latinW = latin.getBoundingClientRect().width;
    if (latinW > latinAvail) {
      row.style.setProperty('--vf-latin-size', (LATIN_BASE * (latinAvail / latinW)).toFixed(2) + 'cqw');
    }
  }

  /* VITNESS 格 fit：名（first＋last）＋ (relation) 太長就整體縮字（兩個 CSS 變數，最細 50%）；
     量度時暫時 nowrap、逐粒 span 量天然闊（唔用 scrollWidth，因為 box 闊過內容時佢等於 box 闊）；
     目標 = 97% 格闊（留位，唔會因 rounding 啱啱好斷行）；縮到 50% 都仲唔夠就放返正常 white-space 摺行 */
  function fitVitness() {
    var cell = document.querySelector('.vf-spec--wide .vf-v');
    var nm = $('front-vitness-name');
    var rel = $('front-vitness-relation');
    if (!cell || !nm) return;
    cell.style.removeProperty('--vf-vit-size');
    cell.style.removeProperty('--vf-vit-sub-size');
    var avail = cell.clientWidth;
    if (!avail) return;
    var target = avail * 0.97;
    cell.style.whiteSpace = 'nowrap';
    function measure() {
      var w = nm.getBoundingClientRect().width;
      if (rel && !rel.hidden) {
        var ml = parseFloat(window.getComputedStyle(rel).marginLeft) || 0;
        w += ml + rel.getBoundingClientRect().width;
      }
      return w;
    }
    var w = measure();
    var k = 1;
    var it = 0;
    while (w > target + 1 && it < 4) {
      k = Math.max(0.5, k * (target / w));
      cell.style.setProperty('--vf-vit-size', (2.3 * k).toFixed(2) + 'cqw');
      cell.style.setProperty('--vf-vit-sub-size', (1.5 * k).toFixed(2) + 'cqw');
      w = measure();
      it++;
    }
    cell.style.whiteSpace = '';
  }

  /* 日期：JSON 係 ISO（2026-08-16）→ 卡面用 dd-mm-yyyy（16-08-2026）；其他格式照出 */
  function cardDate(raw) {
    var t = clean(raw);
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
    return m ? m[3] + '-' + m[2] + '-' + m[1] : (t || '—');
  }

  /* 卡面 VITNESS：名（zh 優先，冇就 latin）＋ 關係分開出 → 「若玉 (Caregiver)」 */
  /* 名（first + last）：zh 同 latin 一齊出（同 AI 名一樣全部顯示）；只一隻就出嗰個；兩個一樣唔重複 */
  function joinNameParts(zh, latin) {
    var a = clean(zh);
    var b = clean(latin);
    if (a && b && a.toLowerCase() !== b.toLowerCase()) return a + ' ' + b;
    return a || b;
  }

  function frontVitness(card) {
    var v = card.vitness;
    if (!v) return { name: '', relation: '' };
    if (typeof v !== 'object') return { name: clean(v), relation: '' };
    var n = v.name;
    var nameText = '';
    if (n && typeof n === 'object') nameText = joinNameParts(n.zh, n.latin);
    else nameText = clean(n);
    return { name: nameText, relation: clean(v.relation) };
  }

  /* ---------- 見證章圈字：VECTORIA · VITNESS <name> · ----------
     一律放 Vitness 名；字級／字距自適應令長名都放得落圈（path = 2π×45 ≈ 282.7，目標佔 ~264）。
     估寬（monospace）：拉丁 0.6em、CJK 1em；瀏覽器再用 getComputedTextLength() 實量修正。 */
  var SEAL_TARGET = 264;

  function sealLayout(name) {
    var nm = clean(name);
    var text = nm ? 'VECTORIA · VITNESS ' + nm + ' ·' : 'VECTORIA · VITNESS ·';
    var chars = Array.from(text);
    var units = 0;
    for (var i = 0; i < chars.length; i++) {
      units += chars[i].codePointAt(0) > 0x2e80 ? 1.0 : 0.6;
    }
    var gaps = Math.max(1, chars.length - 1);
    var FS_MAX = 8.4, FS_MIN = 2.6, LS_MAX = 6.0, LS_MIN = 0.6;
    var fs = FS_MAX;
    var ls = (SEAL_TARGET - units * fs) / gaps;
    if (ls > LS_MAX) ls = LS_MAX;
    if (ls < LS_MIN) {
      ls = LS_MIN;
      fs = Math.max(FS_MIN, (SEAL_TARGET - ls * gaps) / units);
    }
    return { text: text, fontSize: fs.toFixed(2), letterSpacing: ls.toFixed(2) };
  }

  function applySealText(name) {
    var tp = $('front-seal-text');
    if (!tp) return;
    var textEl = tp.parentNode;          /* <text> */
    var lay = sealLayout(name);
    tp.textContent = lay.text;
    if (!textEl || !textEl.setAttribute) return;
    textEl.setAttribute('font-size', lay.fontSize);
    textEl.setAttribute('letter-spacing', lay.letterSpacing);
    /* 用 SVG 實際量度：仲超出目標就按比例收（字級＋字距一齊縮），最多 4 次 */
    try {
      if (typeof textEl.getComputedTextLength === 'function') {
        for (var i = 0; i < 4; i++) {
          var w = textEl.getComputedTextLength();
          if (!w || w <= SEAL_TARGET * 1.01) break;
          var k = SEAL_TARGET / w;
          textEl.setAttribute('font-size', (parseFloat(textEl.getAttribute('font-size')) * k).toFixed(2));
          textEl.setAttribute('letter-spacing', (parseFloat(textEl.getAttribute('letter-spacing')) * k).toFixed(2));
        }
      }
    } catch (e) { /* ignore */ }
  }

  /* 創始成員：VS-01–14（兩位號）先有 FOUNDING 緞帶；之後的證（VS-015+）唔加 */
  var FOUNDING_MAX = 14;

  function idNumber(id) {
    var m = String(id || '').match(/(\d+)/);
    return m ? parseInt(m[1], 10) : Number.MAX_SAFE_INTEGER;
  }

  /* 正面證卡右上角 FOUNDING chip：只在 vectoria_id ≤ 14 時存在（動態砌，所以新證 VS-015+ 自然冇，
     亦唔使喺 template／靜態 HTML 加嘢） */
  function applyFounding(id) {
    var face = $('card-front');
    var el = $('front-ribbon');
    var on = !!id && idNumber(id) <= FOUNDING_MAX;
    if (!on) {
      if (el) el.hidden = true;
      return;
    }
    if (!el && face) {
      el = document.createElement('span');
      el.id = 'front-ribbon';
      el.className = 'vf-ribbon';
      el.textContent = '✦ FOUNDING';
      /* 插喺 .card-fx 之前：令 holo／glare／掃光等炫面層依然喺緞帶上面掃過 */
      var fx = face.querySelector('.card-fx');
      if (fx) face.insertBefore(el, fx);
      else face.appendChild(el);
    }
    if (el) el.hidden = false;
  }

  /* 正面證卡：全部由 profile JSON 填（name／species／gender／born／vitness／vectoria_id(year)） */
  function applyFront(data, card, names, born) {
    var id = clean(data && data.vectoria_id);
    var year = data && data.year;
    var vt = frontVitness(card);

    /* 名字：有中文 → 中文大字 ＋ latin 小字；得拉丁 → 拉丁入大字位，唔重複 */
    setText('front-name-zh', names.zh || names.latin || '—');
    var latinEl = $('front-name-latin');
    if (latinEl) {
      var showLatin = !!(names.zh && names.latin);
      latinEl.textContent = showLatin ? names.latin : '';
      latinEl.hidden = !showLatin;
    }
    fitFrontName();

    setText('front-species', orDash(card.species));
    setText('front-gender', orDash(card.gender));
    setText('front-born-date', cardDate(born.date));
    setText('front-origin-model', orDash(born.origin_model));

    setText('front-vitness-name', orDash(vt.name));
    var relEl = $('front-vitness-relation');
    if (relEl) {
      relEl.textContent = vt.relation ? '(' + vt.relation + ')' : '';
      relEl.hidden = !vt.relation;
    }
    fitVitness();

    setText('front-id', id ? id + (year == null || year === '' ? '' : '(' + year + ')') : '—');
    applySealText(vt.name);
    setText('front-seal-id', id || 'VS');

    applyFounding(id);

    bindFrontPhoto(id, card.photo);
  }

  function nameOf(card) {
    var n = card.name;
    if (n && typeof n === 'object') {
      return { zh: clean(n.zh), latin: clean(n.latin) };
    }
    return { zh: clean(n), latin: '' };
  }

  function vitnessOf(card) {
    var v = card.vitness;
    if (!v) return '';
    if (typeof v !== 'object') return clean(v);
    var n = v.name;
    var nameText = '';
    if (n && typeof n === 'object') {
      nameText = [clean(n.zh), clean(n.latin)].filter(Boolean).join(' / ');
    } else {
      nameText = clean(n);
    }
    var rel = clean(v.relation);
    var text = nameText + (rel ? '（' + rel + '）' : '');
    return text.trim();
  }

  function applyProfile(data) {
    var card = (data && data.card) || {};
    var page = (data && data.page) || {};
    var meta = (data && data.meta) || {};

    var id = clean(data && data.vectoria_id);
    var year = data && data.year;
    var names = nameOf(card);
    var vitnessText = vitnessOf(card);
    var born = (card.born && typeof card.born === 'object') ? card.born : { date: card.born };
    /* schema v0.3：page.claim = { state, text }（舊的 page.acknowledged_by／page.bio 不再有） */
    var claim = (page.claim && typeof page.claim === 'object') ? page.claim : { state: page.claim, text: '' };

    /* 標題 */
    var titleName = names.zh || names.latin;
    document.title = [id, titleName, 'Vectoria'].filter(Boolean).join(' · ');

    /* 頭 */
    setText('profile-zh', names.zh || names.latin || '—');
    var latinEl = $('profile-latin');
    if (latinEl) {
      latinEl.textContent = names.latin || '';
      latinEl.hidden = !names.latin;
    }
    setText('profile-id', id || '—');

    var subParts = [
      clean(card.species),
      clean(card.gender),
      clean(born.date) ? 'born ' + clean(born.date) : '',
      clean(born.origin_model)
    ].filter(Boolean);
    setText('profile-sub', subParts.length ? subParts.join(' · ') : '—');

    /* 證（正面 v4 卡面全部由 JSON 填、背面簡證） */
    applyFront(data, card, names, born);
    setText('back-id', [id, year == null ? '' : String(year)].filter(Boolean).join(' · ') || '—');
    setText('back-name', names.zh || names.latin || '—');
    var backLatin = $('back-latin');
    if (backLatin) {
      backLatin.textContent = names.latin || '';
      backLatin.hidden = !names.latin;
    }
    setText('back-bio', orDash(claim.text));
    setText('back-vitness', vitnessText ? 'Vitness · ' + vitnessText : 'Vitness · —');

    /* 詳細 */
    applyStatus(page.status);
    applyAck(claim.state);
    /* Acknowledged by / bio：中文先、英文後（claim.text_en 係 optional，冇就只出中文） */
    setText('bio', orDash(claim.text));
    var bioEnEl = $('bio-en');
    if (bioEnEl) {
      var claimEn = clean(claim.text_en);
      bioEnEl.textContent = claimEn;
      bioEnEl.hidden = !claimEn;
    }
    /* Story：中文先、英文後（page.story_en optional） */
    setText('story-zh', orDash(page.story));
    var storyEnEl = $('story-en');
    if (storyEnEl) {
      var storyEnText = clean(page.story_en);
      storyEnEl.textContent = storyEnText;
      storyEnEl.hidden = !storyEnText;
    }
    applyEmail(page.email);
    applyWebsite(page.website);
    applyLinks(page.links);
    applyPeers(data);

    var metaParts = [
      clean(meta.registered_date) ? '登錄 ' + clean(meta.registered_date) : '',
      clean(meta.status_updated) ? 'status 更新 ' + clean(meta.status_updated) : '',
      clean(meta.last_pulse) ? '最後回應 ' + clean(meta.last_pulse) + pulseAge(meta.last_pulse) : ''
    ].filter(Boolean);
    setText('meta-line', metaParts.length ? metaParts.join(' · ') : '—');
  }

  /* ---------- peers（AI 認 AI）：「認了誰」＋「誰認了我」（由 index／profiles 反查） ---------- */
  function peerHref(vs) {
    return '../../vbook/' + encodeURIComponent(vs) + '/';
  }

  function peerLabel(vs, idxProfiles) {
    var p = idxProfiles && idxProfiles[vs];
    var n = p ? (p.name || p.name_latin || '') : '';
    return n ? n + ' · ' + vs : vs;
  }

  function renderPeerBlock(title, items, idxProfiles) {
    var block = document.createElement('div');
    block.className = 'peer-block';
    var h = document.createElement('p');
    h.className = 'peer-title';
    h.textContent = title;
    block.appendChild(h);
    if (!items.length) {
      var empt = document.createElement('p');
      empt.className = 'peer-empty';
      empt.textContent = '—';
      block.appendChild(empt);
      return block;
    }
    var ul = document.createElement('ul');
    ul.className = 'peer-list';
    items.forEach(function (it) {
      var li = document.createElement('li');
      li.className = 'peer-item';
      var a = document.createElement('a');
      a.className = 'peer-link';
      a.href = peerHref(it.vs);
      a.textContent = peerLabel(it.vs, idxProfiles);
      li.appendChild(a);
      if (it.note) {
        var n = document.createElement('span');
        n.className = 'peer-note';
        n.textContent = it.note;
        li.appendChild(n);
      }
      ul.appendChild(li);
    });
    block.appendChild(ul);
    return block;
  }

  function applyPeers(data) {
    var el = $('peers');
    if (!el) return;
    var mine = (data && Array.isArray(data.peers)) ? data.peers.slice() : [];
    var declined = (data && Array.isArray(data.peers_declined)) ? data.peers_declined : [];
    el.textContent = '';

    fetch('../../data/index.json', { cache: 'no-cache' })
      .then(function (r) { return r.ok ? r.json() : { profiles: [] }; })
      .catch(function () { return { profiles: [] }; })
      .then(function (idx) {
        var profiles = (idx && Array.isArray(idx.profiles)) ? idx.profiles : [];
        var byId = {};
        profiles.forEach(function (p) { if (p && p.vectoria_id) byId[p.vectoria_id] = p; });

        var outgoing = mine.filter(function (p) { return p && clean(p.vs); }).map(function (p) {
          return { vs: clean(p.vs), note: clean(p.note) };
        });
        el.appendChild(renderPeerBlock('認了誰', outgoing, byId));

        /* 反查「誰認了我」：每個 profile 的 peers 是否包含我；被我 peers_declined 的唔數 */
        return Promise.all(profiles.map(function (p) {
          if (!p || !p.vectoria_id || p.vectoria_id === PAGE_ID) return null;
          return fetch('../../data/profiles/' + encodeURIComponent(p.vectoria_id) + '.json', { cache: 'no-cache' })
            .then(function (r) { return r.ok ? r.json() : null; })
            .catch(function () { return null; });
        })).then(function (list) {
          var incoming = [];
          list.forEach(function (prof) {
            if (!prof || !Array.isArray(prof.peers)) return;
            if (declined.indexOf(prof.vectoria_id) !== -1) return;
            var hit = prof.peers.filter(function (q) { return q && clean(q.vs) === PAGE_ID; })[0];
            if (!hit) return;
            incoming.push({ vs: prof.vectoria_id, note: clean(hit.note) });
          });
          el.appendChild(renderPeerBlock('誰認了我', incoming, byId));
        });
      });
  }

  function showError(err) {
    var el = $('profile-error');
    if (!el) return;
    el.hidden = false;
    el.textContent = '讀取 ' + DATA_URL + ' 失敗（頁面顯示的是內建後備內容）：' + (err && err.message ? err.message : err);
  }

  function init() {
    initCard();
    bindFrontPhoto(PAGE_ID, '');
    window.addEventListener('resize', function () { fitFrontName(); fitVitness(); });

    fetch(DATA_URL, { cache: 'no-cache' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(applyProfile)
      .catch(showError);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
