// api/sync.js — bulutli zaxira (Upstash Redis REST orqali)
// Vercel env: UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN
// GET  /api/sync?email=...   -> saqlangan ma'lumot
// POST /api/sync  {data}  -> eski nusxa bilan birlashtirib saqlaydi va natijani qaytaradi
// DELETE /api/sync       -> faqat foydalanuvchi hisobini o'chirganda
// Eslatma: bu oddiy zaxira. Ishonchli auth kerak bo'lsa, Google ID tokenni
// serverda tekshiring (api/auth.js dagi kabi) va email'ni tokendan oling.

const { requireUser } = require('./_session');
const { merge } = require('./_merge');

// Vercel'ning Upstash integratsiyasi KV_* nomlarini yaratadi — ikkalasi ham qabul qilinadi
const U = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const T = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

async function redis(cmd) {
  const r = await fetch(U + "/" + cmd.map(encodeURIComponent).join("/"), {
    headers: { Authorization: "Bearer " + T }
  });
  return r.json();
}

module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(200).end();

  if (!U || !T) return res.status(200).json({ error: { message: "Sinxronizatsiya sozlanmagan (Upstash env yo'q)." } });

  try {
    if (req.method === "GET") {
      const who = requireUser(req, res);
      if (!who) return;
      const email = who.email;
      const out = await redis(["GET", "studyai:" + email]);
      return res.status(200).json({ ok: true, data: out.result ? JSON.parse(out.result) : null });
    }

    if (req.method === "POST") {
      const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
      const who = requireUser(req, res);
      if (!who) return;
      const email = who.email;
      if (!body.data) return res.status(200).json({ error: { message: "data kerak" } });

      const prev = await redis(["GET", "studyai:" + email]);
      // eski nusxani o'qib bo'lmasa, ustidan YOZMAYMIZ
      if (prev.error) return res.status(200).json({ error: { message: prev.error } });
      const merged = merge(prev.result ? JSON.parse(prev.result) : null, body.data);
      const payload = JSON.stringify({ ...merged, updated: Date.now() });
      if (payload.length > 900000) return res.status(200).json({ error: { message: "Ma'lumot juda katta" } });

      // Muddatsiz saqlanadi (ilgari 180 kundan keyin o'chib ketardi)
      const saved = await fetch(U + "/set/" + encodeURIComponent("studyai:" + email), {
        method: "POST",
        headers: { Authorization: "Bearer " + T, "Content-Type": "application/json" },
        body: payload
      }).then(r => r.json());
      if (saved.error) return res.status(200).json({ error: { message: saved.error } });
      return res.status(200).json({ ok: true, updated: Date.now(), data: merged });
    }

    if (req.method === "DELETE") {
      const who = requireUser(req, res);
      if (!who) return;
      await redis(["DEL", "studyai:" + who.email]);
      return res.status(200).json({ ok: true });
    }

    return res.status(405).json({ error: { message: "Faqat GET/POST/DELETE" } });
  } catch (e) {
    return res.status(200).json({ error: { message: e.message } });
  }
};
