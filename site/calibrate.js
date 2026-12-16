/* Difficulty from real results. After a solo round the site counts "this question was answered / missed", with nothing about the player.
   Once 30 people have answered a question, its level comes from how often they got it: 75%+ easy, 50%+ medium, 25%+ hard, below that elite.
   Until the database has the table (db/006_item_stats.sql or online/schema_v20.sql) every call fails quietly and levels stay fame-based. */
(function calibrate() {
  const cfg = typeof SB !== "undefined" ? SB : typeof DATA !== "undefined" && DATA.board ? DATA.board : null;
  if (!cfg || !cfg.url || !cfg.key || typeof Q === "undefined") return;
  const here = typeof SB !== "undefined" ? "uball" : typeof NBH_DIFF !== "undefined" ? "nba" : "football";
  const schema = here === "nba" ? "nba" : "public";
  let off = false; const got = {}; const levels = new Map();
  const call = (fn, body) => off ? Promise.resolve(null) : fetch(`${cfg.url}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: cfg.key, Authorization: "Bearer " + cfg.key, "Content-Type": "application/json", "Accept-Profile": schema, "Content-Profile": schema }, body: JSON.stringify(body) })
    .then((r) => { if (r.status === 404) off = true; return r.ok ? r.text().then((t) => (t ? JSON.parse(t) : null)) : null; }).catch(() => null);
  const levelOf = (rate) => (rate >= 0.75 ? "easy" : rate >= 0.5 ? "medium" : rate >= 0.25 ? "hard" : "elite");
  const world = () => (here === "uball" ? S.world : here);
  const load = (w) => { if (!w || got[w]) return; got[w] = true; call("item_levels", { p_world: w }).then((rows) => (rows || []).forEach((x) => {
    const lvl = levelOf(Number(x.rate)); levels.set(w + ":" + x.item, lvl);
    if (here !== "uball" && typeof FAME !== "undefined") { const id = [...FAME.keys()].find((k) => String(k) === x.item); if (id !== undefined) FAME.set(id, { easy: 50, medium: 500, hard: 1200, elite: 2500 }[lvl]); } })); };
  if (here === "uball" && typeof inLevel === "function") { const byFameRule = inLevel; inLevel = function (x, w) { const l = levels.get(w + ":" + x.id); return l ? l === S.diff : byFameRule(x, w); }; }
  let seen = null;
  setInterval(() => {
    const w = world(); load(w);
    const s = Q.s; if (!s || s.phase !== "reveal" || s.mode !== "solo" || !s.r || !s.result || seen === s.result) return;
    seen = s.result; const r = s.r, id = r.id != null ? r.id : r.p && r.p.id != null ? r.p.id : null;
    if (id != null && w) call("item_report", { p_world: w, p_item: String(id), p_right: s.result.winner === 0 });
  }, 700);
})();
