const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

const DEFAULTS = {
  format: '1920x1080',
  fit: 'blur',
  fps: 30,
  bitrate: 8,
  perPhoto: 3,
  transition: 'fade',
  transDur: 0.5,
  zoom: true,
  limitMode: 'none',
  limitCount: 10,
  limitSeconds: 60,
  durationMode: 'fixed',
  minPerPhoto: 0.5,
  order: 'page',
  minSize: 200,
  minShown: 120,
  skipAvatars: true,
  skipDuplicates: true,
  seed: 12345,
};

const LIMITS = {
  fps: [1, 60], bitrate: [1, 40], perPhoto: [0.2, 60], transDur: [0.1, 5],
  limitCount: [1, 10000], limitSeconds: [1, 3600], minPerPhoto: [0.1, 60], minSize: [0, 5000], minShown: [0, 2000],
};

let settings = { ...DEFAULTS };
let photos = []; // { url, w, h, enabled }
const meta = new Map(); // url -> { status: 'loading' | 'ok' | 'error', w, h }
let preview = null; // { stop: boolean }
let exportAbort = null;
let resultUrl = null;

function debounce(fn, ms) {
  let id;
  return (...a) => { clearTimeout(id); id = setTimeout(() => fn(...a), ms); };
}
const savePhotos = debounce(() => chrome.storage.local.set({ photos }), 250);
const saveSettings = debounce(() => chrome.storage.local.set({ settings }), 250);

/** Роздільність відео. У безкоштовній версії — максимум 720p (коротша сторона 720). */
function dims() {
  const [W, H] = settings.format.split('x').map(Number);
  if (License.isPro()) return [W, H];
  const s = Math.min(1, 720 / Math.min(W, H));
  const even = (v) => Math.round((v * s) / 2) * 2;
  return [even(W), even(H)];
}

/** Причина без урахування повторів. */
function baseReason(p) {
  const m = meta.get(p.url);
  if (!m || m.status === 'loading') return 'loading';
  if (m.status === 'error') return 'error';
  if (p.force) return null;
  if (settings.skipAvatars && p.avatar) return 'avatar';
  if (settings.minShown > 0 && p.shown && p.shown < settings.minShown) return 'shown';
  if (m.w < settings.minSize || m.h < settings.minSize) return 'small';
  return null;
}

/** Чому фото не йде у відео (null — йде). Фото з force=true пропускає фільтри. */
function filterReason(p) {
  const r = baseReason(p);
  if (r) return r;
  if (!p.force && settings.skipDuplicates && duplicates.has(p.url)) return 'duplicate';
  return null;
}

const REASON_TEXT = {
  avatar: 'схоже на аватар/лого',
  shown: 'маленьке на сайті',
  small: 'замале',
  duplicate: 'повтор',
};

/* ---------- Пошук повторів (перцептивний хеш) ---------- */

const hashes = new Map(); // url -> { bits, avg } | null (рахується) | 'x' (помилка)
const hashQueue = [];
let hashing = 0;
let duplicates = new Set();

function requestHash(url) {
  if (hashes.has(url)) return;
  hashes.set(url, null);
  hashQueue.push(url);
  pumpHashes();
}

function pumpHashes() {
  while (hashing < 4 && hashQueue.length) {
    const url = hashQueue.shift();
    hashing++;
    computeHash(url)
      .then((h) => hashes.set(url, h))
      .catch(() => hashes.set(url, 'x'))
      .finally(() => {
        hashing--;
        scheduleUpdate();
        pumpHashes();
      });
  }
}

/** dHash 8×8 + середній колір: однакові фото різного розміру/стиснення дають майже однаковий хеш. */
async function computeHash(url) {
  const bmp = await loadBitmap(url);
  const small = await createImageBitmap(bmp, { resizeWidth: 9, resizeHeight: 8, resizeQuality: 'high' });
  bmp.close();
  const c = new OffscreenCanvas(9, 8);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(small, 0, 0);
  small.close();
  const d = g.getImageData(0, 0, 9, 8).data;
  const lum = (i) => d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
  let bits = '';
  const avg = [0, 0, 0];
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 9; x++) {
      const i = (y * 9 + x) * 4;
      avg[0] += d[i]; avg[1] += d[i + 1]; avg[2] += d[i + 2];
      if (x < 8) bits += lum(i) > lum(i + 4) ? '1' : '0';
    }
  }
  return { bits, avg: avg.map((v) => v / 72) };
}

function isSameImage(a, b, ma, mb) {
  let dist = 0;
  for (let i = 0; i < 64; i++) if (a.bits[i] !== b.bits[i] && ++dist > 6) return false;
  for (let k = 0; k < 3; k++) if (Math.abs(a.avg[k] - b.avg[k]) > 25) return false;
  const ra = ma.w / ma.h;
  const rb = mb.w / mb.h;
  return Math.abs(ra - rb) / Math.max(ra, rb) < 0.08;
}

/** Серед однакових фото залишає найбільше за роздільністю, решта — повтори. */
function computeDuplicates() {
  const cands = [];
  photos.forEach((p, idx) => {
    const h = hashes.get(p.url);
    if (p.enabled && baseReason(p) === null && h && h !== 'x') {
      const m = meta.get(p.url);
      cands.push({ p, idx, h, m, area: m.w * m.h });
    }
  });
  cands.sort((a, b) => b.area - a.area || a.idx - b.idx);
  const keep = [];
  const dup = new Set();
  for (const c of cands) {
    if (c.p.force) { keep.push(c); continue; }
    if (keep.some((k) => isSameImage(k.h, c.h, k.m, c.m))) dup.add(c.p.url);
    else keep.push(c);
  }
  duplicates = dup;
}

let updateQueued = false;
function scheduleUpdate() {
  if (updateQueued) return;
  updateQueued = true;
  requestAnimationFrame(() => { updateQueued = false; update(); });
}

function isUsable(p) {
  return p.enabled && filterReason(p) === null;
}

/** Сіре фото: вимкнене, відсіяне фільтром, повтор або таке, що не завантажується. */
function isRemovable(p) {
  const r = filterReason(p);
  if (r === 'loading') return false;
  return !p.enabled || r !== null;
}

/** Прибрані фото запам'ятовуються, щоб повторний збір зі сторінки не додавав їх знову. */
async function rememberRemoved(urls) {
  const { removed = [] } = await chrome.storage.local.get('removed');
  const set = new Set(removed);
  urls.forEach((u) => set.add(u));
  await chrome.storage.local.set({ removed: [...set] });
}

function getPlan() {
  return computePlan(photos.filter(isUsable), settings);
}

/* ---------- Налаштування ---------- */

function sanitize(id, raw) {
  if (!(id in LIMITS)) return raw;
  let v = parseFloat(raw);
  if (!Number.isFinite(v)) v = DEFAULTS[id];
  const [min, max] = LIMITS[id];
  v = Math.min(max, Math.max(min, v));
  if (id === 'limitCount' || id === 'limitSeconds' || id === 'fps' || id === 'minSize' || id === 'minShown') v = Math.round(v);
  return v;
}

function bindSettings() {
  const ids = ['format', 'fit', 'fps', 'bitrate', 'perPhoto', 'transition', 'transDur',
    'limitCount', 'limitSeconds', 'minPerPhoto', 'order', 'minSize', 'minShown'];
  for (const id of ids) {
    const el = $('#' + id);
    el.value = settings[id];
    const apply = (commit) => {
      if (el.tagName === 'INPUT' && el.value === '' && !commit) return;
      settings[id] = sanitize(id, el.value);
      if (commit) el.value = settings[id];
      saveSettings();
      update();
    };
    el.addEventListener('input', () => apply(false));
    el.addEventListener('change', () => apply(true));
  }

  $('#skipDuplicates').checked = settings.skipDuplicates;
  $('#skipDuplicates').addEventListener('change', () => { settings.skipDuplicates = $('#skipDuplicates').checked; saveSettings(); update(); });

  $('#skipAvatars').checked = settings.skipAvatars;
  $('#skipAvatars').addEventListener('change', () => { settings.skipAvatars = $('#skipAvatars').checked; saveSettings(); update(); });

  $('#zoom').checked = settings.zoom;
  $('#zoom').addEventListener('change', () => { settings.zoom = $('#zoom').checked; saveSettings(); update(); });

  for (const name of ['limitMode', 'durationMode']) {
    $$(`input[name=${name}]`).forEach((r) => {
      r.checked = r.value === settings[name];
      r.addEventListener('change', () => { settings[name] = r.value; saveSettings(); update(); });
    });
  }

  $('#shuffle').addEventListener('click', () => {
    settings.seed = Math.floor(Math.random() * 1e9) + 1;
    saveSettings();
    update();
  });
}

function updateVisibility() {
  $$('[data-show-limit]').forEach((el) => { el.hidden = el.dataset.showLimit !== settings.limitMode; });
  $('[data-show-fit]').hidden = settings.durationMode !== 'fit';
  $('[data-show-transition]').hidden = settings.transition === 'none';
  $('[data-show-random]').hidden = settings.order !== 'random';
}

/* ---------- Сітка фото ---------- */

function renderGrid() {
  const grid = $('#grid');
  grid.textContent = '';
  photos.forEach((p, idx) => {
    const item = document.createElement('div');
    item.className = 'item';
    item.draggable = true;
    item.dataset.idx = idx;

    const img = document.createElement('img');
    img.draggable = false;
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    if (!meta.has(p.url)) {
      meta.set(p.url, { status: 'loading' });
      img.addEventListener('load', () => {
        meta.set(p.url, { status: 'ok', w: img.naturalWidth, h: img.naturalHeight });
        requestHash(p.url);
        scheduleUpdate();
      });
      img.addEventListener('error', () => {
        meta.set(p.url, { status: 'error' });
        scheduleUpdate();
      });
    }
    img.src = p.url;

    const badge = document.createElement('div');
    badge.className = 'badge';
    const info = document.createElement('div');
    info.className = 'info';
    const del = document.createElement('button');
    del.className = 'del';
    del.textContent = '×';
    del.title = 'Прибрати з колекції';

    item.append(img, badge, info, del);
    grid.append(item);
  });
  $('#empty').hidden = photos.length > 0;
}

function updateGridState(plan) {
  const position = new Map(plan.list.map((p, i) => [p.url, i + 1]));
  $$('#grid .item').forEach((item) => {
    const p = photos[+item.dataset.idx];
    if (!p) return;
    const m = meta.get(p.url) || { status: 'loading' };
    const badge = item.querySelector('.badge');
    const info = item.querySelector('.info');
    const pos = position.get(p.url);

    const reason = filterReason(p);
    const filtered = reason in REASON_TEXT;
    const bad = reason === 'error' || filtered;
    if (reason === 'loading') info.textContent = 'завантаження…';
    else if (reason === 'error') info.textContent = 'не завантажується';
    else {
      info.textContent = `${m.w}×${m.h}`;
      if (filtered) info.textContent += ' · ' + REASON_TEXT[reason];
      else if (p.force) info.textContent += ' · взято вручну';
    }

    item.classList.toggle('off', !p.enabled);
    item.classList.toggle('bad', bad);
    item.classList.toggle('used', !!pos);
    badge.textContent = pos ? pos : '—';
    badge.classList.toggle('skip', !pos);
    item.title = filtered ? 'Відсіяно фільтром. Клікни, щоб все одно взяти у відео'
      : !p.enabled ? 'Вимкнено (клікни, щоб увімкнути)'
      : reason === 'error' ? 'Фото не завантажується'
      : pos ? `Фото №${pos} у відео` : 'Не влізло через обмеження';
  });
}

function bindGrid() {
  const grid = $('#grid');
  let dragIdx = null;

  grid.addEventListener('click', (e) => {
    const item = e.target.closest('.item');
    if (!item) return;
    const idx = +item.dataset.idx;
    if (e.target.closest('.del')) {
      rememberRemoved([photos[idx].url]);
      photos.splice(idx, 1);
      savePhotos();
      renderGrid();
    } else {
      const p = photos[idx];
      const reason = filterReason(p);
      if (reason in REASON_TEXT) {
        p.force = true; // відсіяне фільтром — беремо вручну
        p.enabled = true;
      } else if (p.force && p.enabled) {
        p.enabled = false; // вимикаємо
      } else if (p.force) {
        p.force = false; // повертаємо під дію фільтра
        p.enabled = true;
      } else {
        p.enabled = !p.enabled;
      }
      savePhotos();
    }
    update();
  });

  grid.addEventListener('dragstart', (e) => {
    const item = e.target.closest('.item');
    if (!item) return;
    dragIdx = +item.dataset.idx;
    item.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
  });
  grid.addEventListener('dragover', (e) => e.preventDefault());
  grid.addEventListener('drop', (e) => {
    e.preventDefault();
    const item = e.target.closest('.item');
    if (!item || dragIdx === null) return;
    const to = +item.dataset.idx;
    if (to !== dragIdx) {
      const [moved] = photos.splice(dragIdx, 1);
      photos.splice(to, 0, moved);
      savePhotos();
      renderGrid();
      update();
    }
    dragIdx = null;
  });
  grid.addEventListener('dragend', () => {
    dragIdx = null;
    $$('.dragging').forEach((x) => x.classList.remove('dragging'));
  });

  $('#all').addEventListener('click', () => { photos.forEach((p) => { p.enabled = true; p.force = false; }); savePhotos(); update(); });
  $('#none').addEventListener('click', () => { photos.forEach((p) => { p.enabled = false; }); savePhotos(); update(); });
  $('#clear').addEventListener('click', () => {
    if (!photos.length) return;
    photos = [];
    chrome.storage.local.set({ photos, removed: [] });
    renderGrid();
    update();
  });
  $('#removeBad').addEventListener('click', () => {
    const bad = photos.filter(isRemovable);
    if (!bad.length) return;
    rememberRemoved(bad.map((p) => p.url));
    photos = photos.filter((p) => !isRemovable(p));
    chrome.storage.local.set({ photos });
    renderGrid();
    update();
  });
}

/* ---------- Підсумок ---------- */

function update() {
  updateVisibility();
  computeDuplicates();
  const plan = getPlan();
  const loading = photos.filter((p) => (meta.get(p.url) || {}).status === 'loading').length;

  let html;
  if (!plan.n) {
    html = loading ? `Завантажую фото… (${loading})` : 'Немає придатних фото для відео';
  } else {
    html = `<b>${plan.n}</b> фото · по <b>${plan.d.toFixed(2)} с</b>${plan.fitted ? ' (підігнано)' : ''}`;
    if (plan.t) html += ` · перехід ${plan.t.toFixed(2)} с`;
    const [vw, vh] = dims();
    html += ` · відео <b>${formatTime(plan.total)}</b> · ${vw}×${vh}`;
    if (plan.note) html += `<span class="note">⚠ ${plan.note}</span>`;
  }
  $('#summary').innerHTML = html;
  const pendingHashes = hashing + hashQueue.length;
  if (settings.skipDuplicates && pendingHashes) $('#summary').innerHTML += `<span class="note">перевіряю повтори… (${pendingHashes})</span>`;
  const removable = photos.filter(isRemovable).length;
  $('#removeBad').textContent = `Прибрати непридатні фото (${removable})`;
  $('#removeBad').disabled = !removable;
  $('#photoCount').textContent = `(${photos.length}, придатних ${photos.filter(isUsable).length})`;
  $('#render').disabled = !plan.n || !!exportAbort;
  $('#play').disabled = !plan.n;
  updateGridState(plan);
}

/* ---------- Попередній перегляд ---------- */

function stopPreview() {
  if (preview) preview.stop = true;
  preview = null;
}

async function startPreview() {
  stopPreview();
  const plan = getPlan();
  if (!plan.n) return;

  const [W, H] = dims();
  const scale = Math.min(1, 960 / Math.max(W, H));
  const pw = Math.round((W * scale) / 2) * 2;
  const ph = Math.round((H * scale) / 2) * 2;

  const canvas = $('#preview');
  canvas.width = pw;
  canvas.height = ph;
  canvas.hidden = false;
  $('#result').hidden = true;
  $('#result').pause();

  const ctx = canvas.getContext('2d');
  const renderer = new SlideRenderer(plan, { width: pw, height: ph, fit: settings.fit, zoom: settings.zoom, watermark: !License.isPro() });
  const token = { stop: false };
  preview = token;

  await renderer.warmUp();
  if (token.stop) return;
  const start = performance.now();

  const loop = async () => {
    if (token.stop) return;
    const t = (performance.now() - start) / 1000;
    if (t >= plan.total) {
      await renderer.draw(ctx, Math.max(0, plan.total - 0.001));
      if (preview === token) preview = null;
      return;
    }
    await renderer.draw(ctx, t);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

/* ---------- Експорт ---------- */

async function startExport() {
  stopPreview();
  const plan = getPlan();
  if (!plan.n) return;
  const [W, H] = dims();

  exportAbort = new AbortController();
  $('#render').disabled = true;
  $('#cancel').hidden = false;
  $('#download').hidden = true;
  $('#progress').hidden = false;
  $('#bar').style.width = '0%';
  $('#progressText').textContent = 'Готую…';

  const started = performance.now();
  try {
    const blob = await exportMp4(
      plan,
      { width: W, height: H, fps: settings.fps, bitrateMbps: settings.bitrate, fit: settings.fit, zoom: settings.zoom, watermark: !License.isPro() },
      (p) => {
        $('#bar').style.width = (p * 100).toFixed(1) + '%';
        $('#progressText').textContent = `${Math.floor(p * 100)}% · відео ${formatTime(plan.total)}`;
      },
      exportAbort.signal,
    );

    if (resultUrl) URL.revokeObjectURL(resultUrl);
    resultUrl = URL.createObjectURL(blob);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
    const a = $('#download');
    a.href = resultUrl;
    a.download = `page2reel-${stamp}.mp4`;
    a.hidden = false;

    const video = $('#result');
    video.src = resultUrl;
    video.hidden = false;
    $('#preview').hidden = true;

    const secs = ((performance.now() - started) / 1000).toFixed(1);
    $('#progressText').textContent = `Готово за ${secs} с · ${(blob.size / 1048576).toFixed(1)} МБ`;
  } catch (e) {
    console.error(e);
    $('#progressText').textContent = 'Помилка: ' + (e.message || e);
  } finally {
    exportAbort = null;
    $('#cancel').hidden = true;
    update();
  }
}

/* ---------- Старт ---------- */

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.photos) return;
  const incoming = changes.photos.newValue || [];
  const incomingUrls = incoming.map((p) => p.url).join('\n');
  const ourUrls = photos.map((p) => p.url).join('\n');
  // Фото, додані або оновлені з попапу, поки редактор відкритий.
  const known = new Map(photos.map((p) => [p.url, p]));
  photos = incoming.map((p) => {
    const k = known.get(p.url);
    return k ? { ...p, enabled: k.enabled, force: k.force } : { enabled: true, ...p };
  });
  if (incomingUrls !== ourUrls) renderGrid();
  update();
});

/* ---------- Pro ---------- */

function updatePlanUI() {
  if (!LICENSE_CONFIG.proEnabled) {
    // Продаж Pro вимкнено: усе безкоштовно, показуємо лише кнопку підтримки.
    $('#planBadge').hidden = true;
    $('#proBtn').hidden = true;
    $('#qualityNote').hidden = true;
    return;
  }
  $('#proBtn').hidden = false;
  const pro = License.isPro();
  $('#planBadge').textContent = pro ? 'PRO' : 'FREE';
  $('#planBadge').className = pro ? 'badge-pro' : 'badge-free';
  $('#proBtn').textContent = pro ? '⭐ Pro активовано' : '⭐ Отримати Pro';
  $('#qualityNote').hidden = pro;
  $('#proFree').hidden = pro;
  $('#proActive').hidden = !pro;
  $('#keyShow').textContent = License.state.key ? License.state.key.slice(0, 6) + '…' + License.state.key.slice(-4) : '';
  const buy = $('#buyLink');
  if (LICENSE_CONFIG.buyUrl) { buy.href = LICENSE_CONFIG.buyUrl; buy.hidden = false; } else buy.hidden = true;
}

function proMessage(text, ok = false) {
  const el = $('#proMsg');
  el.textContent = text;
  el.style.color = ok ? '#8fe08f' : '#ff8a8a';
}

function bindDonate() {
  $('#monoLink').href = SUPPORT.monobank;
  $('#paypalEmail').value = SUPPORT.paypal;
  const open = () => { $('#donateMsg').textContent = ''; $('#donateModal').hidden = false; };
  $('#donateBtn').addEventListener('click', open);
  $('#donateClose').addEventListener('click', () => { $('#donateModal').hidden = true; });
  $('#donateModal').addEventListener('click', (e) => { if (e.target.id === 'donateModal') $('#donateModal').hidden = true; });
  $('#copyPaypal').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(SUPPORT.paypal);
    } catch (e) {
      $('#paypalEmail').select();
      document.execCommand('copy');
    }
    $('#donateMsg').textContent = 'Пошту PayPal скопійовано ✓';
  });
  if (location.hash === '#support') open();
}

function bindPro() {
  $('#proBtn').addEventListener('click', () => { proMessage(''); $('#proModal').hidden = false; });
  $('#qualityLink').addEventListener('click', (e) => { e.preventDefault(); proMessage(''); $('#proModal').hidden = false; });
  $('#proClose').addEventListener('click', () => { $('#proModal').hidden = true; });
  $('#proModal').addEventListener('click', (e) => { if (e.target.id === 'proModal') $('#proModal').hidden = true; });
  $('#activate').addEventListener('click', async () => {
    const btn = $('#activate');
    btn.disabled = true;
    proMessage('Перевіряю ключ…', true);
    try {
      await License.activate($('#keyInput').value);
      $('#keyInput').value = '';
      proMessage('Готово! Pro активовано: 1080p і без водяного знака.', true);
      updatePlanUI();
      update();
    } catch (e) {
      proMessage(e.message || String(e));
    } finally {
      btn.disabled = false;
    }
  });
  $('#deactivate').addEventListener('click', async () => {
    await License.deactivate();
    proMessage('Ключ відв\'язано від цього браузера.', true);
    updatePlanUI();
    update();
  });
}

(async function init() {
  await License.load();
  const st = await chrome.storage.local.get(['photos', 'settings']);
  photos = (st.photos || []).map((p) => ({ enabled: true, ...p }));
  settings = { ...DEFAULTS, ...(st.settings || {}) };

  bindSettings();
  bindGrid();
  bindPro();
  bindDonate();
  updatePlanUI();
  License.refresh().then(() => { updatePlanUI(); update(); });
  renderGrid();

  $('#play').addEventListener('click', startPreview);
  $('#stop').addEventListener('click', stopPreview);
  $('#render').addEventListener('click', startExport);
  $('#cancel').addEventListener('click', () => exportAbort && exportAbort.abort());

  const [W, H] = dims();
  const c = $('#preview');
  c.width = Math.round(W / 4);
  c.height = Math.round(H / 4);
  update();
})();
