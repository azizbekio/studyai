// api/admin.js — foydalanuvchilar ro'yxati va faoliyat jurnalini qaytaradi
// Himoya 1: x-admin-key sarlavhasi ADMIN_KEY bilan mos kelishi shart.
// Himoya 2: 5 marta xato parol — 10 daqiqaga blok.
// ?view=users (standart) yoki ?view=activity

const SB_URL = process.env.SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const MAX_FAILS = 5;
const LOCK_MINUTES = 10;

async function sb(path, opts) {
  const r = await fetch(SB_URL + path, {
    ...opts,
    headers: { "apikey": SB_KEY, "Authorization": "Bearer " + SB_KEY, "Content-Type": "application/json", ...(opts && opts.headers) }
  });
  return r;
}

/* Foydalanuvchilar ma'lumotining zaxirasi (Upstash). Faqat admin paroli bilan. */
const R_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const R_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
async function redis(cmd) {
  const r = await fetch(R_URL + "/" + cmd.map(encodeURIComponent).join("/"), {
    headers: { Authorization: "Bearer " + R_TOKEN }
  });
  const d = await r.json();
  if (d.error) throw new Error(d.error);
  return d.result;
}

async function backups(req, res, view) {
  res.setHeader("Cache-Control", "no-store");
  if (!R_URL || !R_TOKEN) {
    return res.status(200).json({ error: { message: "Zaxira ombori ulanmagan: Vercel'da UPSTASH_REDIS_REST_URL va UPSTASH_REDIS_REST_TOKEN yo'q. Hozir ma'lumot faqat foydalanuvchining o'z qurilmasida turibdi." } });
  }
  const read = async key => JSON.parse((await redis(["GET", key])) || "null");

  if (view === "backup") {
    const email = String(req.query.email || "").toLowerCase();
    return res.status(200).json({ ok: true, email, data: await read("studyai:" + email) });
  }

  let cursor = "0", keys = [];
  do {
    const [next, found] = await redis(["SCAN", cursor, "MATCH", "studyai:*", "COUNT", "200"]);
    cursor = String(next);
    keys.push(...found);
  } while (cursor !== "0");
  keys = Array.from(new Set(keys));

  const rows = [];
  for (let i = 0; i < keys.length; i += 20) {
    rows.push(...await Promise.all(keys.slice(i, i + 20).map(async key => {
      const d = (await read(key)) || {};
      return {
        email: key.slice("studyai:".length),
        name: (d.user && d.user.name) || "",
        tasks: (d.tasks || []).length,
        done: (d.tasks || []).filter(t => t.status === "done").length,
        cards: (d.cards || []).length,
        xp: d.xp || 0,
        updated: d.updated || 0
      };
    })));
  }
  rows.sort((a, b) => b.updated - a.updated);
  return res.status(200).json({ ok: true, total: rows.length, backups: rows });
}

export default async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).json({ error: { message: "Faqat GET" } });
  if (!SB_URL || !SB_KEY) return res.status(200).json({ error: { message: "Baza ulanmagan (Supabase env yo'q)" } });

  const ip = (req.headers["x-forwarded-for"] || "unknown").split(",")[0].trim();
  /* Parol URL'da emas, sarlavhada keladi: URL server jurnallariga yozilib qoladi */
  const key = req.headers["x-admin-key"];
  const view = ["activity", "backups", "backup"].includes(req.query.view) ? req.query.view : "users";

  try {
    const cur = await sb("/rest/v1/studyai_admin_attempts?ip=eq." + encodeURIComponent(ip) + "&select=*").then(r => r.json());
    const row = Array.isArray(cur) && cur[0];

    if (row && row.locked_until && new Date(row.locked_until) > new Date()) {
      const minsLeft = Math.ceil((new Date(row.locked_until) - new Date()) / 60000);
      return res.status(429).json({ error: { message: "Juda ko'p xato urinish. " + minsLeft + " daqiqadan keyin qayta urining." } });
    }

    if (!process.env.ADMIN_KEY || key !== process.env.ADMIN_KEY) {
      const fails = (row ? row.fail_count : 0) + 1;
      const locked = fails >= MAX_FAILS;
      await sb("/rest/v1/studyai_admin_attempts?on_conflict=ip", {
        method: "POST",
        headers: { "Prefer": "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify({
          ip, fail_count: locked ? 0 : fails,
          locked_until: locked ? new Date(Date.now() + LOCK_MINUTES * 60000).toISOString() : null
        })
      });
      return res.status(401).json({ error: { message: locked ? "Juda ko'p xato urinish. " + LOCK_MINUTES + " daqiqaga bloklandi." : "Ruxsat yo'q" } });
    }

    if (row) await sb("/rest/v1/studyai_admin_attempts?ip=eq." + encodeURIComponent(ip), { method: "DELETE" });

    if (view === "backups" || view === "backup") return backups(req, res, view);

    if (view === "activity") {
      const r = await sb("/rest/v1/studyai_activity?select=*&order=created_at.desc&limit=200");
      if (!r.ok) return res.status(200).json({ error: { message: (await r.text()).slice(0, 300) } });
      const rows = await r.json();
      return res.status(200).json({ ok: true, total: rows.length, activity: rows });
    }

    const r = await sb("/rest/v1/studyai_users?select=*&order=signed_up_at.desc");
    if (!r.ok) return res.status(200).json({ error: { message: (await r.text()).slice(0, 300) } });
    const users = await r.json();
    return res.status(200).json({ ok: true, total: users.length, users });
  } catch (err) {
    return res.status(200).json({ error: { message: err.message } });
  }
}
