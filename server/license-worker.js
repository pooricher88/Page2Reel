// Cloudflare Worker — посередник між розширенням PhotoReel і Creem.
// Секретний API-ключ Creem зберігається тут (у змінній CREEM_API_KEY), а не в розширенні.
// Налаштування: docs/SETUP.md
//
// Змінні середовища Worker:
//   CREEM_API_KEY  (Secret)  — API-ключ з Creem → Developers → API Keys
//   CREEM_TEST     (Text)    — "1" для тестового режиму Creem, видали або "0" для справжніх продажів

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS },
  });
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
    if (request.method !== 'POST') return json({ valid: false, error: 'Only POST' }, 405);
    if (!env.CREEM_API_KEY) return json({ valid: false, error: 'Server is not configured' }, 500);

    let body;
    try {
      body = await request.json();
    } catch {
      return json({ valid: false, error: 'Bad JSON' }, 400);
    }

    const key = String(body.key || '').trim().slice(0, 200);
    if (!key) return json({ valid: false, error: 'No key' }, 400);
    const instanceName = String(body.instanceName || 'PhotoReel').slice(0, 100);
    const instanceId = String(body.instanceId || '').slice(0, 200);

    const { pathname } = new URL(request.url);
    let path;
    let payload;
    if (pathname === '/activate') {
      path = '/v1/licenses/activate';
      payload = { key, instance_name: instanceName };
    } else if (pathname === '/validate') {
      path = '/v1/licenses/validate';
      payload = { key, instance_id: instanceId };
    } else if (pathname === '/deactivate') {
      path = '/v1/licenses/deactivate';
      payload = { key, instance_id: instanceId };
    } else {
      return json({ valid: false, error: 'Not found' }, 404);
    }

    const base = env.CREEM_TEST === '1' ? 'https://test-api.creem.io' : 'https://api.creem.io';
    let res;
    let data = {};
    try {
      res = await fetch(base + path, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'Content-Type': 'application/json',
          'x-api-key': env.CREEM_API_KEY,
        },
        body: JSON.stringify(payload),
      });
      data = await res.json().catch(() => ({}));
    } catch (e) {
      return json({ valid: false, error: 'Creem unreachable' }, 502);
    }

    if (!res.ok) {
      const msg = Array.isArray(data.message) ? data.message.join('; ') : data.message || data.error || `Creem ${res.status}`;
      return json({ valid: false, error: String(msg) });
    }

    // instance може бути масивом (усі активації) або одним об'єктом.
    const list = Array.isArray(data.instance) ? data.instance : data.instance ? [data.instance] : [];
    let inst = null;
    if (pathname === '/activate') inst = list.filter((i) => i.name === instanceName).pop() || list[list.length - 1];
    else inst = list.find((i) => i.id === instanceId) || null;

    return json({
      valid: data.status === 'active',
      status: data.status || null,
      instanceId: inst ? inst.id : instanceId || null,
      activations: data.activation ?? null,
      limit: data.activation_limit ?? null,
    });
  },
};
