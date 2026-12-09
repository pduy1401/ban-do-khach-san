// Trạm trung gian giá khách sạn cho trang "Bản đồ khách sạn".
// Chỉ chuyển tiếp 2 loại yêu cầu tới Xotelo (giá Agoda, Booking… từ TripAdvisor):
//   GET /list?location_key=g298082&limit=100&offset=0&sort=popularity
//   GET /rates?hotel_key=g298082-d582037&chk_in=2026-12-20&chk_out=2026-12-21
// Trình duyệt không gọi thẳng Xotelo được vì Xotelo không cho phép gọi chéo trang (CORS).

const UPSTREAM = 'https://data.xotelo.com/api/';
const ALLOWED = {
  list: ['location_key', 'limit', 'offset', 'sort'],
  rates: ['hotel_key', 'chk_in', 'chk_out', 'currency'],
};
const TTL = { list: 86400, rates: 3 * 3600 }; // giây lưu tạm
const SAFE = /^[A-Za-z0-9_\-.:]{1,40}$/;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Max-Age': '86400',
};

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (request.method !== 'GET') return json({ error: 'Chỉ hỗ trợ GET' }, 405);

    const url = new URL(request.url);
    const endpoint = url.pathname.replace(/^\/+|\/+$/g, '');
    if (!ALLOWED[endpoint]) return json({ error: 'Không có đường dẫn này', endpoints: Object.keys(ALLOWED) }, 404);

    const upstream = new URL(UPSTREAM + endpoint);
    for (const key of ALLOWED[endpoint]) {
      const v = url.searchParams.get(key);
      if (v == null || v === '') continue;
      if (!SAFE.test(v)) return json({ error: 'Giá trị không hợp lệ: ' + key }, 400);
      upstream.searchParams.set(key, v);
    }
    if (endpoint === 'rates') {
      if (!upstream.searchParams.get('hotel_key')) return json({ error: 'Thiếu hotel_key' }, 400);
      if (!upstream.searchParams.get('currency')) upstream.searchParams.set('currency', 'USD');
    }
    if (endpoint === 'list') {
      if (!upstream.searchParams.get('location_key')) return json({ error: 'Thiếu location_key' }, 400);
      const limit = Math.min(100, Math.max(1, Number(upstream.searchParams.get('limit')) || 100));
      upstream.searchParams.set('limit', String(limit));
    }

    const cache = caches.default;
    const cacheKey = new Request(upstream.toString(), { method: 'GET' });
    let res = await cache.match(cacheKey);
    if (!res) {
      let r;
      try {
        r = await fetch(upstream.toString(), { headers: { Accept: 'application/json', 'User-Agent': 'ban-do-khach-san/1.0' } });
      } catch (e) {
        return json({ error: 'Không kết nối được nguồn giá' }, 502);
      }
      const body = await r.text();
      res = new Response(body, {
        status: r.status,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=' + TTL[endpoint] },
      });
      if (r.ok && body.includes('"error":null')) ctx.waitUntil(cache.put(cacheKey, res.clone()));
    }
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(CORS)) out.headers.set(k, v);
    return out;
  },
};
