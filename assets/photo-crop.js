/* Vectoria demo · ID photo cropper（register 同 edit 共用同一個控件）
   比例：ID card 的相框（.vf-portrait）：闊 38cqw、高 = 卡高 61.2cqw（卡 1085×664）→ 38 : 61.2 ≈ 95 : 153（直向，高 = 闊 × 1.6105）。
   規格：來源相 ≥ 400×644 px（= 最細裁切 400 闊 × 644.2 高）；PNG / JPG；原圖 ≤ 20 MB（唔使用戶自己壓）。
   上傳後出一個 38:61.2 直向框：拖框移動、拖右下角縮放；框外遮罩；photo 格即時顯示 low-res 定稿。
   定稿（File，image/jpeg）：輸出闊 = min(800, 裁切區自然闊) 並保證 ≥ 400；高 = 闊 × 61.2/38（400×644 … 800×1288）；
   高質 JPEG，裁切後自動壓到 ≤ 500 KB（逐步降 quality；仍然超就逐步縮輸出闊，最細 400）。 */
(function () {
  'use strict';

  /* 卡面相框比例：.vf-portrait 闊 38cqw、高 = 卡高 = 664/1085 × 100 = 61.2cqw → 38 : 61.2 ≈ 95 : 153 */
  var ASPECT_W = 38;
  var ASPECT_H = 61.2;
  var RATIO = ASPECT_H / ASPECT_W;              /* height = width × RATIO (≈ 1.6105) */
  var MIN_W = 400;                               /* 輸出最細闊 */
  var MIN_H = Math.round(MIN_W * RATIO);          /* 400 × 644：來源／裁切最少要嘅自然高度 */
  var OUT_MAX_W = 800;                           /* 輸出最大闊 → 800 × 1288 */
  var MAX_INPUT_BYTES = 20 * 1024 * 1024;        /* 原圖上限：20 MB（自動壓縮，唔使叫用戶自己壓） */
  var OUT_MAX_BYTES = 500 * 1024;                /* 輸出上限：500 KB（裁切後自動壓） */
  var QUALITIES = [0.92, 0.86, 0.8, 0.72, 0.64, 0.56, 0.48];
  var ACCEPT = /^image\/(png|jpeg)$/i;
  var SPEC = 'Portrait 38:61.2 (the card photo frame) · at least ' + MIN_W + '×' + MIN_H +
    ' px · ' + OUT_MAX_W + '×' + Math.round(OUT_MAX_W * RATIO) + ' recommended';

  function fmtKb(bytes) { return Math.max(1, Math.round(bytes / 1024)) + ' KB'; }

  var LOCKED_NOTE = 'This picture is at the ' + MIN_W + '×' + MIN_H +
    ' px minimum — the crop frame can’t shrink any further, so the whole picture is used.';

  function create(opts) {
    var input = opts.input;
    var mount = opts.mount;
    var preview = opts.preview;
    var info = opts.info;
    var errEl = opts.errEl || null;
    var onChange = opts.onChange || function () {};
    var initialSrc = opts.initialSrc || '';
    var initialInfo = opts.initialInfo || 'No file chosen';
    var initialNote = opts.initialNote || 'Drag the frame to move · drag the corner to resize · card photo frame 38:61.2 (portrait).';

    /* ---------- build DOM ---------- */
    var wrap = document.createElement('div');
    wrap.className = 'crop';
    var stage = document.createElement('div');
    stage.className = 'crop-stage';
    var img = document.createElement('img');
    img.className = 'crop-img';
    img.alt = '';
    img.draggable = false;
    var box = document.createElement('div');
    box.className = 'crop-box';
    box.tabIndex = 0;
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', 'Crop frame — drag to move, drag the corner to resize');
    var grid = document.createElement('span');
    grid.className = 'crop-grid';
    grid.setAttribute('aria-hidden', 'true');
    var handle = document.createElement('span');
    handle.className = 'crop-handle';
    handle.setAttribute('aria-hidden', 'true');
    box.appendChild(grid);
    box.appendChild(handle);
    stage.appendChild(img);
    stage.appendChild(box);
    var note = document.createElement('p');
    note.className = 'crop-note reg-hint';
    note.textContent = initialNote;
    wrap.appendChild(stage);
    wrap.appendChild(note);
    mount.textContent = '';
    mount.appendChild(wrap);

    /* ---------- state ---------- */
    var crop = null;          /* { x, y, w } in display px inside stage；高 = w × RATIO */
    var scale = 1;            /* display px per natural px */
    var natural = { w: 0, h: 0 };
    var dragMode = '';        /* 'move' | 'resize' */
    var dragStart = null;
    var low = document.createElement('canvas');
    low.width = 200;
    low.height = Math.round(200 * RATIO);
    var outCanvas = null;
    var pending = { file: null, meta: null };

    function showError(msg) {
      if (!errEl) return;
      errEl.textContent = msg || '';
      errEl.hidden = !msg;
    }

    function stageW() { return stage.clientWidth || 0; }
    function stageH() { return stage.clientHeight || 0; }
    function maxW() { return Math.min(stageW(), stageH() / RATIO); }
    /* 輸出要 ≥ MIN_W 自然 px → 顯示框最細闊 = MIN_W × scale */
    function minW() { return Math.max(16, Math.min(maxW(), MIN_W * scale)); }

    function clampCrop() {
      var W = stageW(), H = stageH();
      if (!crop || !W || !H) return;
      crop.w = Math.max(minW(), Math.min(crop.w, maxW()));
      crop.x = Math.max(0, Math.min(crop.x, W - crop.w));
      crop.y = Math.max(0, Math.min(crop.y, H - crop.w * RATIO));
    }

    function paint() {
      if (!crop) return;
      box.style.left = crop.x + 'px';
      box.style.top = crop.y + 'px';
      box.style.width = crop.w + 'px';
      box.style.height = (crop.w * RATIO) + 'px';
    }

    function drawLow() {
      if (!crop) return;
      var ctx = low.getContext('2d');
      var nx = crop.x / scale;
      var ny = crop.y / scale;
      var nw = crop.w / scale;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.clearRect(0, 0, low.width, low.height);
      ctx.drawImage(img, nx, ny, nw, nw * RATIO, 0, 0, low.width, low.height);
      try {
        preview.src = low.toDataURL('image/jpeg', 0.82);
        preview.hidden = false;
      } catch (e) { /* ignore */ }
    }

    function commit() {
      if (!crop || !natural.w) return;
      var nw = crop.w / scale;
      var outW = Math.min(OUT_MAX_W, Math.max(MIN_W, Math.round(nw)));
      drawAndEncode(outW);
    }

    function drawAndEncode(outW) {
      var outH = Math.round(outW * RATIO);
      var nw = crop.w / scale;
      outCanvas = document.createElement('canvas');
      outCanvas.width = outW;
      outCanvas.height = outH;
      var ctx = outCanvas.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, crop.x / scale, crop.y / scale, nw, nw * RATIO, 0, 0, outW, outH);
      encode(outCanvas, outW, outH, 0);
    }

    function encode(canvas, outW, outH, qi) {
      canvas.toBlob(function (blob) {
        if (!blob) {
          showError('Photo: could not encode the cropped image.');
          return;
        }
        if (blob.size > OUT_MAX_BYTES) {
          /* 自動壓：先降 quality；quality 用盡就縮輸出闊（最細 MIN_W） */
          if (qi < QUALITIES.length - 1) {
            encode(canvas, outW, outH, qi + 1);
            return;
          }
          if (outW > MIN_W) {
            drawAndEncode(Math.max(MIN_W, Math.round(outW * 0.85)));
            return;
          }
          showError('Photo: could not compress the cropped image to 500 KB or less — please try another picture.');
          return;
        }
        finish(blob, outW, outH);
      }, 'image/jpeg', QUALITIES[qi]);
    }

    function finish(blob, outW, outH) {
      var file;
      try {
        file = new File([blob], 'id-photo.jpg', { type: 'image/jpeg' });
      } catch (e) {
        file = blob;
        file.name = 'id-photo.jpg';
      }
      pending.file = file;
      pending.meta = { width: outW, height: outH, bytes: blob.size, type: 'image/jpeg' };
      if (info) info.textContent = 'id-photo.jpg · ' + outW + ' × ' + outH + ' px · ' + fmtKb(blob.size) + ' (jpg)';
      note.textContent = 'Crop saved at ' + outW + ' × ' + outH + ' px (38:61.2 card photo frame) · JPEG, ' + fmtKb(blob.size) +
        ' (compressed automatically to 500 KB or less). ' +
        (wrap.classList.contains('is-locked')
          ? LOCKED_NOTE
          : 'Drag the frame to move · drag the corner to resize.');
      showError('');
      onChange(file, pending.meta);
    }

    function showInitial() {
      pending.file = null;
      pending.meta = null;
      wrap.classList.remove('is-open');
      wrap.classList.remove('is-locked');
      img.removeAttribute('src');
      crop = null;
      if (initialSrc) {
        preview.src = initialSrc;
        preview.hidden = false;
      } else {
        preview.removeAttribute('src');
        preview.hidden = true;
      }
      if (info) info.textContent = initialInfo;
      note.textContent = initialNote;
      onChange(null, null);
    }

    /* ---------- file in ---------- */
    function onFile(file) {
      showError('');
      if (!file) { showInitial(); return; }
      if (!ACCEPT.test(file.type)) {
        input.value = '';
        showInitial();
        showError('Photo: png or jpg only.');
        return;
      }
      if (file.size > MAX_INPUT_BYTES) {
        input.value = '';
        showInitial();
        showError('Photo: this picture is ' + fmtKb(file.size) + ' — over the 20 MB input limit. Please choose a picture of 20 MB or less.');
        return;
      }
      var url = URL.createObjectURL(file);
      img.onload = function () {
        try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ }
        natural.w = img.naturalWidth;
        natural.h = img.naturalHeight;
        if (natural.w < MIN_W || natural.h < MIN_H) {
          var msg = 'Photo: needs at least ' + MIN_W + ' × ' + MIN_H + ' px for the 38:61.2 card photo frame (this file is ' +
            natural.w + '×' + natural.h + ').';
          input.value = '';
          showInitial();
          showError(msg);
          return;
        }
        /* 開 crop 框、即刻度尺寸（.crop.is-open 一落，layout 已可讀） */
        wrap.classList.add('is-open');
        var W = stageW(), H = stageH();
        scale = W / natural.w;
        var hi = Math.min(W, H / RATIO);
        var lo = Math.min(hi, MIN_W * scale);
        var w = Math.min(hi, Math.max(lo, Math.round(hi * 0.92)));
        crop = {
          w: w,
          x: Math.round((W - w) / 2),
          y: Math.round((H - w * RATIO) / 2)
        };
        clampCrop();
        /* 圖本身已經係最細（400 闊）：冇得再縮 → 隱藏 handle、說明清楚（唔好畀粒死嘅 handle 人撳） */
        wrap.classList.toggle('is-locked', (hi - lo) < 2);
        paint();
        drawLow();
        commit();
      };
      img.onerror = function () {
        try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ }
        input.value = '';
        showInitial();
        showError('Photo: could not read this image.');
      };
      img.src = url;
    }

    /* ---------- drag / resize ---------- */
    /* 右下角 30px 都當 resize 區（唔一定要正中細細粒 handle） */
    function inCorner(e) {
      var r = box.getBoundingClientRect();
      return (r.right - e.clientX) <= 30 && (r.bottom - e.clientY) <= 30;
    }

    function onHover(e) {
      if (dragMode) return;
      var locked = wrap.classList.contains('is-locked');
      box.classList.toggle('is-corner', !locked && inCorner(e));
    }

    function onDown(e) {
      if (!crop) return;
      var locked = wrap.classList.contains('is-locked');
      var isHandle = !locked && ((e.target === handle) || inCorner(e));
      dragMode = isHandle ? 'resize' : 'move';
      var capEl = isHandle ? handle : box;
      dragStart = {
        x: e.clientX,
        y: e.clientY,
        crop: { x: crop.x, y: crop.y, w: crop.w },
        pointerId: e.pointerId,
        capEl: capEl
      };
      box.classList.add('is-dragging');
      try { capEl.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      if (e.preventDefault) e.preventDefault();
    }

    function onMove(e) {
      if (!dragMode || !dragStart) return;
      var dx = e.clientX - dragStart.x;
      var dy = e.clientY - dragStart.y;
      if (dragMode === 'move') {
        crop.x = dragStart.crop.x + dx;
        crop.y = dragStart.crop.y + dy;
      } else {
        /* 保持 38:61.2：闊由 dx（橫）或 dy（直，÷ RATIO）大者決定 */
        var maxWNow = Math.min(stageW() - dragStart.crop.x, (stageH() - dragStart.crop.y) / RATIO);
        crop.w = Math.max(minW(), Math.min(dragStart.crop.w + Math.max(dx, dy / RATIO), maxWNow));
        crop.x = dragStart.crop.x;
        crop.y = dragStart.crop.y;
      }
      clampCrop();
      paint();
      drawLow();
      if (e.preventDefault) e.preventDefault();
    }

    function onUp() {
      if (!dragMode) return;
      try {
        if (dragStart && dragStart.capEl && dragStart.capEl.releasePointerCapture) {
          dragStart.capEl.releasePointerCapture(dragStart.pointerId);
        }
      } catch (err) { /* ignore */ }
      dragMode = '';
      dragStart = null;
      box.classList.remove('is-dragging');
      commit();
    }

    box.addEventListener('pointerdown', onDown);
    box.addEventListener('pointermove', function (e) { onHover(e); onMove(e); });
    box.addEventListener('pointerup', onUp);
    box.addEventListener('pointercancel', onUp);
    box.addEventListener('pointerleave', function () { box.classList.remove('is-corner'); });
    input.addEventListener('change', function () {
      var f = input.files && input.files[0] ? input.files[0] : null;
      if (f) onFile(f);
    });

    /* ---------- initial state ---------- */
    if (initialSrc) {
      preview.src = initialSrc;
      preview.hidden = false;
    } else {
      preview.removeAttribute('src');
      preview.hidden = true;
    }
    if (info) info.textContent = initialInfo;

    return {
      reset: function () { showError(''); showInitial(); },
      clearError: function () { showError(''); },
      showError: showError,
      getFile: function () { return pending.file; },
      /* 已載入的 profile 可換 initial（preview 現有相＋說明）；之後 reset() 會回到這個狀態 */
      setInitial: function (src, text) {
        initialSrc = src || '';
        if (text != null) initialInfo = text;
        if (!pending.file) showInitial();
      }
    };
  }

  window.VectoriaPhoto = {
    create: create,
    ASPECT_W: ASPECT_W,
    ASPECT_H: ASPECT_H,
    MIN_W: MIN_W,
    MIN_H: MIN_H,
    OUT_MAX_W: OUT_MAX_W,
    OUT_MAX_H: Math.round(OUT_MAX_W * RATIO),
    MAX_INPUT_BYTES: MAX_INPUT_BYTES,
    OUT_MAX_BYTES: OUT_MAX_BYTES,
    SPEC: SPEC
  };
})();
