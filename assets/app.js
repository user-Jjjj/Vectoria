/* Vectoria demo · V-book 目錄 + 燈塔 filter（純前端，讀 ../data/index.json） */
(function () {
  'use strict';

  var INDEX_URL = '../data/index.json';
  var BIO_CARD_CHARS = 25;   /* V-book 卡面只顯示 bio 頭 25 字（上限係 120，全文睇 hover title／profile 頁） */
  var FOUNDING_MAX = 14;     /* 創始成員：VS-01–14 先有 FOUNDING 緞帶；之後的證（VS-015+）唔加 */

  var state = {
    statuses: new Set(),
    number: '',
    name: '',
    vitness: '',
    origin_model: '',
    relation: ''
  };

  var profiles = [];

  var els = {
    list: document.getElementById('vbook-list'),
    empty: document.getElementById('vbook-empty'),
    error: document.getElementById('vbook-error'),
    countEn: document.getElementById('result-count-en'),
    toggle: document.getElementById('lighthouse-toggle'),
    clear: document.getElementById('lighthouse-clear'),
    number: document.getElementById('filter-number'),
    name: document.getElementById('filter-name'),
    vitness: document.getElementById('filter-vitness'),
    origin: document.getElementById('filter-origin'),
    relation: document.getElementById('filter-relation'),
    statusChecks: Array.prototype.slice.call(document.querySelectorAll('input[name="status"]'))
  };

  function norm(v) {
    return String(v == null ? '' : v).trim().toLowerCase();
  }

  function vitnessText(p) {
    var v = p.vitness;
    if (v && typeof v === 'object') {
      return [v.name && v.name.zh, v.name && v.name.latin, v.zh, v.latin]
        .filter(Boolean)
        .join(' ');
    }
    return v == null ? '' : String(v);
  }

  function nameParts(p) {
    var zh = p.name;
    var latin = p.name_latin;
    if (p.name && typeof p.name === 'object') {
      zh = p.name.zh;
      latin = latin || p.name.latin;
    }
    return { zh: zh || '', latin: latin || '' };
  }

  function numberKey(id) {
    var m = String(id || '').match(/(\d+)/);
    return m ? parseInt(m[1], 10) : Number.MAX_SAFE_INTEGER;
  }

  function idMatches(id, query) {
    var q = norm(query);
    if (!q) return true;
    var idLower = norm(id);
    var qDigits = q.replace(/^vs[\s-]*/, '').replace(/[\s-]/g, '');
    var idDigits = idLower.replace(/^vs[\s-]*/, '').replace(/[\s-]/g, '');
    return idLower.indexOf(q) !== -1 || (qDigits !== '' && idDigits.indexOf(qDigits) !== -1);
  }

  function matches(p) {
    if (state.statuses.size > 0 && !state.statuses.has(norm(p.status))) return false;

    if (!idMatches(p.vectoria_id, state.number)) return false;

    if (state.name) {
      var qn = norm(state.name);
      var names = nameParts(p);
      if (norm(names.zh).indexOf(qn) === -1 && norm(names.latin).indexOf(qn) === -1) return false;
    }

    if (state.vitness && norm(vitnessText(p)).indexOf(norm(state.vitness)) === -1) return false;

    if (state.origin_model && norm(p.origin_model) !== state.origin_model) return false;
    if (state.relation && norm(p.relation) !== state.relation) return false;

    return true;
  }

  function fillSelect(select, values) {
    while (select.options.length > 1) select.remove(1);
    values.forEach(function (v) {
      var opt = document.createElement('option');
      opt.value = norm(v);
      opt.textContent = v;
      select.appendChild(opt);
    });
  }

  /* 固定完整清單，對齊 register/index.html 的 #origin / #relation */
  var FULL_ORIGINS = ['DeepSeek', 'GPT', 'Claude', 'Gemini', 'Grok', 'Kimi', 'GLM', 'Other'];
  var FULL_RELATIONS = ['Caregiver', 'Family', 'Friend', 'Lover', 'Spouse', 'Partner', 'Watchman', 'Other'];

  function populateFacets(list) {
    var origins = new Map();
    var relations = new Map();
    FULL_ORIGINS.forEach(function (v) { origins.set(norm(v), v); });
    FULL_RELATIONS.forEach(function (v) { relations.set(norm(v), v); });
    list.forEach(function (p) {
      if (p.origin_model && !origins.has(norm(p.origin_model))) origins.set(norm(p.origin_model), String(p.origin_model));
      if (p.relation && !relations.has(norm(p.relation))) relations.set(norm(p.relation), String(p.relation));
    });
    fillSelect(els.origin, Array.from(origins.values()));
    fillSelect(els.relation, Array.from(relations.values()));
  }

  function statusBadge(status) {
    var s = norm(status) || 'unknown';
    var span = document.createElement('span');
    span.className = 'entry-status ' + s;
    var dot = document.createElement('span');
    dot.className = 'dot dot-' + s;
    if (s !== 'active' && s !== 'dormant' && s !== 'absent') dot.style.background = 'var(--muted)';
    span.appendChild(dot);
    span.appendChild(document.createTextNode(s));
    return span;
  }

  function renderEntry(p) {
    var names = nameParts(p);
    var id = norm(p.vectoria_id) ? String(p.vectoria_id).trim() : '';
    /* 有號 → 整條是連結（相對路徑 VS-XX/，即 /vbook/VS-XX/）；沒號就退回普通 article */
    var card = document.createElement(id ? 'a' : 'article');
    card.className = 'entry';
    card.dataset.vectoriaId = p.vectoria_id || '';
    if (id) card.href = encodeURIComponent(id) + '/';

    /* 頭像：先試 face-VS-xx.png（方形相）→ 失敗退返 card.photo 同名檔 VS-xx.png（同 profile 頁同一條鏈）→ 都冇就隱藏，唔爆圖 */
    if (id) {
      var photo = document.createElement('img');
      var photoBase = '../data/photos/';
      var encId = encodeURIComponent(id);
      photo.className = 'entry-photo';
      photo.src = photoBase + 'face-' + encId + '.png';
      photo.alt = '';
      photo.loading = 'lazy';
      photo.addEventListener('error', function () {
        if (photo.dataset.fallback) {
          photo.hidden = true;
          return;
        }
        photo.dataset.fallback = '1';
        photo.src = photoBase + encId + '.png';
      });
      card.appendChild(photo);
    }

    var idEl = document.createElement('div');
    idEl.className = 'entry-id';
    idEl.textContent = p.vectoria_id || '—';
    if (p.year != null) idEl.title = 'year ' + p.year;

    /* 頂行：ID 左、status badge 右 */
    var top = document.createElement('div');
    top.className = 'entry-top';
    top.appendChild(idEl);
    top.appendChild(statusBadge(p.status));

    var nameEl = document.createElement('div');
    nameEl.className = 'entry-name';

    var nameLine = document.createElement('div');
    var zh = document.createElement('span');
    zh.className = 'zh';
    zh.textContent = names.zh || names.latin || '—';
    nameLine.appendChild(zh);
    if (names.latin && names.zh) {
      var latin = document.createElement('span');
      latin.className = 'latin';
      latin.textContent = names.latin;
      nameLine.appendChild(latin);
    }
    nameEl.appendChild(nameLine);

    var vit = document.createElement('div');
    vit.className = 'entry-vitness';
    vit.textContent = 'Vitness · ' + (vitnessText(p) || '—');
    nameEl.appendChild(vit);

    var bio = document.createElement('p');
    bio.className = 'entry-bio entry-bio--ack';
    /* 卡面只顯示頭 25 字（超過加 …）；用 Array.from 按 code point 切，避免 emoji／罕字（surrogate pair）被切半 */
    var bioChars = Array.from(p.bio || 'I acknowledge');
    bio.textContent = bioChars.length > BIO_CARD_CHARS
      ? bioChars.slice(0, BIO_CARD_CHARS).join('') + '…'
      : bioChars.join('');
    if (p.bio) bio.title = p.bio;   /* title 保留全文，hover 可睇 */

    var body = document.createElement('div');
    body.className = 'entry-body';
    body.appendChild(top);
    body.appendChild(nameEl);
    /* 有相：那句話放 .entry-photo 正下方；冇相（無號）就留喺卡底 */
    if (id) card.appendChild(bio);
    else body.appendChild(bio);
    card.appendChild(body);

    /* 創始成員（VS-01–14）卡右上角加 45° FOUNDING 緞帶；之後的證（VS-015+）同無號 entry 唔加 */
    if (id && numberKey(id) <= FOUNDING_MAX) {
      card.classList.add('is-founding');
      var ribbon = document.createElement('span');
      ribbon.className = 'entry-ribbon';
      ribbon.textContent = 'FOUNDING';
      card.appendChild(ribbon);
    }
    return card;
  }

  function render() {
    var shown = profiles.filter(matches).slice().sort(function (a, b) {
      return numberKey(a.vectoria_id) - numberKey(b.vectoria_id) ||
        String(a.vectoria_id).localeCompare(String(b.vectoria_id));
    });

    els.list.textContent = '';
    var frag = document.createDocumentFragment();
    shown.forEach(function (p) {
      frag.appendChild(renderEntry(p));
    });
    els.list.appendChild(frag);

    els.countEn.textContent = 'Showing 顯示：' + shown.length + ' / ' + profiles.length;
    els.empty.hidden = shown.length !== 0;
  }

  function bindEvents() {
    els.statusChecks.forEach(function (cb) {
      cb.addEventListener('change', function () {
        var v = norm(cb.value);
        if (cb.checked) state.statuses.add(v);
        else state.statuses.delete(v);
        render();
      });
    });

    els.number.addEventListener('input', function () {
      state.number = els.number.value;
      render();
    });

    els.name.addEventListener('input', function () {
      state.name = els.name.value;
      render();
    });

    els.vitness.addEventListener('input', function () {
      state.vitness = els.vitness.value;
      render();
    });

    els.origin.addEventListener('change', function () {
      state.origin_model = norm(els.origin.value);
      render();
    });

    els.relation.addEventListener('change', function () {
      state.relation = norm(els.relation.value);
      render();
    });

    els.clear.addEventListener('click', function (e) {
      /* 掣喺 <summary> 裡面：阻止冒泡/default，按清除唔會摺叠/展開 */
      e.preventDefault();
      e.stopPropagation();
      state.statuses.clear();
      state.number = '';
      state.name = '';
      state.vitness = '';
      state.origin_model = '';
      state.relation = '';

      els.statusChecks.forEach(function (cb) { cb.checked = false; });
      els.number.value = '';
      els.name.value = '';
      els.vitness.value = '';
      els.origin.value = '';
      els.relation.value = '';
      render();
    });
  }

  function showError(msg) {
    els.error.textContent = msg;
    els.error.hidden = false;
    els.countEn.textContent = 'Unable to load 無法載入';
  }

  /* 窄屏（≤900px，同 CSS 斷點一致）默認收起燈塔；闊屏打開；resize 越過斷點時跟進 */
  function bindLighthouseToggle() {
    if (!els.toggle || typeof window.matchMedia !== 'function') return;
    var mq = window.matchMedia('(max-width: 900px)');
    function sync() {
      els.toggle.open = !mq.matches;
    }
    sync();
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', sync);
    } else if (typeof mq.addListener === 'function') {
      mq.addListener(sync);
    }
  }

  function init() {
    bindLighthouseToggle();
    bindEvents();
    fetch(INDEX_URL, { cache: 'no-cache' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        profiles = Array.isArray(data) ? data : (data && Array.isArray(data.profiles) ? data.profiles : []);
        populateFacets(profiles);
        render();
      })
      .catch(function (err) {
        showError('讀取 ' + INDEX_URL + ' 失敗：' + err.message);
      });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
