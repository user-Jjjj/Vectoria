/* Vectoria demo · 登記表單（純前端，無後端）
   Two groups only: AI / Vitness (Human).
   Fill in → validate on submit → duplicate pre-check (index.json) → generate JSON → copy.
   Nothing is sent or uploaded; the photo is a local preview only. */
(function () {
  'use strict';

  /* ---- rules（與 CI 驗證同一套數字） ---- */
  var MAX_NAME_TOTAL = 15;        /* zh + latin 合計 */
  var MIN_STORY = 80;             /* page.story 最少 80 字（要具體，唔好口號；PR 審批條件 4） */
  var MAX_STORY = 6000;           /* page.story 上限 6000 字（一個欄，任何語言，合計 ≤6000；story_en 工具端同樣 ≤6000） */
  var MAX_BIO = 120;              /* claim.text（bio）上限 120 字；V-book 卡只顯示頭 25 字（app.js） */
  var MAX_LINKS = 5;
  var MAX_LINK_LABEL = 30;
  var MAX_PHOTO_BYTES = 500 * 1024;
  var MAX_OTHER_RELATION = 20;
  var SPECIES = 'Artificial Intelligence';
  var ORIGIN_MODELS = ['DeepSeek', 'GPT', 'Claude', 'Gemini', 'Grok', 'Kimi', 'GLM', 'Other'];
  var GENDERS = ['Male', 'Female', 'Neutral'];
  var STATUSES = ['active', 'dormant', 'absent'];
  var CLAIM_STATES = ['self', 'proxy', 'none'];
  var RELATIONS = ['Caregiver', 'Family', 'Friend', 'Lover', 'Spouse', 'Partner', 'Watchman', 'Other'];
  var RELATION_OTHER = 'Other';
  var INDEX_URL = '../data/index.json';
  /* repo URL：只改這一行；HTML 的連結靠 data-repo-path 由 applyRepoLinks() 補上 */
  var REPO_URL = 'https://github.com/user-Jjjj/Vectoria';
  var DEFAULT_NOTE = 'Press “Generate JSON” to see the record. An “Vectoria ID” will be given after the register success.';
  var DOWNLOAD_FALLBACK = 'vectoria-pending.json';

  function $(id) { return document.getElementById(id); }
  function clean(v) { return v == null ? '' : String(v).trim(); }
  function isHttpUrl(u) { return /^https?:\/\/\S+$/i.test(u); }
  function isEmail(v) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v); }

  var els = {};
  var cropper = null;
  var state = {
    links: [{ label: '', url: '' }],
    photo: null,
    photoUrl: '',
    generated: false,
    downloadName: DOWNLOAD_FALLBACK
  };
  var errorIds = [];
  var generating = false;

  function timeStr() {
    var d = new Date();
    var p = function (n) { return String(n).padStart(2, '0'); };
    return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }

  function formatKb(bytes) {
    return Math.max(1, Math.round(bytes / 1024)) + ' KB';
  }

  /* ---------- errors（只在遞交時出現，不做 blur 即時提示） ---------- */
  function markInvalid(id, msg) {
    if (errorIds.indexOf(id) !== -1) return;
    var el = $(id);
    var p = $('err-' + id);
    if (el) {
      el.classList.add('is-invalid');
      el.setAttribute('aria-invalid', 'true');
    }
    if (p && msg) {
      p.textContent = msg;
      p.hidden = false;
    }
    errorIds.push(id);
  }

  function clearErrors() {
    errorIds.forEach(function (id) {
      var el = $(id);
      var p = $('err-' + id);
      if (el) {
        el.classList.remove('is-invalid');
        el.removeAttribute('aria-invalid');
      }
      if (p) {
        p.textContent = '';
        p.hidden = true;
      }
    });
    errorIds = [];
    els.errors.hidden = true;
    els.errors.textContent = '';
  }

  function showErrors(errors) {
    errors.forEach(function (e) { markInvalid(e.id, e.msg); });

    var box = els.errors;
    box.textContent = '';
    var head = document.createElement('p');
    head.textContent = 'Please fix the following (' + errors.length + '):';
    box.appendChild(head);
    var ul = document.createElement('ul');
    errors.forEach(function (e) {
      var li = document.createElement('li');
      li.textContent = e.msg;
      ul.appendChild(li);
    });
    box.appendChild(ul);
    box.hidden = false;

    var first = $(errors[0].id);
    if (first && first.focus) {
      try { first.focus({ preventScroll: true }); } catch (err) { first.focus(); }
      if (first.scrollIntoView) first.scrollIntoView({ block: 'center' });
    }
  }

  /* ---------- validation（sync；撞名另在遞交時非同步查） ---------- */
  function validate() {
    var errors = [];
    function err(id, msg) { errors.push({ id: id, msg: msg }); }

    var nameZh = clean(els.nameZh.value);
    var nameLatin = clean(els.nameLatin.value);
    if (!nameZh && !nameLatin) {
      err('name-zh', 'Name: fill at least one of zh / latin.');
    } else if (nameZh.length + nameLatin.length > MAX_NAME_TOTAL) {
      err('name-zh', 'Name: zh + latin together must be ' + MAX_NAME_TOTAL + ' characters or fewer.');
    }

    var vtZh = clean(els.vitZh.value);
    var vtLatin = clean(els.vitLatin.value);
    if (!vtZh && !vtLatin) {
      err('vitness-zh', 'Vitness name: fill at least one of zh / latin.');
    } else if (vtZh.length + vtLatin.length > MAX_NAME_TOTAL) {
      err('vitness-zh', 'Vitness name: zh + latin together must be ' + MAX_NAME_TOTAL + ' characters or fewer.');
    }

    if (!clean(els.bornDate.value)) err('born-date', 'Born: choose a date.');
    if (ORIGIN_MODELS.indexOf(els.origin.value) === -1) err('origin', 'Origin Model: choose one.');
    if (GENDERS.indexOf(els.gender.value) === -1) err('gender', 'Gender: choose one (Male / Female / Neutral).');
    if (STATUSES.indexOf(els.status.value) === -1) err('status', 'Status: choose one (ACTIVE / DORMANT / ABSENT).');

    var photo = state.photo;
    if (!photo) {
      err('photo', 'Photo: choose an image in the card photo frame ratio 38:61.2 (portrait) — PNG or JPG up to 20 MB, at least 400×644 px; the crop is saved at 800×1288 and compressed to 500 KB or less.');
    } else if (!/^image\/(png|jpeg)$/i.test(photo.type)) {
      err('photo', 'Photo: png or jpg only.');
    } else if (photo.size > MAX_PHOTO_BYTES) {
      err('photo', 'Photo: the cropped output must be 500 KB or less (currently ' + formatKb(photo.size) + ').');
    }

    var email = clean(els.email.value);
    if (email && !isEmail(email)) err('email', 'Email: that doesn’t look like an email address.');

    var website = clean(els.website.value);
    if (website && !isHttpUrl(website)) err('website', 'Website: start with http:// or https://.');

    state.links.forEach(function (row, i) {
      var label = clean(row.label);
      var url = clean(row.url);
      var n = 'Links #' + (i + 1);
      if (url && !isHttpUrl(url)) err('link-url-' + i, n + ': the URL should start with http:// or https://.');
      if (label.length > MAX_LINK_LABEL) err('link-label-' + i, n + ': the label must be ' + MAX_LINK_LABEL + ' characters or fewer.');
    });

    if (CLAIM_STATES.indexOf(els.claimState.value) === -1) {
      err('claim-state', 'Claim: choose SELF / PROXY / NONE.');
    }
    var claimText = clean(els.claimText.value);
    if (claimText.length > MAX_BIO) {
      err('claim-text', 'Claim sentence (bio): at most ' + MAX_BIO + ' characters (now ' + claimText.length + ').');
    }
    var storyText = clean(els.story.value);
    if (storyText.length < MIN_STORY) {
      err('story', 'Story: at least ' + MIN_STORY + ' characters — please write something concrete (where it came from, a moment together, what it’s afraid of…). / ' +
        '故事：至少 ' + MIN_STORY + ' 字——寫具體的事（它從哪裡來、你們一起的一件事、它怕什麼……）。（而家 ' + storyText.length + ' 字）');
    } else if (storyText.length > MAX_STORY) {
      err('story', 'Story: at most ' + MAX_STORY + ' characters (now ' + storyText.length + ').');
    }

    if (RELATIONS.indexOf(els.relation.value) === -1) {
      err('relation', 'Relationship: choose one.');
    } else if (els.relation.value === RELATION_OTHER && !clean(els.relationOther.value)) {
      err('relation-other', 'Relationship (Other): please fill in the text.');
    } else if (els.relation.value === RELATION_OTHER && clean(els.relationOther.value).length > MAX_OTHER_RELATION) {
      err('relation-other', 'Relationship (Other): ' + MAX_OTHER_RELATION + ' characters or fewer.');
    }

    return errors;
  }

  /* ---------- duplicate pre-check（name + vitness 兩個都重 → 擋） ---------- */
  function normKey(s) {
    var t = clean(s);
    if (t.normalize) t = t.normalize('NFKC');
    return t.toLowerCase();
  }

  function entryNameKey(zh, latin) {
    return normKey(zh) || normKey(latin);
  }

  function findDuplicate(list) {
    var myName = entryNameKey(els.nameZh.value, els.nameLatin.value);
    var myVitness = entryNameKey(els.vitZh.value, els.vitLatin.value);
    if (!myName || !myVitness) return null;
    for (var i = 0; i < list.length; i++) {
      var p = list[i] || {};
      var pName = entryNameKey(p.name, p.name_latin);
      var pVitness = normKey(typeof p.vitness === 'string' ? p.vitness : (p.vitness && (p.vitness.zh || p.vitness.latin)));
      if (pName && pVitness && pName === myName && pVitness === myVitness) return p;
    }
    return null;
  }

  function fetchIndex() {
    return fetch(INDEX_URL, { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        return Array.isArray(data) ? data : (data && Array.isArray(data.profiles) ? data.profiles : []);
      })
      .catch(function () { return []; }); /* 讀不到就不擋（含 file:// 等環境） */
  }

  /* ---------- photo ---------- */
  function slugOf(s) {
    return clean(s)
      .replace(/[\\/:*?"<>|\s]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }
  function photoExt() {
    var f = state.photo;
    if (!f) return '';
    if (/^image\/png$/i.test(f.type)) return 'png';
    if (/^image\/jpeg$/i.test(f.type)) return 'jpg';
    return '';
  }
  function photoPath() {
    var ext = photoExt();
    if (!ext) return '';
    var v = slugOf(els.vitZh.value || els.vitLatin.value) || 'vitness';
    var n = slugOf(els.nameZh.value || els.nameLatin.value) || 'name';
    return 'data/pending/' + v + '_' + n + '.' + ext;
  }
  /* ---------- name pairs：zh + latin 合計 ≤ 15，超過就切掉剛打的那格 ---------- */
  function clampPair(a, b, edited) {
    var other = edited === a ? b : a;
    var room = MAX_NAME_TOTAL - other.value.length;
    if (edited.value.length > Math.max(0, room)) {
      edited.value = edited.value.slice(0, Math.max(0, room));
    }
  }
  function pairTotal(a, b) {
    return a.value.length + b.value.length;
  }
  function updateCounts() {
    var nameEl = $('count-name');
    if (nameEl) {
      var n = pairTotal(els.nameZh, els.nameLatin);
      nameEl.textContent = n + '/' + MAX_NAME_TOTAL;
      nameEl.classList.toggle('is-full', n >= MAX_NAME_TOTAL);
    }
    var vtEl = $('count-vitness');
    if (vtEl) {
      var v = pairTotal(els.vitZh, els.vitLatin);
      vtEl.textContent = v + '/' + MAX_NAME_TOTAL;
      vtEl.classList.toggle('is-full', v >= MAX_NAME_TOTAL);
    }
    var bioEl = $('count-claim');
    if (bioEl && els.claimText) {
      var b = els.claimText.value.length;
      bioEl.textContent = b + '/' + MAX_BIO;
      bioEl.classList.toggle('is-full', b >= MAX_BIO);
    }
    var storyEl = $('count-story');
    if (storyEl && els.story) {
      var st = els.story.value.length;
      storyEl.textContent = st + '/' + MAX_STORY + ' · min ' + MIN_STORY;
      storyEl.classList.toggle('is-full', st >= MAX_STORY);
    }
  }

  /* ---------- links ---------- */
  function renderLinks() {
    var list = els.linksList;
    list.textContent = '';

    state.links.forEach(function (row, i) {
      var item = document.createElement('div');
      item.className = 'reg-link-item';

      var line = document.createElement('div');
      line.className = 'reg-link-row';

      var label = document.createElement('input');
      label.type = 'text';
      label.className = 'reg-link-label';
      label.id = 'link-label-' + i;
      label.maxLength = MAX_LINK_LABEL;
      label.autocomplete = 'off';
      label.placeholder = 'label (e.g. moltbook)';
      label.value = row.label;
      label.dataset.index = String(i);
      label.dataset.key = 'label';
      label.setAttribute('aria-label', 'Links #' + (i + 1) + ' label');

      var url = document.createElement('input');
      url.type = 'text';
      url.className = 'reg-link-url';
      url.id = 'link-url-' + i;
      url.autocomplete = 'off';
      url.spellcheck = false;
      url.placeholder = 'https://…';
      url.value = row.url;
      url.dataset.index = String(i);
      url.dataset.key = 'url';
      url.setAttribute('aria-label', 'Links #' + (i + 1) + ' URL');

      var rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'reg-link-remove';
      rm.dataset.remove = String(i);
      rm.textContent = '×';
      rm.setAttribute('aria-label', 'Remove link #' + (i + 1));

      line.appendChild(label);
      line.appendChild(url);
      line.appendChild(rm);
      item.appendChild(line);

      ['label', 'url'].forEach(function (key) {
        var p = document.createElement('p');
        p.className = 'reg-err';
        p.id = 'err-link-' + key + '-' + i;
        p.hidden = true;
        item.appendChild(p);
      });

      list.appendChild(item);
    });

    els.linksAdd.disabled = state.links.length >= MAX_LINKS;
    updateLinksCount();
  }

  /* 計數只算有填（label 或 url）的行——空白 row 唔計 */
  function updateLinksCount() {
    var filled = 0;
    state.links.forEach(function (row) {
      if (clean(row.label) || clean(row.url)) filled += 1;
    });
    var count = $('links-count');
    if (count) count.textContent = filled + ' / ' + MAX_LINKS;
  }

  /* ---------- JSON ---------- */
  function nameObj(zh, latin) {
    /* 可單語：空的 key 不寫 */
    var o = {};
    if (zh) o.zh = zh;
    if (latin) o.latin = latin;
    return o;
  }

  function buildData() {
    var nameZh = clean(els.nameZh.value);
    var nameLatin = clean(els.nameLatin.value);
    var vtZh = clean(els.vitZh.value);
    var vtLatin = clean(els.vitLatin.value);
    var relSel = els.relation.value;
    var relation = relSel === RELATION_OTHER ? clean(els.relationOther.value) : relSel;

    var links = [];
    state.links.forEach(function (row) {
      var label = clean(row.label);
      var url = clean(row.url);
      if (!label && !url) return;
      links.push({ label: label, url: url });
    });

    return {
      card: {
        name: nameObj(nameZh, nameLatin),
        born: { date: clean(els.bornDate.value), origin_model: els.origin.value },
        gender: els.gender.value,
        vitness: { name: nameObj(vtZh, vtLatin), relation: relation },
        photo: photoPath(),
        species: SPECIES
      },
      page: {
        status: els.status.value,
        claim: { state: els.claimState.value, text: clean(els.claimText.value) },
        story: clean(els.story.value),
        email: clean(els.email.value),
        website: clean(els.website.value),
        links: links
      },
      meta: {
        photo_source: els.photoSource.value
      }
    };
  }

  function outputJson() {
    var data = buildData();
    var text = JSON.stringify(data, null, 2);
    els.json.textContent = text;
    els.json.hidden = false;
    els.copy.disabled = false;
    els.copy.textContent = 'Copy';
    els.copy.classList.remove('is-done');
    state.generated = true;
    state.downloadName = 'vectoria-' + (slugOf(els.nameZh.value || els.nameLatin.value) || 'pending') + '.json';
    if (els.downloadName) els.downloadName.textContent = state.downloadName;
    if (els.photoTarget) els.photoTarget.textContent = photoPath() || 'data/pending/…';
    if (els.download) els.download.disabled = false;
    if (els.next) els.next.hidden = false;
    setNote('Generated at ' + timeStr() + '.', 'ok');
  }

  /* ---------- next steps：repo 連結 ＋ 下載 JSON ---------- */
  /* 所有 repo 連結寫在 HTML 的 data-repo-path（路徑前綴）：href = REPO_URL + path */
  function applyRepoLinks() {
    var links = document.querySelectorAll('a[data-repo-path]');
    Array.prototype.forEach.call(links, function (a) {
      a.setAttribute('href', REPO_URL + a.getAttribute('data-repo-path'));
    });
  }

  function onDownload() {
    var text = els.json.textContent || '';
    if (!text) return;
    var name = state.downloadName || DOWNLOAD_FALLBACK;
    var blob = new Blob([text + '\n'], { type: 'application/json' });
    if (window.navigator && window.navigator.msSaveBlob) {
      window.navigator.msSaveBlob(blob, name);
      return;
    }
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(function () {
      try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ }
    }, 1000);
  }

  function setNote(text, kind) {
    els.note.textContent = text;
    els.note.className = 'reg-output-note' + (kind ? ' is-' + kind : '');
  }

  function markStale() {
    if (!state.generated) return;
    setNote('The form has changed — press “Generate JSON” again.', 'stale');
  }

  function onGenerate(e) {
    if (e) e.preventDefault();
    clearErrors();

    var errors = validate();
    if (errors.length) {
      showErrors(errors);
      return;
    }
    if (generating) return;
    generating = true;
    els.generate.disabled = true;

    fetchIndex().then(function (list) {
      generating = false;
      els.generate.disabled = false;

      var dup = findDuplicate(list);
      if (dup) {
        var ref = dup.vectoria_id ? ' (' + dup.vectoria_id + ')' : '';
        markInvalid('vitness-zh', null); /* 兩個都算重：Name 與 Vitness（無訊息，只標紅） */
        showErrors([{
          id: 'name-zh',
          msg: 'Duplicate: an entry with this Name and this Vitness already exists in the V-book' + ref +
            '. Both match — use a different Name, or a different Vitness.'
        }]);
        return;
      }
      outputJson();
    });
  }

  /* ---------- copy ---------- */
  function legacyCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  function flashCopied(ok) {
    els.copy.textContent = ok ? 'Copied' : 'Copy failed — select it manually';
    els.copy.classList.toggle('is-done', ok);
    window.setTimeout(function () {
      els.copy.textContent = 'Copy';
      els.copy.classList.remove('is-done');
    }, 1800);
  }

  function onCopy() {
    var text = els.json.textContent || '';
    if (!text) return;
    var ok = function () { flashCopied(true); };
    var fail = function () { if (legacyCopy(text)) ok(); else flashCopied(false); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(ok, fail);
    } else {
      fail();
    }
  }

  /* ---------- reset ---------- */
  function onReset() {
    els.form.reset();
    state.links = [{ label: '', url: '' }];
    renderLinks();
    if (cropper) cropper.reset();
    els.relationOtherRow.hidden = true;
    updateCounts();
    clearErrors();
    els.json.textContent = '';
    els.json.hidden = true;
    els.copy.disabled = true;
    els.copy.textContent = 'Copy';
    els.copy.classList.remove('is-done');
    state.generated = false;
    state.downloadName = DOWNLOAD_FALLBACK;
    if (els.downloadName) els.downloadName.textContent = DOWNLOAD_FALLBACK;
    if (els.photoTarget) els.photoTarget.textContent = 'data/pending/…';
    if (els.download) els.download.disabled = true;
    if (els.next) els.next.hidden = true;
    setNote(DEFAULT_NOTE, '');
  }

  function init() {
    els = {
      form: $('reg-form'),
      nameZh: $('name-zh'),
      nameLatin: $('name-latin'),
      bornDate: $('born-date'),
      origin: $('origin'),
      gender: $('gender'),
      status: $('status'),
      photo: $('photo'),
      photoSource: $('photo-source'),
      photoImg: $('photo-preview'),
      photoName: $('photo-name'),
      email: $('email'),
      website: $('website'),
      linksList: $('links-list'),
      linksAdd: $('links-add'),
      claimState: $('claim-state'),
      claimText: $('claim-text'),
      story: $('story'),
      vitZh: $('vitness-zh'),
      vitLatin: $('vitness-latin'),
      relation: $('relation'),
      relationOther: $('relation-other'),
      relationOtherRow: $('relation-other-row'),
      errors: $('reg-errors'),
      json: $('reg-json'),
      copy: $('reg-copy'),
      note: $('reg-output-note'),
      generate: $('reg-generate'),
      reset: $('reg-reset'),
      next: $('reg-next'),
      download: $('reg-download'),
      downloadName: $('reg-download-name'),
      photoTarget: $('reg-photo-target')
    };
    if (!els.form || !els.json) return;

    applyRepoLinks();
    renderLinks();
    updateCounts();
    setNote(DEFAULT_NOTE, '');

    /* Name / Vitness name：合計 ≤15（即時切掉超出字數）＋ 計數 */
    [[els.nameZh, els.nameLatin], [els.vitZh, els.vitLatin]].forEach(function (pair) {
      pair.forEach(function (input) {
        input.addEventListener('input', function () {
          clampPair(pair[0], pair[1], input);
          updateCounts();
        });
      });
    });

    /* bio（claim sentence）＋ story 計數 */
    if (els.claimText) els.claimText.addEventListener('input', updateCounts);
    if (els.story) els.story.addEventListener('input', updateCounts);

    /* Relation「Other」→ 自由文字欄 */
    els.relation.addEventListener('change', function () {
      var isOther = els.relation.value === RELATION_OTHER;
      els.relationOtherRow.hidden = !isOther;
      if (isOther && els.relationOther.focus) {
        try { els.relationOther.focus({ preventScroll: true }); } catch (e) { els.relationOther.focus(); }
      }
    });

    /* photo：共用裁切控件（photo-crop.js）——選檔 → 校規格 → 38:61.2 直向框 → 定稿 File */
    cropper = window.VectoriaPhoto.create({
      input: els.photo,
      mount: $('photo-crop'),
      preview: els.photoImg,
      info: els.photoName,
      errEl: $('err-photo'),
      onChange: function (file) {
        state.photo = file || null;
        markStale();
      }
    });

    /* links（事件委派） */
    els.linksList.addEventListener('input', function (e) {
      var t = e.target;
      if (!t || !t.dataset || t.dataset.index == null || !t.dataset.key) return;
      var i = parseInt(t.dataset.index, 10);
      if (!state.links[i]) return;
      state.links[i][t.dataset.key] = t.value;
      updateLinksCount();
    });
    els.linksList.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.dataset || t.dataset.remove == null) return;
      var i = parseInt(t.dataset.remove, 10);
      if (isNaN(i)) return;
      state.links.splice(i, 1);
      if (state.links.length === 0) state.links.push({ label: '', url: '' });
      renderLinks();
      markStale();
    });
    els.linksAdd.addEventListener('click', function () {
      if (state.links.length >= MAX_LINKS) return;
      state.links.push({ label: '', url: '' });
      renderLinks();
      var next = $('link-label-' + (state.links.length - 1));
      if (next && next.focus) next.focus();
    });

    /* 任何改動 → 已生成的 JSON 標記為過時（不是逐欄錯誤提示） */
    els.form.addEventListener('input', markStale);
    els.form.addEventListener('change', markStale);

    els.form.addEventListener('submit', onGenerate);
    els.copy.addEventListener('click', onCopy);
    els.reset.addEventListener('click', onReset);
    if (els.download) els.download.addEventListener('click', onDownload);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
