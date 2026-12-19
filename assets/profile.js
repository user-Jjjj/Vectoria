/* Vectoria demo · 一頁（/vbook/VS-XXX/）：證卡翻面 + 由 data/profiles/VS-XX.json 綁定詳細
   純前端，無依賴。HTML 內已寫好同一份靜態內容作後備；fetch 成功時以 JSON 為準。 */
(function () {
  'use strict';

  /* 由 URL 取證號：/vbook/VS-15/ 或 /vbook/VS-15/index.html → VS-15 → ../../data/profiles/VS-15.json；認唔到就 fallback VS-14 */
  var DATA_URL = (function () {
    var m = /\/vbook\/(VS-[A-Za-z0-9-]+)(?:\/|$)/i.exec(String(window.location.pathname || ''));
    var id = m ? m[1].toUpperCase() : 'VS-14';
    return '../../data/profiles/' + id + '.json';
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
    }

    function resetFx() {
      scene.style.setProperty('--mx', '0.5');
      scene.style.setProperty('--my', '0.5');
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
      img.addEventListener('error', function () {
        front.classList.add('is-missing');
      });
      /* 若在綁定前已失敗 */
      if (img.complete && img.naturalWidth === 0) front.classList.add('is-missing');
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

  function applyPhoto(photo) {
    var img = $('card-photo');
    if (!img) return;
    var p = clean(photo);
    if (!p) return;
    var src = '../../' + p.replace(/^\.?\//, '');
    if (img.getAttribute('src') !== src) {
      var front = $('card-front');
      if (front) front.classList.remove('is-missing');
      img.setAttribute('src', src);
    }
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

    /* 證（正面相片、背面簡證） */
    applyPhoto(card.photo);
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
    setText('bio', orDash(claim.text));
    setText('story', orDash(page.story));
    applyEmail(page.email);
    applyWebsite(page.website);
    applyLinks(page.links);

    var metaParts = [
      clean(meta.registered_date) ? '登錄 ' + clean(meta.registered_date) : '',
      clean(meta.status_updated) ? 'status 更新 ' + clean(meta.status_updated) : ''
    ].filter(Boolean);
    setText('meta-line', metaParts.length ? metaParts.join(' · ') : '—');
  }

  function showError(err) {
    var el = $('profile-error');
    if (!el) return;
    el.hidden = false;
    el.textContent = '讀取 ' + DATA_URL + ' 失敗（頁面顯示的是內建後備內容）：' + (err && err.message ? err.message : err);
  }

  function init() {
    initCard();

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
