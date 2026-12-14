// Ліцензія Pro: перевірка ключа через твій сервер-посередник (Cloudflare Worker → Creem).
// Інструкція з налаштування: docs/SETUP.md

const LICENSE_CONFIG = {
  // false — продаж Pro вимкнено: усі функції безкоштовні (1080p, без водяного знака).
  // Щоб увімкнути продаж Pro (потрібен власний домен для Creem), постав true і заповни buyUrl.
  proEnabled: false,
  // URL твого Cloudflare Worker, наприклад: 'https://photoreel-license.твій-нік.workers.dev'
  server: 'https://photoreel-license.rnail4sell.workers.dev',
  // Посилання на оплату Pro (Share link продукту в Creem), наприклад: 'https://www.creem.io/payment/prod_xxx'
  buyUrl: '',
};

const DAY = 24 * 60 * 60 * 1000;

const License = {
  state: { key: '', instanceId: '', valid: false, checkedAt: 0 },

  configured() {
    return LICENSE_CONFIG.proEnabled && !!LICENSE_CONFIG.server;
  },

  isPro() {
    if (!LICENSE_CONFIG.proEnabled) return true;
    return !!this.state.valid;
  },

  async load() {
    const { license } = await chrome.storage.local.get('license');
    if (license) this.state = { ...this.state, ...license };
  },

  async save() {
    await chrome.storage.local.set({ license: this.state });
  },

  async call(path, body) {
    const res = await fetch(LICENSE_CONFIG.server.replace(/\/$/, '') + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error('Сервер ліцензій недоступний (HTTP ' + res.status + ')');
    return res.json();
  },

  errorText(d) {
    if (d.status === 'expired') return 'Термін дії ключа закінчився.';
    if (d.status === 'disabled') return 'Цей ключ вимкнено.';
    if (d.error) return 'Ключ не прийнято: ' + d.error;
    return 'Ключ недійсний.';
  },

  async activate(key) {
    if (!this.configured()) throw new Error('Оплату Pro ще не налаштовано.');
    key = String(key || '').trim();
    if (!key) throw new Error('Встав ключ, який прийшов на пошту після оплати.');
    const instanceName = 'Page2Reel-' + crypto.randomUUID().slice(0, 8);
    const d = await this.call('/activate', { key, instanceName });
    if (!d.valid) throw new Error(this.errorText(d));
    this.state = { key, instanceId: d.instanceId || '', valid: true, checkedAt: Date.now() };
    await this.save();
  },

  /** Перевіряє ключ раз на добу. Без інтернету Pro працює ще 30 днів від останньої вдалої перевірки. */
  async refresh() {
    if (!this.state.key || !this.configured()) return;
    if (Date.now() - this.state.checkedAt < DAY) return;
    try {
      const d = await this.call('/validate', { key: this.state.key, instanceId: this.state.instanceId });
      this.state.valid = !!d.valid;
      this.state.checkedAt = Date.now();
      await this.save();
    } catch (e) {
      if (Date.now() - this.state.checkedAt > 30 * DAY) {
        this.state.valid = false;
        await this.save();
      }
    }
  },

  /** Відв'язує ключ від цього браузера (звільняє місце для іншого пристрою). */
  async deactivate() {
    try {
      if (this.configured() && this.state.key) {
        await this.call('/deactivate', { key: this.state.key, instanceId: this.state.instanceId });
      }
    } catch (e) { /* все одно прибираємо локально */ }
    this.state = { key: '', instanceId: '', valid: false, checkedAt: 0 };
    await this.save();
  },
};
