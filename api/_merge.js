// api/_merge.js — saqlangan va yangi kelgan ma'lumotni birlashtirish.
// Qoida: hech narsa jimgina yo'qolmaydi. Faqat foydalanuvchi o'zi
// o'chirgan narsa (deleted ro'yxatidagi) olib tashlanadi.

const list = v => (Array.isArray(v) ? v.filter(i => i && typeof i === 'object') : []);

function mergeList(oldList, newList, deleted) {
  const map = new Map();
  list(newList).forEach(i => map.set(String(i.id), i));
  list(oldList).forEach(i => {
    const k = String(i.id), cur = map.get(k);
    // ikkalasida bor bo'lsa — keyinroq o'zgartirilgani (u) qoladi
    if (!cur || (i.u || 0) > (cur.u || 0)) map.set(k, i);
  });
  return Array.from(map.values())
    .filter(i => !deleted[i.id] || (i.u || 0) > deleted[i.id])
    .sort((a, b) => (Number(b.id) || 0) - (Number(a.id) || 0));
}

function merge(old, next) {
  old = old || {};
  next = next || {};
  const deleted = { ...(old.deleted || {}), ...(next.deleted || {}) };
  const user = { ...(old.user || {}) };
  Object.entries(next.user || {}).forEach(([k, v]) => { if (v !== '' && v != null) user[k] = v; });
  return {
    tasks: mergeList(old.tasks, next.tasks, deleted),
    history: mergeList(old.history, next.history, deleted),
    cards: mergeList(old.cards, next.cards, deleted),
    user,
    xp: Math.max(Number(old.xp) || 0, Number(next.xp) || 0),
    best: Math.max(Number(old.best) || 0, Number(next.best) || 0),
    badges: Array.from(new Set([...(old.badges || []), ...(next.badges || [])])),
    deleted
  };
}

module.exports = { merge };
