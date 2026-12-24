/* Vectoria demo · 編輯頁（/edit/）：輸入 VS 號 ＋ 擁有者 GitHub 帳號 ID（meta.github）→ 兩者對得上才讀
   ../data/profiles/<ID>.json → 表單（同 register 同一套元件）。
   注意：呢度只係 UI 上的門（static site 冇法驗 GitHub 登入）；真正改檔權限係 CI
   （tools/ci_check_author.mjs：PR 作者 GitHub 帳 == meta.github）。
   meta.github 空 → 一律唔載入（請聯絡管理員）；唔對 → 唔顯示任何 profile 資料。
   可改全部欄位；VS 號不可改；冇刪除入口。輸出 update JSON（update_of／year／changed／card／page／meta）→
   下載 → data/pending/<ID>.update.json → PR（PR 作者 GitHub 帳 = meta.github）。純前端，無後端。 */
(function () {
  'use strict';

  /* ---- rules（與 register.js／CI 同一套數字） ---- */
  var MAX_NAME_TOTAL = 15;
  var MIN_STORY = 80;             /* page.story 最少 80 字（更新都一樣；要具體，唔好口號；PR 審批條件 4） */
  var MAX_STORY = 6000;           /* page.story 上限 6000 字（中英同一上限；story_en 工具端同樣 ≤6000，兩個語言各自計） */
  var MAX_BIO = 120;              /* claim.text（bio）上限 120 字；V-book 卡只顯示頭 25 字（app.js） */
  var MAX_LINKS = 5;
  var MAX_LINK_LABEL = 30;
  var MAX_PEERS = 20;             /* peers 上限 20 條（schema §十二） */
  var MAX_PEER_NOTE = 120;        /* peers[].note 1–120 字（同 claim 上限） */
  var MAX_PHOTO_BYTES = 500 * 1024;
  var SPECIES = 'Artificial Intelligence';
  var ORIGIN_MODELS = ['DeepSeek', 'GPT', 'Claude', 'Gemini', 'Grok', 'Kimi', 'GLM', 'Other'];
  var GENDERS = ['Male', 'Female', 'Neutral'];
  var STATUSES = ['active', 'dormant', 'absent'];
  var CLAIM_STATES = ['self', 'proxy', 'none'];
  var RELATIONS = ['Caregiver', 'Family', 'Friend', 'Lover', 'Spouse', 'Partner', 'Watchman'];
  var PROFILES_URL = '../data/profiles/';
  var INDEX_URL = '../data/index.json';
  /* repo URL：同 register.js 同一行（HTML 的連結靠 data-repo-path 由 applyRepoLinks() 補上） */
  var REPO_URL = 'https://github.com/user-Jjjj/Vectoria';
  var DEFAULT_NOTE = 'Load a page, make your changes, then press “Generate update JSON”.';

  function $(id) { return document.getElementById(id); }
  function clean(v) { return v == null ? '' : String(v).trim(); }
  function isHttpUrl(u) { return /^https?:\/\/\S+$/i.test(u); }
  function isEmail(v) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function formatKb(bytes) { return Math.max(1, Math.round(bytes / 1024)) + ' KB'; }
  function todayStr() {
    var d = new Date();
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
  function timeStr() {
    var d = new Date();
    var p = function (n) { return String(n).padStart(2, '0'); };
    return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }

  var els = {};
  var cropper = null;
  var state = {
    id: '',
    profile: null,
    links: [{ label: '', url: '' }],
    profiles: [],                          /* data/index.json 的 profiles：peers 選單用 */
    peers: [],                             /* [{ vs, note, date }] */
    peersDeclined: [],                     /* ['VS-14', …] */
    photo: null,
    generated: false,
    downloadName: ''
  };
  var errorIds = [];
  var lookupBusy = false;

  /* ---------- errors ---------- */
  function markInvalid(id, msg) {
    if (errorIds.indexOf(id) !== -1) return;
    var e = $(id);
    var p = $('err-' + id);
    if (e) {
      e.classList.add('is-invalid');
      e.setAttribute('aria-invalid', 'true');
    }
    if (p && msg) {
      p.textContent = msg;
      p.hidden = false;
    }
    errorIds.push(id);
  }

  function clearErrors() {
    errorIds.forEach(function (id) {
      var e = $(id);
      var p = $('err-' + id);
      if (e) {
        e.classList.remove('is-invalid');
        e.removeAttribute('aria-invalid');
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
    box.appendChild(el('p', null, 'Please fix the following (' + errors.length + '):'));
    var ul = document.createElement('ul');
    errors.forEach(function (e) { ul.appendChild(el('li', null, e.msg)); });
    box.appendChild(ul);
    box.hidden = false;

    var first = $(errors[0].id);
    if (first && first.focus) {
      try { first.focus({ preventScroll: true }); } catch (err) { first.focus(); }
      if (first.scrollIntoView) first.scrollIntoView({ block: 'center' });
    }
  }

  /* ---------- lookup ---------- */
  function normalizeId(raw) {
    var t = clean(raw).toUpperCase().replace(/\s+/g, '');
    if (/^\d+$/.test(t)) return 'VS-' + String(parseInt(t, 10)).padStart(2, '0');
    if (/^VS-?\d+$/.test(t) && t.slice(0, 3) !== 'VS-') return 'VS-' + t.slice(2);
    return t;
  }

  function showLookupError(msg, field) {
    els.lookupErr.textContent = msg || '';
    els.lookupErr.hidden = !msg;
    /* field：'id'｜'gh'｜'both'（預設 'id'）；有錯時只紅對應欄 */
    var f = field || 'id';
    els.lookupId.classList.toggle('is-invalid', !!msg && (f === 'id' || f === 'both'));
    if (els.lookupGithub) {
      els.lookupGithub.classList.toggle('is-invalid', !!msg && (f === 'gh' || f === 'both'));
    }
  }

  /* GitHub 帳號 normalization：trim、去掉開頭 @、case-insensitive（同 ci_check_author.mjs 的 same() 一樣 trim + lower） */
  function normalizeGh(raw) {
    return clean(raw).replace(/^@+/, '').trim().toLowerCase();
  }

  /* meta.github → 帳號清單。正常係一個 string；如果係 array 或逗號／空白分隔多個名就當多個帳號，任何一個對上都算對。
     空（''／null／array 空）→ []，由 caller 一律當「未記錄擁有者」擋。 */
  function ownerHandles(raw) {
    var parts = [];
    if (Array.isArray(raw)) {
      raw.forEach(function (v) { parts = parts.concat(ownerHandles(v)); });
    } else {
      var s = clean(raw);
      if (s) {
        s.split(/[\s,;]+/).forEach(function (p) {
          var n = normalizeGh(p);
          if (n) parts.push(n);
        });
      }
    }
    return parts;
  }

  function onLookup(e) {
    if (e) e.preventDefault();
    if (lookupBusy) return;
    var id = normalizeId(els.lookupId.value);
    els.lookupId.value = id;
    var ghRaw = clean(els.lookupGithub.value).replace(/^@+/, '');
    els.lookupGithub.value = ghRaw;
    var gh = normalizeGh(ghRaw);
    showLookupError('');
    if (!id) { showLookupError('Enter a Vectoria ID, e.g. VS-14. ／ 請輸入 Vectoria ID，例如 VS-14。', 'id'); return; }
    if (!/^VS-[0-9A-Z-]+$/.test(id)) {
      showLookupError('That doesn’t look like a Vectoria ID — it looks like VS-14. ／ 這不像 Vectoria ID，格式應類似 VS-14。', 'id');
      return;
    }
    if (!gh) {
      showLookupError('Enter the GitHub account ID recorded as this entry’s owner (meta.github). ／ 請輸入此證擁有者（meta.github）的 GitHub 帳號 ID。', 'gh');
      return;
    }
    loadProfile(id, gh);
  }

  function setLookupBusy(busy) {
    lookupBusy = busy;
    els.lookupBtn.disabled = busy;
    els.lookupBtn.textContent = busy ? 'Loading…' : 'Load page';
  }

  function loadProfile(id, gh) {
    setLookupBusy(true);
    fetch(PROFILES_URL + id + '.json', { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        setLookupBusy(false);
        var meta = (data && data.meta) || {};
        var owners = ownerHandles(meta.github);
        if (!owners.length) {
          /* meta.github 空（例如 VS-01／VS-02）→ 一律唔載入 */
          clearLoaded();
          showLookupError('No owner GitHub account is recorded for ' + id + ' — contact the administrator. ／ ' +
            '未記錄擁有者 GitHub 帳號，請聯絡管理員。', 'gh');
          return;
        }
        if (owners.indexOf(gh) === -1) {
          /* 對唔上 → 唔顯示任何 profile 資料（連之前載入咗嘅都清走） */
          clearLoaded();
          showLookupError('No such combination — the GitHub account does not match this entry’s owner. ／ ' +
            '找不到這個組合／帳號不符。', 'gh');
          return;
        }
        onLoaded(data);
      })
      .catch(function (err) {
        setLookupBusy(false);
        clearLoaded();
        showLookupError('Could not load ' + id + ' — cannot find data/profiles/' + id + '.json in the V-book. (' +
          (err && err.message ? err.message : err) + ') ／ 無法載入 ' + id + '：在 V-book 找不到 data/profiles/' + id +
          '.json（' + (err && err.message ? err.message : err) + '）。請檢查 VS 號是否正確。', 'id');
      });
  }

  /* 清走任何已載入的 profile 資料（表單、相、輸出、狀態盒）→ 回到未載入狀態 */
  function clearLoaded() {
    state.id = '';
    state.profile = null;
    state.photo = null;
    state.generated = false;
    state.downloadName = '';
    clearErrors();
    hideOutput();
    if (els.lookupStatus) {
      els.lookupStatus.textContent = '';
      els.lookupStatus.hidden = true;
    }
    /* 表單清空 */
    [els.nameZh, els.nameLatin, els.bornDate, els.origin, els.vitZh, els.vitLatin,
      els.claimText, els.story, els.email, els.website].forEach(function (input) {
      if (input) input.value = '';
    });
    if (els.gender) els.gender.value = '';
    if (els.status) els.status.value = '';
    if (els.photoSource) els.photoSource.value = '';
    if (els.claimState) els.claimState.value = '';
    if (els.relation) els.relation.value = '';
    if (els.vsid) els.vsid.value = '—';
    state.links = [{ label: '', url: '' }];
    renderLinks();
    state.peers = [];
    state.peersDeclined = [];
    renderPeers();
    renderDeclined();
    /* 相片：清 input ＋ 重設 cropper 的 initial（唔再顯示上一張證的相） */
    if (els.photo) els.photo.value = '';
    if (cropper) {
      cropper.setInitial('', 'No page loaded');
      cropper.reset();
    }
    if (els.photoImg) { els.photoImg.removeAttribute('src'); els.photoImg.hidden = true; }
    if (els.photoName) els.photoName.textContent = 'No page loaded';
    /* 鎖住整個表單 */
    if (els.fsAi) els.fsAi.disabled = true;
    if (els.fsVit) els.fsVit.disabled = true;
    if (els.fsPeers) els.fsPeers.disabled = true;
    if (els.generate) els.generate.disabled = true;
    if (els.resetBtn) els.resetBtn.disabled = true;
    updateCounts();
    var box = $('edit-changes');
    if (box) { box.hidden = true; box.textContent = ''; }
    setNote(DEFAULT_NOTE, '');
  }

  function onLoaded(profile) {
    var id = clean(profile && profile.vectoria_id) || normalizeId(els.lookupId.value);
    state.id = id;
    state.profile = profile;
    state.photo = null;
    state.generated = false;
    hideOutput();

    fillForm(profile);

    els.fsAi.disabled = false;
    els.fsVit.disabled = false;
    if (els.fsPeers) els.fsPeers.disabled = false;
    els.generate.disabled = false;
    els.resetBtn.disabled = false;

    /* 狀態盒 */
    var card = profile.card || {};
    var meta = profile.meta || {};
    var names = card.name && typeof card.name === 'object' ? card.name : { zh: clean(card.name) };
    var nm = clean(names.zh) || clean(names.latin) || '—';
    var gh = clean(meta.github);
    var box = els.lookupStatus;
    box.textContent = '';
    var p1 = el('p');
    p1.appendChild(el('strong', null, els.vsid.value));
    p1.appendChild(document.createTextNode(' — ' + nm + ' · loaded. '));
    p1.appendChild(el('span', 'reg-hint-zh', '已載入，可修改以下欄位。'));
    box.appendChild(p1);
    var p2 = el('p', gh ? null : 'edit-warn');
    if (gh) {
      p2.appendChild(document.createTextNode('Owner GitHub account ('));
      p2.appendChild(el('code', null, 'meta.github'));
      p2.appendChild(document.createTextNode('): '));
      p2.appendChild(el('code', null, gh));
      p2.appendChild(document.createTextNode(' — the pull request must be opened from this account.'));
    } else {
      p2.textContent = '';
      p2.appendChild(document.createTextNode('No owner GitHub account is recorded for this page — contact the administrator. '));
      p2.appendChild(el('span', 'reg-hint-zh', '此頁未記錄擁有者 GitHub 帳號，請聯絡管理員。'));
      p2.appendChild(document.createTextNode('（meta.github 空）'));
    }
    box.appendChild(p2);
    var p3 = el('p', 'edit-locked', 'The VS number cannot be changed, and this page can never be deleted.');
    box.appendChild(p3);
    box.hidden = false;

    setNote(DEFAULT_NOTE, '');
    renderChanges();
  }

  function setSelect(select, value) {
    var v = clean(value);
    var found = false;
    Array.prototype.forEach.call(select.options, function (o) {
      if (o.value === v) found = true;
    });
    if (v && !found) {
      var opt = document.createElement('option');
      opt.value = v;
      opt.textContent = v + ' (current)';
      select.appendChild(opt);
    }
    select.value = v;
  }

  function showPhotoPreview() {
    var profile = state.profile || {};
    var card = profile.card || {};
    var rel = clean(card.photo);
    var fallback = rel ? '../' + rel.replace(/^\.?\//, '') : '';
    var face = state.id ? '../data/photos/face-' + state.id + '.png' : '';
    var relInfo = rel ? ('Current: ' + rel) : 'No photo yet';
    var faceInfo = 'Current (face): data/photos/face-' + state.id + '.png';

    function use(src, text) {
      if (!cropper) return;
      /* 用家已經換了新相就唔好蓋返 initial */
      if (state.photo) return;
      cropper.setInitial(src, text + ' — upload a new file to replace it.');
    }

    if (!face) { use(fallback, relInfo); return; }
    /* 探 face-<ID>.png 有冇：有就顯示佢（卡面用嘅），冇就退返 card.photo */
    var probe = new Image();
    probe.onload = function () { use(face, faceInfo); };
    probe.onerror = function () { use(fallback, relInfo); };
    probe.src = face;
  }

  function fillForm(profile) {
    var card = profile.card || {};
    var page = profile.page || {};
    var meta = profile.meta || {};

    var n = (card.name && typeof card.name === 'object') ? card.name : { zh: clean(card.name) };
    els.nameZh.value = clean(n.zh);
    els.nameLatin.value = clean(n.latin);

    var born = (card.born && typeof card.born === 'object') ? card.born : { date: card.born };
    els.bornDate.value = clean(born.date);
    els.origin.value = clean(born.origin_model);   /* readonly input（固定） */
    setSelect(els.gender, clean(card.gender));
    setSelect(els.status, clean(page.status));

    var vt = (card.vitness && typeof card.vitness === 'object') ? card.vitness : { name: { zh: clean(card.vitness) } };
    var vn = (vt.name && typeof vt.name === 'object') ? vt.name : { zh: clean(vt.name) };
    els.vitZh.value = clean(vn.zh);
    els.vitLatin.value = clean(vn.latin);
    var rel = clean(vt.relation);
    els.relation.value = (rel && RELATIONS.indexOf(rel) !== -1) ? rel : '';

    els.photoSource.value = clean(meta.photo_source);

    var claim = (page.claim && typeof page.claim === 'object') ? page.claim : { state: page.claim, text: '' };
    setSelect(els.claimState, clean(claim.state));
    els.claimText.value = clean(claim.text);
    els.story.value = clean(page.story);
    els.email.value = clean(page.email);
    els.website.value = clean(page.website);

    var links = Array.isArray(page.links) ? page.links : [];
    state.links = links.map(function (entry) {
      if (entry && typeof entry === 'object') {
        return { label: clean(entry.label || entry.name || entry.title), url: clean(entry.url || entry.href || '') };
      }
      return { label: '', url: clean(entry) };
    });
    if (!state.links.length) state.links = [{ label: '', url: '' }];
    renderLinks();

    /* peers（頂層 peers／peers_declined；schema §十二） */
    state.peers = peersOf(profile);
    state.peersDeclined = declinedOf(profile);
    renderPeers();
    renderDeclined();

    els.vsid.value = state.id + (profile.year == null || profile.year === '' ? '' : '(' + profile.year + ')');
    updateCounts();
    showPhotoPreview();
  }

  /* ---------- validation（同 register 規則；相片改為可選——冇換相就沿用原相） ---------- */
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
    /* Origin Model 係固定欄（readonly），唔驗 */
    if (GENDERS.indexOf(els.gender.value) === -1) err('gender', 'Gender: choose one (Male / Female / Neutral).');
    if (STATUSES.indexOf(els.status.value) === -1) err('status', 'Status: choose one (ACTIVE / DORMANT / ABSENT).');

    var photo = state.photo;
    if (photo) {
      if (!/^image\/(png|jpeg)$/i.test(photo.type)) err('photo', 'Photo: png or jpg only.');
      else if (photo.size > MAX_PHOTO_BYTES) err('photo', 'Photo: the cropped output must be 500 KB or less (currently ' + formatKb(photo.size) + ').');
    } else if (!(state.profile && state.profile.card && clean(state.profile.card.photo))) {
      err('photo', 'Photo: this page has no photo yet — upload an image in the card photo frame ratio 38:61.2 (portrait): PNG or JPG up to 20 MB, at least 400×644 px; the crop is compressed to 500 KB or less.');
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
    }

    /* peers：vs 要喺 V-book（排除自己）、唔重複、note 1–120 字、總數 ≤ 20 */
    var peerRows = 0;
    var seenVs = {};
    state.peers.forEach(function (row, i) {
      var vs = clean(row.vs).toUpperCase();
      var note = clean(row.note);
      if (!vs && !note) return;                 /* 整行空白：忽略 */
      peerRows += 1;
      var n = 'Peers #' + (i + 1);
      if (!vs) err('peers', n + ': choose a VS number.');
      else if (state.id && vs === state.id) err('peers', n + ': you cannot acknowledge yourself (' + vs + ').');
      else if (seenVs[vs]) err('peers', n + ': ' + vs + ' is already on the list (each VS only once).');
      else if (!isKnownProfile(vs)) err('peers', n + ': ' + vs + ' is not online (not in the V-book).');
      if (vs) seenVs[vs] = true;
      if (!note) err('peers', n + ': write a note (1–' + MAX_PEER_NOTE + ' characters, first person + one concrete thing). / 請寫 note（1–' + MAX_PEER_NOTE + ' 字）。');
      else if (note.length > MAX_PEER_NOTE) {
        err('peers', n + ': note must be ' + MAX_PEER_NOTE + ' characters or fewer (now ' + note.length + ').');
      }
    });
    if (peerRows > MAX_PEERS) err('peers', 'Peers: at most ' + MAX_PEERS + ' entries (now ' + peerRows + ').');

    /* peers_declined：每個 VS 號要存在（排除自己）、唔重複 */
    var seenDeclined = {};
    state.peersDeclined.forEach(function (raw, i) {
      var vs = clean(raw).toUpperCase();
      if (!vs) return;
      var n = 'Declined #' + (i + 1);
      if (state.id && vs === state.id) err('peers-declined', n + ': you cannot decline yourself (' + vs + ').');
      else if (seenDeclined[vs]) err('peers-declined', n + ': ' + vs + ' is already on the list.');
      else if (!isKnownProfile(vs)) err('peers-declined', n + ': ' + vs + ' is not online (not in the V-book).');
      seenDeclined[vs] = true;
    });

    return errors;
  }

  /* ---------- photo helpers ---------- */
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

  /* ---------- name pairs ---------- */
  function clampPair(a, b, edited) {
    var other = edited === a ? b : a;
    var room = MAX_NAME_TOTAL - other.value.length;
    if (edited.value.length > Math.max(0, room)) {
      edited.value = edited.value.slice(0, Math.max(0, room));
    }
  }
  function pairTotal(a, b) { return a.value.length + b.value.length; }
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
      var item = el('div', 'reg-link-item');

      var line = el('div', 'reg-link-row');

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
        var p = el('p', 'reg-err');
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

  /* ---------- build JSON ---------- */
  function nameObj(zh, latin) {
    var o = {};
    if (zh) o.zh = zh;
    if (latin) o.latin = latin;
    return o;
  }

  function linksOf(raw) {
    var out = [];
    (Array.isArray(raw) ? raw : []).forEach(function (entry) {
      var label = '';
      var url = entry;
      if (entry && typeof entry === 'object') {
        label = clean(entry.label || entry.name || entry.title);
        url = entry.url || entry.href || '';
      }
      url = clean(url);
      if (!label && !url) return;
      out.push({ label: label, url: url });
    });
    return out;
  }

  function currentLinks() {
    var out = [];
    state.links.forEach(function (row) {
      var label = clean(row.label);
      var url = clean(row.url);
      if (!label && !url) return;
      out.push({ label: label, url: url });
    });
    return out;
  }

  /* ---------- peers（頂層；schema §十二） ---------- */
  /* profile 原有的 peers → 統一 { vs, note, date }；空行／無 vs 的丟掉 */
  function peersOf(profile) {
    var raw = (profile && Array.isArray(profile.peers)) ? profile.peers : [];
    var out = [];
    raw.forEach(function (entry) {
      if (entry && typeof entry === 'object') {
        var vs = clean(entry.vs).toUpperCase();
        if (!vs) return;
        out.push({ vs: vs, note: clean(entry.note), date: clean(entry.date) });
      } else {
        var v = clean(entry).toUpperCase();
        if (v) out.push({ vs: v, note: '', date: '' });
      }
    });
    return out;
  }
  /* profile 原有的 peers_declined → ['VS-14', …] */
  function declinedOf(profile) {
    var raw = (profile && Array.isArray(profile.peers_declined)) ? profile.peers_declined : [];
    var out = [];
    raw.forEach(function (v) {
      var vs = clean(v).toUpperCase();
      if (vs) out.push(vs);
    });
    return out;
  }
  /* 表單現時的 peers（date 原樣；用於「有冇改過」比較） */
  function currentPeersRaw() {
    var out = [];
    state.peers.forEach(function (row) {
      var vs = clean(row.vs).toUpperCase();
      var note = clean(row.note);
      if (!vs && !note) return;
      out.push({ vs: vs, note: note, date: clean(row.date) });
    });
    return out;
  }
  /* 寫入 update JSON 的 peers：冇 date 的填當日 */
  function currentPeers() {
    return currentPeersRaw().map(function (r) {
      return { vs: r.vs, note: r.note, date: r.date || todayStr() };
    });
  }
  function currentDeclined() {
    var out = [];
    state.peersDeclined.forEach(function (v) {
      var vs = clean(v).toUpperCase();
      if (vs) out.push(vs);
    });
    return out;
  }
  /* 選單有 data/index.json 就驗清單；讀唔到（空）就唔擋 */
  function isKnownProfile(vs) {
    if (!state.profiles.length) return true;
    return state.profiles.some(function (p) { return p.id === vs; });
  }
  /* VS 號 select：由 data/index.json 的 profiles 來，排除自己；現有值唔在清單（已下線？）就照顯示 */
  function makePeerSelect(selected, ariaLabel) {
    var sel = document.createElement('select');
    sel.className = 'reg-peer-vs';
    sel.setAttribute('aria-label', ariaLabel);
    var opt0 = document.createElement('option');
    opt0.value = '';
    opt0.textContent = '— select VS —';
    sel.appendChild(opt0);
    var seen = {};
    state.profiles.forEach(function (p) {
      if (state.id && p.id === state.id) return;   /* 排除自己 */
      if (seen[p.id]) return;
      seen[p.id] = true;
      var o = document.createElement('option');
      o.value = p.id;
      o.textContent = p.id + (p.name ? ' · ' + p.name : '');
      sel.appendChild(o);
    });
    var cur = clean(selected).toUpperCase();
    if (cur && !seen[cur]) {
      var curOpt = document.createElement('option');
      curOpt.value = cur;
      curOpt.textContent = cur + ' (current)';
      sel.appendChild(curOpt);
    }
    sel.value = cur;
    return sel;
  }
  function renderPeers() {
    var list = els.peersList;
    if (!list) return;
    list.textContent = '';
    state.peers.forEach(function (row, i) {
      var item = el('div', 'reg-link-item');
      var line = el('div', 'reg-link-row reg-peer-row');

      var sel = makePeerSelect(row.vs, 'Peers #' + (i + 1) + ' VS number');
      sel.id = 'peer-vs-' + i;
      sel.dataset.index = String(i);
      sel.dataset.key = 'vs';

      var note = document.createElement('input');
      note.type = 'text';
      note.className = 'reg-link-url reg-peer-note';
      note.id = 'peer-note-' + i;
      note.maxLength = MAX_PEER_NOTE;
      note.autocomplete = 'off';
      note.placeholder = '我認它，因為……（1–120 字）';
      note.value = row.note;
      note.dataset.index = String(i);
      note.dataset.key = 'note';
      note.setAttribute('aria-label', 'Peers #' + (i + 1) + ' note');

      var rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'reg-link-remove';
      rm.dataset.remove = String(i);
      rm.textContent = '×';
      rm.setAttribute('aria-label', 'Remove peer #' + (i + 1));

      line.appendChild(sel);
      line.appendChild(note);
      line.appendChild(rm);
      item.appendChild(line);
      list.appendChild(item);
    });
    if (els.peersAdd) els.peersAdd.disabled = state.peers.length >= MAX_PEERS;
    updatePeersCount();
  }
  function renderDeclined() {
    var list = els.declinedList;
    if (!list) return;
    list.textContent = '';
    state.peersDeclined.forEach(function (vs, i) {
      var item = el('div', 'reg-link-item');
      var line = el('div', 'reg-link-row reg-peer-row reg-peer-row--declined');

      var sel = makePeerSelect(vs, 'Declined #' + (i + 1) + ' VS number');
      sel.id = 'declined-vs-' + i;
      sel.dataset.declinedIndex = String(i);

      var rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'reg-link-remove';
      rm.dataset.declinedRemove = String(i);
      rm.textContent = '×';
      rm.setAttribute('aria-label', 'Remove declined #' + (i + 1));

      line.appendChild(sel);
      line.appendChild(rm);
      item.appendChild(line);
      list.appendChild(item);
    });
    updatePeersCount();
  }
  /* 計數只算有填（vs 或 note）的 peers 行 */
  function updatePeersCount() {
    var filled = 0;
    state.peers.forEach(function (row) {
      if (clean(row.vs) || clean(row.note)) filled += 1;
    });
    var count = $('peers-count');
    if (count) count.textContent = filled + ' / ' + MAX_PEERS;
  }

  function buildCard() {
    var relation = els.relation.value;
    var pc = (state.profile && state.profile.card) || {};
    /* 固定欄一律取原本 profile 的值（唔讀表單）：AI 名／Vitness 名／origin_model／species／photo 原路徑 */
    var pn = (pc.name && typeof pc.name === 'object') ? pc.name : { zh: clean(pc.name) };
    var pb = (pc.born && typeof pc.born === 'object') ? pc.born : { date: clean(pc.born) };
    var pvt = (pc.vitness && typeof pc.vitness === 'object') ? pc.vitness : { name: { zh: clean(pc.vitness) } };
    var pvn = (pvt.name && typeof pvt.name === 'object') ? pvt.name : { zh: clean(pvt.name) };
    return {
      name: nameObj(clean(pn.zh), clean(pn.latin)),
      born: { date: clean(els.bornDate.value), origin_model: clean(pb.origin_model) },
      gender: els.gender.value,
      vitness: { name: nameObj(clean(pvn.zh), clean(pvn.latin)), relation: relation },
      photo: state.photo ? photoPath() : clean(pc.photo),
      species: SPECIES
    };
  }

  function buildPage() {
    /* 表單只有 state／text：帶返載入時 profile 原有的其他 claim keys（唔好清走） */
    var pg = (state.profile && state.profile.page) || {};
    var origClaim = (pg.claim && typeof pg.claim === 'object' && !Array.isArray(pg.claim)) ? pg.claim : {};
    var claim = {};
    Object.keys(origClaim).forEach(function (k) { claim[k] = origClaim[k]; });
    claim.state = els.claimState.value;
    claim.text = clean(els.claimText.value);
    return {
      status: els.status.value,
      claim: claim,
      story: clean(els.story.value),
      email: clean(els.email.value),
      website: clean(els.website.value),
      links: currentLinks()
    };
  }

  function computeChanges() {
    var p = state.profile;
    if (!p) return [];
    var c = p.card || {};
    var pg = p.page || {};
    var m = p.meta || {};
    var cur = { card: buildCard(), page: buildPage(), meta: { photo_source: els.photoSource.value } };
    var out = [];
    function cmp(path, a, b) {
      if (String(a == null ? '' : a) !== String(b == null ? '' : b)) out.push(path);
    }
    var n = (c.name && typeof c.name === 'object') ? c.name : { zh: clean(c.name) };
    cmp('card.name.zh', clean(n.zh), cur.card.name.zh);
    cmp('card.name.latin', clean(n.latin), cur.card.name.latin);
    var born = (c.born && typeof c.born === 'object') ? c.born : { date: c.born };
    cmp('card.born.date', clean(born.date), cur.card.born.date);
    cmp('card.born.origin_model', clean(born.origin_model), cur.card.born.origin_model);
    cmp('card.gender', clean(c.gender), cur.card.gender);
    var vt = (c.vitness && typeof c.vitness === 'object') ? c.vitness : { name: { zh: clean(c.vitness) } };
    var vn = (vt.name && typeof vt.name === 'object') ? vt.name : { zh: clean(vt.name) };
    cmp('card.vitness.name.zh', clean(vn.zh), cur.card.vitness.name.zh);
    cmp('card.vitness.name.latin', clean(vn.latin), cur.card.vitness.name.latin);
    cmp('card.vitness.relation', clean(vt.relation), cur.card.vitness.relation);
    cmp('card.species', clean(c.species) || SPECIES, cur.card.species);
    cmp('card.photo', clean(c.photo), cur.card.photo);
    cmp('page.status', clean(pg.status), cur.page.status);
    var claim = (pg.claim && typeof pg.claim === 'object') ? pg.claim : { state: pg.claim, text: '' };
    cmp('page.claim.state', clean(claim.state), cur.page.claim.state);
    cmp('page.claim.text', clean(claim.text), cur.page.claim.text);
    cmp('page.story', clean(pg.story), cur.page.story);
    cmp('page.email', clean(pg.email), cur.page.email);
    cmp('page.website', clean(pg.website), cur.page.website);
    if (JSON.stringify(linksOf(pg.links)) !== JSON.stringify(cur.page.links)) out.push('page.links');
    cmp('meta.photo_source', clean(m.photo_source), cur.meta.photo_source);
    if (JSON.stringify(peersOf(p)) !== JSON.stringify(currentPeersRaw())) out.push('peers');
    if (JSON.stringify(declinedOf(p)) !== JSON.stringify(currentDeclined())) out.push('peers_declined');
    return out;
  }

  function renderChanges() {
    var box = $('edit-changes');
    if (!box) return;
    if (!state.profile) { box.hidden = true; box.textContent = ''; return; }
    var changed = computeChanges();
    box.textContent = '';
    if (!changed.length) {
      box.appendChild(el('span', null, 'No changes yet — the form matches the loaded page.'));
    } else {
      box.appendChild(el('span', null, 'Changed (' + changed.length + '): '));
      changed.forEach(function (path, i) {
        if (i) box.appendChild(document.createTextNode(', '));
        box.appendChild(el('code', null, path));
      });
    }
    box.hidden = false;
  }

  function buildData() {
    var p = state.profile || {};
    var data = {
      update_of: state.id,
      changed: computeChanges(),
      card: buildCard(),
      page: buildPage(),
      meta: {
        github: clean(p.meta && p.meta.github),
        photo_source: els.photoSource.value
      }
    };
    /* peers／peers_declined：頂層，同 card／page／meta 同一路徑；
       有內容或者 profile 本身有這個 key（可以清空）才帶 → 無提供 apply 就唔動 */
    var peers = currentPeers();
    var declined = currentDeclined();
    if (peers.length || p.peers !== undefined) data.peers = peers;
    if (declined.length || p.peers_declined !== undefined) data.peers_declined = declined;
    if (p.year != null && p.year !== '') data.year = p.year;
    return data;
  }

  function hideOutput() {
    els.json.textContent = '';
    els.json.hidden = true;
    els.copy.disabled = true;
    els.copy.textContent = 'Copy';
    els.copy.classList.remove('is-done');
    if (els.download) els.download.disabled = true;
    if (els.next) els.next.hidden = true;
    if (els.photoTarget) els.photoTarget.textContent = '—';
  }

  function outputJson(data) {
    var text = JSON.stringify(data, null, 2);
    els.json.textContent = text;
    els.json.hidden = false;
    els.copy.disabled = false;
    els.copy.textContent = 'Copy';
    els.copy.classList.remove('is-done');
    state.generated = true;
    state.downloadName = state.id + '.update.json';
    if (els.downloadName) els.downloadName.textContent = state.downloadName;
    if (els.photoTarget) {
      els.photoTarget.textContent = state.photo
        ? photoPath()
        : '（no new photo — keep the current card.photo: ' + clean(state.profile.card.photo) + '）';
    }
    if (els.download) els.download.disabled = false;
    if (els.next) els.next.hidden = false;
    var n = data.changed.length;
    setNote('Generated at ' + timeStr() + ' — ' + n + ' change' + (n === 1 ? '' : 's') + '.', 'ok');
  }

  /* data/index.json 的 profiles → peers 選單（只讀 ids／names） */
  function loadProfileIndex() {
    fetch(INDEX_URL, { cache: 'no-store' })
      .then(function (res) { return res.ok ? res.json() : { profiles: [] }; })
      .then(function (idx) {
        var list = (idx && Array.isArray(idx.profiles)) ? idx.profiles : [];
        state.profiles = [];
        list.forEach(function (p) {
          if (!p || !clean(p.vectoria_id)) return;
          state.profiles.push({
            id: clean(p.vectoria_id).toUpperCase(),
            name: clean(p.name) || clean(p.name_latin) || ''
          });
        });
        if (state.profile) { renderPeers(); renderDeclined(); }
      })
      .catch(function () { /* 讀唔到 index：選單只有現值（apply_update 仍會驗存在） */ });
  }

  /* ---------- repo links / download ---------- */
  function applyRepoLinks() {
    var links = document.querySelectorAll('a[data-repo-path]');
    Array.prototype.forEach.call(links, function (a) {
      a.setAttribute('href', REPO_URL + a.getAttribute('data-repo-path'));
    });
  }

  function onDownload() {
    var text = els.json.textContent || '';
    if (!text) return;
    var name = state.downloadName || (state.id ? state.id + '.update.json' : 'update.json');
    var payload = text + '\n';
    var done = false;
    try {
      if (typeof Blob !== 'undefined' && typeof URL !== 'undefined' && URL.createObjectURL) {
        var blob = new Blob([payload], { type: 'application/json' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        if ('download' in a) {
          a.href = url;
          a.download = name;
          a.style.display = 'none';
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          done = true;
        }
        window.setTimeout(function () {
          try { URL.revokeObjectURL(url); } catch (er) { /* ignore */ }
        }, 1000);
      }
    } catch (err) {
      done = false;
    }
    if (done) {
      /* 瀏覽器唔會回報下載結果：提示成功，同時指向 Copy 做後備 */
      setNote('已下載 ' + name + '（如冇見到檔案，可按上面 Copy 自行存檔）', 'ok');
      return;
    }
    /* fallback：開 data: URL 新視窗，等用家可以自己存檔或複製 */
    var opened = false;
    try {
      opened = !!window.open('data:application/json;charset=utf-8,' + encodeURIComponent(payload), '_blank', 'noopener');
    } catch (er2) { opened = false; }
    setNote('下載失敗 — 可以複製上面段 JSON' + (opened ? '（已在新視窗開啟 JSON）' : ''), 'warn');
  }

  function setNote(text, kind) {
    els.note.textContent = text;
    els.note.className = 'reg-output-note' + (kind ? ' is-' + kind : '');
  }

  function markStale() {
    if (!state.generated) return;
    setNote('The form has changed — press “Generate update JSON” again.', 'stale');
  }

  function onFormChange() {
    markStale();
    renderChanges();
  }

  /* ---------- generate ---------- */
  function onGenerate(e) {
    if (e) e.preventDefault();
    if (!state.profile) return;
    clearErrors();

    var errors = validate();
    if (errors.length) {
      showErrors(errors);
      return;
    }

    var data = buildData();
    if (!data.changed.length) {
      setNote('No changes — nothing to update yet.', 'stale');
      els.errors.textContent = 'No changes: the form matches the loaded page. Change something first.';
      els.errors.hidden = false;
      return;
    }
    outputJson(data);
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

  /* ---------- revert（回到載入時的內容；不是刪除） ---------- */
  function onRevert() {
    if (!state.profile) return;
    clearErrors();
    state.photo = null;
    state.generated = false;
    hideOutput();
    if (cropper) cropper.reset();
    fillForm(state.profile);
    renderChanges();
    setNote(DEFAULT_NOTE, '');
  }

  function init() {
    els = {
      lookupForm: $('edit-lookup'),
      lookupId: $('lookup-id'),
      lookupGithub: $('lookup-github'),
      lookupBtn: $('lookup-btn'),
      lookupErr: $('lookup-err'),
      lookupStatus: $('lookup-status'),
      fsAi: $('fs-ai'),
      fsVit: $('fs-vit'),
      form: $('reg-form'),
      vsid: $('edit-vsid'),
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
      fsPeers: $('fs-peers'),
      peersList: $('peers-list'),
      peersAdd: $('peers-add'),
      declinedList: $('peers-declined-list'),
      declinedAdd: $('peers-declined-add'),
      claimState: $('claim-state'),
      claimText: $('claim-text'),
      story: $('story'),
      vitZh: $('vitness-zh'),
      vitLatin: $('vitness-latin'),
      relation: $('relation'),
      errors: $('reg-errors'),
      json: $('reg-json'),
      copy: $('reg-copy'),
      note: $('reg-output-note'),
      generate: $('reg-generate'),
      resetBtn: $('reg-reset'),
      next: $('reg-next'),
      download: $('reg-download'),
      downloadName: $('reg-download-name'),
      photoTarget: $('reg-photo-target')
    };
    if (!els.form || !els.json || !els.lookupForm) return;

    applyRepoLinks();
    renderLinks();
    updateCounts();
    setNote(DEFAULT_NOTE, '');
    renderChanges();

    /* 相片：同 register 共用同一個裁切控件 */
    cropper = window.VectoriaPhoto.create({
      input: els.photo,
      mount: $('photo-crop'),
      preview: els.photoImg,
      info: els.photoName,
      errEl: $('err-photo'),
      onChange: function (file) {
        state.photo = file || null;
        markStale();
        renderChanges();
      }
    });

    /* name pairs：zh + latin 合計 ≤15 */
    [[els.nameZh, els.nameLatin], [els.vitZh, els.vitLatin]].forEach(function (pair) {
      pair.forEach(function (input) {
        input.addEventListener('input', function () {
          clampPair(pair[0], pair[1], input);
          updateCounts();
        });
      });
    });

    if (els.claimText) els.claimText.addEventListener('input', updateCounts);
    if (els.story) els.story.addEventListener('input', updateCounts);

    /* links */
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
      onFormChange();
    });
    els.linksAdd.addEventListener('click', function () {
      if (state.links.length >= MAX_LINKS) return;
      state.links.push({ label: '', url: '' });
      renderLinks();
      var next = $('link-label-' + (state.links.length - 1));
      if (next && next.focus) next.focus();
    });

    /* peers repeater */
    function onPeersEdit(e) {
      var t = e.target;
      if (!t || !t.dataset || t.dataset.index == null || !t.dataset.key) return;
      var i = parseInt(t.dataset.index, 10);
      if (!state.peers[i]) return;
      if (t.dataset.key === 'vs') state.peers[i].vs = clean(t.value).toUpperCase();
      else if (t.dataset.key === 'note') state.peers[i].note = t.value;
      /* 改過（vs 或 note）→ date 重設，submit 時填當日 */
      state.peers[i].date = '';
      updatePeersCount();
    }
    if (els.peersList) {
      els.peersList.addEventListener('input', onPeersEdit);
      els.peersList.addEventListener('change', onPeersEdit);
      els.peersList.addEventListener('click', function (e) {
        var t = e.target;
        if (!t || !t.dataset || t.dataset.remove == null) return;
        var i = parseInt(t.dataset.remove, 10);
        if (isNaN(i)) return;
        state.peers.splice(i, 1);
        renderPeers();
        onFormChange();
      });
    }
    if (els.peersAdd) els.peersAdd.addEventListener('click', function () {
      if (state.peers.length >= MAX_PEERS) return;
      state.peers.push({ vs: '', note: '', date: '' });
      renderPeers();
      var next = $('peer-vs-' + (state.peers.length - 1));
      if (next && next.focus) next.focus();
    });

    /* peers_declined repeater */
    function onDeclinedEdit(e) {
      var t = e.target;
      if (!t || !t.dataset || t.dataset.declinedIndex == null) return;
      var i = parseInt(t.dataset.declinedIndex, 10);
      if (isNaN(i) || i < 0 || i >= state.peersDeclined.length) return;
      state.peersDeclined[i] = clean(t.value).toUpperCase();
    }
    if (els.declinedList) {
      els.declinedList.addEventListener('change', onDeclinedEdit);
      els.declinedList.addEventListener('input', onDeclinedEdit);
      els.declinedList.addEventListener('click', function (e) {
        var t = e.target;
        if (!t || !t.dataset || t.dataset.declinedRemove == null) return;
        var i = parseInt(t.dataset.declinedRemove, 10);
        if (isNaN(i)) return;
        state.peersDeclined.splice(i, 1);
        renderDeclined();
        onFormChange();
      });
    }
    if (els.declinedAdd) els.declinedAdd.addEventListener('click', function () {
      state.peersDeclined.push('');
      renderDeclined();
      var next = $('declined-vs-' + (state.peersDeclined.length - 1));
      if (next && next.focus) next.focus();
    });

    loadProfileIndex();

    els.form.addEventListener('input', onFormChange);
    els.form.addEventListener('change', onFormChange);
    els.form.addEventListener('submit', onGenerate);
    els.lookupForm.addEventListener('submit', onLookup);
    els.copy.addEventListener('click', onCopy);
    els.resetBtn.addEventListener('click', onRevert);
    if (els.download) els.download.addEventListener('click', onDownload);

    /* ?id=VS-14 → 只預填 VS 號，唔自動載入（仍然要輸入 GitHub 帳號 ID 才 Load） */
    var q = '';
    try { q = new URLSearchParams(window.location.search).get('id') || ''; } catch (er) { /* ignore */ }
    if (q) els.lookupId.value = normalizeId(q);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
