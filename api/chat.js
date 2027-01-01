// api/chat.js — StudyAI AI endpoint (Groq), Edge runtime
// Ikki rejim: stream:true -> SSE oqim (javob so'zma-so'z keladi), aks holda oddiy JSON.
export const config = { runtime: 'edge' };

const MODELS = [
  "openai/gpt-oss-20b",   // tez — chat, kundalik jadval
  "openai/gpt-oss-120b",  // kuchli — reja, test tuzish
  "qwen/qwen3.6-27b"      // zaxira
];
const URL_GROQ = "https://api.groq.com/openai/v1/chat/completions";

const json = (obj, status = 200) => new Response(JSON.stringify(obj), {
  status, headers: { "Content-Type": "application/json" }
});

/* Tezlik cheklovi: bitta IP daqiqasiga eng ko'pi 20 ta so'rov yuboradi.
   Hisoblagich funksiya xotirasida turadi, shuning uchun taxminiy himoya. */
const LIMIT = 20, WINDOW = 60000;
const hits = new Map();
function limited(ip) {
  const now = Date.now();
  if (hits.size > 5000) hits.clear();
  let h = hits.get(ip);
  if (!h || now > h.reset) { h = { n: 0, reset: now + WINDOW }; hits.set(ip, h); }
  return ++h.n > LIMIT;
}

/* Boshqa saytlar brauzer orqali bizning AI'dan foydalana olmasin */
function foreignOrigin(req) {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  try { return new URL(origin).host !== req.headers.get("host"); } catch (e) { return true; }
}

export default async function handler(req) {
  if (req.method !== "POST") return json({ error: { message: "Faqat POST" } }, 405);
  if (foreignOrigin(req)) return json({ error: { message: "Ruxsat yo'q" } }, 403);
  const ip = (req.headers.get("x-forwarded-for") || "unknown").split(",")[0].trim();
  if (limited(ip)) return json({ error: { message: "Juda tez yuboryapsiz. Bir daqiqadan keyin urinib ko'ring." } }, 429);

  const key = process.env.GROQ_API_KEY;
  if (!key) return json({ error: { message: "GROQ_API_KEY topilmadi. Vercel > Settings > Environment Variables." } });

  let body = {};
  try { body = await req.json(); } catch (e) { return json({ error: { message: "Noto'g'ri so'rov" } }); }

  const { prompt, messages, system, model, max_tokens, temperature, stream, json_mode } = body;

  let msgs = Array.isArray(messages) && messages.length
    ? messages.slice(-30).filter(m => m && m.content).map(m => ({ role: m.role === 'assistant' ? 'assistant' : m.role === 'system' ? 'system' : 'user', content: String(m.content).slice(0, 8000) }))
    : [{ role: "user", content: String(prompt || "").slice(0, 8000) }];
  if (system) msgs = [{ role: "system", content: String(system).slice(0, 4000) }, ...msgs];
  if (!msgs.length) return json({ error: { message: "Bo'sh so'rov" } });

  /* Brauzer faqat ro'yxatdagi modelni tanlay oladi */
  const asked = MODELS.includes(model) ? model : null;
  const chain = [...new Set([asked, process.env.GROQ_MODEL, ...MODELS].filter(Boolean))];
  let lastError = "Noma'lum xato";

  for (const m of chain) {
    const payload = {
      model: m,
      messages: msgs,
      max_tokens: Math.min(Number(max_tokens) || 1400, 3000),
      temperature: typeof temperature === "number" ? temperature : 0.7,
      stream: !!stream
    };
    if (json_mode) payload.response_format = { type: "json_object" };

    let r;
    try {
      r = await fetch(URL_GROQ, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + key },
        body: JSON.stringify(payload)
      });
    } catch (e) { lastError = e.message; continue; }

    if (!r.ok) {
      let msg = "HTTP " + r.status;
      try { const e = await r.json(); msg = e?.error?.message || msg; } catch (_) {}
      lastError = msg;
      if (/model|decommission|does not exist|not found|access/i.test(msg)) continue; // keyingi model
      if (r.status === 429) lastError = "Limit tugadi. Bir necha daqiqadan keyin urinib ko'ring.";
      break;
    }

    if (stream) {
      return new Response(r.body, { headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "Connection": "keep-alive",
        "X-Model": m
      }});
    }

    const data = await r.json();
    return json({ ok: true, model: m, text: data.choices?.[0]?.message?.content || "", usage: data.usage, choices: data.choices });
  }

  return json({ error: { message: lastError } });
}
