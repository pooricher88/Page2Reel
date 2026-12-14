const $ = (s) => document.querySelector(s);

async function getPhotos() {
  const { photos = [] } = await chrome.storage.local.get('photos');
  return photos;
}

async function refreshCount() {
  $('#count').textContent = (await getPhotos()).length;
}

function setStatus(text, isError = false) {
  const el = $('#status');
  el.textContent = text;
  el.style.color = isError ? '#ff8a8a' : '#b8e0a0';
}

// Ця функція виконується всередині сторінки сайту (тому вона повністю самодостатня).
async function collectImagesOnPage(autoScroll) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  if (autoScroll) {
    const startY = window.scrollY;
    let lastHeight = -1;
    let sameCount = 0;
    for (let i = 0; i < 80; i++) {
      window.scrollBy(0, window.innerHeight * 0.9);
      await sleep(350);
      const h = document.documentElement.scrollHeight;
      const atBottom = window.innerHeight + window.scrollY >= h - 5;
      if (atBottom) {
        if (h === lastHeight) {
          if (++sameCount >= 2) break;
        } else {
          sameCount = 0;
        }
        lastHeight = h;
      }
    }
    window.scrollTo(0, startY);
    await sleep(300);
  }

  const IMG_EXT = /\.(jpe?g|png|webp|avif|gif|bmp)(\?|#|$)/i;
  const found = new Map();

  // Ознаки аватарок, логотипів та іконок у класах, id, alt і адресі картинки.
  const AVATAR_HINT = /avatar|userpic|user[-_]?(photo|pic|image|img)|profile[-_]?(pic|photo|image|img)|author[-_]?(photo|pic|image|img|avatar)|gravatar|(^|[^a-z])ava([^a-z]|$)|logo|icon|emoji|badge|favicon/i;

  const describe = (el) => {
    if (!el) return { shown: 0, avatar: false };
    const r = el.getBoundingClientRect();
    const shown = Math.round(Math.max(r.width, r.height));
    let avatar = false;
    let node = el;
    for (let k = 0; k < 4 && node && node !== document.body; k++) {
      const text = `${node.className && node.className.baseVal !== undefined ? node.className.baseVal : node.className} ${node.id || ''}`;
      if (AVATAR_HINT.test(text)) { avatar = true; break; }
      node = node.parentElement;
    }
    if (!avatar && el.tagName === 'IMG') {
      if (AVATAR_HINT.test(el.alt || '') || AVATAR_HINT.test(el.currentSrc || el.src || '')) avatar = true;
    }
    // Кругла картинка (border-radius ≈ 50%) — майже завжди аватар.
    if (!avatar && r.width > 0) {
      for (const n of [el, el.parentElement]) {
        if (!n) continue;
        const nr = n.getBoundingClientRect();
        const br = getComputedStyle(n).borderTopLeftRadius;
        const px = br.endsWith('%') ? (parseFloat(br) / 100) * nr.width : parseFloat(br);
        if (px && px >= 0.4 * Math.min(nr.width, nr.height) && Math.abs(nr.width - nr.height) < 4) { avatar = true; break; }
      }
    }
    return { shown, avatar };
  };

  // shown: розмір показу на сторінці (null = невідомо), avatar: схоже на аватарку/лого.
  const add = (u, w = 0, h = 0, info = { shown: null, avatar: false }) => {
    if (!u) return;
    u = String(u).trim();
    if (u.startsWith('data:') && u.length < 3000) return; // крихітні заглушки lazy-load
    let abs;
    try { abs = new URL(u, location.href).href; } catch { return; }
    if (!/^(https?:|data:image\/)/.test(abs)) return;
    const shown = info.shown || null; // 0 = прихована картинка, вважаємо невідомим
    const prev = found.get(abs);
    if (!prev) {
      found.set(abs, { url: abs, w: Math.round(w), h: Math.round(h), shown, avatar: !!info.avatar });
    } else {
      // Якщо та сама картинка хоч раз показана як звичайне фото — це не аватар.
      prev.avatar = prev.avatar && !!info.avatar;
      prev.shown = prev.shown === null || shown === null ? null : Math.max(prev.shown, shown);
      if (w * h > prev.w * prev.h) { prev.w = Math.round(w); prev.h = Math.round(h); }
    }
  };

  const bestFromSrcset = (ss) => {
    if (!ss) return null;
    let best = null;
    let bestVal = -1;
    for (const part of ss.split(/,\s+/)) {
      const [u, d] = part.trim().split(/\s+/);
      const v = d ? parseFloat(d) : 1;
      if (u && v > bestVal) { bestVal = v; best = u; }
    }
    return best;
  };

  document.querySelectorAll('img').forEach((img) => {
    const link = img.closest('a[href]');
    const linkHref = link && link.getAttribute('href');
    const info = describe(img);
    if (linkHref && IMG_EXT.test(linkHref)) {
      // Мініатюра, яка веде на велике фото — беремо велике (розмір мініатюри не важливий).
      add(linkHref, img.naturalWidth * 2, img.naturalHeight * 2, { shown: null, avatar: info.avatar });
      return;
    }
    const lazy = img.getAttribute('data-src') || img.getAttribute('data-lazy-src') ||
      img.getAttribute('data-original') || img.getAttribute('data-full') || img.getAttribute('data-large');
    const fromSet = bestFromSrcset(img.getAttribute('srcset') || img.getAttribute('data-srcset'));
    add(fromSet || lazy || img.currentSrc || img.src, img.naturalWidth, img.naturalHeight, info);
  });

  document.querySelectorAll('picture source[srcset]').forEach((s) => {
    add(bestFromSrcset(s.getAttribute('srcset')), 0, 0, describe(s.parentElement.querySelector('img')));
  });
  document.querySelectorAll('a[href]').forEach((a) => {
    const h = a.getAttribute('href');
    if (IMG_EXT.test(h)) add(h);
  });
  document.querySelectorAll('meta[property="og:image"], meta[name="twitter:image"]').forEach((m) => add(m.content));

  // Фонові картинки (CSS background-image) великих блоків.
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect();
    if (r.width < 150 || r.height < 150) continue;
    const bg = getComputedStyle(el).backgroundImage;
    if (bg && bg !== 'none') {
      const info = describe(el);
      for (const m of bg.matchAll(/url\(["']?(.*?)["']?\)/g)) add(m[1], r.width, r.height, info);
    }
  }

  return [...found.values()];
}

$('#collect').addEventListener('click', async () => {
  const btn = $('#collect');
  btn.disabled = true;
  setStatus($('#scroll').checked ? 'Прокручую сторінку і шукаю фото…' : 'Шукаю фото…');
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !/^https?:/.test(tab.url || '')) throw new Error('Відкрий звичайну сторінку сайту (http/https).');
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: collectImagesOnPage,
      args: [$('#scroll').checked],
    });
    const photos = await getPhotos();
    const { removed = [] } = await chrome.storage.local.get('removed');
    const removedSet = new Set(removed);
    const byUrl = new Map(photos.map((p) => [p.url, p]));
    let added = 0;
    for (const p of result || []) {
      if (removedSet.has(p.url)) continue; // прибране вручну — не додаємо знову
      const old = byUrl.get(p.url);
      if (!old) {
        const item = { ...p, enabled: true };
        photos.push(item);
        byUrl.set(p.url, item);
        added++;
      } else {
        // Оновлюємо дані фільтра для вже зібраних фото.
        old.avatar = old.avatar === undefined ? p.avatar : old.avatar && p.avatar;
        old.shown = old.shown == null || p.shown == null ? (old.shown === undefined ? p.shown : null) : Math.max(old.shown, p.shown);
      }
    }
    await chrome.storage.local.set({ photos });
    setStatus(`Знайдено на сторінці: ${result.length}. Додано нових: ${added}.`);
    refreshCount();
  } catch (e) {
    setStatus('Помилка: ' + e.message, true);
  } finally {
    btn.disabled = false;
  }
});

$('#editor').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('editor.html') });
});

$('#support').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('editor.html#support') });
});

$('#clear').addEventListener('click', async () => {
  await chrome.storage.local.set({ photos: [], removed: [] });
  setStatus('Колекцію очищено.');
  refreshCount();
});

refreshCount();
