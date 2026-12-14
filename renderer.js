// Спільна логіка: розрахунок таймлайну, малювання кадрів і експорт у MP4.

/** Завантажує картинку як ImageBitmap (з обходом CORS завдяки host_permissions розширення). */
async function loadBitmap(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const blob = await res.blob();
    return await createImageBitmap(blob);
  } catch (e) {
    // Запасний шлях (наприклад, SVG).
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = url;
    await img.decode();
    return await createImageBitmap(img);
  }
}

/** Віддає управління браузеру, не гальмуючи у фонових вкладках (на відміну від setTimeout). */
function yieldToBrowser() {
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => resolve();
    ch.port2.postMessage(0);
  });
}

/**
 * Розрахунок, які фото і скільки часу показуються.
 * photos — вже відфільтровані придатні фото в порядку списку.
 */
function computePlan(photos, s) {
  let list = photos.slice();
  if (s.order === 'reverse') list.reverse();
  else if (s.order === 'random') list = seededShuffle(list, s.seed);

  const avail = list.length;
  const hasTr = s.transition !== 'none';
  let d = s.perPhoto;
  let t = hasTr ? Math.min(s.transDur, d / 2) : 0;
  let n = avail;
  let note = '';
  let fitted = false;

  if (s.limitMode === 'count') {
    n = Math.min(avail, s.limitCount);
    if (avail < s.limitCount) note = `Придатних фото лише ${avail} з ${s.limitCount}.`;
  } else if (s.limitMode === 'duration') {
    const T = s.limitSeconds;
    if (s.durationMode === 'fixed') {
      // n*d - (n-1)*t <= T
      const need = Math.max(1, Math.floor((T - t) / (d - t) + 1e-6));
      n = Math.min(avail, need);
      if (avail < need) note = `Фото не вистачає до ${formatTime(T)}, тому відео буде коротшим.`;
    } else {
      fitted = true;
      const timing = (k) => {
        let tt = hasTr ? s.transDur : 0;
        let dd = (T + (k - 1) * tt) / k;
        if (tt > dd / 2) { dd = (2 * T) / (k + 1); tt = dd / 2; }
        return { dd, tt };
      };
      while (n > 1 && timing(n).dd < s.minPerPhoto) n--;
      if (n > 0) ({ dd: d, tt: t } = timing(n));
      if (n < avail) note = `Щоб фото не мелькали (мін. ${s.minPerPhoto} с на фото), взято ${n} з ${avail}.`;
    }
  }

  list = list.slice(0, n);
  const total = n ? n * d - (n - 1) * t : 0;
  return { list, n, avail, d, t, total, note, fitted };
}

function seededShuffle(arr, seed) {
  const a = arr.slice();
  let x = (seed >>> 0) || 1;
  const rnd = () => {
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    return x / 4294967296;
  };
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function formatTime(sec) {
  const r = Math.round(sec * 10) / 10;
  const m = Math.floor(r / 60);
  const s = (r - m * 60).toFixed(1).padStart(4, '0');
  return `${m}:${s}`;
}

/** Малює кадри слайдшоу на будь-якому 2D-контексті. */
class SlideRenderer {
  constructor(plan, { width, height, fit, zoom, watermark }) {
    this.plan = plan;
    this.watermark = !!watermark;
    this.W = width;
    this.H = height;
    this.fit = fit;
    this.zoom = zoom;
    this.cache = new Map();
    this.pending = new Map();
  }

  getSlide(i) {
    if (this.cache.has(i)) return Promise.resolve(this.cache.get(i));
    if (!this.pending.has(i)) {
      const p = this.buildSlide(i).then((c) => {
        this.cache.set(i, c);
        this.pending.delete(i);
        return c;
      });
      this.pending.set(i, p);
    }
    return this.pending.get(i);
  }

  async buildSlide(i) {
    const { W, H } = this;
    const c = new OffscreenCanvas(W, H);
    const g = c.getContext('2d');
    g.fillStyle = '#000';
    g.fillRect(0, 0, W, H);

    let bmp = null;
    try {
      bmp = await loadBitmap(this.plan.list[i].url);
    } catch (e) {
      console.warn('Не вдалося завантажити', this.plan.list[i].url, e);
    }
    if (!bmp) {
      g.fillStyle = '#555';
      g.font = `${Math.round(H / 22)}px sans-serif`;
      g.textAlign = 'center';
      g.fillText('Фото не завантажилось', W / 2, H / 2);
      return c;
    }

    const iw = bmp.width;
    const ih = bmp.height;
    const cover = Math.max(W / iw, H / ih);
    const contain = Math.min(W / iw, H / ih);
    const put = (s) => {
      const w = iw * s;
      const h = ih * s;
      g.drawImage(bmp, (W - w) / 2, (H - h) / 2, w, h);
    };
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';

    if (this.fit === 'cover') {
      put(cover);
    } else {
      if (this.fit === 'blur') {
        g.filter = `blur(${Math.round(Math.max(W, H) / 40)}px) brightness(0.55)`;
        put(cover * 1.15);
        g.filter = 'none';
      }
      put(contain);
    }
    bmp.close();
    return c;
  }

  /** Завантажує заздалегідь перші слайди. */
  async warmUp() {
    const jobs = [];
    for (let i = 0; i < Math.min(2, this.plan.n); i++) jobs.push(this.getSlide(i));
    await Promise.all(jobs);
  }

  async draw(ctx, time) {
    const { d, t, n } = this.plan;
    const { W, H } = this;
    const step = d - t;
    const i = Math.min(n - 1, Math.max(0, Math.floor(time / step)));
    const local = time - i * step;

    const parts = [];
    if (i > 0 && t > 0 && local < t) {
      parts.push([i - 1, time - (i - 1) * step, 1]);
      parts.push([i, local, local / t]);
    } else {
      parts.push([i, local, 1]);
    }

    if (i + 1 < n) this.getSlide(i + 1); // підвантаження наступного
    const imgs = await Promise.all(parts.map((p) => this.getSlide(p[0])));

    ctx.globalAlpha = 1;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    parts.forEach(([, lt, alpha], j) => {
      const progress = Math.min(1, Math.max(0, lt / d));
      const s = this.zoom ? 1 + 0.08 * progress : 1;
      const w = W * s;
      const h = H * s;
      ctx.globalAlpha = alpha;
      ctx.drawImage(imgs[j], (W - w) / 2, (H - h) / 2, w, h);
    });
    ctx.globalAlpha = 1;
    if (this.watermark) drawWatermark(ctx, W, H);

    for (const k of [...this.cache.keys()]) {
      if (k < i - 1 || k > i + 2) this.cache.delete(k);
    }
  }
}

/** Водяний знак безкоштовної версії. */
function drawWatermark(ctx, W, H) {
  const fs = Math.max(12, Math.round(Math.min(W, H) * 0.045));
  const pad = Math.round(fs * 0.7);
  ctx.save();
  ctx.font = `700 ${fs}px system-ui, "Segoe UI", Arial, sans-serif`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  ctx.shadowColor = 'rgba(0,0,0,0.6)';
  ctx.shadowBlur = fs * 0.3;
  ctx.fillStyle = 'rgba(255,255,255,0.8)';
  ctx.fillText('PhotoReel', W - pad, H - pad);
  ctx.restore();
}

async function pickAvcConfig(W, H, fps, bitrate) {
  const codecs = ['avc1.640033', 'avc1.4d0033', 'avc1.42e033', 'avc1.640028', 'avc1.4d0028', 'avc1.42e01f'];
  for (const codec of codecs) {
    const cfg = { codec, width: W, height: H, bitrate, framerate: fps, avc: { format: 'avc' } };
    try {
      const res = await VideoEncoder.isConfigSupported(cfg);
      if (res.supported) return cfg;
    } catch (e) { /* пробуємо наступний */ }
  }
  throw new Error('Браузер не підтримує кодування H.264 (MP4) для такого розміру.');
}

/** Рендерить слайдшоу у файл MP4 (швидше, ніж у реальному часі). */
async function exportMp4(plan, opts, onProgress, signal) {
  if (typeof VideoEncoder === 'undefined') {
    throw new Error('Потрібен Chrome 94+ (WebCodecs).');
  }
  const { width: W, height: H, fps, bitrateMbps } = opts;
  const config = await pickAvcConfig(W, H, fps, Math.round(bitrateMbps * 1e6));

  const muxer = new Mp4Muxer.Muxer({
    target: new Mp4Muxer.ArrayBufferTarget(),
    video: { codec: 'avc', width: W, height: H, frameRate: fps },
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset',
  });

  let encoderError = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => { encoderError = e; },
  });
  encoder.configure(config);

  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const renderer = new SlideRenderer(plan, { width: W, height: H, fit: opts.fit, zoom: opts.zoom, watermark: opts.watermark });

  const totalFrames = Math.max(1, Math.round(plan.total * fps));
  const frameDur = 1e6 / fps;

  try {
    for (let f = 0; f < totalFrames; f++) {
      if (signal && signal.aborted) throw new Error('Скасовано');
      if (encoderError) throw encoderError;

      await renderer.draw(ctx, f / fps);
      const frame = new VideoFrame(canvas, { timestamp: Math.round(f * frameDur), duration: Math.round(frameDur) });
      encoder.encode(frame, { keyFrame: f % (fps * 2) === 0 });
      frame.close();

      while (encoder.encodeQueueSize > 6) await yieldToBrowser();
      if (f % 5 === 0) {
        onProgress && onProgress(f / totalFrames);
        await yieldToBrowser();
      }
    }
    await encoder.flush();
    if (encoderError) throw encoderError;
    muxer.finalize();
    onProgress && onProgress(1);
    return new Blob([muxer.target.buffer], { type: 'video/mp4' });
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
}
