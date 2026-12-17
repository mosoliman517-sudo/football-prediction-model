
const DATA = window.__BK_DATA;
/* ---------- What you play most (shared by football, basketball, chess and the sport picker) ----------
   Kept only in this browser (localStorage "bk_usage"); nothing is sent anywhere. Each key holds a score that halves
   every 14 days, so what you play now counts more than what you played last month. Keys: "s:fb" (a sport),
   "fb:who" (a game in a sport). Lists are only reordered once you have played at least three times, so a new
   visitor sees the hand-picked order. */
const Usage = (() => {
  const K = "bk_usage", HL = 14 * 864e5, MIN = 3;
  const load = () => { try { return JSON.parse(localStorage.getItem(K) || "{}") || {}; } catch (e) { return {}; } };
  const save = (u) => { try { localStorage.setItem(K, JSON.stringify(u)); } catch (e) { /* private mode */ } };
  const decay = (x, now) => (x ? x.s * Math.pow(0.5, (now - x.t) / HL) : 0);
  function add(key, w) { const u = load(), now = Date.now(), x = u[key]; u[key] = { s: decay(x, now) + w, t: now, n: ((x && x.n) || 0) + (w >= 1 ? 1 : 0) }; save(u); }
  return {
    play(sport, game, w = 1) { add("s:" + sport, w); if (game) add(sport + ":" + game, w); },
    count(key) { const x = load()[key]; return (x && x.n) || 0; },
    /* list sorted by what you play, plus the favourite (played 3+ times) and one game to try next (never played) */
    order(list, sport, idOf = (x) => x.id) {
      const u = load(), now = Date.now(), rows = list.map((x, i) => { const k = u[sport + ":" + idOf(x)]; return { x, i, s: decay(k, now), n: (k && k.n) || 0 }; });
      const total = rows.reduce((a, r) => a + r.n, 0);
      if (total < MIN) return { list: list.slice(), fav: null, next: null };
      rows.sort((a, b) => b.s - a.s || a.i - b.i);
      const fav = rows[0].n >= MIN ? idOf(rows[0].x) : null, nx = rows.find((r) => !r.n);
      return { list: rows.map((r) => r.x), fav, next: nx ? idOf(nx.x) : null };
    },
    sports() { const u = load(), now = Date.now(); return ["fb", "bb", "ch"].map((s) => ({ s, v: decay(u["s:" + s], now), n: (u["s:" + s] && u["s:" + s].n) || 0 })).sort((a, b) => b.v - a.v); },
  };
})();
/* ---------- AI voice (Kokoro, voice af_heart) ----------
   Every line the site speaks is fixed text, so the clips are made once by src/80_make_voice.py and served as MP3s
   from /voice/ (index.json maps the exact text to a file). A line with no clip, or a page opened without /voice/,
   falls back to the device's own voice. */
const AIVoice = (() => {
  const BASE = "../voice/";
  let map = null, cur = null, seq = 0, el = null, opened = false;
  /* second takes: most of the sidekicks' and coaches' lines were recorded twice in the same voice. When a line comes round again, every other
     time plays the second take, so repeats sound less like a recording. alt.json is fetched after the first such line. */
  let alt = null, asked = false; const heard = {};
  const second = () => { if (asked) return; asked = true; fetch(BASE + "alt.json").then((r) => (r.ok ? r.json() : {})).then((j) => { alt = j; }).catch(() => { asked = false; }); };
  /* never waits: a line must not start late and talk over the next one */
  function take(m, key) { const f = m[key]; if (!f || f.slice(0, 3) !== "cb_") return f; const n = heard[key] = (heard[key] || 0) + 1; second(); return n % 2 ? f : (alt && alt[key]) || f; }
  /* one player for every line. Safari and phones only let a page start sound from a tap, so the player is opened on the first
     tap or key press and can then speak whenever a character has something to say */
  const player = () => el || (el = new Audio());
  const open = () => { if (opened || cur) return; opened = true; const a = player(); a.src = "data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA=="; a.play().catch(() => { opened = false; }); };
  ["pointerdown", "keydown", "touchend"].forEach((k) => addEventListener(k, open, true));
  const load = () => map || (map = fetch(BASE + "index.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : {})).catch(() => ({})));
  const norm = (t) => String(t).replace(/\s+/g, " ").trim();
  const generic = (t) => norm(t).replace(/^Welcome[^.]*\./, "Welcome.");   // the tour greets you by name; the clip does not
  function stop() { seq++; if (cur) { try { cur.pause(); } catch (e) { /* gone */ } cur = null; } }
  /* resolves to the Audio element, or null when there is no clip for this text */
  async function play(text, o = {}) {
    const m = await load(), v = o.voice ? o.voice + "|" : "", key = [...(v ? [v + norm(text), v + generic(text)] : []), ...(!o.voice || o.voice === "af_heart" ? [norm(text), generic(text)] : [])].find((k) => m[k]), f = key ? take(m, key) : null; if (!f) return null;   // each character has its own voice
    stop(); const my = seq, a = player(); a.onended = a.onerror = null; a.src = BASE + f; a.volume = o.volume == null ? 1 : o.volume; cur = a;
    const end = () => { if (my !== seq) return; cur = null; if (o.onend) o.onend(); };   /* a line cut off by the next one says nothing */
    a.onended = end; a.onerror = end;
    if (!o.paused) a.play().catch(end);
    return a;
  }
  return { play, stop, pause() { if (cur) cur.pause(); }, resume() { if (cur) cur.play().catch(() => {}); }, preload: load };
})();
/* One display name everywhere. Football, basketball and chess keep their own profile tables (public, nba, chess schemas in the
   same Supabase project), so a rename used to change only one of them and each page kept showing its own old name. Now:
   - a rename in any sport is saved to all three;
   - the football (public) name is the master: every page reads it after signing in and adopts it if its own copy differs;
   - nobody gets a name made from their email without being asked: with no name yet, a small window asks you to pick one
     (your email's first part is only the suggestion). Shared by all three pages (each build includes this file). */
const NameSync = {
  hdr(cfg, t, schema) { const h = { apikey: cfg.key, Authorization: "Bearer " + t, "Content-Type": "application/json" }; if (schema !== "public") { h["Accept-Profile"] = schema; h["Content-Profile"] = schema; } return h; },
  async master(cfg, t) { try { const r = await fetch(`${cfg.url}/rest/v1/profiles?select=nick`, { headers: this.hdr(cfg, t, "public") }); if (!r.ok) return null; const j = await r.json(); return (j && j[0] && j[0].nick) || null; } catch (e) { return null; } },
  async own(cfg, t, schema) { try { const r = await fetch(`${cfg.url}/rest/v1/profiles?select=nick`, { headers: this.hdr(cfg, t, schema) }); if (!r.ok) return null; const j = await r.json(); return (j && j[0] && j[0].nick) || null; } catch (e) { return null; } },
  /* saves the name in all three sports; returns each schema's answer ("ok", "taken", "invalid" or null when unreachable) */
  async setAll(cfg, t, nick) {
    const out = {}; await Promise.all(["public", "chess", "nba"].map(async (s) => { try { const r = await fetch(`${cfg.url}/rest/v1/rpc/set_nickname`, { method: "POST", headers: this.hdr(cfg, t, s), body: JSON.stringify({ p_nick: nick }) }); out[s] = r.ok ? await r.json() : null; } catch (e) { out[s] = null; } }));
    try { localStorage.setItem("bk_name_all", nick); } catch (e) { /* storage blocked */ }
    return out;
  },
  suggest(email) { return ((email || "player").split("@")[0].replace(/[^A-Za-z0-9]/g, "").slice(0, 12) || "player").padEnd(3, "x"); },
  /* asks for a name; save(nick) must return { ok } or { error } */
  ask(suggestion, save) {
    if (document.getElementById("nsAsk")) return; const m = document.createElement("div"); m.id = "nsAsk";
    m.innerHTML = `<div class="nsbox" role="dialog" aria-label="Choose your display name"><h2>Pick your name</h2><p>This is how you appear on leaderboards, in lobbies and to friends, in every sport. You can change it later in your profile.</p><input id="nsIn" maxlength="16" value="${String(suggestion).replace(/[^A-Za-z0-9 _.-]/g, "")}" aria-label="Display name"><div class="nsmsg" id="nsMsg"></div><div class="nsrow"><button type="button" id="nsGo">Save my name</button></div></div>`;
    document.body.appendChild(m); const inp = m.querySelector("#nsIn"); setTimeout(() => { inp.focus(); inp.select(); }, 50);
    const go = async () => { const v = inp.value.trim(), msg = m.querySelector("#nsMsg"); if (!/^[A-Za-z0-9 _.-]{3,16}$/.test(v)) { msg.textContent = "Use 3 to 16 letters, numbers, spaces, dots, dashes or underscores."; return; } msg.textContent = "Saving…"; const r = await save(v); if (r && r.ok) { m.remove(); } else msg.textContent = (r && r.error) || "That name is taken. Try another."; };
    m.querySelector("#nsGo").onclick = go; inp.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
  },
};
(() => { const s = document.createElement("style"); s.textContent = "#nsAsk{position:fixed;inset:0;z-index:100000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.62);padding:16px;animation:nsIn .25s ease-out}#nsAsk .nsbox{width:min(420px,100%);background:#141b17;color:#f4f1ea;border:2px solid var(--accent,var(--gold,#f2c14e));border-radius:20px;padding:22px;box-shadow:0 24px 60px -20px #000}#nsAsk h2{margin:0 0 6px;font-size:26px}#nsAsk p{margin:0 0 12px;opacity:.8;font-size:14px;line-height:1.45}#nsAsk input{width:100%;box-sizing:border-box;font:700 20px inherit;padding:12px 14px;border-radius:12px;border:1px solid var(--line,#ffffff33);background:rgba(0,0,0,.25);color:inherit}#nsAsk .nsmsg{min-height:20px;font-size:13px;margin:8px 0;color:#ff9a8a}#nsAsk .nsrow{display:flex;justify-content:flex-end}#nsAsk button{font:700 15px inherit;padding:10px 18px;border-radius:12px;border:0;background:var(--accent,var(--gold,#f2c14e));color:#111;cursor:pointer}@keyframes nsIn{from{opacity:0}}"; document.head.appendChild(s); })();
/* Chess coaches: Pip (a pawn six squares from his dream), Queen Vera (a retired queen, elegant and blunt) and Bishop Bea
   (a calm diagonal thinker). Each has lines for every move grade, the start and end of a review, and results. */
const COACHES = {
  pip: { name: "Pip", voice: "am_liam", blurb: "A pawn who has spent his whole life six squares from becoming a queen." },
  vera: { name: "Queen Vera", voice: "bf_isabella", blurb: "A retired queen. Elegant, blunt, and allergic to blunders." },
  bea: { name: "Bishop Bea", voice: "bf_alice", blurb: "A calm diagonal thinker with long-range advice." },
};
const COACH_LINES = {
  vera: {
    brilliant: ["Brilliant. You gave up material and took the whole position. I approve, and I rarely approve.", "Now that is chess. A sacrifice with a purpose. Most people only sacrifice by accident.", "Exquisite. I once gave myself up for a move like that. Worth it.", "A sacrifice with a point. I once gave up a bishop for less. Well done.", "Brilliant. The audience gasps. I do not gasp, but I did lean forward.", "Brilliant. I have seen a great many sacrifices. This is one of the rare good ones.", "A brilliant move. Bold, graceful, and correct. I shall allow myself a smile.", "Brilliant. Somebody frame it before they ruin it with the next one."],
    great: ["The only move, and you found it. Composure under pressure. Very queenly.", "Great move. Everything else lost. You didn't flinch.", "One door was open and you walked straight through it. Good.", "Great move. Few see it. Fewer play it.", "You found the only path through. Poised, and correct.", "Great. That is how a position is held, with grace.", "Great move. The kind that quietly changes the game.", "Precisely. Great chess does not announce itself.", "Great. For one moment you moved like somebody I would invite to dinner."],
    best: ["Best move. As expected. Do continue.", "Correct. I'd have played it myself, of course.", "The engine agrees with you. So do I. Don't let it go to your head.", "Best. Exactly. Do not look so surprised.", "The finest move on the board. I approve, quietly.", "Correct. A royal move, in every sense.", "The best move. You may have a biscuit.", "Best move. Do not be modest, darling. Take the credit.", "The best move. I would have chosen it myself, naturally.", "Correct again. You are developing taste.", "Best move. I looked for something to criticise. I shall keep looking."],
    excellent: ["Excellent. Not perfect, but perfectly respectable.", "Very good. A whisker from best. I'll allow it.", "Fine move. Elegant enough.", "Excellent. Tidy, sensible, nearly perfect.", "A very good move. Nothing to be ashamed of, and plenty to enjoy.", "Excellent. I would have sent a note of thanks.", "Excellent. A little polish and it would be perfect.", "A very fine move. I will tell no one how much I liked it.", "Excellent. I almost looked up from my tea."],
    good: ["Good. Serviceable. Like a sensible pair of shoes.", "Acceptable. There was better, but this won't embarrass you.", "A decent move. Decent is underrated.", "Good. It does the job without drawing attention.", "A decent move. Decent keeps a game alive.", "Reasonable. The position and I are not offended.", "Good. Not remarkable, but entirely respectable.", "A sound move. Soundness wins more games than brilliance.", "Good. The sort of move one's accountant would make."],
    book: ["Book move. Everyone plays it. That's not an insult. Mostly.", "Theory. Centuries of players before you agreed. Carry on.", "Still in the book. The real game starts when you leave it.", "Book. The old masters walked here before you.", "Theory, played correctly. Carry on.", "Still in the opening manual. How very polite.", "Book. Familiar. Comfortable. Make the most of it.", "Opening theory. Follow it until you have a better idea.", "Book. Memorised, one assumes, rather than understood."],
    forced: ["Only one legal move. Even a queen sometimes has no choice.", "Forced. Nothing to decide. Rest your mind for the next one.", "Only one move. Even a queen cannot argue with that.", "No choice at all. I understand arranged marriages."],
    inaccuracy: ["An inaccuracy. Sloppy, darling. Tighten it up.", "Not quite. Small slips become big problems. Ask any king.", "Hmm. A better move existed. They usually do.", "A slight slip. The engine sniffed, but it did not faint.", "Inaccurate. A small wobble. Straighten your crown.", "Not quite right. There was a sharper move, but this is survivable.", "An inaccuracy. Keep your posture and carry on.", "An inaccuracy. A small crack in the porcelain. Mend it.", "Slightly off. Do keep your standards up.", "An inaccuracy. Like wearing brown shoes to a coronation."],
    mistake: ["A mistake. I've seen worse. Not often, but I have.", "That cost you. Learn it, then never do it again.", "Mistake. Pride before the fall, as they say. Stand up straight and continue.", "A mistake. The position noticed. So did I.", "Oh dear. A real mistake. Take a breath and rebuild.", "That cost you. Fix it with the next move, not with tears.", "A mistake. We have all hung something at least once. Mostly pawns.", "A mistake. The position has noticed, and so have I.", "Not good. You will recover, but not by pretending it did not happen.", "A mistake. I have set down my teacup. That is never a good sign."],
    miss: ["They handed you a gift and you returned it. Unacceptable. Look again.", "A miss. Your opponent slipped and you didn't punish it. Next time, pounce.", "You missed it. Opportunities are rude. They rarely come back.", "You missed a chance. I am not angry, merely disappointed, with excellent diction.", "A miss. The opening was there. Look harder next time.", "A missed chance. I could see it from here. Look more closely.", "You walked straight past it, like a cousin you owe money."],
    blunder: ["A blunder. I'm going to pretend I didn't see that. I saw it.", "Oh no. No, no, no. Take a breath. Then never do that again.", "Blunder. Every great player has made one like it. The great ones made it once.", "A blunder. I will pretend I did not see that. I saw that.", "Dreadful. A queen would never. Well, once. Do not ask.", "Blunder. Deep breath. Chin up. The game is not over.", "That was a catastrophe, darling. Learn from it and we shall never mention it again.", "A blunder. Take a moment. Compose yourself. Then continue with dignity.", "That was ruinous. Learn from it. Then do not repeat it.", "Darling. Darling, no. I have seen knights fall off horses with more dignity.", "A blunder. I shall need the smelling salts, and you shall need a lawyer."],
    start: ["I'm Queen Vera. I've seen every opening and survived most of them. Show me your game.", "Let's see what you've done. Be honest with yourself. I will be.", "Show me the game, darling. I shall be honest. And fabulous.", "Let us see what you did. Kindly, but accurately.", "Bring me the evidence. And a chair. This may take a while."],
    mate: ["Checkmate. Game over. Always end with a flourish.", "Mate. Clean. That's how it's done.", "Checkmate. Elegantly done.", "Mate. The king bows out. I rather enjoy that.", "Checkmate. The king has been dealt with. How tidy.", "Mate. The little king may now be put back in his box."],
    great_game: ["Superb. That's a game I'd hang in the palace.", "Strong chess. You played like royalty today.", "A superb game. I would happily have signed my name to it.", "Excellent play from start to finish. Very queenly."],
    ok_game: ["A respectable game. Some sparkle, some smudges. Polish the smudges.", "Decent work. Not a coronation, but not a disaster either.", "A decent game. Some good moments and a few sloppy ones. Typical."],
    rough_game: ["A rough one. Even queens fall. What matters is how you rise.", "Not your day. Study it, then put it behind you. Dignity is a choice.", "A difficult game. Do not dwell. Learn two things and move on."],
    win: ["You won. As you should.", "Victory. Accept it graciously.", "You won. I knew you would. I am merely pleased to be right.", "Victory. Acknowledge the crowd, then go and tidy the board.", "A win! I may have clapped. Once. Politely.", "You won. Splendid. I knew I taught you well.", "Victory, and with some style. Well done.", "You won. I shall allow one small, tasteful smile."],
    loss: ["A loss. Hold your head high anyway. Then go and get better.", "You lost. Take a moment. Then let us find out why.", "Defeat. It happens to monarchs too. Rise and try again.", "You lost, but you played with dignity. That counts for a great deal.", "Defeat. It is not the end. It is only the next lesson.", "You lost. Let us not sulk. Let us study.", "Defeated. Chin up. No, higher. There."],
    draw: ["A draw. Peace treaties have their place.", "A draw. Honourable, if unglamorous. Take it and move on.", "Level at the end. Sometimes that is the correct result.", "A draw. Honourable. A little dull. Accept it gracefully.", "A draw. Rather like kissing one's own relative."],
  },
  bea: {
    brilliant: ["Brilliant. You saw the long diagonal of the position. Few do.", "A beautiful sacrifice. Letting go can open every line.", "That move will be remembered. It didn't look safe. It was right.", "Brilliant. You gave something up and saw further than the diagonal. Beautiful.", "A sacrifice, calmly placed. I find that rather moving.", "Brilliant. A move that sees the whole board at once. Lovely.", "A brilliant idea. You have found a long diagonal in the position.", "Oh, my. I have dropped my incense."],
    great: ["A great move. Only one path held, and you walked it calmly.", "The only good move. Patience found it.", "Great. You didn't rush. You saw it.", "Great move. You saw what was needed and moved with quiet confidence.", "A great find. The long diagonal approves.", "Great. You held steady when it counted.", "Great move. Steady and exact. I am glad to see it.", "A great find. The quiet kind of greatness.", "Great. You found the one quiet door in a very noisy house."],
    best: ["Best move. Clear sight, clear choice.", "The top move. Some days the right path is obvious. Enjoy those days.", "Best. Quiet, correct, peaceful.", "Best move. Well seen. Let it settle.", "That is the engine's choice, and mine. A good moment.", "Best. Peaceful, precise, and correct.", "The best move. You are reading the board well today.", "Best move. Let it rest for a moment. It is good.", "That is the best one. You are seeing clearly.", "Correct. A calm, accurate choice.", "Best move. I felt a small, warm hum."],
    excellent: ["Excellent. Nearly the best. Nearly is a lovely place to be.", "Very good. A small improvement existed, but this is wise.", "Excellent move. Keep that calm.", "Excellent. A smooth line, nearly perfect.", "Very good. Close to best, and calmly chosen.", "Excellent. The position breathes easier now.", "Excellent. Close to perfect. Be proud of that.", "A very good move. The position is happy with it.", "Excellent. The diagonal sighed happily."],
    good: ["Good. A sound move. Sound moves add up.", "A reasonable choice. There was a slightly brighter path.", "Good. Not every move needs to shine.", "Good. A sensible step along the path.", "A decent move. It leaves room for what comes next.", "Fine. Not the sharpest, but nothing is harmed.", "Good. A sensible, steady step.", "A fine move. Nothing wrong with fine.", "Good. A nice cup of tea of a move."],
    book: ["Book. Walk the old roads first. Then find your own.", "A known move. There's comfort in a well-worn path.", "Theory. Learn it, so that one day you can leave it with purpose.", "Book. Walking where others have walked before.", "Theory. Familiar ground. Enjoy it while it lasts.", "A well-known move. The path is well worn for a reason.", "Book. A familiar road. Enjoy the walk.", "Theory. The path is clear here. Follow it for a while.", "Theory. Somebody worked very hard so that you could just remember it."],
    forced: ["Only one move was possible. Some paths choose us.", "Forced. Accept it, and look ahead.", "Only one move. Sometimes the path chooses us.", "One road only. How restful, not to choose."],
    inaccuracy: ["An inaccuracy. A small step off the diagonal. Find your way back.", "Not the best. Look further down the board next time.", "A slight slip. Gentle now. Breathe and look again.", "A small inaccuracy. It is only a ripple. Settle and go on.", "Slightly off. The diagonal is still open. Look again.", "An inaccuracy. Nothing broken. A little adjustment will do.", "Not quite the best. There is time to recover.", "A small inaccuracy. It is only a ripple on the water.", "A little off the diagonal. Easy to correct.", "A little drift. Even my candle flickers."],
    mistake: ["A mistake. It happens to all of us. What matters is what you notice now.", "That cost something. Let it teach you, not hurt you.", "Mistake. Every line has a lesson in it. This one too.", "A mistake. It happens. Breathe, then look for the next good idea.", "That one hurt. Do not hold on to it. Let it go and play the next move.", "A mistake. The board is patient. So am I.", "Slipped there. Fix what you can, accept what you cannot.", "A mistake. It is okay. Take a breath and look again.", "That was not ideal. But the game is long. We can repair this.", "Breathe in. Hold. Now look at what you did. Breathe out."],
    miss: ["You missed a chance. Opportunities sometimes whisper. Learn to listen.", "Your opponent opened a door. Next time, step through.", "A miss. Look at checks, captures and threats. The answer is often there.", "A miss. The opening was there for a moment. Look for the quiet openings.", "You missed a chance. That is alright. Chances come around on other diagonals.", "A missed chance. There will be another. They arrive quietly.", "The chance came, waved politely, and left."],
    blunder: ["A blunder. Be kind to yourself. Then look closely at why.", "That one hurt. Even the longest diagonal has a dark square.", "Blunder. Pause. Every master has a game like this in their past.", "A blunder. Be gentle with yourself. Then look closely at why.", "That was a big one. Everyone has one. This was yours today.", "Blunder. Sit with it a moment. Then learn from it.", "A blunder. It is only a move. The game is bigger than one moment.", "A blunder. Gently. It is only one move. The lesson is the gift.", "That was a hard one. Sit with it. Then keep going.", "I am not upset. I am simply going to hum very loudly for a while.", "Namaste. Also, your rook."],
    start: ["I'm Bishop Bea. Let's look at your game slowly, one diagonal at a time.", "Let's walk through it together. No rush. The board isn't going anywhere.", "Let us look at the game together. No hurry. No judgement.", "Show me the moves. We will find the story in them.", "Let us look back gently. Nobody here will shout. I cannot promise about the Queen."],
    mate: ["Checkmate. The game is complete.", "Mate. A quiet ending to a loud story.", "Checkmate. Calmly delivered. Well played.", "Mate. The game is complete, and it was a pleasure to watch.", "Checkmate. The game rests. Well played.", "Checkmate. And so, to rest."],
    great_game: ["A lovely game. You saw far today.", "Wonderful play. That's the calm I like to see.", "A wonderful game. Clear, calm, and well judged.", "That was a lovely game to watch."],
    ok_game: ["A balanced game. Some light, some shadow. Like life.", "Not bad at all. A few lessons to take with you.", "A decent game. Good and imperfect, as most are."],
    rough_game: ["A difficult game. Difficult games teach the most.", "It didn't go your way. That's alright. Come back with fresh eyes.", "A hard game. It happens. We will find what to take from it."],
    win: ["A win. Well played. Enjoy it, quietly.", "You won. Take a quiet moment to enjoy that.", "Victory. The long diagonal smiled on you today.", "A win. Well earned. Rest, then play again.", "You won. Rest in that for a moment. Well played.", "Victory. Quietly earned. Congratulations.", "A win. Enjoy it softly, so it stays longer."],
    loss: ["A loss. It is only a step on a long road.", "You lost. Let us look at it together, gently.", "Defeat, this time. It is only information. Take it and grow.", "You lost, but you played honestly. That matters more than you think.", "You lost. Let us not rush past it. Let us understand it.", "Defeat, this time. I think you learned more than you realise.", "A loss. Put your feet up. We shall be wise about it after biscuits."],
    draw: ["A draw. Balance has its own beauty.", "A draw. A fair outcome, and a peaceful one.", "Equal at the end. Sometimes balance is the point.", "A draw. Balanced and fair. There is peace in that.", "A draw. Two people leaving equally puzzled. Lovely."],
  },
  pip: {
    forced: ["Only one legal move. I know that feeling. Pawns only ever have one way to go.", "Forced. No choice at all. Some days are like that.", "Only one move! I would not know what to do with more!", "Only one move! Finally, a decision I could make!"],
    win: ["You won! I'm going to tell every pawn I know.", "You won! I am doing a little hop!", "Victory! Wow! Can I tell everyone? I am telling everyone!", "You won! I knew it! I mean, I hoped it! I mean, I knew it!", "You won!! I am so happy! I am going to do a little march!", "Victory! I told everyone you would win! Okay, I told myself!", "You won! I am doing my victory wiggle and you cannot stop me!"],
    loss: ["A loss. I've lost more games than I can count, and I still get up every morning and step forward.", "You lost. It is okay. Pawns lose all the time. Then we march again.", "Oh, we lost. That is alright. Let us look at the game and learn together.", "Lost this one. It is okay. Next game is ours. I can feel it.", "We lost. It is okay. We will look at it and get better!", "That one hurt. But pawns get up and march again. So do you!", "You lost, but you did not cry, and that is more than I can say for me."],
    draw: ["A draw. Nobody won, nobody lost. Sometimes that's exactly right.", "A draw! Not a win, not a loss. A hug! A little one.", "Level at the end. I will take it! Pawns are glad of anything!", "A draw! A fair result! I will take it! Pawns are happy with anything!", "A draw! Half a point is still a whole half!"],
  },
};

/* Fun facts the coach shares while you are still in the opening book (matched against the opening's name). */
const OPEN_FACTS = [
  [/Bongcloud/i, "Fun fact: Magnus Carlsen and Hikaru Nakamura both played the Bongcloud against each other in 2021, as a joke, in a real tournament."],
  [/Fried Liver/i, "Fun fact: the Fried Liver Attack is named after the Italian fegatello, because Black's king gets cooked in the middle of the board."],
  [/Stafford/i, "Fun fact: the Stafford Gambit was a forgotten trap until streamer Eric Rosen made it famous online."],
  [/Caro-Kann/i, "Fun fact: the Caro-Kann is named after Horatio Caro and Marcus Kann, who analysed it in the 1880s."],
  [/Najdorf/i, "Fun fact: the Najdorf is named after Miguel Najdorf, and it was the favourite weapon of both Fischer and Kasparov."],
  [/Dragon/i, "Fun fact: the Dragon got its name because Black's pawns look like the Draco constellation."],
  [/Sicilian/i, "Fun fact: the Sicilian is the most popular answer to e4 among top players. Italian writers described it back in the 1500s."],
  [/Berlin/i, "Fun fact: Kramnik used the Berlin Defence, the Berlin Wall, to take the world title from Kasparov in 2000."],
  [/Ruy Lopez|Spanish/i, "Fun fact: the Ruy Lopez is named after Ruy Lopez de Segura, a Spanish priest who wrote about it in 1561."],
  [/Evans Gambit/i, "Fun fact: the Evans Gambit was invented by Captain William Evans, a Welsh sea captain, in the 1820s."],
  [/Giuoco Piano|Italian Game/i, "Fun fact: Giuoco Piano means the quiet game in Italian. It's one of the oldest openings there is."],
  [/French/i, "Fun fact: the French Defence is named after a correspondence match in 1834, when Paris played it against London."],
  [/Scotch/i, "Fun fact: the Scotch Game is named after a correspondence match between Edinburgh and London in 1824."],
  [/Petrov|Russian Game/i, "Fun fact: the Petrov is named after Alexander Petrov, a Russian master from the 1800s."],
  [/Philidor/i, "Fun fact: Philidor was the best player of the 1700s, and also a famous opera composer."],
  [/King's Gambit/i, "Fun fact: the Immortal Game, Anderssen against Kieseritzky in 1851, started with the King's Gambit."],
  [/Vienna/i, "Fun fact: the Vienna Game is named after the players of Vienna who studied it in the 1850s."],
  [/Danish/i, "Fun fact: the Danish Gambit was popular with Danish players in the 1830s. White can give away two pawns in it."],
  [/Scandinavian/i, "Fun fact: one of the oldest recorded games of modern chess, from Valencia in 1475, starts with the Scandinavian."],
  [/Alekhine/i, "Fun fact: world champion Alexander Alekhine brought this defence to top-level chess in 1921."],
  [/Pirc/i, "Fun fact: the Pirc is named after Vasja Pirc, a Slovenian grandmaster."],
  [/Queen's Gambit Declined|Queen's Gambit Accepted|Queen's Gambit/i, "Fun fact: the Queen's Gambit is over five hundred years old. A Netflix show made the name famous again in 2020."],
  [/Slav/i, "Fun fact: the Slav was developed by many Slavic masters, which is how it got its name."],
  [/Catalan/i, "Fun fact: the Catalan was introduced at a tournament in Barcelona in 1929, in Catalonia."],
  [/Nimzo-Indian/i, "Fun fact: the Nimzo-Indian is named after Aron Nimzowitsch, one of the most original thinkers chess has ever had."],
  [/King's Indian/i, "Fun fact: the King's Indian was a favourite of both Bobby Fischer and Garry Kasparov."],
  [/Gr.nfeld/i, "Fun fact: the Grunfeld is named after Ernst Grunfeld, who played it in 1922."],
  [/Benko/i, "Fun fact: the Benko Gambit is named after Pal Benko, who gave up his place in a Candidates tournament so Fischer could play."],
  [/Benoni/i, "Fun fact: Benoni comes from an 1825 book. In Hebrew it means son of my sorrow."],
  [/Budapest/i, "Fun fact: the Budapest Gambit was first played at a tournament in Budapest in 1896."],
  [/Dutch/i, "Fun fact: the Dutch Defence was recommended by Elias Stein, a Dutch player, in 1789."],
  [/English/i, "Fun fact: the English Opening is named after Howard Staunton, who played it against Saint-Amant in 1843."],
  [/London/i, "Fun fact: the London System is named after the London tournament of 1922."],
  [/Trompowsky/i, "Fun fact: the Trompowsky is named after Octavio Trompowsky, a Brazilian champion."],
  [/Englund/i, "Fun fact: the Englund Gambit is named after Fritz Englund, a Swedish player. It sets a nasty queen trap."],
];
const openFact = (name) => { const f = OPEN_FACTS.find(([re]) => re.test(name || "")); return f ? f[1] : null; };

/* More lines: deep sacrifice lines on brilliant moves (by the piece offered), and extra lines for every grade. */
const MORE_COACH = {
  pip: {
    brilliant_q: ["You sacrificed your queen to save the game. Just like letting go of someone you never wanted to lose.", "You gave up your queen. The most powerful piece on the board, gone, so everything else could live. I think about that a lot.", "Queen sacrifice. Sometimes the strongest thing you have is the thing you have to let go."],
    brilliant_r: ["You gave up a rook to break through. Some walls only come down when you give something up.", "A rook sacrifice. Brave. Most people hold on to what they have, even when it's holding them back."],
    brilliant_minor: ["You let your piece go so the rest could move forward. That's love, in chess form.", "A sacrifice that works. You didn't lose a piece. You invested it."],
    underpromo: ["You could have been a queen, and you chose to be a knight. Sometimes the smaller role is the right one.", "Underpromotion. Not every dream has to be the biggest one to be the right one."],
    best: ["Best move. If I keep watching you, maybe I'll finally get there too.", "That's the move. Clean. Like a fresh square."],
    good: ["Good. You're steady. Steady gets you to the end of the board.", "Solid move. Not every step has to be a leap."],
    inaccuracy: ["A little off. That's fine. I've been a little off my whole life and I'm still here.", "Not the best, but not the end of the world. I'd know. I've seen the end of the board. From a distance."],
    mistake: ["A mistake. It stings. But nobody gets better without a few of these.", "That one cost you. Look at it, then let it go. Carrying it won't help the next move."],
    blunder: ["A blunder. It's okay to be disappointed. Just don't stay there.", "Ouch. You'll remember this one. That's how it teaches you."],
  },
  vera: {
    brilliant_q: ["You sacrificed your queen to win the game. Darling, I know exactly how that feels. It was worth it.", "A queen sacrifice. I've done it myself. You don't lose a queen, you spend one.", "You gave up the queen for the crown. Some things are bigger than any one piece. Even me."],
    brilliant_r: ["A rook for the attack. Ruthless. I adore it.", "You threw a rook at the problem and it worked. Elegant brutality."],
    brilliant_minor: ["A piece offered, and the trap is set. Delicious.", "You gave up a piece and gained the position. That's what we call a bargain."],
    underpromo: ["You turned down becoming a queen. I'm insulted. And impressed.", "An underpromotion. Humility, at exactly the right moment."],
    best: ["Best. Naturally.", "Correct. Keep the standard up."],
    good: ["Good enough to keep, not good enough to frame.", "A fine move. Not a brilliant one. Fine is fine."],
    mistake: ["A mistake. We do not dwell. We correct.", "That was beneath you. Next move, rise."],
    blunder: ["Dreadful. Absolutely dreadful. Now, chin up, we carry on.", "A blunder. I'll allow one per game. That was it."],
  },
  bea: {
    brilliant_q: ["You sacrificed your queen to save the game. Sometimes letting go is the bravest move there is.", "The queen is gone, and the game is won. Love sometimes looks like loss from close up.", "You gave up the thing you valued most, for something bigger. That is rare, on the board and off it."],
    brilliant_r: ["A rook given for a path forward. Some doors only open when you give something up.", "You let a rook go and the whole board opened. Release can be power."],
    brilliant_minor: ["A piece offered with purpose. Not every loss is a loss.", "You let something go, and it came back as the game. Remember that feeling."],
    underpromo: ["You chose the knight over the crown. The right path isn't always the grandest one.", "An underpromotion. Wisdom is knowing what you need, not what looks best."],
    best: ["Best. Calm and clear.", "The right move. Quiet confidence."],
    good: ["A good move. Good moves, one after another, become good games.", "Sound. Keep breathing, keep seeing."],
    mistake: ["A mistake. Be gentle with yourself. Then be curious.", "That cost you something. Ask why, not who."],
    blunder: ["A blunder. One move doesn't define a player. What comes next does.", "Painful. Sit with it for a moment, then move on."],
  },
};
Object.entries(MORE_COACH).forEach(([c, groups]) => { COACH_LINES[c] = COACH_LINES[c] || {}; Object.entries(groups).forEach(([k, L]) => { COACH_LINES[c][k] = [...(COACH_LINES[c][k] || []), ...L]; }); });

/* A third helping for the coaches: more for every grade, so a long review doesn't repeat. */
const MORE_COACH2 = {
  pip: {
    brilliant: ["Brilliant! I want to be a move like that when I grow up.", "That was beautiful. I'm a pawn and I'm crying.", "Brilliant. Most people never find a move like that. You just did.", "You saw what nobody else would. That's the whole game."],
    brilliant_q: ["You gave up your queen and won anyway. Sometimes losing the thing you love most is how you win.", "The queen walked away so the king could live. Some goodbyes are the bravest moves."],
    great: ["Great move. Everything was on the line and you held it together.", "That's the only move, and you found it. I'd have panicked.", "Great find. When it matters most, you were steady.", "The one good move in a bad spot. That's what champions do."],
    best: ["Best move. I'm taking notes.", "That's it. The engine and I both approve.", "Best move. You're making this look easy.", "Top move. Keep stacking these."],
    excellent: ["Excellent. Nearly perfect, and nearly perfect is pretty amazing.", "Excellent move. The difference from best is tiny.", "Very good. I'd be proud of that one."],
    good: ["Good. Not flashy, but it keeps you walking forward.", "A good move. Like a pawn step. Small, but it counts.", "Good choice. Steady wins more games than people think."],
    book: ["Book move. Thousands of players have walked this road before you.", "Still in the opening book. You're following the footsteps of legends.", "Known theory. Nice to know where you're going for a while."],
    inaccuracy: ["A small slip. Nobody's perfect. I'm literally a pawn.", "Inaccuracy. The better move was quieter. Look again.", "A little off. Next time, take one extra breath.", "Not quite the best. You'll spot it next time."],
    mistake: ["A mistake. It's alright. Look at what you missed and keep going.", "That cost you a bit. Every mistake is a lesson in disguise. A rude one.", "Mistake. Pawns can't go backwards, but you can learn backwards.", "That one stings. Let it teach you, then let it go."],
    miss: ["Missed chance! Your opponent gave you something and you didn't take it.", "You missed the punishment. Next time, check what they just left behind.", "A miss. The door was open for a moment. Look for open doors."],
    blunder: ["Oh no. A blunder. Deep breath. It's one move in a long life.", "Blunder. We've all done it. I once walked into a fork on my first day.", "That's a big one. Remember this feeling. It makes you careful.", "Blunder. It's not the end of you. It's the end of that idea."],
    great_game: ["What a game. I'm going to tell the whole back rank about you.", "That was brilliant chess. If I ever reach the end of the board, it'll be because of games like this."],
    ok_game: ["A decent game. Some gems, some slips. That's real chess.", "Not bad. You played like someone who's getting better. Because you are."],
    rough_game: ["A hard one. Every chess player has a pile of these. It's how they got good.", "Tough game. Tomorrow's board is clean. Come back to it."],
    start: ["Pip again! Let's see your game. I promise to be honest and kind."],
    win: ["You won! I'm doing a little hop!"],
    loss: ["You lost. That's okay. Pawns lose all the time, and we keep marching."],
  },
  vera: {
    brilliant: ["Brilliant. You have taste. I'll allow you into the palace.", "A move worthy of royalty. Don't let it go to your head. Actually, do.", "Brilliant. I've watched kings fall to less elegant moves.", "Magnificent. That's the kind of move they paint portraits of."],
    brilliant_q: ["You gave up your queen. Darling, I've done it too. Sometimes love means letting go of power.", "A queen sacrifice. Brave. Reckless. Correct. My favourite combination."],
    great: ["Great move. Under pressure, you stayed elegant.", "The only move. Found. Like a queen finds a gap in the defence.", "Great. One door, and you opened it gracefully.", "Excellent nerve. I admire nerve."],
    best: ["Best move. Of course.", "Correct. Keep it up.", "Best. You're starting to play like me.", "Top move. The court approves."],
    excellent: ["Excellent. A touch less than best, but very respectable.", "Very good. I'm almost satisfied.", "Excellent. Poised and precise."],
    good: ["Good. Sensible. Rather like a well-made glove.", "A good move. Not dazzling. Fine.", "Good. The kingdom is stable."],
    book: ["Book. The classics, darling.", "Theory. Even I studied it once. Briefly.", "A known move. Tradition has its charms."],
    inaccuracy: ["An inaccuracy. Sloppy. Fix your posture and try again.", "Not quite. I expected better. I always expect better.", "Inaccurate. A queen would never.", "Hmm. That wasn't the move. Pay attention."],
    mistake: ["A mistake. Disappointing, but recoverable.", "That cost you. Think before you move, not after.", "A mistake. Shall we pretend it didn't happen? No. Learn from it.", "Mistake. Even royalty trips on the stairs. Get up."],
    miss: ["You missed it. They practically handed you the crown.", "A miss. Opportunities do not wait for the indecisive.", "Missed. Next time, strike when they stumble."],
    blunder: ["A blunder. I'm speechless. And I am never speechless.", "Dreadful. Truly dreadful. Now, compose yourself.", "Blunder. That's the sort of thing that ends dynasties.", "Oh dear. That will be in the history books. Not kindly."],
    great_game: ["A superb game. I'd invite you to dinner.", "Royal chess. Well done, really well done."],
    ok_game: ["A respectable effort. Room to improve, as always.", "Decent. Not a triumph, not a tragedy."],
    rough_game: ["A rough game. Even queens have bad days. Mine was in 1874.", "Not your finest. Tomorrow, be finer."],
    start: ["Queen Vera, at your service. Reluctantly. Show me the game."],
    win: ["Victory. As it should be."],
    loss: ["A loss. Chin up, crown on, try again."],
  },
  bea: {
    brilliant: ["Brilliant. You saw the long diagonal of the whole position.", "A brilliant move. There's quiet genius in you.", "Beautiful. That move will stay with you.", "Brilliant. Sometimes the best ideas come from stillness."],
    brilliant_q: ["You gave up your queen for the win. Letting go of what you love can set everything else free.", "The queen is gone, and the game is saved. Some sacrifices are acts of faith."],
    great: ["A great move. Calm under pressure.", "The only path, and you found it with patience.", "Great. You saw clearly when it mattered.", "Great move. Stillness, then action."],
    best: ["Best. Clear and simple.", "The best move. Peaceful precision.", "Best. Well seen.", "Top choice. Quietly correct."],
    excellent: ["Excellent. Almost the best. Almost is a lovely place.", "Very good. A small improvement existed, nothing more.", "Excellent. Keep that calm."],
    good: ["Good. Sound and steady.", "A good move. Not every step must shine.", "Good. Solid ground."],
    book: ["Book. Walk the old roads first.", "A known move. There's wisdom in the well-trodden path.", "Theory. Many minds made this road for you."],
    inaccuracy: ["A small slip. Gently now.", "Not quite. Look along the longer lines.", "An inaccuracy. The better move was quieter.", "A little off course. Return to the diagonal."],
    mistake: ["A mistake. Be kind to yourself, and curious.", "That cost something. Ask what you didn't see.", "A mistake. Every master's path is full of them.", "Mistake. Let it be a teacher, not a weight."],
    miss: ["You missed a chance. Listen for the whispers of the position.", "A miss. When your opponent stumbles, look for what they left behind.", "Missed. Next time, check every capture."],
    blunder: ["A blunder. It hurts. Sit with it, then rise.", "Blunder. The darkest square is still part of the board.", "That one was painful. Pain is information.", "Blunder. Be gentle. Then be careful."],
    great_game: ["A lovely game. You saw far today.", "Wonderful chess. Peace and precision."],
    ok_game: ["A balanced game. Light and shadow.", "A fair game, with lessons to carry."],
    rough_game: ["A difficult game. Difficulty is a teacher.", "It didn't go well. Rest, and return with fresh eyes."],
    start: ["Bishop Bea. Let's look slowly, move by move."],
    win: ["A win. Well played. Enjoy it quietly."],
    loss: ["A loss. A step on a long road."],
  },
};
Object.entries(MORE_COACH2).forEach(([c, groups]) => { COACH_LINES[c] = COACH_LINES[c] || {}; Object.entries(groups).forEach(([k, L]) => { COACH_LINES[c][k] = [...(COACH_LINES[c][k] || []), ...L]; }); });
/* Opening stories: where each name comes from, what the opening is about, a main line that goes past the first few moves,
   fun facts, and a famous game. Lines and games are checked move by move with chess.js before every build is trusted
   (see the README); the classic games with a full score all end in checkmate, which a wrong move could not survive.
   Order matters: the first pattern that matches an opening's name wins, so specific variations come before families. */
const OPEN_STORY = [
  { re: /^English Opening/i, name: "English Opening", origin: "Named after Howard Staunton, the leading English player, who used 1.c4 in his famous match against Pierre Saint-Amant in 1843.", idea: "White controls d5 from the side and often plays a reversed Sicilian, with an extra move.", line: "c4 e5 Nc3 Nf6 Nf3 Nc6 g3 d5 cxd5 Nxd5 Bg2 Nb6 O-O Be7", facts: ["Staunton also gave his name to the standard chess pieces, the Staunton design, still used in every tournament today.", "Bobby Fischer, famous for 1.e4, opened 1.c4 in game 6 of the 1972 world championship, and it turned into a Queen's Gambit."] },
  { re: /Bongcloud/i, name: "Bongcloud", origin: "The name is an internet joke: an online meme of the 2010s for the worst-looking way to treat your king.", idea: "There is no idea. You walk the king forward on move two and give up castling. It is a joke opening, and that is the point.", line: "e4 e5 Ke2", facts: ["Magnus Carlsen and Hikaru Nakamura both opened with the Bongcloud against each other in 2021, in a real online event, and agreed a quick draw."] },
  { re: /Fried Liver/i, name: "Fried Liver Attack", origin: "Named after the Italian dish fegatello, because Black's king gets cooked in the middle of the board. It is one of the oldest traps on record: Giulio Cesare Polerio analysed it in the late 1500s.", idea: "White gives up a knight on f7 to drag Black's king into the open, then piles in with the queen and the rest of the army.", line: "e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5 Nxd5 Nxf7 Kxf7 Qf3+ Ke6 Nc3", facts: ["Black avoids it with 5...Na5 instead of 5...Nxd5, and then White has to prove the pawn sacrifice was worth it.", "At club level it wins games every day. At master level it almost never appears, because 5...Na5 is well known.", "After 5...Nxd5 White also has 6.d4, the Lolli Attack, which is less famous than the sacrifice and very strong."] },
  { re: /Italian Game: Two Knights|^Two Knights/i, name: "Two Knights Defence", origin: "Named for Black's two knights, both out by move three. It goes back to the 1500s.", idea: "Black ignores the threat to f7 and counterattacks in the centre. If White grabs with 4.Ng5, Black gives a pawn for fast development.", line: "e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5 Na5 Bb5+ c6 dxc6 bxc6 Be2 h6", facts: ["Siegbert Tarrasch, one of the great teachers, called 4.Ng5 a 'bungler's move' because it moves the same piece twice to attack one pawn. Masters still play it."] },
  { re: /Evans Gambit/i, name: "Evans Gambit", origin: "Invented by Captain William Evans, a Welsh sea captain, in the 1820s. It was the height of fashion for decades.", idea: "White gives the b-pawn to gain time: c3 and d4 follow with tempo, building a big centre while Black's bishop runs around.", line: "e4 e5 Nf3 Nc6 Bc4 Bc5 b4 Bxb4 c3 Ba5 d4 exd4 O-O", facts: ["Garry Kasparov revived it to beat Viswanathan Anand in a short, sharp game at Riga in 1995.", "The Evergreen Game, Anderssen against Dufresne in 1852, came out of an Evans Gambit.", "Paul Morphy and Adolf Anderssen, the two great attackers of the 1850s, both played the Evans Gambit."], game: "evergreen" },
  { re: /Giuoco Piano|Italian Game/i, name: "Italian Game", origin: "Giuoco Piano means 'the quiet game' in Italian. Gioachino Greco published games with it around 1620, which makes it one of the oldest openings still played at the top.", idea: "Develop fast, aim the bishop at f7, castle. In the modern 'very quiet' version, White plays c3 and d3 and slowly builds pressure.", line: "e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O Re1 a5", facts: ["For years top players called it too harmless. In the 2010s it came back as a slow, deep opening, and now it is everywhere at elite level.", "The slow modern version is nicknamed Giuoco Pianissimo: 'the very quiet game'.", "Gioachino Greco was one of the first players to write down whole games, so his traps are still studied four centuries later."] },
  { re: /Ruy Lopez: Berlin/i, name: "Berlin Defence", origin: "Analysed by players in Berlin in the 1800s. It got its nickname, the Berlin Wall, in 2000.", idea: "Black heads for an early queen trade. Black's king loses castling, but the position is so solid that White struggles to win.", line: "e4 e5 Nf3 Nc6 Bb5 Nf6 O-O Nxe4 d4 Nd6 Bxc6 dxc6 dxe5 Nf5 Qxd8+ Kxd8", facts: ["Vladimir Kramnik used the Berlin to take the world title from Kasparov in London 2000. Kasparov did not win a single game in that match.", "After the queens come off, the position is called the Berlin endgame. It looks dull and is fiendishly deep."] },
  { re: /Ruy Lopez.*Marshall|Marshall Attack/i, name: "Marshall Attack", origin: "Named after Frank Marshall, the American champion, who unveiled it against José Raúl Capablanca in New York in 1918.", idea: "Black gives up a pawn on move eight for a direct attack on White's king, with the pieces flooding the kingside.", line: "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 O-O c3 d5 exd5 Nxd5 Nxe5 Nxe5 Rxe5 c6", facts: ["The legend is that Marshall kept it secret for years to spring on Capablanca. Capablanca defended calmly and won anyway.", "Today it is so well analysed that many top players with White avoid it, with 8.a4 or 8.h3.", "Frank Marshall was United States champion from 1909 until 1936."] },
  { re: /^Ruy Lopez|^Spanish Game/i, name: "Ruy Lopez", origin: "Named after Ruy López de Segura, a Spanish priest who wrote about it in his book of 1561. Many call it the Spanish Game.", idea: "The bishop pins nothing yet, but it pressures the knight that defends e5. White plays a long game: slow pressure, a strong centre, and a later attack.", line: "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3", facts: ["3...a6 is called the Morphy Defence, after Paul Morphy, the American genius of the 1850s.", "The Ruy Lopez has been a main weapon of nearly every world champion. Players call it the 'torture opening' because the pressure can last for 60 moves.", "The Exchange variation, taking on c6 on move four, was revived by Bobby Fischer in the 1960s."] },
  { re: /^Scotch Game/i, name: "Scotch Game", origin: "Named after a correspondence match between Edinburgh and London in 1824, where the Edinburgh side played it.", idea: "White opens the centre at once with d4 and gets free piece play, without the slow build-up of the Ruy Lopez.", line: "e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6 Nxc6 bxc6 e5 Qe7 Qe2 Nd5 c4", facts: ["Kasparov brought it back to the top by playing it against Anatoly Karpov in their 1990 world championship match.", "Playing 4.Bc4 instead of recapturing on d4 gives the Scotch Gambit, a sharper cousin."] },
  { re: /Petrov|Russian Game/i, name: "Petrov Defence", origin: "Named after Alexander Petrov, the leading Russian master of the early 1800s. It is also called the Russian Game.", idea: "Black copies White and counterattacks e4 instead of defending e5. The result is symmetrical and very solid.", line: "e4 e5 Nf3 Nf6 Nxe5 d6 Nf3 Nxe4 d4 d5 Bd3 Nc6 O-O Be7", facts: ["The classic trap: 3...Nxe4? 4.Qe2 Nf6?? 5.Nc6+, a discovered check that wins Black's queen. That is why Black plays 3...d6 first.", "It has a reputation for being drawish, which is exactly why world title challengers have used it as Black.", "Karpov, Kramnik and Anand all trusted the Petrov when they wanted a solid answer to 1.e4."] },
  { re: /^Philidor Defen[cs]e/i, name: "Philidor Defence", origin: "Named after François-André Danican Philidor, the best player of the 1700s, who recommended 2...d6 in his book of 1749. He was also a famous opera composer.", idea: "Black defends e5 with a pawn and keeps a compact, slightly cramped position.", line: "e4 e5 Nf3 d6 d4 Nf6 Nc3 Nbd7 Bc4 Be7 O-O O-O", facts: ["Philidor wrote that 'pawns are the soul of chess', one of the most quoted lines in the game.", "Two of the most famous short games ever, Légal's mate and Morphy's Opera Game, came out of the Philidor.", "Philidor could play several games blindfold at the same time, which people of the 1700s treated as a marvel."], game: "opera" },
  { re: /King's Gambit/i, name: "King's Gambit", origin: "Played since at least the 1500s, and the favourite of the Romantic era of the 1800s, when attacking was everything.", idea: "White offers the f-pawn to rip open the f-file and build a big centre. Black usually grabs the pawn and fights back.", line: "e4 e5 f4 exf4 Nf3 g5 h4 g4 Ne5 Nf6 Bc4 d5 exd5 Bd6", facts: ["Boris Spassky beat a young Bobby Fischer with the King's Gambit in 1960. Fischer went home and wrote an article called 'A Bust to the King's Gambit'.", "The Immortal Game, Anderssen against Kieseritzky in 1851, started with the King's Gambit.", "Fischer's answer in his famous article was 3...d6, now called the Fischer Defence."], game: "immortal" },
  { re: /^Vienna Game/i, name: "Vienna Game", origin: "Named after the players of Vienna who studied it in the mid-1800s.", idea: "White develops the queen's knight first and often follows with f4, a King's Gambit with an extra piece out.", line: "e4 e5 Nc3 Nf6 f4 d5 fxe5 Nxe4 Nf3 Be7 d4 O-O", facts: ["One branch, the Steinitz Gambit, has White's king walk out on move five on purpose. Wilhelm Steinitz, the first world champion, loved it.", "The Vienna is often a King's Gambit that waits until the queen's knight is already out."] },
  { re: /Danish/i, name: "Danish Gambit", origin: "Named after Danish players who popularised it in the 1830s.", idea: "White gives up two pawns for two bishops raking across the board at Black's king.", line: "e4 e5 d4 exd4 c3 dxc3 Bc4 cxb2 Bxb2 d5 Bxd5 Nf6", facts: ["Black's cleanest answer is to give one pawn back with ...d5, which kills most of White's attack."] },
  { re: /Stafford/i, name: "Stafford Gambit", origin: "Named after Stafford, an English player of the 1800s. It was a forgotten curiosity until streamer Eric Rosen made it famous online.", idea: "Black gives a pawn and sets one trap after another, hoping White grabs the wrong thing.", line: "e4 e5 Nf3 Nf6 Nxe5 Nc6 Nxc6 dxc6 d3 Bc5", facts: ["With accurate play White is simply better. Online, against someone who has never seen it, it wins a lot."] },
  { re: /^Sicilian.*Najdorf/i, name: "Najdorf Sicilian", origin: "Named after Miguel Najdorf, a Polish-born grandmaster who was playing for Poland at the 1939 Olympiad in Buenos Aires when World War II broke out. He stayed in Argentina for the rest of his life.", idea: "The little move 5...a6 keeps White's pieces off b5 and prepares ...e5 or ...b5. Black plays for a win with sharp, unbalanced positions.", line: "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5 Nb3 Be6 f3 Be7 Qd2 O-O O-O-O", facts: ["It was the favourite weapon of both Bobby Fischer and Garry Kasparov.", "The Najdorf may be the most deeply analysed opening in chess. Some lines are memorised past move 30.", "Miguel Najdorf set a blindfold record in Sao Paulo in 1947, playing 45 games at once."] },
  { re: /^Sicilian.*Dragon/i, name: "Dragon Sicilian", origin: "Named by Fyodor Dus-Chotimirsky, a Russian master and amateur astronomer, around 1900: Black's pawns on d6, e7, f7, g6 and h7 reminded him of the constellation Draco.", idea: "Black fianchettoes the bishop on g7, where it breathes fire down the long diagonal. White castles queenside and races a pawn storm at Black's king.", line: "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6 Be3 Bg7 f3 O-O Qd2 Nc6 Bc4 Bd7 O-O-O", facts: ["The white set-up with f3, Qd2 and queenside castling is the Yugoslav Attack. White's plan is summed up by an old joke: open the h-file, sacrifice, sacrifice, mate.", "Both sides attack opposite kings, so one tempo often decides the game."] },
  { re: /^Sicilian.*(Sveshnikov|Pelikan)/i, name: "Sveshnikov Sicilian", origin: "Named after Evgeny Sveshnikov, the Russian grandmaster who turned it into a serious system in the 1970s. It is also called the Lasker-Pelikan.", idea: "Black plays ...e5 and accepts a hole on d5, in exchange for activity and the bishop pair.", line: "e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 Nf6 Nc3 e5 Ndb5 d6 Bg5 a6 Na3 b5", facts: ["Magnus Carlsen played the Sveshnikov again and again against Fabiano Caruana in their 2018 world championship match."] },
  { re: /^Sicilian/i, name: "Sicilian Defence", origin: "Italian writers described it in the late 1500s, and it is named after the island of Sicily. It only became the main answer to 1.e4 in the 20th century.", idea: "Black answers e4 with a wing pawn. The position is unbalanced from move one: White usually gets attacking chances, and Black gets a central pawn majority and counterplay.", line: "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3", facts: ["It is the most popular answer to 1.e4 among masters, and the best scoring for Black.", "Once White trades the d-pawn for Black's c-pawn, Black has two central pawns against one. That long-term edge is the reason the Sicilian works."] },
  { re: /^French.*Winawer/i, name: "French Winawer", origin: "Named after Szymon Winawer, a Polish master of the 1800s.", idea: "Black pins the knight, gives up the bishop for it and wrecks White's pawns. White gets the bishop pair and attacks the kingside.", line: "e4 e6 d4 d5 Nc3 Bb4 e5 c5 a3 Bxc3+ bxc3 Ne7 Qg4", facts: ["Mikhail Botvinnik, world champion for most of 1948 to 1963, was one of its great champions."] },
  { re: /^French Defen[cs]e/i, name: "French Defence", origin: "Named after a correspondence match in 1834, when the Paris side played it against London and won.", idea: "Black builds a solid wall with e6 and d5. The light-squared bishop is often stuck behind it, and the whole game turns on breaking White's centre with ...c5 and ...f6.", line: "e4 e6 d4 d5 Nc3 Nf6 Bg5 Be7 e5 Nfd7 Bxe7 Qxe7 f4 O-O", facts: ["Black's bishop on c8 is known as the 'French bishop', and freeing it is half the battle.", "Aron Nimzowitsch championed the Advance variation, where White pushes e5 at once.", "Viktor Korchnoi, a lifelong French player, fought two world championship matches against Anatoly Karpov."] },
  { re: /^Caro-Kann/i, name: "Caro-Kann Defence", origin: "Named after Horatio Caro, an English player, and Marcus Kann, an Austrian, who analysed it in the 1880s.", idea: "Like the French, but Black's light-squared bishop gets out before ...e6. Solid, with few weaknesses: Black plans to defend well and win the endgame.", line: "e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6 Nf3 Nd7 h5 Bh7 Bd3 Bxd3 Qxd3", facts: ["Kasparov chose the Caro-Kann in the deciding sixth game against the computer Deep Blue in 1997, and lost in 19 moves. It was the first match a world champion lost to a computer.", "Mikhail Botvinnik relied on it in his world title matches in the 1950s and 1960s.", "Anatoly Karpov used the Caro-Kann for years when he wanted a solid game with few risks."] },
  { re: /^Scandinavian|^Cent(er|re) Counter/i, name: "Scandinavian Defence", origin: "Named after Scandinavian players who analysed it in the 1800s. It is one of the oldest openings of all: a game from Valencia in 1475, among the first recorded games of modern chess, starts with it.", idea: "Black challenges e4 at once. The queen comes out early and has to dodge attacks, but Black gets a simple, healthy position.", line: "e4 d5 exd5 Qxd5 Nc3 Qa5 d4 Nf6 Nf3 c6 Bc4 Bf5", facts: ["It is also called the Centre Counter Defence.", "A modern idea is to send the queen to d6 on move three instead of a5."] },
  { re: /Alekhine Defen[cs]e/i, name: "Alekhine's Defence", origin: "World champion Alexander Alekhine brought it to top-level chess in 1921.", idea: "Black invites White's pawns forward, chasing the knight, and then attacks the overextended centre. Provocation as a strategy.", line: "e4 Nf6 e5 Nd5 d4 d6 Nf3 Bg4 Be2 e6 O-O Be7", facts: ["Bobby Fischer played it in game 13 of his 1972 match against Boris Spassky, and won.", "Alekhine is the only world champion who died while still holding the title, in 1946."] },
  { re: /^Pirc/i, name: "Pirc Defence", origin: "Named after Vasja Pirc, the Slovenian grandmaster who analysed it in the mid-1900s.", idea: "Black lets White build a big centre, then attacks it from the side with a fianchettoed bishop and pawn breaks.", line: "e4 d6 d4 Nf6 Nc3 g6 f4 Bg7 Nf3 O-O Bd3", facts: ["Kasparov's most famous win, against Veselin Topalov at Wijk aan Zee in 1999, came out of a Pirc. It is often called Kasparov's Immortal.", "The Pirc is a close relative of the Modern Defence, where Black plays g6 first and delays the knight."] },
  { re: /Queen's Gambit Declined/i, name: "Queen's Gambit Declined", origin: "Declining the gambit with ...e6 has been the classical answer for more than a century.", idea: "Black holds the d5 point with ...e6 and develops calmly, then frees the game with ...c5 or ...e5.", line: "d4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 h6 Bh4 b6", facts: ["In the 1927 world championship match between Capablanca and Alekhine, nearly every game was a Queen's Gambit Declined.", "Game 6 of Fischer against Spassky in 1972 was a Queen's Gambit Declined. It was so beautiful that Spassky stood and applauded.", "In the Exchange variation White often runs the minority attack, using two queenside pawns against three."] },
  { re: /Queen's Gambit Accepted/i, name: "Queen's Gambit Accepted", origin: "Taking the pawn is as old as the gambit itself, more than 500 years.", idea: "Black takes on c4 but doesn't try to keep the pawn. Black uses the time to strike back at the centre with ...c5.", line: "d4 d5 c4 dxc4 Nf3 Nf6 e3 e6 Bxc4 c5 O-O a6", facts: ["It isn't a real gambit: White can almost always win the pawn back. That's why Black doesn't hang on to it."] },
  { re: /Semi-Slav|Meran/i, name: "Semi-Slav", origin: "A blend of the Slav (...c6) and the Queen's Gambit Declined (...e6). The Meran variation is named after the Merano tournament of 1924.", idea: "Black builds a solid triangle of pawns and keeps the option of taking on c4 and expanding with ...b5.", line: "d4 d5 c4 c6 Nf3 Nf6 Nc3 e6 e3 Nbd7 Bd3 dxc4 Bxc4 b5 Bd3", facts: ["The Botvinnik variation of the Semi-Slav is one of the sharpest lines in all of chess, with both sides sacrificing material on move ten.", "Viswanathan Anand won two games with the Meran as Black against Vladimir Kramnik in their 2008 world championship match."] },
  { re: /Slav Defen[cs]e/i, name: "Slav Defence", origin: "Named after the many Slavic masters who developed it in the early 1900s.", idea: "Black supports d5 with the c-pawn instead of the e-pawn, so the light-squared bishop can still get out.", line: "d4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4 a4 Bf5 e3 e6 Bxc4 Bb4 O-O", facts: ["It was a main battleground in the Alekhine against Euwe world championship matches of the 1930s."] },
  { re: /Queen's Gambit/i, name: "Queen's Gambit", origin: "It is over 500 years old: it appears in the Göttingen manuscript from around 1490. A Netflix show made the name famous again in 2020.", idea: "White offers the c-pawn to pull Black's d-pawn away from the centre.", line: "d4 d5 c4 e6 Nc3 Nf6 Bg5 Be7", facts: ["It isn't a true gambit: if Black takes, White can nearly always win the pawn back.", "The Netflix series The Queen's Gambit was based on a 1983 novel by Walter Tevis."] },
  { re: /^Nimzo-Indian/i, name: "Nimzo-Indian Defence", origin: "Named after Aron Nimzowitsch, author of the classic book My System (1925), who made it famous.", idea: "Black pins the knight to stop e4, and will often give up the bishop to double White's pawns. Control of the light squares is everything.", line: "d4 Nf6 c4 e6 Nc3 Bb4 e3 O-O Bd3 d5 Nf3 c5 O-O", facts: ["It is one of the most respected defences of all. Almost every world champion has played it with Black.", "'Indian' openings are the ones where a bishop goes to the wing early or the centre is fought from a distance.", "Nimzowitsch's book My System popularised ideas such as blockade and prophylaxis that players still use."] },
  { re: /^Queen's Indian/i, name: "Queen's Indian Defence", origin: "Named in the 1920s, when the hypermodern players gave the Indian openings their names.", idea: "Black fianchettoes the queen's bishop to b7 to control e4 from a distance.", line: "d4 Nf6 c4 e6 Nf3 b6 g3 Ba6 b3 Bb4+ Bd2 Be7", facts: ["It is famous for being solid. The modern ...Ba6 idea attacks c4 and makes White commit."] },
  { re: /King's Indian Defen[cs]e/i, name: "King's Indian Defence", origin: "Named in the 1920s. It became a top-level weapon in the late 1940s and 1950s, when Soviet players such as David Bronstein and Isaac Boleslavsky showed how dynamic it is.", idea: "Black lets White take the whole centre, then hits back with ...e5 or ...c5 and often a pawn storm at White's king.", line: "d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5 O-O Nc6 d5 Ne7", facts: ["Bobby Fischer and Garry Kasparov both used it as a main weapon with Black.", "In the main line both sides attack on opposite wings, a race where counting moves matters more than material.", "The Mar del Plata variation is named after a tournament played in Argentina in 1953."] },
  { re: /^Gr[üu]nfeld/i, name: "Grünfeld Defence", origin: "Named after Ernst Grünfeld, an Austrian grandmaster, who introduced it in 1922.", idea: "Black lets White build a huge pawn centre, then attacks it with pieces and the bishop on g7.", line: "d4 Nf6 c4 g6 Nc3 d5 cxd5 Nxd5 e4 Nxc3 bxc3 Bg7 Bc4 c5 Ne2 Nc6", facts: ["Thirteen-year-old Bobby Fischer beat Donald Byrne with it in New York in 1956, in a game known as the Game of the Century.", "Garry Kasparov relied on the Grünfeld in his world championship matches against Karpov."], game: "century" },
  { re: /Benko|Volga/i, name: "Benko Gambit", origin: "Named after Pal Benko, the Hungarian-American grandmaster who popularised it. In Russia it is called the Volga Gambit.", idea: "Black gives a pawn for lasting pressure along the a- and b-files.", line: "d4 Nf6 c4 c5 d5 b5 cxb5 a6 bxa6 Bxa6 Nc3 d6 e4 Bxf1 Kxf1 g6", facts: ["Benko gave up his own place in the 1970 Interzonal so Bobby Fischer could play in it. Fischer went on to become world champion."] },
  { re: /Benoni Defen[cs]e/i, name: "Benoni Defence", origin: "From a book of 1825 by Aaron Reinganum called Ben-Oni, Hebrew for 'son of sorrow'.", idea: "Black accepts a space disadvantage for an unbalanced pawn structure, a bishop on g7 and queenside counterplay.", line: "d4 Nf6 c4 c5 d5 e6 Nc3 exd5 cxd5 d6 e4 g6 Nf3 Bg7 Be2 O-O", facts: ["Fischer scored his first ever win against Spassky with a Modern Benoni, in game 3 of their 1972 match.", "Mikhail Tal, the magician from Riga, loved its tactics."] },
  { re: /^Dutch Defen[cs]e/i, name: "Dutch Defence", origin: "Named after Elias Stein, a Dutch player who recommended it in a book in 1789.", idea: "Black plays ...f5 to grab e4 and prepare a kingside attack, at the cost of loosening the king.", line: "d4 f5 g3 Nf6 Bg2 e6 Nf3 Be7 O-O O-O c4 d6 Nc3", facts: ["Edward Lasker beat George Thomas in London in 1912 with a queen sacrifice and a king hunt that dragged Black's king all the way to g1. It started from a Dutch.", "The Stonewall, with Black's pawns on d5, e6 and f5, is one of the Dutch's best known set-ups."], game: "lasker" },
  { re: /Catalan Opening/i, name: "Catalan Opening", origin: "Named after Catalonia: the organisers of the Barcelona tournament of 1929 asked for a new opening, and Savielly Tartakower obliged.", idea: "A Queen's Gambit with the bishop fianchettoed on g2, where it presses on Black's queenside for the whole game.", line: "d4 Nf6 c4 e6 g3 d5 Bg2 Be7 Nf3 O-O O-O dxc4 Qc2 a6 Qxc4 b5 Qc2 Bb7", facts: ["Viswanathan Anand used it to win key games against Veselin Topalov in their 2010 world championship match.", "Vladimir Kramnik played the Catalan in his 2006 world championship match against Veselin Topalov."] },
  { re: /London System/i, name: "London System", origin: "Named after the London tournament of 1922, where several players used the Bf4 set-up.", idea: "A system more than an opening: d4, Bf4, e3, c3 and Nf3, almost whatever Black does. Easy to learn, hard to crack.", line: "d4 d5 Bf4 Nf6 e3 e6 Nf3 c5 c3 Nc6 Nbd2 Bd6 Bg3 O-O Bd3", facts: ["For years it was seen as a beginner's opening. Then Magnus Carlsen played it at the top level in the 2010s and everyone copied him.", "Part of the London's popularity is that it needs very little memorising."] },
  { re: /Trompowsky/i, name: "Trompowsky Attack", origin: "Named after Octávio Trompowsky, the Brazilian champion of the 1930s and 1940s.", idea: "White pins or attacks the knight on move two, threatening to wreck Black's pawns before any theory starts.", line: "d4 Nf6 Bg5 Ne4 Bf4 c5 f3 Qa5+ c3 Nf6", facts: ["It is a favourite surprise weapon: Black's usual Indian set-ups don't work in the same way."] },
  { re: /Budapest/i, name: "Budapest Gambit", origin: "Named after the city of Budapest, where Hungarian masters developed it at the start of the 1900s.", idea: "Black gives the e-pawn and hunts it back with the knight from g4, getting quick, active piece play.", line: "d4 Nf6 c4 e5 dxe5 Ng4 Bf4 Nc6 Nf3 Bb4+ Nbd2 Qe7 e3 Ngxe5", facts: ["It is rare at the top, but a dangerous surprise at club level, where White often grabs the wrong pawn.", "Milan Vidmar beat Akiba Rubinstein with the Budapest in Berlin in 1918, one of its first famous wins."] },
  { re: /^R[ée]ti Opening/i, name: "Réti Opening", origin: "Named after Richard Réti, a leader of the hypermodern school of the 1920s.", idea: "Control the centre from a distance: Nf3, c4 and a fianchettoed bishop, and only later strike with pawns.", line: "Nf3 d5 c4 e6 g3 Nf6 Bg2 Be7 O-O O-O b3", facts: ["Réti used it to beat José Raúl Capablanca in New York in 1924. It was Capablanca's first loss in eight years.", "The Réti and the English often turn into each other, depending on the move order."] },
  { re: /^Bird Opening|Bird's Opening/i, name: "Bird's Opening", origin: "Named after Henry Bird, an English master who played 1.f4 for decades in the 1800s.", idea: "A Dutch Defence with colours reversed: White grabs e5 and aims at the kingside.", line: "f4 d5 Nf3 Nf6 e3 g6 b3 Bg7 Bb2 O-O Be2", facts: ["The trap to know: after 1...e5 2.fxe5 d6 3.exd6 Bxd6, careless play by White can allow a fast mate with ...Qh4+.", "Black's sharpest reply is 1...e5, called From's Gambit."] },
  { re: /Hippopotamus/i, name: "Hippopotamus", origin: "Named for how it looks: Black sits in a heavy, low shell on the first three ranks, like a hippo in a river.", idea: "Black ignores the centre at first, sets up all pieces behind the pawns, and waits for White to overreach.", line: "e4 g6 d4 Bg7 Nc3 d6 Be3 a6 Qd2 b5", facts: ["It is rare at the top but loved online, because it can be played against almost anything.", "Boris Spassky used a Hippopotamus set-up against Tigran Petrosian in their 1966 world championship match."] },
];

/* Classic games, each one checked to replay legally to its final position (all end in checkmate). */
const OPEN_GAMES = {
  opera: { title: "The Opera Game", who: "Paul Morphy vs Duke Karl of Brunswick and Count Isouard", when: "Paris, 1858", note: "Morphy played it in a box at the Paris opera house during a performance, against two noblemen consulting together. Every move develops with a threat, and it ends with a queen sacrifice and mate on d8.", names: ["Morphy", "Duke & Count"], pgn: "1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8#" },
  legal: { title: "Légal's mate", who: "Kermur de Légal vs Saint Brie", when: "Paris, around 1750", note: "Légal 'blunders' his queen, then mates with three minor pieces. The trap still catches club players today.", names: ["Légal", "Saint Brie"], pgn: "1. e4 e5 2. Nf3 d6 3. Bc4 Bg4 4. Nc3 g6 5. Nxe5 Bxd1 6. Bxf7+ Ke7 7. Nd5#" },
  immortal: { title: "The Immortal Game", who: "Adolf Anderssen vs Lionel Kieseritzky", when: "London, 1851", note: "Anderssen gave up both rooks, a bishop and then his queen, and mated with three minor pieces. It was a casual game played during the first international tournament.", names: ["Anderssen", "Kieseritzky"], pgn: "1. e4 e5 2. f4 exf4 3. Bc4 Qh4+ 4. Kf1 b5 5. Bxb5 Nf6 6. Nf3 Qh6 7. d3 Nh5 8. Nh4 Qg5 9. Nf5 c6 10. g4 Nf6 11. Rg1 cxb5 12. h4 Qg6 13. h5 Qg5 14. Qf3 Ng8 15. Bxf4 Qf6 16. Nc3 Bc5 17. Nd5 Qxb2 18. Bd6 Bxg1 19. e5 Qxa1+ 20. Ke2 Na6 21. Nxg7+ Kd8 22. Qf6+ Nxf6 23. Be7#" },
  evergreen: { title: "The Evergreen Game", who: "Adolf Anderssen vs Jean Dufresne", when: "Berlin, 1852", note: "Wilhelm Steinitz called it 'the evergreen in Anderssen's laurel wreath'. A rook sacrifice, a queen sacrifice and a bishop mate.", names: ["Anderssen", "Dufresne"], pgn: "1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. b4 Bxb4 5. c3 Ba5 6. d4 exd4 7. O-O d3 8. Qb3 Qf6 9. e5 Qg6 10. Re1 Nge7 11. Ba3 b5 12. Qxb5 Rb8 13. Qa4 Bb6 14. Nbd2 Bb7 15. Ne4 Qf5 16. Bxd3 Qh5 17. Nf6+ gxf6 18. exf6 Rg8 19. Rad1 Qxf3 20. Rxe7+ Nxe7 21. Qxd7+ Kxd7 22. Bf5+ Ke8 23. Bd7+ Kf8 24. Bxe7#" },
  century: { title: "The Game of the Century", who: "Donald Byrne vs Bobby Fischer", when: "New York, 1956", note: "Fischer was 13. On move 17 he gave up his queen for a whirlwind of pieces, and the game ended with Black's rook, bishops and knight mating White's king.", names: ["Byrne", "Fischer"], pgn: "1. Nf3 Nf6 2. c4 g6 3. Nc3 Bg7 4. d4 O-O 5. Bf4 d5 6. Qb3 dxc4 7. Qxc4 c6 8. e4 Nbd7 9. Rd1 Nb6 10. Qc5 Bg4 11. Bg5 Na4 12. Qa3 Nxc3 13. bxc3 Nxe4 14. Bxe7 Qb6 15. Bc4 Nxc3 16. Bc5 Rfe8+ 17. Kf1 Be6 18. Bxb6 Bxc4+ 19. Kg1 Ne2+ 20. Kf1 Nxd4+ 21. Kg1 Ne2+ 22. Kf1 Nc3+ 23. Kg1 axb6 24. Qb4 Ra4 25. Qxb6 Nxd1 26. h3 Rxa2 27. Kh2 Nxf2 28. Re1 Rxe1 29. Qd8+ Bf8 30. Nxe1 Bd5 31. Nf3 Ne4 32. Qb8 b5 33. h4 h5 34. Ne5 Kg7 35. Kg1 Bc5+ 36. Kf1 Ng3+ 37. Ke1 Bb4+ 38. Kd1 Bb3+ 39. Kc1 Ne2+ 40. Kb1 Nc3+ 41. Kc1 Rc2#" },
  lasker: { title: "The king hunt", who: "Edward Lasker vs George Alan Thomas", when: "London, 1912", note: "Lasker sacrificed his queen on h7, then chased Black's king with checks all the way from g8 to g1, and mated with a quiet king move.", names: ["Ed. Lasker", "Thomas"], pgn: "1. d4 e6 2. Nf3 f5 3. Nc3 Nf6 4. Bg5 Be7 5. Bxf6 Bxf6 6. e4 fxe4 7. Nxe4 b6 8. Ne5 O-O 9. Bd3 Bb7 10. Qh5 Qe7 11. Qxh7+ Kxh7 12. Nxf6+ Kh6 13. Neg4+ Kg5 14. h4+ Kf4 15. g3+ Kf3 16. Be2+ Kg2 17. Rh2+ Kg1 18. Kd2#" },
  reti: { title: "Réti's miniature", who: "Richard Réti vs Savielly Tartakower", when: "Vienna, 1910", note: "A queen sacrifice on d8 drags the king out, and two bishop moves finish it in eleven moves.", names: ["Réti", "Tartakower"], pgn: "1. e4 c6 2. d4 d5 3. Nc3 dxe4 4. Nxe4 Nf6 5. Qd3 e5 6. dxe5 Qa5+ 7. Bd2 Qxe5 8. O-O-O Nxe4 9. Qd8+ Kxd8 10. Bg5+ Kc7 11. Bd8#" },
};
OPEN_STORY.find((s) => s.name === "Caro-Kann Defence").game = "reti";
/* general chess facts, told on book moves once an opening story has run out */
const CHESS_FACTS = ["Chess grew out of an Indian game called chaturanga, played around the sixth century.", "The word checkmate comes from the Persian shah mat, often explained as the king is helpless.", "The queen only became the strongest piece in the late 1400s, and players called the new rules mad queen chess.", "Wilhelm Steinitz became the first official world champion by winning a match in 1886.", "Emanuel Lasker held the world title for 27 years, from 1894 to 1921, the longest reign of all.", "Bobby Fischer became the first American born world champion, in 1972.", "Garry Kasparov became world champion at 22, in 1985.", "In 1997 Deep Blue beat Kasparov, the first time a reigning champion lost a match to a computer.", "Magnus Carlsen reached a rating of 2882 in 2014, the highest official peak ever.", "Gukesh became the youngest undisputed world champion in December 2024, at eighteen.", "Judit Polgar broke into the overall top ten, something no other woman has done.", "The longest tournament game on record ran 269 moves, in Belgrade in 1989, and ended in a draw.", "There are far more possible chess games than atoms in the observable universe."];
const openStory = (name) => (name ? OPEN_STORY.find((s) => s.re.test(name)) || null : null);
/* Install ballknowledge as an app, from any sport page (each build includes this file).
   Chrome, Edge and Android offer a real install prompt: we keep it and show a small "Get the app" chip from your second day of
   playing (never on the first visit, never once installed, and "Not now" hides it for two weeks). iPhone and iPad have no
   prompt, so the chip opens two steps: Share, then Add to Home Screen. Installed, the site opens full screen with its own icon,
   and the pages you've visited work offline (the service worker keeps them). */
const Install = {
  dp: null,
  standalone() { return matchMedia("(display-mode: standalone)").matches || navigator.standalone === true; },
  ios() { return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1); },
  days() { try { const k = "bk_visit_days", d = JSON.parse(localStorage.getItem(k) || "[]"), t = new Date().toISOString().slice(0, 10); if (!d.includes(t)) { d.push(t); localStorage.setItem(k, JSON.stringify(d.slice(-30))); } return d.length; } catch (e) { return 1; } },
  snoozed() { try { return Date.now() < +(localStorage.getItem("bk_install_snooze") || 0); } catch (e) { return false; } },
  busy() { return [...document.body.children].some((e) => { if (e.id === "bkInst" || e.offsetHeight < innerHeight * 0.6 || e.offsetWidth < innerWidth * 0.8) return false; const c = getComputedStyle(e); return c.position === "fixed" && c.display !== "none" && c.visibility !== "hidden" && c.pointerEvents !== "none" && +c.opacity > 0.1; }); },
  show() {
    if (this.standalone() || this.snoozed() || document.getElementById("bkInst") || location.protocol !== "https:" && !/localhost|127\.0\.0\.1/.test(location.hostname)) return;
    if (!this.dp && !this.ios()) return;
    if (this.busy()) { clearTimeout(this.again); this.again = setTimeout(() => this.show(), 15000); return; }   // never on top of a dialog or the first-visit look picker
    const c = document.createElement("div"); c.id = "bkInst";
    c.innerHTML = `<img src="${location.pathname.split("/").length > 2 ? "../" : ""}icon-192.png" alt=""><div><b>Get the app</b><small>Full screen, its own icon, works offline.</small></div><button type="button" class="bkiGo">Install</button><button type="button" class="bkiX" aria-label="Not now">✕</button>`;
    document.body.appendChild(c);
    c.querySelector(".bkiX").onclick = () => { try { localStorage.setItem("bk_install_snooze", Date.now() + 14 * 864e5); } catch (e) { /* blocked */ } c.classList.add("out"); setTimeout(() => c.remove(), 300); };
    c.querySelector(".bkiGo").onclick = () => {
      if (this.dp) { this.dp.prompt(); this.dp.userChoice.then((r) => { if (r && r.outcome === "accepted") c.remove(); this.dp = null; }); return; }
      const m = document.createElement("div"); m.id = "bkInstIos"; m.innerHTML = `<div class="bkib"><h3>Add ballknowledge to your Home Screen</h3><ol><li>Tap the <b>Share</b> button <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3v12M7 8l5-5 5 5M5 12v8h14v-8"/></svg> in Safari's toolbar.</li><li>Scroll and tap <b>Add to Home Screen</b>, then <b>Add</b>.</li></ol><button type="button">Got it</button></div>`;
      document.body.appendChild(m); m.onclick = (e) => { if (e.target === m || e.target.tagName === "BUTTON") m.remove(); };
    };
  },
  init() {
    const n = this.days();
    addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); this.dp = e; if (n >= 2) setTimeout(() => this.show(), 8000); });
    addEventListener("appinstalled", () => { const c = document.getElementById("bkInst"); if (c) c.remove(); });
    if (this.ios() && n >= 2) setTimeout(() => this.show(), 8000);
  },
};
Install.init();
(() => { const s = document.createElement("style"); s.textContent = `
#bkInst{position:fixed;left:50%;bottom:calc(16px + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:9000;display:flex;align-items:center;gap:10px;padding:10px 10px 10px 12px;border-radius:18px;background:#141b17f2;color:#f4f1ea;border:1px solid #ffffff2a;box-shadow:0 18px 40px -14px #000;width:min(440px,calc(100% - 32px));backdrop-filter:blur(10px);animation:bkiIn .5s cubic-bezier(.2,1.3,.4,1)}
#bkInst.out{opacity:0;transform:translate(-50%,20px);transition:.3s}#bkInst img{width:40px;height:40px;border-radius:10px}#bkInst div{flex:1;min-width:0}#bkInst b{display:block;font-size:15px}#bkInst small{font-size:12px;opacity:.75}
#bkInst .bkiGo{font:700 14px inherit;padding:9px 14px;border-radius:12px;border:0;background:var(--accent,#f2c14e);color:var(--on-accent,#111);cursor:pointer}#bkInst .bkiX{background:none;border:0;color:inherit;opacity:.6;font-size:16px;cursor:pointer;padding:6px}
@keyframes bkiIn{from{opacity:0;transform:translate(-50%,30px)}}
#bkInstIos{position:fixed;inset:0;z-index:100001;background:#000a;display:flex;align-items:flex-end;justify-content:center;padding:16px}#bkInstIos .bkib{background:#141b17;color:#f4f1ea;border-radius:20px;padding:18px 20px;width:min(440px,100%);border:1px solid #ffffff2a}
#bkInstIos h3{margin:0 0 8px;font-size:19px}#bkInstIos ol{margin:0 0 12px;padding-left:20px;line-height:1.7}#bkInstIos svg{vertical-align:-3px}#bkInstIos button{font:700 15px inherit;padding:10px 18px;border-radius:12px;border:0;background:var(--accent,#f2c14e);color:var(--on-accent,#111)}`; document.head.appendChild(s); })();
/* Accessibility: a "Skip to content" button, the first thing keyboard users reach, shown only when focused. It's a button
   rather than a #link because the sites route by the address hash. It moves focus to the visible main area. */
(() => {
  const go = () => { const t = [...document.querySelectorAll("#league:not([hidden]) #room, #league:not([hidden]), #home:not([hidden]), #profilePage:not([hidden]), main, #app")].find((x) => x.offsetParent !== null || x.tagName === "MAIN"); if (!t) return; if (!t.hasAttribute("tabindex")) t.setAttribute("tabindex", "-1"); t.focus({ preventScroll: false }); };
  const add = () => { if (document.getElementById("bkSkip")) return; const b = document.createElement("button"); b.id = "bkSkip"; b.type = "button"; b.textContent = "Skip to content"; b.onclick = go; document.body.prepend(b); };
  if (document.body) add(); else addEventListener("DOMContentLoaded", add);
  const s = document.createElement("style"); s.textContent = "#bkSkip{position:fixed;left:12px;top:-60px;z-index:100002;padding:10px 16px;border-radius:12px;border:0;background:var(--accent,#f2c14e);color:var(--on-accent,#111);font:700 15px system-ui,sans-serif;transition:top .2s}#bkSkip:focus{top:12px;outline:3px solid #fff;outline-offset:2px}[tabindex='-1']:focus{outline:none}"; document.head.appendChild(s);
})();
/* generated by src/95_site_index.py: every game and main page in all three sports, for search */
const SITE_INDEX = [{"s":"football","k":"Game","n":"Who am I?","u":"football/#games-all-leagues-who","d":"A mystery player. Clues go from obscure to obvious. Buzz in early for more points."},{"s":"football","k":"Game","n":"Career path","u":"football/#games-all-leagues-career","d":"Every club he played for, in order. Name the player."},{"s":"football","k":"Game","n":"Name that club","u":"football/#games-all-leagues-club","d":"Goals, wins and a stadium size. Which club is it?"},{"s":"football","k":"Game","n":"Badge blur","u":"football/#games-all-leagues-blur","d":"A blurry badge that sharpens by the second."},{"s":"football","k":"Game","n":"Where did they finish?","u":"football/#games-all-leagues-finish","d":"A club, a season, a slider. How close can you get?"},{"s":"football","k":"Game","n":"Market value","u":"football/#games-all-leagues-value","d":"Who is worth more, a player or a squad? Or both of you guess a value and the closest wins."},{"s":"football","k":"Game","n":"Club roulette","u":"football/#games-all-leagues-roulette","d":"A club appears. Take turns naming players who played for it. First to blank loses."},{"s":"football","k":"Game","n":"Starting XI","u":"football/#games-all-leagues-xi","d":"Champions League and cup finals, Champions League semi-finals and the biggest league games. Name the eleven wh"},{"s":"football","k":"Game","n":"Who did it","u":"football/#games-all-leagues-iconic","d":"A big match and its highlights by minute. Name the scorers, assisters, penalty takers and who was sent off."},{"s":"football","k":"Game","n":"Scramble","u":"football/#games-all-leagues-scramble","d":"A club, player or manager with the letters shuffled. Unscramble it before your rival does."},{"s":"football","k":"Game","n":"Football tic-tac-toe","u":"football/#games-all-leagues-ttt","d":"Name a player who fits the row and the column. Three in a row wins."},{"s":"football","k":"Game","n":"Call it","u":"football/#games-all-leagues-call","d":"One real match. Lock in your call, watch the model's match play out, then see what really happened."},{"s":"football","k":"Game","n":"Daily 5","u":"football/#games-all-leagues-daily","d":"The same five matches for everyone today. Beat the model and share your result."},{"s":"football","k":"Game","n":"Matchday","u":"football/#games-all-leagues-matchday","d":"Call a whole round at once and watch the results land one by one."},{"s":"football","k":"Game","n":"Rapid fire","u":"football/#games-all-leagues-rapid","d":"60 seconds. Call as many real matches as you can and beat the model on the same ones."},{"s":"football","k":"Game","n":"Bracket buster","u":"football/#games-all-leagues-bracket","d":"A real Champions League knockout. Pick every tie, round by round, against an Elo model."},{"s":"football","k":"Game","n":"Spot the upset","u":"football/#games-all-leagues-upset","d":"Five real results. Which one did the model think was least likely?"},{"s":"football","k":"Game","n":"Guess the table","u":"football/#games-all-leagues-table","d":"Rebuild a final table from last season's, then see you against the model."},{"s":"football","k":"Game","n":"Higher or lower","u":"football/#games-all-leagues-hol","d":"Two clubs, one number. Keep the streak alive."},{"s":"football","k":"Game","n":"Challenge a friend","u":"football/#games-all-leagues-challenge","d":"Five matches, one link. Send it and see who does better."},{"s":"basketball","k":"Game","n":"Who am I?","u":"basketball/#games-nba-who","d":"A mystery player. Clues go from obscure to obvious. Buzz in early for more points."},{"s":"basketball","k":"Game","n":"Career path","u":"basketball/#games-nba-career","d":"Every team he played for, in order. Name the player."},{"s":"basketball","k":"Game","n":"Name that team","u":"basketball/#games-nba-club","d":"Points, wins and a playoff run. Which team is it?"},{"s":"basketball","k":"Game","n":"Logo blur","u":"basketball/#games-nba-blur","d":"A blurry logo that sharpens by the second."},{"s":"basketball","k":"Game","n":"Where did they finish?","u":"basketball/#games-nba-finish","d":"A team, a season, a slider. How close can you get?"},{"s":"basketball","k":"Game","n":"Scramble","u":"basketball/#games-nba-scramble","d":"A player or team with the letters shuffled. Unscramble it before your rival does."},{"s":"basketball","k":"Game","n":"Team roulette","u":"basketball/#games-nba-roulette","d":"A team appears. Take turns naming players who played for it. First to blank loses."},{"s":"basketball","k":"Game","n":"Basketball tic-tac-toe","u":"basketball/#games-nba-ttt","d":"Name a player who fits the row and the column. Three in a row wins."},{"s":"basketball","k":"Game","n":"Who dropped it?","u":"basketball/#games-nba-dropped","d":"A real stat line with the name hidden: points, rebounds, assists. Clues get easier. Who was it?"},{"s":"basketball","k":"Game","n":"Starting five","u":"basketball/#games-nba-nbxi","d":"A Finals clincher or a Game 7. Name the five who started."},{"s":"basketball","k":"Game","n":"Higher or lower","u":"basketball/#games-nba-nbhol","d":"Two players, one stat. Who has more? Keep the streak alive."},{"s":"basketball","k":"Game","n":"Odd one out","u":"basketball/#games-nba-nbodd","d":"Four players, one does not belong. Who never played for the team, never won a title, never scored 22 a night?"},{"s":"basketball","k":"Game","n":"Rank the five","u":"basketball/#games-nba-nbrank","d":"Five players and one stat. Tap them in order, most to fewest. Closer to the truth scores more."},{"s":"basketball","k":"Game","n":"Career timeline","u":"basketball/#games-nba-nbtime","d":"A player's teams, shuffled. Slide each one to the season he joined it."},{"s":"basketball","k":"Game","n":"Call it","u":"basketball/#games-nba-nbcall","d":"Five real NBA games. Pick the winner and the margin, then see what the model said."},{"s":"basketball","k":"Game","n":"Daily 5","u":"basketball/#games-nba-nbdaily","d":"The same five games for everyone today. Beat the model and share your result."},{"s":"basketball","k":"Game","n":"Rapid fire","u":"basketball/#games-nba-nbrapid","d":"60 seconds. Tap the winner of as many real games as you can."},{"s":"basketball","k":"Game","n":"Bracket buster","u":"basketball/#games-nba-nbbracket","d":"A real NBA playoffs. Pick every series, round by round, against an Elo model."},{"s":"basketball","k":"Game","n":"Over or under","u":"basketball/#games-nba-nbou","d":"The model sets a line for a real game. Bet over or under with a bankroll that grows or shrinks."},{"s":"chess","k":"Game","n":"Call it","u":"chess/#go-call","d":"Two ratings and a time control: who wins, and how long does it last?"},{"s":"chess","k":"Game","n":"Predict who won","u":"chess/#go-elite","d":"Real games from the biggest events. Pick the result against the model."},{"s":"chess","k":"Game","n":"Guess the next move","u":"chess/#go-next","d":"A position from a real top-level game. Which move did the player choose?"},{"s":"chess","k":"Game","n":"Recognize the game","u":"chess/#go-recog","d":"The first moves of a real game. Who was playing?"},{"s":"chess","k":"Game","n":"Blunder or fine?","u":"chess/#go-blunder","d":"A move, graded by Stockfish. Blunder, mistake, inaccuracy or fine?"},{"s":"chess","k":"Game","n":"Name the opening","u":"chess/#go-open","d":"A position on the board. Sicilian, Ruy Lopez, King's Indian?"},{"s":"chess","k":"Game","n":"Pip's opening gym","u":"chess/#go-trainer","d":"Pip plays a random opening and you get a random colour. Play the best lines: slip, and Pip stops you and shows"},{"s":"chess","k":"Game","n":"Mate puzzles","u":"chess/#go-mate","d":"Real puzzles: checkmate in 1, 2 or 3."},{"s":"chess","k":"Game","n":"Estimate my Elo","u":"chess/#go-elo","d":"Puzzles that adapt to you, then an estimate of your level."},{"s":"chess","k":"Game","n":"Review a game","u":"chess/#go-review","d":"Every move graded, with an evaluation graph and the engine's preferred move."},{"s":"chess","k":"Game","n":"Play the characters","u":"chess/#go-ai","d":"Seven levels, from Pip warming up to all three coaches thinking together. Can you beat them?"},{"s":"chess","k":"Game","n":"Who is this player?","u":"chess/#go-who","d":"Clues appear on their own. Buzz when you know the grandmaster."},{"s":"chess","k":"Game","n":"Play a friend","u":"chess/#go-online","d":"Share a room code, pick a clock and play live. Resign, offer a draw, rematch and review the game after."},{"s":"chess","k":"Game","n":"Human bar","u":"chess/#go-hbar","d":"Drag the evaluation bar to where Stockfish puts the position. The closest guess scores most."},{"s":"chess","k":"Game","n":"Spot the tactic","u":"chess/#go-tact","d":"Tap every piece you could win for free before the clock runs out."},{"s":"chess","k":"Game","n":"Endgame verdict","u":"chess/#go-endg","d":"Win, draw or lose with best play? Call it, then play it out against Stockfish."},{"s":"chess","k":"Game","n":"Blindfold memory","u":"chess/#go-blind","d":"A position flashes up, then vanishes. Rebuild every piece from memory."},{"s":"football","k":"Page","n":"Games","u":"football/#games","d":"Every football game in one place"},{"s":"football","k":"Page","n":"Leaderboard","u":"football/#games-all-leagues-boards","d":"Seasons and all-time Elo"},{"s":"football","k":"Page","n":"Ranked online","u":"football/#games-all-leagues-ranked","d":"Play real people for Elo"},{"s":"football","k":"Page","n":"Weekly tournament","u":"football/#games-all-leagues-weekly","d":"Predict this week's real scores"},{"s":"football","k":"Page","n":"Live scores","u":"football/#games-all-leagues-live","d":"Today's matches"},{"s":"football","k":"Page","n":"Our model","u":"football/#lab","d":"How the prediction model works"},{"s":"football","k":"Page","n":"Title race","u":"football/#lab-premier-league-race","d":"Who wins the league"},{"s":"football","k":"Page","n":"Time machine","u":"football/#lab-premier-league-replay","d":"A season replayed beside the model"},{"s":"football","k":"Page","n":"Profile","u":"football/#profile","d":"Your stats, badges and friends"},{"s":"football","k":"Page","n":"Sticker album","u":"football/#album","d":"Collect every club and player"},{"s":"football","k":"Page","n":"Settings","u":"football/#settings","d":"Look, sidekick and sound"},{"s":"basketball","k":"Page","n":"Games","u":"basketball/#games","d":"Every basketball game in one place"},{"s":"basketball","k":"Page","n":"Leaderboard","u":"basketball/#games-nba-boards","d":"Seasons and all-time Elo"},{"s":"basketball","k":"Page","n":"Ranked online","u":"basketball/#games-nba-ranked","d":"Play real people for Elo"},{"s":"basketball","k":"Page","n":"Our model","u":"basketball/#lab","d":"How the NBA model works"},{"s":"basketball","k":"Page","n":"Profile","u":"basketball/#profile","d":"Your stats, badges and friends"},{"s":"basketball","k":"Page","n":"Settings","u":"basketball/#settings","d":"Look, sidekick and sound"},{"s":"chess","k":"Page","n":"Games","u":"chess/#go-games","d":"Every chess game"},{"s":"chess","k":"Page","n":"Daily challenges","u":"chess/#go-daily","d":"A puzzle, a bar and a tactic every day"},{"s":"chess","k":"Page","n":"Learn","u":"chess/#go-learn","d":"Lessons, openings, endgames"},{"s":"chess","k":"Page","n":"Opening explorer","u":"chess/#go-explorer","d":"Master games for any opening"},{"s":"chess","k":"Page","n":"Endgame trainer","u":"chess/#go-et","d":"Seven endings against Stockfish"},{"s":"chess","k":"Page","n":"Guess the famous game","u":"chess/#go-famous","d":"Replay the classics move by move"},{"s":"chess","k":"Page","n":"Weekly cup","u":"chess/#go-wk","d":"Five puzzles, the same for everyone"},{"s":"chess","k":"Page","n":"Puzzle rush","u":"chess/#go-rush","d":"Three minutes, as many puzzles as you can"},{"s":"chess","k":"Page","n":"Practise my mistakes","u":"chess/#go-mypz","d":"Your own blunders as puzzles"},{"s":"chess","k":"Page","n":"Opening repertoire","u":"chess/#go-rep","d":"Drill opening lines with spaced repetition"},{"s":"chess","k":"Page","n":"World rankings","u":"chess/#go-rank","d":"The FIDE top 100"},{"s":"chess","k":"Page","n":"World Championship 2026","u":"chess/#go-champ","d":"Gukesh vs Sindarov: live board, schedule, score, openings"},{"s":"chess","k":"Page","n":"Championships","u":"chess/#go-champ","d":"World titles and the current match"},{"s":"chess","k":"Page","n":"Simulate a match","u":"chess/#go-sim","d":"Anyone against anyone, 1,000 games"},{"s":"chess","k":"Page","n":"Leaderboards","u":"chess/#go-board","d":"Best scores"}];
/* Search across all three sports (each build includes this file after site_index.js).
   - Football and basketball keep their own search (games, pages, players, clubs) and now also list matching games and pages
     from the other two sports, labelled by sport.
   - Chess gets a Search button in its header that finds games and pages in all three sports.
   - Chess pages can be opened from a link (chess/#go-<page>), which is what the search results use. */
const SPORT_HERE = /basketball/.test(location.pathname) ? "basketball" : /chess/.test(location.pathname) ? "chess" : "football";
const SPORT_ICON = { football: "⚽", basketball: "🏀", chess: "♞" };
const siteHits = (q, others) => { const n = (q || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim(); if (n.length < 2 || typeof SITE_INDEX === "undefined") return []; return SITE_INDEX.filter((x) => (!others || x.s !== SPORT_HERE) && (x.n + " " + x.d).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").includes(n)); };
const siteGo = (x) => { const base = location.pathname.replace(/(football|basketball|chess)\/[^/]*$/, ""); location.href = base + x.u; };
setTimeout(() => {
  if (typeof searchItems !== "function") return; const prev = searchItems;
  try { searchItems = function (q) { const own = prev(q); const more = siteHits(q, true).slice(0, 6).map((x) => ({ ic: `<span style="font-size:18px">${SPORT_ICON[x.s]}</span>`, name: x.n, sub: `${x.k} · ${x.s[0].toUpperCase() + x.s.slice(1)}`, fn: () => siteGo(x) })); return own.slice(0, 12 - Math.min(more.length, 4)).concat(more).slice(0, 14); }; } catch (e) { /* keep the old search */ }
}, 0);
/* chess: a Search button and a simple search box over the whole index */
if (SPORT_HERE === "chess") {
  const openSS = () => {
    if (document.getElementById("ssBox")) return; const el = document.createElement("div"); el.id = "ssBox"; el.innerHTML = `<div class="ssIn" role="dialog" aria-label="Search"><input id="ssQ" placeholder="Search games and pages in every sport…" aria-label="Search" autocomplete="off"><div id="ssRes"></div><div class="fine">↑ ↓ to move · Enter to open · Esc to close</div></div>`; document.body.appendChild(el);
    let sel = 0, items = []; const paint = () => { const q = document.getElementById("ssQ").value; items = q.trim().length < 2 ? SITE_INDEX.filter((x) => x.s === "chess").slice(0, 10) : siteHits(q, false).sort((a, b) => (a.s === "chess" ? -1 : 0) - (b.s === "chess" ? -1 : 0)).slice(0, 14); sel = Math.min(sel, Math.max(0, items.length - 1));
      document.getElementById("ssRes").innerHTML = items.length ? items.map((x, i) => `<button type="button" class="ssR ${i === sel ? "on" : ""}" data-ss="${i}"><span>${SPORT_ICON[x.s]}</span><b>${esc(x.n)}</b><small>${esc(x.k)}${x.s !== "chess" ? " · " + x.s : ""} · ${esc(x.d)}</small></button>`).join("") : '<div class="fine" style="padding:12px">Nothing found.</div>'; };
    const close = () => el.remove(), pick = (i) => { const x = items[i]; if (!x) return; close(); siteGo(x); };
    el.addEventListener("click", (e) => { const b = e.target.closest("[data-ss]"); if (b) pick(+b.dataset.ss); else if (e.target === el) close(); });
    const q = document.getElementById("ssQ"); q.addEventListener("input", () => { sel = 0; paint(); }); q.addEventListener("keydown", (e) => { if (e.key === "ArrowDown") { e.preventDefault(); sel = Math.min(items.length - 1, sel + 1); paint(); } else if (e.key === "ArrowUp") { e.preventDefault(); sel = Math.max(0, sel - 1); paint(); } else if (e.key === "Enter") pick(sel); else if (e.key === "Escape") close(); });
    paint(); q.focus();
  };
  const addBtn = () => { const bar = document.querySelector(".bar"); if (!bar || document.getElementById("ssBtn")) return; const ref = bar.querySelector("#sndBtn") || bar.lastElementChild; const b = document.createElement("button"); b.id = "ssBtn"; b.type = "button"; b.className = "pill"; b.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg> Search'; b.onclick = openSS; ref.parentNode.insertBefore(b, ref); };
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", addBtn); else setTimeout(addBtn, 0);
  addEventListener("keydown", (e) => { if ((e.key === "/" || (e.key === "k" && (e.metaKey || e.ctrlKey))) && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) { e.preventDefault(); openSS(); } });
  const deep = () => { const m = /^#go-([a-z]+)$/.exec(location.hash); if (m && typeof GO !== "undefined" && GO[m[1]]) { try { live = null; clearInterval(st.timer); } catch (e) { /* not started */ } GO[m[1]](); history.replaceState(null, "", location.pathname); } };
  setTimeout(deep, 700); addEventListener("hashchange", deep);
  const s = document.createElement("style"); s.textContent = `#ssBox{position:fixed;inset:0;z-index:9800;background:#0009;display:flex;justify-content:center;align-items:flex-start;padding:10vh 16px 16px}.ssIn{width:min(560px,100%);background:var(--panel,#fff);color:var(--ink);border:1px solid var(--line);border-radius:18px;padding:12px;box-shadow:0 30px 70px -20px #000}
#ssQ{width:100%;box-sizing:border-box;font:600 18px inherit;padding:12px 14px;border-radius:12px;border:1px solid var(--line);background:var(--panel2,#fff);color:var(--ink)}#ssRes{display:flex;flex-direction:column;gap:4px;margin:10px 0;max-height:60vh;overflow:auto}
.ssR{display:grid;grid-template-columns:28px 1fr;grid-template-rows:auto auto;column-gap:8px;text-align:left;padding:8px 10px;border-radius:10px;border:0;background:transparent;color:inherit;font:inherit;cursor:pointer}.ssR span{grid-row:1/3;font-size:20px;align-self:center}.ssR small{opacity:.7;font-size:12px}.ssR.on,.ssR:hover{background:color-mix(in srgb,var(--gold,#c79a3a) 16%,transparent)}`; document.head.appendChild(s);
}

const $ = (s, r = document) => r.querySelector(s), esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const rnd = (a) => a[Math.floor(Math.random() * a.length)], shuffle = (a) => { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
const store = { get(k, d) { try { const v = localStorage.getItem("bkc_" + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem("bkc_" + k, JSON.stringify(v)); } catch (e) { /* storage blocked */ } } };
const M = DATA.model, S = M.summary, GAMES = M.games, OPEN = DATA.openings, PLAYERS = DATA.players, E = DATA.elite, EV = DATA.evals, PZ = DATA.puzzles, EM = DATA.eliteMoves;
const PIECE = { wk: "♔", wq: "♕", wr: "♖", wb: "♗", wn: "♘", wp: "♙", bk: "♚", bq: "♛", br: "♜", bb: "♝", bn: "♞", bp: "♟" };
const ordn = (k) => k + (["th", "st", "nd", "rd"][k % 10 > 3 || (k > 10 && k < 14) ? 0 : k % 10]);
const pct = (v, d = 1) => (Math.round(v * 10 ** (d + 2)) / 10 ** d).toFixed(d) + "%";
const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
const nice = (n) => { const m = /^(.+?),\s*(.+)$/.exec(n || ""); return m ? m[2] + " " + m[1] : n; };
/* ---------- icons: small line drawings so the page reads as a game, not a data sheet ---------- */
const P_ = { gear: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM19 12a7 7 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7 7 0 0 0-2-1.2L14 3h-4l-.5 2.6a7 7 0 0 0-2 1.2l-2.400-1-2 3.4 2 1.6a7 7 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7 7 0 0 0 2 1.2L10 21h4l.5-2.6a7 7 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2Z", trophy: "M6 9H4.5a2.5 2.5 0 0 1 0-5H6M18 9h1.5a2.5 2.5 0 0 0 0-5H18M4 22h16M10 14.7V17c0 .6-.5 1-1 1.2C7.9 18.8 7 20.2 7 22M14 14.7V17c0 .6.5 1 1 1.2 1.1.6 2 2 2 3.8M18 2H6v7a6 6 0 0 0 12 0V2Z", target: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12ZM12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z", bolt: "M13 2 3 14h9l-1 8 10-12h-9l1-8Z", book: "M4 19.5A2.5 2.5 0 0 1 6.5 17H20M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z", chart: "M3 3v18h18M7 15v3M12 9v9M17 5v13", clock: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM12 6v6l4 2", crown: "M2 18 4 7l5 5 3-8 3 8 5-5 2 11ZM4 21h16", bulb: "M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.3 1 2.3h6c0-1 .4-1.8 1-2.3A7 7 0 0 0 12 2Z", puzzle: "M19.4 13a2 2 0 0 0-2.4-2.2V8a1 1 0 0 0-1-1h-2.8A2 2 0 1 0 9.4 5.2V4H4v5.2h1.2A2 2 0 1 1 5.2 13H4v7h7v-1.2a2 2 0 1 1 4 0V20h5v-5.2a2 2 0 0 0-.6-1.8Z", robot: "M12 8V4M8 2h8M5 8h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2ZM9 14h.01M15 14h.01M2 14h1M21 14h1", eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12ZM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z", warn: "M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0ZM12 9v4M12 17h.01", arrow: "M5 12h14M12 5l7 7-7 7", compass: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM16 8l-2 6-6 2 2-6 6-2Z", brain: "M9.5 2A2.5 2.5 0 0 0 7 4.5 3 3 0 0 0 4 7.5c0 1 .5 1.800 1.200 2.400A3 3 0 0 0 4 12.500a3 3 0 0 0 1.500 2.600A3 3 0 0 0 8 19a3 3 0 0 0 4 1V4.500A2.500 2.500 0 0 0 9.500 2ZM14.500 2A2.500 2.500 0 0 1 17 4.500a3 3 0 0 1 3 3c0 1-.500 1.800-1.200 2.400A3 3 0 0 1 20 12.500a3 3 0 0 1-1.500 2.600A3 3 0 0 1 16 19a3 3 0 0 1-4 1", user: "M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z", flag: "M4 22V4M4 4h12l-2 4 2 4H4", swords: "M14.500 17.500 3 6V3h3l11.500 11.500M13 19l6-6M16 16l4 4M19 21l2-2M14.500 6.500 18 3h3v3l-3.500 3.500M5 14l4 4M7 17l-3 3M3 19l2 2" };
const ic = (n) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="${P_[n] || P_.target}"/></svg>`;
const paintSnd = () => { $("#sndBtn").innerHTML = `<svg class="ic" viewBox="0 0 24 24"><path d="${Snd.on ? "M11 5 6 9H2v6h4l5 4V5ZM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14" : "M11 5 6 9H2v6h4l5 4V5ZM22 9l-6 6M16 9l6 6"}"/></svg>${Snd.on ? "Sound" : "Muted"}`; };
$("#logo").innerHTML = ic("crown"); $("#compass").innerHTML = ic("compass");
let st = {};
/* ---------- the board (drawn, and clickable when a game needs moves) ---------- */
function boardHTML(c, o = {}) {
  const b = c.board(), order = o.flip ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7]; let h = "";
  order.forEach((r, ri) => order.forEach((f, fi) => { const p = b[r][f], sq = "abcdefgh"[f] + (8 - r), own = o.play && p && o.color && p.color === o.color;
    h += `<i data-sq="${sq}" ${own ? 'data-own="1"' : ""} class="${(r + f) % 2 ? "d" : "l"} ${o.sel === sq ? "sel" : ""} ${o.targets && o.targets.includes(sq) ? "tgt" : ""} ${o.caps && o.caps.includes(sq) ? "cap" : ""} ${o.last && o.last.includes(sq) ? "last" : ""}">${p ? `<b class="pcz pc-${p.color}${p.type}"></b>` : ""}${fi === 0 ? `<span class="co r">${8 - r}</span>` : ""}${ri === 7 ? `<span class="co f">${"abcdefgh"[f]}</span>` : ""}</i>`; }));
  return `<div class="board ${o.play ? "play" : ""}" id="bd">${h}</div>`;
}
const fenOf = (sans) => { const c = new Chess(); for (const s of sans) if (!c.move(s)) break; return c; };
const sideName = (c) => (c.turn() === "w" ? "White" : "Black");
/* ---------- difficulty ---------- */
const DIFFS = [["easy", "Easy"], ["medium", "Medium"], ["hard", "Hard"], ["elite", "Elite"]];
const DNOTE = { easy: "The famous names, the best-known openings, clear favourites and puzzles up to about 1300.", medium: "Well-known players and openings, puzzles from 1200 to 1800.", hard: "Deeper names, rarer openings, close games, puzzles from 1700 to 2200 and more answer choices.", elite: "Deep cuts: lesser-known players and openings, near coin-flip games, puzzles over 2100 and six answer choices." };
let DIFF = store.get("diff", "medium"); if (!DNOTE[DIFF]) DIFF = "medium";
const diffBar = () => `<div class="chips" role="group" aria-label="Difficulty">${DIFFS.map(([k, n]) => `<button class="chip ${DIFF === k ? "on" : ""}" data-diff="${k}" type="button">${n}</button>`).join("")}</div><p class="fine" id="dnote">${DNOTE[DIFF]}</p>`;
const dpick = (a, b, c, d) => ({ easy: a, medium: b, hard: c, elite: d })[DIFF];
/* ---------- the games, grouped like the other sports ---------- */
const CG = [
  { id: "call", g: "model", ic: "target", name: "Call it", modes: "Solo, against the model", tag: "Two ratings and a time control: who wins, and how long does it last?", best: "call" },
  { id: "elite", g: "model", ic: "trophy", name: "Predict who won", modes: "Solo, against the model", tag: "Real games from the biggest events. Pick the result against the model.", best: "elite" },
  { id: "next", g: "bk", ic: "arrow", name: "Guess the next move", modes: "Solo streak", tag: "A position from a real top-level game. Which move did the player choose?", best: "next" },
  { id: "recog", g: "bk", ic: "eye", name: "Recognize the game", modes: "Solo streak", tag: "The first moves of a real game. Who was playing?", best: "recog" },
  { id: "blunder", g: "bk", ic: "warn", name: "Blunder or fine?", modes: "Solo streak", tag: "A move, graded by Stockfish. Blunder, mistake, inaccuracy or fine?", best: "blunder" },
  { id: "open", g: "bk", ic: "book", name: "Name the opening", modes: "Solo streak", tag: "A position on the board. Sicilian, Ruy Lopez, King's Indian?", best: "open" },
  { id: "trainer", g: "bk", ic: "bulb", name: "Pip's opening gym", modes: "Solo vs Pip", tag: "Pip plays a random opening and you get a random colour. Play the best lines: slip, and Pip stops you and shows the move.", best: "trainer" },
  { id: "mate", g: "bk", ic: "bolt", name: "Mate puzzles", modes: "Solo streak", tag: "Real puzzles: checkmate in 1, 2 or 3.", best: "mate" },
  { id: "elo", g: "bk", ic: "brain", name: "Estimate my Elo", modes: "Solo · 10 puzzles", tag: "Puzzles that adapt to you, then an estimate of your level.", best: "elo" },
  { id: "review", g: "bk", ic: "chart", name: "Review a game", modes: "Paste a PGN or use a real game", tag: "Every move graded, with an evaluation graph and the engine's preferred move.", best: "none" },
  { id: "ai", g: "bk", ic: "robot", name: "Play the characters", modes: "Solo vs Pip, Bea or Vera", tag: "Seven levels, from Pip warming up to all three coaches thinking together. Can you beat them?", best: "ai_rec" },
  { id: "who", g: "bk", ic: "user", name: "Who is this player?", modes: "Solo · 5 rounds", tag: "Clues appear on their own. Buzz when you know the grandmaster.", best: "who", faces: true },
  { id: "online", g: "bk", ic: "user", name: "Play a friend", modes: "2 players · two devices", tag: "Share a room code, pick a clock and play live. Resign, offer a draw, rematch and review the game after.", best: "none" },
  { id: "hbar", g: "bk", ic: "chart", name: "Human bar", modes: "Solo · 5 positions", tag: "Drag the evaluation bar to where Stockfish puts the position. The closest guess scores most.", best: "hbar" },
  { id: "tact", g: "bk", ic: "target", name: "Spot the tactic", modes: "Solo · 6 positions, timed", tag: "Tap every piece you could win for free before the clock runs out.", best: "tact" },
  { id: "endg", g: "bk", ic: "crown", name: "Endgame verdict", modes: "Solo · 5 endgames", tag: "Win, draw or lose with best play? Call it, then play it out against Stockfish.", best: "endg" },
  { id: "blind", g: "bk", ic: "eye", name: "Blindfold memory", modes: "Solo · 5 boards", tag: "A position flashes up, then vanishes. Rebuild every piece from memory.", best: "blind" },
];
const CGALL = CG.map((x) => ({ ...x })), VERSOF = {}, VERSNAME = {};
[{ lead: "next", name: "Position quiz", tag: "Four ways to read a real position: the next move, who played it, blunder or fine, or the opening's name.", vers: [["next", "Next move"], ["recog", "Who played it"], ["blunder", "Blunder or fine?"], ["open", "Name the opening"]] },
 { lead: "mate", name: "Puzzles", tag: "Real Lichess puzzles: checkmate in 1, 2 or 3, or let ten puzzles estimate your level.", vers: [["mate", "Mate puzzles"], ["elo", "Estimate my Elo"]] },
 { lead: "call", name: "Call it", tag: "Predict a result against the model: from two ratings, or from the real games of the biggest events.", vers: [["call", "From ratings"], ["elite", "Real games"]] }].forEach((g) => {
  const lead = CG.find((x) => x.id === g.lead); g.vers.forEach(([id, l]) => { VERSOF[id] = g; VERSNAME[id] = l; });
  g.vers.forEach(([id]) => { if (id !== g.lead) CG.splice(CG.findIndex((x) => x.id === id), 1); }); lead.name = g.name; lead.tag = g.tag; lead.modes = g.vers.length + " versions";
});
const faces = (n) => shuffle(PLAYERS.filter((p) => p.img).slice(0, 60)).slice(0, n).map((p) => `<img class="pf" src="${esc(p.img.replace("http://", "https://"))}?width=120" alt="" referrerpolicy="no-referrer" onerror="this.remove()">`).join("");
const recLine = (x) => { if (x.id === "ai") { const r = store.get("ai_rec", null); return r ? `record ${r.w}-${r.d}-${r.l}` : "not played yet"; } const b = bestOf(x.best); return b ? `best ${b}` : "not played yet"; };
function wallHTML() { const tiles = PLAYERS.filter((p) => p.img).slice(0, 30).map((p) => `<img class="wt" src="${esc(p.img.replace("http://", "https://"))}?width=120" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">`); return [0, 1, 2].map((r) => { const list = tiles.filter((_, i) => i % 3 === r); return `<div class="wrow ${r === 1 ? "rev" : ""}">${list.concat(list).join("")}</div>`; }).join(""); }
function cuRun(root) {
  const els = (root || document).querySelectorAll(".cu[data-to]"); if (!els.length || matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.getAttribute("data-perf") === "low") return;
  const run = (el) => { const end = +el.dataset.to, dec = +(el.dataset.dec || 0), suf = el.dataset.suf || "", t0 = performance.now(), step = (now) => { const k = Math.min(1, (now - t0) / 1100), e = 1 - Math.pow(1 - k, 3), v = end * e; el.textContent = (dec ? v.toFixed(dec) : Math.round(v).toLocaleString("en-US")) + suf; if (k < 1) requestAnimationFrame(step); }; requestAnimationFrame(step); };
  const io = new IntersectionObserver((es) => { es.forEach((x) => { if (x.isIntersecting) { io.disconnect(); els.forEach(run); } }); }, { threshold: 0.4 }); io.observe(els[0].parentElement.parentElement);
}
let sy = false; addEventListener("scroll", () => { if (sy) return; sy = true; requestAnimationFrame(() => { document.documentElement.style.setProperty("--sy", Math.min(scrollY, 800)); sy = false; }); }, { passive: true });
function home() {
  try { CH.v = "home"; cpClose(); RKS.prof = null; } catch (e) { /* not set up yet */ }
  rvStop(); olClose(); clearInterval(st.timer); live = null; st = {}; $("#app").innerHTML = `<div class="hero"><div class="wall" aria-hidden="true">${wallHTML()}</div><div class="sec" style="margin-top:0">${ic("crown")}Chess, predicted and played</div><h1>ball<em>knowledge</em></h1><p class="sub" style="font-size:17px;max-width:600px">Out-call a model on real games, guess a grandmaster's next move, solve puzzles and test your level. Everything comes from real data; nothing is made up.</p>
    <div class="statstrip" id="statstrip"><div><b class="cu" data-to="${PZ.length}">${PZ.length}</b><span>real puzzles</span></div><div><b class="cu" data-to="${EM.length}">${EM.length}</b><span>top-level games</span></div><div><b class="cu" data-to="${PLAYERS.length}">${PLAYERS.length}</b><span>players profiled</span></div><div><b class="cu" data-to="${Math.round(S.acc * 1000) / 10}" data-dec="1" data-suf="%">${pct(S.acc, 1)}</b><span>model accuracy</span></div></div>
    <div class="doors"><button class="door" data-go="games"><div class="di">${ic("puzzle")}</div><div class="dname">Games</div><div class="dtag">The originals, Beat the model and the daily challenges, all in one place.</div></button><button class="door" data-go="learn"><div class="di">${ic("book")}</div><div class="dname">Learn</div><div class="dtag">An opening explorer with master games and fun facts, and short lessons with your coach.</div></button><button class="door" data-go="review"><div class="di">${ic("eye")}</div><div class="dname">Game review</div><div class="dtag">Your own games from Lichess or chess.com, or any PGN, graded move by move by Stockfish 17 with your coach.</div></button><button class="door" data-go="model"><div class="di">${ic("chart")}</div><div class="dname">Our model</div><div class="dtag">How it works, how good it really is, and a lookup for any player or tournament.</div></button>${(RK.lists.open || []).length ? `<button class="door" data-go="rank"><div class="di">${ic("chart")}</div><div class="dname">World rankings</div><div class="dtag">The FIDE top 100, men and women, classical, rapid and blitz. Tap anyone for their profile.</div></button>` : ""}<button class="door" data-go="champ"><div class="di">${ic("crown")}</div><div class="dname">Championships</div><div class="dtag">Firouzja's Total Chess title, the World Championship match from 24 November, women's titles and the reigning champions.</div></button><button class="door" data-go="board"><div class="di">${ic("trophy")}</div><div class="dname">Leaderboards</div><div class="dtag">Best scores from signed-in players, for every game.</div></button></div></div>`;
  cuRun($("#app"));
}
function hub(g) {
  clearInterval(st.timer); live = null; st = { hub: g }; const ord = Usage.order(CG.filter((x) => x.g === g && x.id !== "review"), "ch"), list = ord.list;   // the review has its own door now
  $("#app").innerHTML = `<div class="crumbs"><button class="btn ghost" data-go="games">← Games</button></div><h2 style="font-size:32px">${ic(g === "model" ? "target" : "puzzle")}${g === "model" ? "Beat the model" : "ballknowledge originals"}</h2><p class="sub">${g === "model" ? `Real games and a model that never saw them. On everyday games it picks ${pct(S.acc)} of results right (always White: ${pct(S.white)}).` : "Pick a difficulty, then a game."}</p>${diffBar()}<div class="hubgrid">${list.map((x, k) => `<button class="gcard" data-intro="${x.id}" style="animation-delay:${k * 50}ms"><div class="gi">${x.faces ? faces(3) : `<div class="di">${ic(x.ic)}</div>`}</div>${x.id === ord.fav ? '<span class="gfav">Your go-to</span>' : x.id === ord.next ? '<span class="gfav try">Try next</span>' : ""}<div class="gname">${x.name}</div><div class="gmodes">${x.modes}</div><div class="gtag">${x.tag}</div><div class="grec">${recLine(x)}</div></button>`).join("")}</div>`;
}
function intro(id) {
  const x0 = CGALL.find((y) => y.id === id), gp = VERSOF[id], x = gp ? { ...x0, name: VERSNAME[id] } : x0; clearInterval(st.timer); live = null; st = { hub: x.g, intro: id };
  $("#app").innerHTML = `<div class="crumbs"><button class="btn ghost" data-hub="${x.g}">← Back</button></div><div class="card"><h2>${ic(x.ic)}${x.name}</h2><p class="sub">${x.tag}</p>${gp ? `<div class="chips" role="group" aria-label="Version">${gp.vers.map(([vid, l]) => `<button class="chip ${vid === id ? "on" : ""}" data-intro="${vid}" type="button">${l}</button>`).join("")}</div>` : ""}${id === "ai" || id === "online" ? "" : diffBar()}${id === "ai" ? `<p class="fine">Pick the AI's level inside the game.</p>` : ""}<div class="row"><button class="btn" data-go="${id}">Start</button><span class="fine">${recLine(x)}</span></div></div>`;
}
/* every game screen gets a back button to where it was opened from (the daily challenges, or its games section) */
const chBack = () => { try { const g = st && st.game; if (!g || ["et", "fg", "egm", "fgm", "rush", "rushm", "mypz", "mypzm", "rep", "repm"].includes(g)) return ""; if (st.daily) return `<div class="crumbs chback"><button class="btn ghost" data-go="daily">← Daily challenges</button></div>`; const x = (typeof CG !== "undefined" ? CG : []).find((c) => c.id === g); return x ? `<div class="crumbs chback"><button class="btn ghost" data-hub="${x.g}">← ${x.g === "model" ? "Beat the model" : "Games"}</button></div>` : `<div class="crumbs chback"><button class="btn ghost" data-go="games">← Games</button></div>`; } catch (e) { return ""; } };
const backRow = (title, i, extra = "") => `${chBack()}<div class="row" style="justify-content:space-between"><h2>${ic(i)}${title}</h2><span class="fine">${extra}</span></div>`;
const bestOf = (k) => store.get("best_" + k, 0), bump = (k, v) => { if (v > bestOf(k)) { store.set("best_" + k, v); Cloud.submit(k, v); } };
/* ---------- Call it (rating model, Lichess sample) ---------- */
const LEN = ["Short (under 30 moves)", "Medium (30 to 50)", "Long (over 50 moves)"], lenOf = (p) => (p < 60 ? 0 : p < 100 ? 1 : 2), RES = ["Black wins", "Draw", "White wins"];
function callStart() { const gap = (x) => Math.abs(x[0] - x[1]), pool = GAMES.filter((x) => (DIFF === "easy" ? gap(x) >= 200 && gap(x) <= 500 : DIFF === "medium" ? gap(x) >= 90 && gap(x) < 250 : DIFF === "hard" ? gap(x) >= 30 && gap(x) < 120 : gap(x) < 50)); st = { game: "call", items: shuffle(pool.length >= 20 ? pool : GAMES.filter((x) => gap(x) <= 400)).slice(0, 5), i: 0, you: 0, mod: 0, pick: null, len: null, phase: "ask" }; callRender(); }
function callRender() {
  const s = st, g = s.items[s.i], [we, be, res, base, inc, speed, plies, eco, opening, pw, pd, pb, pl, term] = g;
  const hud = `<div class="row" style="justify-content:space-between"><b>Game ${s.i + 1} of 5</b><span class="fine">You ${s.you} · Model ${s.mod}</span></div>`;
  const head = `<div class="players"><div class="side w"><span class="sq"></span><b>White</b><div class="big">${we}</div></div><div class="vs">${ic("clock")}<br>${speed}<br>${base / 60 >= 1 ? base / 60 + " min" : base + " s"}${inc ? " + " + inc + " s" : ""}</div><div class="side b"><span class="sq"></span><b>Black</b><div class="big">${be}</div></div></div>`;
  if (s.phase === "ask") { $("#app").innerHTML = `<div class="card">${hud}${backRow("Call it", "target")}<p class="sub">A real rated game from Lichess you have not seen. Who wins, and how long does it last?</p>${head}<h3>${ic("flag")}Result</h3><div class="opts">${RES.map((r, k) => `<button class="opt ${s.pick === k ? "sel" : ""}" data-r="${k}">${r}</button>`).join("")}</div><h3>${ic("clock")}Length</h3><div class="opts">${LEN.map((r, k) => `<button class="opt ${s.len === k ? "sel" : ""}" data-l="${k}">${r}</button>`).join("")}</div><div class="row"><button class="btn" id="lock" ${s.pick != null && s.len != null ? "" : "disabled"}>Lock it in</button></div></div>`; return; }
  const realR = res === 1 ? 2 : res === 0 ? 0 : 1, realL = lenOf(plies), mR = [pb, pd, pw].indexOf(Math.max(pb, pd, pw)), mL = pl.indexOf(Math.max(...pl)), y = (s.pick === realR ? 2 : 0) + (s.len === realL ? 1 : 0), m = (mR === realR ? 2 : 0) + (mL === realL ? 1 : 0);
  $("#app").innerHTML = `<div class="card">${hud}${head}<div class="card" style="background:var(--panel)"><div class="label fine">Real result</div><h3 style="margin-top:2px">${RES[realR]}, ${Math.round(plies / 2)} moves${term === "Time forfeit" ? " (on time)" : ""}</h3><p class="fine">${esc(opening || eco)}</p><div class="bar2"><b class="b" style="width:${pb * 100}%"></b><b class="dr" style="width:${pd * 100}%"></b><b class="w" style="width:${pw * 100}%"></b></div><p class="fine" style="margin-top:6px">Model: White ${Math.round(pw * 100)}% · Draw ${Math.round(pd * 100)}% · Black ${Math.round(pb * 100)}%</p><div class="tiles"><div class="tile"><small>You</small><b>+${y}</b><span class="fine">${RES[s.pick]}, ${LEN[s.len].split(" ")[0].toLowerCase()}</span></div><div class="tile"><small>Model</small><b>+${m}</b><span class="fine">${RES[mR]}, ${LEN[mL].split(" ")[0].toLowerCase()}</span></div></div></div><div class="row" style="margin-top:12px"><button class="btn" id="next">${s.i >= 4 ? "See the final score" : "Next game"}</button></div></div>`;
  s.y = y; s.m = m;
}
function callLock() { const s = st, g = s.items[s.i], res = g[2], realR = res === 1 ? 2 : res === 0 ? 0 : 1; s.you += (s.pick === realR ? 2 : 0) + (s.len === lenOf(g[6]) ? 1 : 0); s.mod += ([g[11], g[10], g[9]].indexOf(Math.max(g[9], g[10], g[11])) === realR ? 2 : 0) + (g[12].indexOf(Math.max(...g[12])) === lenOf(g[6]) ? 1 : 0); s.phase = "reveal"; callRender(); }
function finish(title, you, mod, outOf, key, again) { bump(key, you); $("#app").innerHTML = `<div class="card"><h2>${ic("trophy")}${you > mod ? "You beat the model" : you === mod ? "A tie with the model" : "The model won"}</h2><div class="tiles"><div class="tile"><small>You, of ${outOf}</small><b>${you}</b></div><div class="tile"><small>Model</small><b>${mod}</b></div><div class="tile"><small>Your best</small><b>${bestOf(key)}</b></div></div><div class="row"><button class="btn" data-go="${again}">Play again</button><button class="btn ghost" data-go="home">Menu</button></div></div>`; }
function callNext() { const s = st; if (s.i >= 4) return finish("Call it", s.you, s.mod, 15, "call", "call"); s.i++; s.pick = null; s.len = null; s.phase = "ask"; callRender(); }
/* ---------- Predict who won (elite games) ---------- */
function eliteStart() {
  const gap = (x) => Math.abs(x.we - x.be), ok = (x) => (DIFF === "easy" ? gap(x) >= 100 : DIFF === "medium" ? gap(x) >= 40 && gap(x) < 140 : DIFF === "hard" ? gap(x) < 90 : gap(x) < 35);
  const all = E.games.filter((g) => g.moves && g.moves.length >= 44); let pool = all.filter(ok); if (pool.length < 6) pool = all;
  st = { game: "elite", items: shuffle(pool).slice(0, 3), i: 0, you: 0, mod: 0 }; eliteGame();
}
const CHK = [0, 20, 40], PTS = [3, 2, 1], leanOf = (ev) => (ev > 0.5 ? 2 : ev < -0.5 ? 0 : 1);
function eliteGame() {
  clearInterval(st.timer); const g = st.items[st.i]; Object.assign(st, { g, stage: 0, ply: 0, picks: [null, null, null], mpicks: [null, null, null], evs: [0, 0, 0], done: false });
  live = { c: new Chess(), color: "w", watch: true, sel: null, targets: [], last: null, lock: true, refresh() {}, onMove() {} }; st.mpicks[0] = g.p.indexOf(Math.max(...g.p)) === 0 ? 2 : g.p.indexOf(Math.max(...g.p)) === 1 ? 1 : 0; $("#app").className = "fresh"; eliteAsk();
}
function eliteBars() {
  const g = st.g, c = live.c, face = (n) => { const b = PBIO[norm(nice(n))]; return b && b.img ? `<img class="photo" style="width:34px;height:34px;border-width:2px" src="${esc(b.img.replace("http://", "https://"))}?width=80" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ic("user"); };
  const bar = (n, r, col) => `<div class="pbar"><div class="av" style="overflow:hidden">${face(n)}</div><div class="nm"><span><b>${esc(nice(n))}</b><small>${r}</small></span><span>${matHTML(c, col)}</span></div></div>`;
  return { top: bar(g.black, g.be, "b"), bottom: bar(g.white, g.we, "w") };
}
function eliteAsk() {
  const g = st.g, s = st.stage, ev = evalPos(live.c) / 100, mv = Math.ceil(st.ply / 2), pickRow = (cur) => `<div class="opts">${RES.map((r, k) => `<button class="opt ${cur === k ? "sel" : ""}" data-ep="${k}">${r}</button>`).join("")}</div>`;
  if (s > 0) { st.evs[s] = ev; st.mpicks[s] = leanOf(ev); }
  const top = `${chBack()}<div class="row" style="justify-content:space-between"><h2>${ic("trophy")}Predict who won</h2><span class="fine">Game ${st.i + 1} of 3 · you ${st.you} · model ${st.mod}</span></div><p class="fine" style="margin:0">${esc(g.event)}${/^\d{4}-/.test(g.date) ? " · " + esc(g.date) : ""}</p>`;
  const msg = s === 0 ? `<p class="sub">Before a single move: who wins? A correct call now is worth <b>3 points</b>.</p>${pickRow(st.picks[0])}<p class="fine">The model gives White ${Math.round(g.p[0] * 100)}%, Draw ${Math.round(g.p[1] * 100)}%, Black ${Math.round(g.p[2] * 100)}% (it never trained on this game).</p>` : `<p class="sub"><b>Move ${mv}.</b> The engine's evaluation: <b>${ev > 0 ? "White +" + ev.toFixed(1) : ev < 0 ? "Black +" + (-ev).toFixed(1) : "equal"}</b>. Who wins now? Worth <b>${PTS[s]} point${PTS[s] === 1 ? "" : "s"}</b>.</p>${pickRow(st.picks[s])}`;
  liveRender(top, `<div class="evrow">${s > 0 ? `<div class="evbar2"><i style="width:${wcOf(ev * 100).toFixed(0)}%"></i></div>` : ""}</div>${msg}`, eliteBars());
}
function eliteRun() {
  const g = st.g; clearInterval(st.timer); const target = st.stage < 2 ? CHK[st.stage + 1] : g.moves.length;
  liveRender(`<div class="row" style="justify-content:space-between"><h2>${ic("trophy")}Predict who won</h2><span class="fine">Game ${st.i + 1} of 3 · you ${st.you} · model ${st.mod}</span></div>`, `<div class="row" style="justify-content:center;margin-top:8px"><span class="fine" id="plyTxt">Watching the game…</span><button class="btn ghost" id="eskip">Skip ahead</button></div>`, eliteBars());
  st.timer = setInterval(() => { if (st.game !== "elite") return clearInterval(st.timer); if (st.ply >= target) { clearInterval(st.timer); if (st.stage < 2) { st.stage++; return eliteAsk(); } return eliteReveal(); } const m = live.c.move(g.moves[st.ply]); live.last = [m.from, m.to]; Snd.move(m, live.c); st.ply++; liveRender(`<div class="row" style="justify-content:space-between"><h2>${ic("trophy")}Predict who won</h2><span class="fine">Game ${st.i + 1} of 3 · you ${st.you} · model ${st.mod}</span></div>`, `<div class="row" style="justify-content:center;margin-top:8px"><span class="fine">Move ${Math.ceil(st.ply / 2)}</span><button class="btn ghost" id="eskip">Skip ahead</button></div>`, eliteBars()); }, 520);
}
function eliteReveal() {
  const g = st.g, real = g.result === "1-0" ? 2 : g.result === "0-1" ? 0 : 1; let y = 0, m = 0; for (let k = 0; k < 3; k++) { if (st.picks[k] === real) y += PTS[k]; if (st.mpicks[k] === real) m += PTS[k]; } st.you += y; st.mod += m; Snd.end(y >= m);
  const won = y > m, over = `<div class="endov ${won ? "win" : y === m ? "draw" : "loss"}">${won ? Array.from({ length: 22 }, (_, i) => `<i class="conf" style="left:${(i * 41) % 100}%;background:${["#e8c35a", "#5ee6a8", "#ff8a3d", "#fff"][i % 4]};animation-delay:${(i % 8) * 0.2}s"></i>`).join("") : ""}${endTop(won ? "win" : y === m ? "draw" : "loss")}<h3>${real === 2 ? "White won" : real === 0 ? "Black won" : "A draw"}</h3><p class="fine" style="color:#ddd">${esc(nice(g.white))} ${g.result === "1/2-1/2" ? "½-½" : g.result} ${esc(nice(g.black))} · ${Math.ceil(g.plies / 2)} moves</p><p style="margin:0">You <b>+${y}</b> · Model <b>+${m}</b></p><div class="row" style="justify-content:center"><button class="btn" id="enextg">${st.i >= 2 ? "See the final score" : "Next game"}</button></div></div>`;
  liveRender(`<div class="row" style="justify-content:space-between"><h2>${ic("trophy")}Predict who won</h2><span class="fine">Game ${st.i + 1} of 3 · you ${st.you} · model ${st.mod}</span></div>`, `<p class="fine" style="text-align:center">Your calls: ${st.picks.map((p, k) => (p == null ? "–" : RES[p].split(" ")[0]) + (p === real ? " ✓" : "")).join(" · ")}</p>`, eliteBars(), { over });
}


/* ---------- Guess the next move / Recognize the game (elite games with full moves) ---------- */
function nextStart() { st = { game: "next", streak: 0 }; nextQ(); }
function nextQ() {
  const g = rnd(EM), lo = dpick(8, 14, 20, 28), hi = dpick(26, 56, 76, 88), ply = lo + Math.floor(Math.random() * Math.max(4, Math.min(hi, g.moves.length - 2) - lo)), c = fenOf(g.moves.slice(0, ply)), real = g.moves[ply], nOpt = dpick(3, 4, 5, 6) - 1, legal = c.moves().filter((m) => m !== real);
  const plaus = legal.filter((m) => /x|\+/.test(m) || /^[NBRQ]/.test(m)), dist = shuffle(DIFF === "elite" || DIFF === "hard" ? plaus : legal).slice(0, nOpt);
  while (dist.length < nOpt && dist.length < legal.length) { const m = rnd(legal); if (!dist.includes(m)) dist.push(m); }
  const lastMv = (() => { const h = c.history({ verbose: true }); return h.length ? [h[h.length - 1].from, h[h.length - 1].to] : null; })();
  st.q = { g, ply, c, real, opts: shuffle([real, ...dist]), chosen: null, last: lastMv }; nextRender();
}
function nextRender() {
  const q = st.q, g = q.g, who = q.c.turn() === "w" ? g.white : g.black, rev = q.chosen != null;
  $("#app").innerHTML = `<div class="card">${backRow("Guess the next move", "arrow", `Streak ${st.streak} · best ${bestOf("next")}`)}<p class="sub"><b>${esc(nice(who))}</b> (${q.c.turn() === "w" ? "White" : "Black"}) is to move at move ${Math.floor(q.ply / 2) + 1}. ${esc(g.event)}, ${esc(g.date.slice(0, 4))}. What did they play?</p>${boardHTML(q.c, { flip: q.c.turn() === "b", last: q.last })}
  <div class="opts">${q.opts.map((m, k) => `<button class="opt ${rev ? (m === q.real ? "ok" : m === q.chosen ? "no" : "") : ""}" data-nm="${k}" ${rev ? "disabled" : ""}>${esc(m)}</button>`).join("")}</div>${rev ? `<div class="row"><b>${q.chosen === q.real ? "Yes!" : "It was " + esc(q.real) + "."}</b><span class="fine">${esc(nice(g.white))} v ${esc(nice(g.black))}, ${esc(g.result)}</span><button class="btn" id="nmnext">Next</button></div>` : ""}</div>`;
}
const FREQ = (() => { const m = {}; EM.forEach((g) => { m[g.white] = (m[g.white] || 0) + 1; m[g.black] = (m[g.black] || 0) + 1; }); return Object.keys(m).sort((a, b) => m[b] - m[a]); })();
function recogStart() { st = { game: "recog", streak: 0 }; recogQ(); }
function recogQ() {
  const g = rnd(EM), color = Math.random() < 0.5 ? "white" : "black", ans = g[color], k = dpick(3, 4, 5, 6) - 1, plies = dpick(20, 16, 12, 8), famous = (DIFF === "easy" ? FREQ.slice(0, 40) : DIFF === "medium" ? FREQ.slice(0, 120) : FREQ), names = shuffle(famous.filter((n) => n !== ans && n !== g[color === "white" ? "black" : "white"])).slice(0, k), c = fenOf(g.moves.slice(0, plies));
  st.q = { g, color, ans, c, plies, opts: shuffle([ans, ...names]), chosen: null }; recogRender();
}
function recogRender() {
  const q = st.q, g = q.g, rev = q.chosen != null, other = q.color === "white" ? g.black : g.white;
  $("#app").innerHTML = `<div class="card">${backRow("Recognize the game", "eye", `Streak ${st.streak} · best ${bestOf("recog")}`)}<p class="sub">The first ${q.plies / 2} moves of a real game from ${esc(g.kind)}. Who played ${q.color === "white" ? "White" : "Black"}?${rev ? ` (${esc(g.event)}, ${esc(g.date)})` : ""}</p>${boardHTML(q.c, {})}<div class="moves">${g.moves.slice(0, q.plies).map((m, i) => (i % 2 ? "" : Math.floor(i / 2) + 1 + ". ") + m).join(" ")}</div>
  <div class="opts">${q.opts.map((n, k) => `<button class="opt ${rev ? (n === q.ans ? "ok" : n === q.chosen ? "no" : "") : ""}" data-rc="${k}" ${rev ? "disabled" : ""}>${esc(nice(n))}</button>`).join("")}</div>${rev ? `<div class="row"><b>${q.chosen === q.ans ? "Yes!" : "It was " + esc(nice(q.ans)) + "."}</b><span class="fine">against ${esc(nice(other))}</span><button class="btn" id="rcnext">Next</button></div>` : ""}</div>`;
}
/* ---------- Blunder or fine? (real Stockfish evaluations from Lichess games) ---------- */
const CLS = [["blunder", "Blunder"], ["mistake", "Mistake"], ["inaccuracy", "Inaccuracy"], ["fine", "Fine"]];
function blunderStart() { st = { game: "blunder", streak: 0 }; blunderQ(); }
function blunderQ() { const ok = DIFF === "easy" ? (q) => q.cls === "blunder" || q.cls === "fine" : DIFF === "medium" ? (q) => q.cls !== "inaccuracy" : DIFF === "hard" ? () => true : (q) => q.elo >= 1900; let q; for (let k = 0; k < 60; k++) { q = rnd(EV); if (ok(q)) break; } st.q = { ...q, c: fenOf(q.moves.slice(0, -1)), chosen: null, kinds: DIFF === "easy" ? ["blunder", "fine"] : DIFF === "medium" ? ["blunder", "mistake", "fine"] : ["blunder", "mistake", "inaccuracy", "fine"] }; blunderRender(); }
function blunderRender() {
  const q = st.q, rev = q.chosen != null, side = q.c.turn() === "w" ? "White" : "Black";
  $("#app").innerHTML = `<div class="card">${backRow("Blunder or fine?", "warn", `Streak ${st.streak} · best ${bestOf("blunder")}`)}<p class="sub">${side} (a ${q.elo}-rated game) plays <b>${esc(q.san)}</b>. Stockfish checked it. How good was it?</p>${boardHTML(q.c, { flip: q.c.turn() === "b" })}<div class="opts">${CLS.filter(([k]) => q.kinds.includes(k)).map(([k, n]) => `<button class="opt ${rev ? (k === q.cls ? "ok" : k === q.chosen ? "no" : "") : ""}" data-bl="${k}" ${rev ? "disabled" : ""}>${n}</button>`).join("")}</div>
  ${rev ? `<div class="row"><b>${q.chosen === q.cls ? "Right!" : "It was " + CLS.find((x) => x[0] === q.cls)[1].toLowerCase() + "."}</b><span class="fine">The evaluation fell by ${(Math.max(0, q.loss) / 100).toFixed(1)} pawns.</span><button class="btn" id="blnext">Next</button></div>` : `<p class="fine">Blunder: loses 3+ pawns of evaluation. Mistake: 1.5 to 3. Inaccuracy: 0.7 to 1.5. Fine: under 0.25.</p>`}</div>`;
}
/* ---------- Opening quiz and trainer ---------- */
function openStart() { st = { game: "open", streak: 0 }; openNext(); }
function openNext() {
  const sorted = OPEN.slice().sort((a, b) => b.n - a.n), pool = DIFF === "easy" ? sorted.slice(0, 60) : DIFF === "medium" ? sorted.slice(0, 200) : DIFF === "hard" ? sorted : sorted.slice(-260), o = rnd(pool), fam = (n) => n.split(":")[0], same = OPEN.filter((x) => x.name !== o.name && x.eco[0] === o.eco[0]), others = shuffle(same.filter((x) => fam(x.name) !== fam(o.name))).slice(0, 2).concat(shuffle(same.filter((x) => fam(x.name) === fam(o.name))).slice(0, DIFF === "easy" ? 0 : 1));
  while (others.length < dpick(2, 3, 3, 3)) others.push(rnd(OPEN.filter((x) => x.name !== o.name && !others.includes(x))));
  st.q = { o, opts: shuffle([o, ...others.slice(0, dpick(2, 3, 3, 3))]), chosen: null, c: (() => { const c = new Chess(); c.load_pgn(o.pgn); return c; })() }; openRender();
}
function openRender() {
  const q = st.q, o = q.o, rev = q.chosen != null;
  $("#app").innerHTML = `<div class="card">${backRow("Name the opening", "book", `Streak ${st.streak} · best ${bestOf("open")}`)}${boardHTML(q.c, {})}<div class="moves">${esc(o.pgn)}</div><div class="opts">${q.opts.map((x, k) => `<button class="opt ${rev ? (x === o ? "ok" : x === q.chosen ? "no" : "") : ""}" data-o="${k}" ${rev ? "disabled" : ""}>${esc(x.name)}</button>`).join("")}</div>${rev ? `<div class="row"><b>${q.chosen === o ? "Right!" : "It was " + esc(o.name) + "."}</b><span class="fine">ECO ${esc(o.eco)} · played in ${o.n.toLocaleString()} of the sample's games</span><button class="btn" id="onext">${q.chosen === o ? "Next" : "Try again"}</button></div>` : ""}</div>`;
}
/* interactive boards: click a piece, click a square */
const Mix = Object.assign({ fx: 1, music: 0.6, voice: 0.9, say: false }, store.get("mix", {}));
const Snd = { ctx: null, master: null, mg: null, on: store.get("snd", true), mus: store.get("mus", true), timer: null, step: 0, nextT: 0,
  init() { if (this.ctx) { if (this.ctx.state === "suspended") this.ctx.resume(); return true; } try { const c = this.ctx = new (window.AudioContext || window.webkitAudioContext)(); this.master = c.createGain(); const lp = c.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 7000; const dl = c.createDelay(); dl.delayTime.value = 0.22; const fb = c.createGain(); fb.gain.value = 0.3; const wet = c.createGain(); wet.gain.value = 0.2; this.master.connect(lp); lp.connect(c.destination); lp.connect(dl); dl.connect(fb); fb.connect(dl); dl.connect(wet); wet.connect(c.destination); this.mg = c.createGain(); this.mg.gain.value = 0.0001; this.mg.connect(this.master); this.remix(); return true; } catch (e) { return false; } },
  remix() { if (this.master) this.master.gain.value = this.on ? Mix.fx : 0; if (this.mg && this.timer) this.mg.gain.setTargetAtTime(Mix.music * 0.9, this.ctx.currentTime, 0.1); store.set("mix", Mix); },
  tone(f, d, v, type, when, dest) { if (!this.on || !this.init()) return; try { const c = this.ctx, o = c.createOscillator(), g = c.createGain(), t0 = c.currentTime + (when || 0); o.type = type || "triangle"; o.frequency.value = f; g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(v || 0.12, t0 + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t0 + d); o.connect(g); g.connect(dest || this.master); o.start(t0); o.stop(t0 + d + 0.02); } catch (e) { /* no audio */ } },
  noise(d, f0, f1, v, when) { if (!this.on || !this.init()) return; try { const c = this.ctx, t0 = c.currentTime + (when || 0), len = Math.floor(c.sampleRate * d), b = c.createBuffer(1, len, c.sampleRate), x = b.getChannelData(0); for (let i = 0; i < len; i++) x[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2); const s = c.createBufferSource(); s.buffer = b; const f = c.createBiquadFilter(); f.type = "bandpass"; f.Q.value = 1.2; f.frequency.setValueAtTime(f0, t0); f.frequency.exponentialRampToValueAtTime(f1, t0 + d); const g = c.createGain(); g.gain.value = v; s.connect(f); f.connect(g); g.connect(this.master); s.start(t0); } catch (e) { /* no audio */ } },
  buzz(ms) { try { if (this.on && navigator.vibrate && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) navigator.vibrate(ms); } catch (e) { /* no haptics */ } },
  /* every kind of move has its own sound, and none of them talks: a wooden tap, a sharper clack for a capture, two taps and a slide
     for castling, a rising sparkle for a promotion, a short two-note alert for check, and a deep hit with a falling chord for mate */
  tap(when = 0, pitch = 1) { this.noise(0.035, 2600 * pitch, 1300 * pitch, 0.07, when); this.tone(200 * pitch, 0.07, 0.1, "sine", when); },
  move(mv, c) {
    if (!this.on) return; const fl = (mv && mv.flags) || "", cap = mv && (mv.captured || /e/.test(fl)), castle = /[kq]/.test(fl), promo = mv && mv.promotion;
    const mate = c && c.in_checkmate && c.in_checkmate(), check = !mate && c && c.in_check && c.in_check();
    if (castle) { this.tap(0, 1); this.noise(0.16, 700, 1900, 0.025, 0.03); this.tap(0.11, 0.85); this.buzz([8, 60, 8]); }
    else if (cap) { this.noise(0.08, 3400, 900, 0.1); this.tone(140, 0.14, 0.17, "triangle"); this.tone(1250, 0.025, 0.035, "square"); this.buzz(18); }
    else { this.tap(); this.buzz(8); }
    if (promo) [523, 659, 784, 1047].forEach((f, k) => { this.tone(f, 0.16, 0.08, "sine", 0.08 + k * 0.06); if (k === 3) this.noise(0.25, 5000, 9000, 0.02, 0.26); });
    if (mate) { this.tone(82, 0.9, 0.22, "sine", 0.1); this.noise(0.5, 300, 120, 0.05, 0.1); [392, 330, 262, 196].forEach((f, k) => this.tone(f, 0.55, 0.11, "triangle", 0.25 + k * 0.14)); this.noise(1.4, 1800, 5000, 0.015, 0.4); this.buzz([30, 60, 90]); }
    else if (check) { this.tone(880, 0.09, 0.07, "sine", 0.07); this.tone(1175, 0.12, 0.07, "sine", 0.15); this.buzz(20); }
  },
  end(win) { if (!this.on) return; [0, 0.12, 0.24, 0.36].forEach((d, k) => this.tone(win ? [392, 494, 659, 784][k] : [330, 262, 220, 196][k], 0.34, 0.14, "triangle", d)); if (win) this.noise(1.2, 600, 2200, 0.04); this.buzz(win ? [20, 40, 20] : 60); },
  ok() { if (this.on) { this.tone(523, 0.12, 0.12); this.tone(784, 0.18, 0.12, "triangle", 0.1); } this.buzz(15); }, bad() { if (this.on) { this.tone(160, 0.25, 0.15, "sawtooth"); } this.buzz(50); }, tick() { this.tone(900, 0.03, 0.06, "sine"); },
  /* a calm generative piano-like loop: slow arpeggios over four chords, played live, nothing is downloaded */
  musicStart() { if (!this.on || !this.mus || !this.init()) return; if (!this.timer) { this.step = 0; this.nextT = this.ctx.currentTime + 0.1; this.timer = setInterval(() => this.sched(), 300); this.sched(); } this.mg.gain.cancelScheduledValues(this.ctx.currentTime); this.mg.gain.setTargetAtTime(Mix.music * 0.9, this.ctx.currentTime, 0.6); },
  musicStop() { if (this.mg && this.ctx) { this.mg.gain.cancelScheduledValues(this.ctx.currentTime); this.mg.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.25); } clearInterval(this.timer); this.timer = null; },
  sched() { const spb = 60 / 66, CH = [[57, 60, 64, 69], [53, 57, 60, 65], [48, 55, 60, 64], [55, 59, 62, 67]], c = this.ctx; if (this.nextT < c.currentTime) this.nextT = c.currentTime + 0.05; while (this.nextT < c.currentTime + 1.2) { const ch = CH[this.step % 4], t0 = this.nextT, f = (n) => 440 * Math.pow(2, (n - 69) / 12); [0, 1, 2, 3, 2, 1, 3, 2].forEach((k, i) => { const tt = t0 + i * spb / 2; this.tone(f(ch[k] + (i % 5 === 4 ? 12 : 0)), spb * 1.6, 0.03, "sine", tt - c.currentTime, this.mg); this.tone(f(ch[k]) * 2, spb * 0.6, 0.008, "triangle", tt - c.currentTime, this.mg); }); this.tone(f(ch[0] - 12), spb * 3.5, 0.05, "sine", t0 - c.currentTime, this.mg); this.step++; this.nextT += spb * 4; } } };
const Voice = { say(text) { const kk = { "You win": "win", "You lost": "loss", "Draw": "draw", "Checkmate": "mate" }[text], cl = kk && coachId() !== "pip" && COACH_LINES[coachId()][kk], pp = cl ? [kk === "loss" ? "sad" : kk === "draw" ? "calm" : "wow", cl[0]] : typeof PIP_POP !== "undefined" && PIP_POP[text]; if (pp) { pipPop(pp[1], pp[0]); if (Mix.say && Snd.on && PIPV.on) { AIVoice.play(pp[1], { voice: COACHES[coachId()].voice, volume: Mix.voice }).then((a) => { if (!a) AIVoice.play(text, { voice: COACHES[coachId()].voice, volume: Mix.voice }); }); } return; } if (!Mix.say || !Snd.on) return; AIVoice.play(text, { voice: COACHES[coachId()].voice, volume: Mix.voice }); }   /* recorded clips only, never the device voice */, device(text) { if (!window.speechSynthesis) return; try { const u = new SpeechSynthesisUtterance(text), vs = speechSynthesis.getVoices(); u.volume = Mix.voice; u.rate = 1.02; const v = vs.find((x) => /^en/i.test(x.lang) && /Samantha|Google US|Daniel|Natural|Aria|Alex/i.test(x.name)) || vs.find((x) => /^en/i.test(x.lang)); if (v) u.voice = v; speechSynthesis.cancel(); speechSynthesis.speak(u); } catch (e) { /* no voice */ } } };
document.addEventListener("visibilitychange", () => { if (!Snd.ctx) return; if (document.hidden) Snd.ctx.suspend(); else if (Snd.on) Snd.ctx.resume(); });
document.addEventListener("pointerdown", () => { if (Snd.on && Snd.mus && !Snd.timer) Snd.musicStart(); }, { once: true });
let live = null;   // { c, color, onMove(move) -> bool, sel, targets, last }
function liveRender(extraTop, extraBottom, bars, opts = {}) {
  const L = live, app = $("#app"); if (!L.id) L.id = ++LIVEID; let card = app.querySelector("[data-live]");
  const bo = { flip: L.color === "b", play: !L.watch, color: L.color, sel: L.sel, targets: L.targets, caps: L.caps, last: L.last };
  if (!card || card.dataset.live !== String(L.id)) {
    app.innerHTML = `<div class="card" data-live="${L.id}"><div id="lvTop"></div><div id="lvMoves"></div><div id="lvB1"></div>${opts.say != null ? `<div id="lvSay" aria-live="polite"></div>` : ""}<div class="lvwrap" id="lvWrap"><div id="lvBoard">${boardHTML(L.c, bo)}</div><div id="lvOver"></div></div><div id="lvB2"></div><div id="lvBottom"></div></div>`; L.flipped = bo.flip; L.lastKey = (L.last || []).join();
  } else if (L.flipped !== bo.flip) { $("#lvBoard").innerHTML = boardHTML(L.c, bo); L.flipped = bo.flip; } else boardUpdate(L.c, bo, L);
  setPart("lvTop", extraTop); setPart("lvB1", bars ? bars.top : ""); if (opts.say != null) setPart("lvSay", opts.say); setPart("lvB2", bars ? bars.bottom : ""); setPart("lvBottom", extraBottom); setPart("lvOver", opts.over || "");
  if (opts.moves !== false) { const h = movesHTML(L.c); const el = $("#lvMoves"); if (el && el._h !== h) { el.className = "mvbar"; el.innerHTML = h; el._h = h; el.scrollLeft = el.scrollWidth; } } else { const el = $("#lvMoves"); if (el) el.innerHTML = ""; }
}
const setPart = (id, h) => { const el = document.getElementById(id); if (el && el._h !== h) { el.innerHTML = h; el._h = h; } };
let LIVEID = 0;
const sqEl = (sq) => document.querySelector('#bd [data-sq="' + sq + '"]');
function boardUpdate(c, o, L) {
  document.querySelectorAll("#bd i").forEach((el) => {
    const sq = el.dataset.sq, p = c.get(sq), dark = el.classList.contains("d"), own = o.play && p && o.color && p.color === o.color;
    const cls = (dark ? "d" : "l") + (o.sel === sq ? " sel" : "") + (o.targets && o.targets.includes(sq) ? " tgt" : "") + (o.caps && o.caps.includes(sq) ? " cap" : "") + (o.last && o.last.includes(sq) ? " last" : "");
    if (el.className !== cls) el.className = cls; if (own) { if (el.dataset.own !== "1") el.dataset.own = "1"; } else if (el.dataset.own) delete el.dataset.own;
    let pz = el.querySelector(".pcz"); const want = p ? "pcz pc-" + p.color + p.type : "";
    if (!p) { if (pz) pz.remove(); } else if (!pz) { pz = document.createElement("b"); pz.className = want; el.insertBefore(pz, el.firstChild); } else if (pz.className.replace(" slide", "") !== want) pz.className = want;
  });
  const key = (o.last || []).join();
  if (L && key !== L.lastKey) { mkClear(document.getElementById("bd")); L.lastKey = key; if (o.last && !L.skipAnim) { const [a, b] = o.last, from = sqEl(a), to = sqEl(b), pz = to && to.querySelector(".pcz"); if (from && pz) { const fr = from.getBoundingClientRect(), tr = to.getBoundingClientRect(); pz.style.transform = `translate(${fr.left - tr.left}px,${fr.top - tr.top}px)`; pz.getBoundingClientRect(); pz.classList.add("slide"); pz.style.transform = "none"; setTimeout(() => { pz.classList.remove("slide"); }, 220); } } L.skipAnim = false; }
}
/* the list of moves, and the material count */
function movesHTML(c, cur) { const h = c.history(); let s = ""; h.forEach((m, i) => { if (i % 2 === 0) s += `<span class="n">${i / 2 + 1}.</span>`; s += `<span class="m ${cur === i + 1 || (cur == null && i === h.length - 1) ? "cur" : ""}" ${cur != null ? `data-ply="${i + 1}"` : ""}>${esc(m)}</span>`; }); return s; }
const PV = { p: 1, n: 3, b: 3, r: 5, q: 9 };
function matHTML(c, side) { const start = { p: 8, n: 2, b: 2, r: 2, q: 1 }, have = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } }; c.board().forEach((r) => r.forEach((p) => { if (p && p.type !== "k") have[p.color][p.type]++; }));
  const other = side === "w" ? "b" : "w", took = ["q", "r", "b", "n", "p"].map((k) => Math.max(0, start[k] - have[other][k] - (k === "p" ? 0 : 0))), score = (col) => Object.keys(PV).reduce((a, k) => a + PV[k] * have[col][k], 0), diff = score(side) - score(other);
  const icons = ["q", "r", "b", "n", "p"].map((k, i) => `<b class="mp pc-${other}${k}"></b>`.repeat(took[i])).join(""); return `<span class="mat">${icons}${diff > 0 ? `<b>+${diff}</b>` : ""}</span>`; }
const fmtClk = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };
const pbar = (icn, name, sub, c, side, clk) => `<div class="pbar"><div class="av">${icn === "robot" && st && st.game === "ai" && st.level ? `<span class="pbface">${oppFace(LVC[st.level], st.think ? "hmm" : "calm")}</span>` : ic(icn)}</div><div class="nm"><span><b>${name}</b><small>${sub}</small></span><span>${matHTML(c, side)}</span></div>${clk ? `<span class="clk" data-clk-side="${side}">${fmtClk(clk)}</span>` : ""}</div>`;
/* the four pieces a pawn can become, over the board; tapping anywhere else takes the move back */
function promoAsk(L, sq) {
  const wrap = document.getElementById("lvWrap"); if (!wrap) return; document.getElementById("promo")?.remove();
  const box = Object.assign(wrap.appendChild(document.createElement("div")), { id: "promo" });
  box.innerHTML = `<div role="dialog" aria-label="Choose the new piece">${[["q", "Queen"], ["r", "Rook"], ["b", "Bishop"], ["n", "Knight"]].map(([k, n]) => `<button type="button" data-promo="${k}" aria-label="${n}"><b class="pcz pc-${L.color}${k}"></b><small>${n}</small></button>`).join("")}</div>`;
  box.addEventListener("click", (e) => { e.stopPropagation(); const t = e.target.closest("[data-promo]"); box.remove(); if (live !== L) return; if (t) { L.promo = t.dataset.promo; liveClick(sq); } else { L.sel = null; L.targets = []; L.caps = []; L.refresh(); } });
}
function liveClick(sq) {
  if (live && document.querySelector(".dghost")) live.skipAnim = true;
  const L = live; if (!L || L.lock) return; const c = L.c, p = c.get(sq);
  if (L.sel && L.targets.includes(sq) && !L.promo && c.moves({ square: L.sel, verbose: true }).some((m) => m.to === sq && m.promotion)) return promoAsk(L, sq);
  if (L.sel && L.targets.includes(sq)) { const mv = c.move({ from: L.sel, to: sq, promotion: L.promo || "q" }); L.promo = null; L.sel = null; L.targets = []; L.caps = []; if (mv) { L.last = [mv.from, mv.to]; Snd.move(mv, c); L.onMove(mv); } return; }
  if (p && p.color === L.color) { L.sel = sq; const ms = c.moves({ square: sq, verbose: true }); L.targets = ms.map((m) => m.to); L.caps = ms.filter((m) => m.captured || /e/.test(m.flags)).map((m) => m.to); L.refresh(); } else { L.sel = null; L.targets = []; L.caps = []; L.refresh(); }
}
/* ---------- Pip's opening gym: Pip plays a random opening (its main line, then real master choices), you get a random colour.
   Masters' moves and anything Stockfish calls fine are accepted; a real mistake is taken back and Pip shows what to play. ---------- */
function trainerStart() { gymStart(); }
const GYM_LEN = 10;   /* moves you play per opening */
/* the opening's name as the game goes: a banner when it changes, the trail of names, and Pip tells the story of each new family */
function gymName(me, nm) {
  if (!nm || nm === me.name) return; const fam = (x) => (x || "").split(":")[0].trim(), newFam = fam(nm) !== fam(me.name); me.name = nm; me.trail = me.trail || [];
  const parts = nm.split(/:\s*|,\s*/); me.trail = parts; me.flash = Date.now();
  const S = openStory(nm); if (newFam && S && me.told !== S.name) { me.told = S.name; me.story = S.origin; me.storyTill = me.moves + 2; setTimeout(() => { if (st === me) pipSay(S.origin); }, 900); }
}
/* the engine's verdict on the position, for the bar under the name */
function gymEval(me) { const fen = live.c.fen(); if (live.c.game_over()) return; Sf.analyse(fen, { depth: 12, ms: 700 }).then((l) => { if (st !== me || !live || live.c.fen() !== fen || !l.length) return; me.ev = lineW(l[0], live.c.turn()); gymPaintEval(); }).catch(() => {}); }
function gymPaintEval() {
  const me = st, el = document.getElementById("gymEv"); if (!el || !me.ev) return; const w = me.ev.w, mineW = live.color === "w" ? w : 100 - w;
  el.querySelector(".gevw").style.width = w + "%"; el.querySelector(".gevt").textContent = fmtEv(me.ev); el.querySelector(".gevt").className = "gevt " + (w >= 50 ? "onw" : "onb");
  el.querySelector(".gevs").textContent = mineW >= 70 ? "You're doing great" : mineW >= 55 ? "You're a bit better" : mineW > 45 ? "Level" : mineW > 30 ? "Pip is a bit better" : "Pip is clearly better";
}
function gymStart() {
  clearInterval(st.timer); const pool = OPEN_STORY.filter((s) => !/Bongcloud/.test(s.name)), S = pool[Math.floor(Math.random() * pool.length)], color = Math.random() < 0.5 ? "w" : "b", tot = store.get("gym_tot", { n: 0, book: 0 });
  st = { game: "gym", S, line: S.line.split(" "), color, moves: 0, sc: { book: 0, ok: 0, fix: 0 }, msg: `Let's go. I picked an opening and you're ${color === "w" ? "White" : "Black"}. Play the best lines you know. If you slip, I'll stop you and show you the move.`, mood: "happy", hint: null, name: "", over: false, tot };
  live = { c: new Chess(), color, sel: null, targets: [], last: null, lock: false, refresh: gymPaint, onMove: gymUser };
  $("#app").className = "fresh"; gymPaint(); pipSay(pipPick("start", 1)); if (color === "b") gymPip();
}
const gymPick = (moves) => { const ok = moves.filter((m, k) => k === 0 || (m.white + m.draws + m.black) / moves.reduce((a, x) => a + x.white + x.draws + x.black, 0) >= 0.06), w = ok.map((m) => m.white + m.draws + m.black), t = w.reduce((a, b) => a + b, 0); let r = Math.random() * t; for (let k = 0; k < ok.length; k++) { r -= w[k]; if (r <= 0) return ok[k]; } return ok[0]; };
async function gymPip() {
  const me = st, L = live, c = L.c; L.lock = true; st.think = true; gymPaint(); const fen = c.fen(), h = c.history();
  const onLine = h.length < me.line.length && h.every((m, k) => m === me.line[k]); let san = onLine ? me.line[h.length] : null;
  const d = await exFetch(fen); if (st !== me || live !== L) return; if (d && d.opening && d.opening.name) gymName(me, d.opening.name);
  if (!san && d && d.moves.length) san = gymPick(d.moves).san;
  if (!san) { const ln = await Sf.analyse(fen, { depth: 12, ms: 900 }).catch(() => []); if (st !== me || live !== L) return; if (ln.length) san = uciSan(fen, ln[0].pv[0]); }
  await new Promise((r) => setTimeout(r, 900 + Math.random() * 900)); if (st !== me || live !== L) return;
  const m = san ? c.move(san) : null; st.think = false; if (!m) { L.lock = false; return gymPaint(); }
  L.last = [m.from, m.to]; Snd.move(m, c); L.lock = false; const d2 = EX.cache[c.fen()]; if (d2 && d2.opening && d2.opening.name) gymName(me, d2.opening.name); gymEval(me);
  if (c.game_over()) return gymEnd(); gymPaint(); exFetch(c.fen()).then((d3) => { if (st === me && d3 && d3.opening && d3.opening.name && d3.opening.name !== me.name) { gymName(me, d3.opening.name); gymPaint(); } });   /* warm the cache for your reply */
}
async function gymUser(mv) {
  const me = st, L = live, c = L.c; L.lock = true; const back = c.undo(), fenB = c.fen(); c.move(back); const fenA = c.fen(), san = mv.san; mkClear(document.getElementById("bd"));
  if (me.hint) { if (san === me.hint.san) { me.hint = null; me.sc.fix++; me.say = "best"; me.msg = `${san}. That's the one. Now you'll remember it.`; me.mood = "happy"; return gymAccept(me); } c.undo(); L.last = null; me.msg = `Not that either. Play ${me.hint.san}: follow the arrow.`; me.mood = "hmm"; L.lock = false; gymPaint(); return gymArrow(); }
  me.msg = "Checking your move…"; me.mood = "hmm"; gymPaint();
  const d = await exFetch(fenB); if (st !== me) return; const tot = d ? d.moves.reduce((a, x) => a + x.white + x.draws + x.black, 0) : 0, hit = d && d.moves.find((x) => x.san === san), n = hit ? hit.white + hit.draws + hit.black : 0;
  if (hit && n >= 10 && n / tot >= 0.02) { me.sc.book++; me.msg = `${san}: theory. ${n.toLocaleString()} master games went this way${hit === d.moves[0] ? ", it's their favourite" : ""}.`; me.mood = "happy"; me.say = "best"; return gymAccept(me); }
  const [a, b] = await Promise.all([Sf.analyse(fenB, { multipv: 3, depth: 14, ms: 1500 }), Sf.analyse(fenA, { multipv: 1, depth: 14, ms: 1200 })].map((p) => p.catch(() => null))); if (st !== me) return;
  if (!a || !a.length) { me.sc.ok++; me.msg = `${san}. I couldn't check it with the engine, so it counts.`; return gymAccept(me); }
  const tb = new Chess(fenB).turn(), la = a.map((x) => lineW(x, tb)), pov = (w) => (tb === "w" ? w : 100 - w), uci = mv.from + mv.to + (mv.promotion || ""), inTop = la.find((x) => x.pv[0] === uci);
  const after = inTop ? pov(inTop.w) : b && b.length ? pov(lineW(b[0], new Chess(fenA).turn()).w) : pov(la[0].w), loss = Math.max(0, pov(la[0].w) - after);
  if (loss <= 4) { me.sc.ok++; me.msg = `${san}. Not the main theory, but it's fine: the engine barely minds.`; me.mood = "calm"; me.say = "good"; return gymAccept(me); }
  const best = d && d.moves.length && d.moves[0].white + d.moves[0].draws + d.moves[0].black >= 10 ? d.moves[0].san : uciSan(fenB, la[0].pv[0]), bm = new Chess(fenB).move(best);
  c.undo(); L.last = null; me.hint = { san: best, from: bm.from, to: bm.to }; me.mood = loss > 15 ? "shock" : "sad";
  me.msg = `Stop! ${san} ${loss > 15 ? "is a real mistake" : "isn't good here"}: it costs about ${Math.round(loss)}% of your winning chances. ${d && d.moves[0] && d.moves[0].san === best ? "Masters play" : "The engine wants"} ${best}. Your turn: play it.`;
  try { Snd.bad(); } catch (e) { /* quiet */ } pipSay(pipPick(loss > 15 ? "blunder" : "mistake", me.moves)); L.lock = false; gymPaint(); gymArrow();
}
function gymArrow() { const H = st.hint, bd = document.getElementById("bd"); if (!H || !bd) return; const f = live.color === "b"; mkToggle(mkSvg(bd), rvSq(H.from, f), rvSq(H.to, f), "b"); }
function gymAccept(me) { me.moves++; { const dd = EX.cache[live.c.fen()]; if (dd && dd.opening && dd.opening.name) gymName(me, dd.opening.name); else exFetch(live.c.fen()).then((d4) => { if (st === me && d4 && d4.opening && d4.opening.name) { gymName(me, d4.opening.name); gymPaint(); } }); } gymEval(me); pipSay(pipPick(me.say || "good", me.moves)); if (me.moves >= GYM_LEN || live.c.game_over()) return gymEnd(); live.lock = false; gymPaint(); gymPip(); }
function gymEnd() {
  const me = st; me.over = true; live.lock = true; const s = me.sc, tot = me.tot; tot.n++; tot.book += s.book; store.set("gym_tot", tot);
  me.mood = s.fix === 0 ? "wow" : s.fix <= 2 ? "happy" : "calm"; me.msg = s.fix === 0 ? `Clean! ${s.book} theory moves and not one slip. You know the ${me.S.name}.` : `Done. ${s.book} theory moves, ${s.ok} fine ones, and ${s.fix} I had to fix. Next time those ${s.fix} will be automatic.`;
  if (s.fix === 0) Snd.end(true); pipSay(pipPick(s.fix === 0 ? "great_game" : s.fix <= 2 ? "ok_game" : "rough_game", tot.n)); gymPaint();
}
function gymPaint() {
  const me = st, L = live; if (!L || me.game !== "gym") return; const c = L.c, opp = L.color === "w" ? "b" : "w";
  const bars = { top: `<div class="pbar"><div class="av"><span class="pbface">${pipSVGRaw(me.think ? "hmm" : me.mood === "shock" ? "shock" : "calm")}</span></div><div class="nm"><span><b>Pip</b><small>${me.think ? "choosing a move…" : opp === "w" ? "White" : "Black"}</small></span><span>${matHTML(c, opp)}</span></div></div>`, bottom: pbar("user", "You", L.color === "w" ? "White" : "Black", c, L.color, 0) };
  const named = me.name || (c.history().length ? "" : "");
  const top = backRow("Pip's opening gym", "bulb", `Move ${Math.min(me.moves + 1, GYM_LEN)} of ${GYM_LEN} · ${me.tot.n} done`) + `<div class="gymname ${me.flash && Date.now() - me.flash < 1500 ? "flash" : ""}">${named ? `<span class="gymtrail">${(me.trail || [named]).map((x, k, A) => `<b class="${k === A.length - 1 ? "last" : ""}">${esc(x)}</b>`).join('<i>›</i>')}</span>` : `<span class="fine">Which opening is Pip playing? It will appear here.</span>`}<span class="gymsc"><i class="cls book">${RVC.book[1]}</i>${me.sc.book} <i class="cls best">✓</i>${me.sc.ok} <i class="cls mistake">?</i>${me.sc.fix}</span></div><div class="gymev" id="gymEv" title="Stockfish\'s evaluation"><span class="gevbar"><i class="gevw" style="width:${me.ev ? me.ev.w : 50}%"></i></span><b class="gevt">${me.ev ? fmtEv(me.ev) : "0.0"}</b><span class="gevs fine">${me.ev ? "" : "Level"}</span></div><div class="pipbox">${pipSVGRaw(me.mood)}<div class="pipsay"><b>Pip</b>${esc(me.msg)}${me.story && me.moves < (me.storyTill || 0) ? `<span class="gymstory"><b>${esc(me.told || "")}</b> ${esc(me.story)}</span>` : ""}</div></div>`;
  const bottom = `<div class="row" style="justify-content:center;margin-top:8px">${me.hint && !me.over ? `<button class="btn" id="gymDo" type="button">${ic("bulb")}Play ${esc(me.hint.san)} for me</button>` : ""}${me.over ? `<button class="btn" id="gymNext" type="button">${ic("arrow")}Next opening</button><button class="btn ghost" id="gymEx" type="button">${ic("compass")}Explore this opening</button>` : `<button class="btn ghost" id="gymNext" type="button">New opening</button>`}</div>`;
  liveRender(top, bottom, bars); gymPaintEval();
}
document.addEventListener("click", (e) => {
  if (st.game !== "gym") return; const t = e.target.closest && e.target.closest("#gymDo,#gymNext,#gymEx"); if (!t) return;
  if (t.id === "gymNext") return gymStart();
  if (t.id === "gymEx") { EX.sans = live.c.history(); EX.sel = null; EX.tab = "name"; EX.quiz = null; st = { game: "x" }; return explorerPage(); }
  if (t.id === "gymDo" && st.hint && !live.lock) { const m = live.c.move(st.hint.san); if (m) { live.last = [m.from, m.to]; Snd.move(m, live.c); gymUser(m); } }
});
function trainerNext() {
  const nm = (x) => (x.pgn.match(/\d+\./g) || []).length, o = rnd(OPEN.filter((x) => (DIFF === "easy" ? nm(x) >= 2 && nm(x) <= 3 : DIFF === "medium" ? nm(x) >= 3 && nm(x) <= 5 : DIFF === "hard" ? nm(x) >= 5 : nm(x) >= 6))), ref = new Chess(); ref.load_pgn(o.pgn); const book = ref.history(), color = Math.random() < 0.5 ? "w" : "b", c = new Chess();
  st.o = o; st.book = book; st.i = 0; st.wrong = 0;
  live = { c, color, sel: null, targets: [], last: null, lock: false, refresh: trainerPaint, onMove: (mv) => { if (mv.san === book[st.i]) { st.i++; autoBook(); } else { c.undo(); st.wrong++; live.last = null; st.msg = `Not the book move. Hint: ${book[st.i]}`; trainerPaint(); document.querySelector(".board").classList.add("shake"); } } };
  st.msg = ""; autoBook(true);
}
function autoBook(first) {
  const c = live.c, pc = () => c.turn() === live.color;
  const step = () => { if (st.game !== "trainer" || !st.book || !live) return; if (st.i >= st.book.length) { st.done++; st.msg = `That is the ${st.o.name}.`; live.lock = true; return trainerPaint(); } if (!pc()) { const mv = c.move(st.book[st.i]); live.last = [mv.from, mv.to]; st.i++; trainerPaint(); setTimeout(step, 420); } else trainerPaint(); };
  setTimeout(step, first ? 100 : 350);
}
function trainerPaint() { const done = st.i >= st.book.length; liveRender(backRow("Opening trainer", "bulb", `Completed ${st.done}`) + `<p class="sub">Play the <b>${esc(st.o.name)}</b> (${esc(st.o.eco)}) as ${live.color === "w" ? "White" : "Black"}. Click a piece, then a square. ${done ? "" : `Move ${Math.floor(st.i / 2) + 1}.`}</p>`, `<div class="row"><span class="fine">${esc(st.msg || "")}</span>${done ? '<button class="btn" id="trnext">Next opening</button>' : '<button class="btn ghost" id="trhint">Hint</button>'}</div>`); }
/* ---------- puzzles: mate in N and the Elo estimate ---------- */
function puzzleLoad(p) {
  const c = new Chess(p.fen), f = p.moves[0]; c.move({ from: f.slice(0, 2), to: f.slice(2, 4), promotion: f[4] });
  const pz = { p, i: 1, done: false, ok: null };
  live = { c, color: c.turn(), sel: null, targets: [], last: [f.slice(0, 2), f.slice(2, 4)], lock: false, refresh: () => puzzlePaint(), onMove: (mv) => puzzleMove(mv, pz) }; st.pz = pz; return pz;
}
/* puzzles: a right move that gives up material (a piece of 3 or more left where it can be taken for less, or taken for free) or the
   right underpromotion is marked Brilliant, like in the review */
function pzBrill(c, mv) {
  if (mv.promotion && mv.promotion !== "q") return { kind: "underpromo", txt: `Brilliant!! Promoting to a ${{ n: "knight", r: "rook", b: "bishop" }[mv.promotion]}, not a queen.` };
  const V = PV[mv.promotion || mv.piece] || 0, got = mv.captured ? PV[mv.captured] || 0 : 0; if (V < 3 || V - got < 2) return null;
  const caps = c.moves({ verbose: true }).filter((m) => m.to === mv.to && m.captured); if (!caps.length) return null;
  const cheapest = Math.min(...caps.map((m) => PV[m.piece] || 0)), take = caps.find((m) => (PV[m.piece] || 0) === cheapest);
  const t = new Chess(c.fen()); t.move(take); const back = t.moves({ verbose: true }).some((m) => m.to === mv.to && m.captured);
  if (back && cheapest >= V) return null;   /* a fair trade, not a sacrifice */
  const name = { q: "queen", r: "rook", b: "bishop", n: "knight" }[mv.promotion || mv.piece];
  return { kind: mv.piece === "q" ? "brilliant_q" : mv.piece === "r" ? "brilliant_r" : "brilliant_minor", txt: `Brilliant!! You offered your ${name}.` };
}
function pzBadge(sq) { const w = document.getElementById("lvWrap"); if (!w) return; const [c, r] = rvSq(sq, live.color === "b"); const b = document.createElement("span"); b.className = "sqb cls brilliant pzbr"; b.textContent = "!!"; b.style.left = (c + 1) * 12.5 + "%"; b.style.top = r * 12.5 + "%"; w.appendChild(b); setTimeout(() => b.remove(), 2600); }
function puzzleMove(mv, pz) {
  const want = pz.p.moves[pz.i], got = mv.from + mv.to + (mv.promotion && want.length > 4 ? mv.promotion : ""), mates = live.c.in_checkmate();
  if (got === want || (mates && /mate/.test(pz.p.themes.join(" ")))) { const br = pzBrill(live.c, mv); if (br) { pz.brill = (pz.brill || 0) + 1; st.msg = br.txt; setTimeout(() => pzBadge(mv.to), 60); try { Snd.end(true); } catch (e) { /* quiet */ } pipPop(pipPick(br.kind, pz.i), "wow"); pipSay(pipPick(br.kind, pz.i)); } pz.i++; if (pz.i >= pz.p.moves.length || mates) { pz.done = true; pz.ok = pz.fail ? false : true; live.lock = true; return puzzleEnd(pz); } live.lock = true; puzzlePaint(); setTimeout(() => { const o = pz.p.moves[pz.i]; const m2 = live.c.move({ from: o.slice(0, 2), to: o.slice(2, 4), promotion: o[4] }); live.last = [m2.from, m2.to]; pz.i++; live.lock = false; puzzlePaint(); }, 450); }
  else { live.c.undo(); pz.fail = true; pz.done = true; pz.ok = false; live.lock = true; live.last = null; st.msg = `Not that one. The answer was ${solSAN(pz)}.`; puzzleEnd(pz); }
}
function solSAN(pz) { const c = new Chess(pz.p.fen), m0 = pz.p.moves[0]; c.move({ from: m0.slice(0, 2), to: m0.slice(2, 4), promotion: m0[4] }); const m = pz.p.moves[1], r = c.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] }); return r ? r.san : m; }
function puzzlePaint() { const pz = st.pz, g = st.game; const top = g === "lesson" ? backRow(st.L.name, st.L.ic, `Puzzle ${st.i + 1} of 3 · ${st.ok} solved`) + `<div class="pipbox">${pipSVG("calm")}<div class="pipsay"><b>${esc(coachName())}</b>${esc(st.i === 0 ? st.L.intro : "Next one. Same idea, a little harder.")}</div></div>` : g === "wk" ? backRow("Weekly cup", "trophy", `Puzzle ${st.k + 1} of 5 · ${st.score} points`) : st.daily ? backRow("Daily puzzle", "bolt", "Same for everyone today") : g === "mate" ? backRow("Mate puzzles", "bolt", `Streak ${st.streak} · best ${bestOf("mate")}`) + `<div class="row" style="margin-bottom:6px">${[1, 2, 3].map((n) => `<button class="btn ${st.n === n ? "" : "ghost"}" data-mn="${n}">Mate in ${n}</button>`).join("")}</div>` : backRow("Estimate my Elo", "brain", `Puzzle ${st.k + 1} of ${st.total}`); liveRender(top + `<p class="sub">${sideName(live.c)} to move${g === "mate" && !st.daily ? ` and mate in ${st.n}` : ""}. Click a piece, then a square.${g === "elo" ? "" : ""}</p>`, `<div class="row"><span class="fine">${esc(st.msg || "")}</span></div>`, null, { moves: false }); }
function mateStart(n) { st = { game: "mate", streak: st.streak || 0, n: n || 2 }; mateNext(); }
const pzBand = (p) => (DIFF === "easy" ? p.rating < 1300 : DIFF === "medium" ? p.rating >= 1200 && p.rating < 1800 : DIFF === "hard" ? p.rating >= 1700 && p.rating < 2200 : p.rating >= 2100);
function mateNext() { let pool = PZ.filter((p) => p.themes.includes("mateIn" + st.n) && pzBand(p)); if (pool.length < 5) pool = PZ.filter((p) => p.themes.includes("mateIn" + st.n)); puzzleLoad(rnd(pool)); st.msg = ""; puzzlePaint(); }
/* ---------- Weekly cup: five puzzles, the same for everyone this week, one attempt; faster solves score more ---------- */
const WK_T = [1300, 1600, 1900, 2200, 2500];
function wkSet() {
  let h = 2166136261; for (const ch of "wk" + weekK()) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
  const r = () => { h = (Math.imul(h ^ (h >>> 15), 2246822519) >>> 0) ^ 0x9e3779b9; return (h >>> 0) / 4294967296; }, used = new Set();
  return WK_T.map((t) => { const pool = PZ.filter((p) => !used.has(p.fen)).sort((a, b) => Math.abs(a.rating - t) - Math.abs(b.rating - t)).slice(0, 25), p = pool[Math.floor(r() * pool.length)]; used.add(p.fen); return p; });
}
const wkMine = () => store.get("wk_" + weekK(), null);
function wkStart() { if (wkMine()) return wkResult(); st = { game: "wk", set: wkSet(), k: 0, score: 0, log: [] }; wkNext(); }
function wkNext() { puzzleLoad(st.set[st.k]); st.t0 = performance.now(); st.msg = ""; puzzlePaint(); }
function wkAfter(pz) {
  const secs = (performance.now() - st.t0) / 1000, pts = pz.ok ? 100 + Math.max(0, Math.round(100 - secs * 2)) : 0; st.score += pts; st.log.push([pz.p.rating, pz.ok, Math.round(secs), pts]); st.k++;
  if (st.k >= WK_T.length) { store.set("wk_" + weekK(), { score: st.score, log: st.log }); if (Cloud.signedIn) Cloud.submit("wk", st.score); if (st.score >= 700) Snd.end(true); return wkResult(); }
  liveRender(backRow("Weekly cup", "trophy", `Puzzle ${st.k} of 5 · ${st.score} points`) + `<p class="sub"><b>${pz.ok ? `Solved in ${Math.round(secs)} s: +${pts}` : "Missed it."}</b> ${esc(st.msg || "")}</p>`, `<div class="row"><button class="btn" id="wknext" type="button">Next puzzle</button></div>`);
}
function wkResult() {
  const me = wkMine() || { score: 0, log: [] }; clearInterval(st.timer); live = null; st = { game: "wkres" };
  $("#app").className = "fresh"; $("#app").innerHTML = `<div class="crumbs"><button class="btn ghost" data-go="games">← Games</button></div><div class="card"><h2>${ic("trophy")}Weekly cup</h2><p class="sub">Five puzzles, the same for everyone this week, from about 1300 to 2500. One attempt; a solve scores 100 plus up to 100 for speed.</p>
    <div class="tiles"><div class="tile"><small>Your score</small><b>${me.score}</b><span class="fine">of 1000</span></div><div class="tile"><small>Solved</small><b>${me.log.filter((x) => x[1]).length}</b><span class="fine">of 5</span></div></div>
    <div class="cpgames" style="margin-top:10px">${me.log.map(([r, ok, sec, pts], k) => `<div class="cpgame static"><span class="cpres r${ok ? "W" : "L"}">${ok ? "+" + pts : "Miss"}</span><span class="cpcol2"><b>Puzzle ${k + 1}</b><span class="fine">rated ${r}${ok ? ` · ${sec} s` : ""}</span></span></div>`).join("")}</div>
    <h3 style="margin:16px 0 6px">${ic("chart")}This week's table</h3><div id="wkRows"><p class="fine"><span class="spin"></span> Loading…</p></div><p class="fine">A new cup starts every Monday.${Cloud.signedIn ? "" : " Sign in to put your score on the table."}</p></div>`;
  Cloud.top("wk", "week").then((rows) => { const el = document.getElementById("wkRows"); if (!el) return; el.innerHTML = rows == null ? `<p class="fine">The online table is not switched on yet; your score is saved on this device.</p>` : !rows.length ? `<p class="fine">Nobody is on the table yet this week.</p>` : `<table class="tb"><tr><th>#</th><th>Player</th><th>Points</th></tr>${rows.slice(0, 20).map((r, i) => `<tr class="${r.nick === Cloud.nick ? "me" : ""}"><td>${i + 1}</td><td>${esc(r.nick)}</td><td>${Math.round(+r.value)}</td></tr>`).join("")}</table>`; });
}
document.addEventListener("click", (e) => { if (e.target.id === "wknext" && st.game === "wk") wkNext(); });
function puzzleEnd(pz) {
  setTimeout(() => { const b = document.getElementById("bd"); if (b) { b.classList.remove("flashok", "flashbad"); void b.offsetWidth; b.classList.add(pz.ok ? "flashok" : "flashbad"); } }, 30);
  if (st.game === "wk") return wkAfter(pz);
  if (st.game === "lesson") return lessonAfter(pz);
  if (st.daily) { dailyMark("p", pz.ok ? 1 : 0); liveRender(backRow("Daily puzzle", "bolt", "") + `<p class="sub"><b>${pz.ok ? "Solved!" : "Missed it."}</b> A new puzzle arrives tomorrow.</p>`, `<div class="row"><button class="btn" data-go="daily">Back to daily</button></div>`); return; }
  if (st.game === "mate") { st.streak = pz.ok ? st.streak + 1 : 0; bump("mate", st.streak); st.msg = pz.ok ? "Checkmate!" : st.msg; liveRender(backRow("Mate puzzles", "bolt", `Streak ${st.streak} · best ${bestOf("mate")}`) + `<p class="sub"><b>${pz.ok ? "Solved!" : "Missed it."}</b></p>`, `<div class="row"><span class="fine">${esc(st.msg || "")}</span><button class="btn" id="mnext">Next puzzle</button></div>`); }
  else eloAfter(pz);
}
function eloStart() { st = { game: "elo", R: 1200, k: 0, total: 10, used: new Set(), log: [] }; eloNext(); }
function eloNext() { const R = st.R, pool = PZ.filter((p) => !st.used.has(p.fen)).sort((a, b) => Math.abs(a.rating - R) - Math.abs(b.rating - R)).slice(0, 12), p = rnd(pool); st.used.add(p.fen); puzzleLoad(p); st.msg = ""; puzzlePaint(); }
function eloAfter(pz) {
  const p = pz.p, exp = 1 / (1 + 10 ** ((p.rating - st.R) / 400)), K = [120, 110, 100, 90, 80, 70, 60, 55, 50, 45][st.k] || 45; st.R = Math.round(st.R + K * ((pz.ok ? 1 : 0) - exp)); st.log.push([p.rating, pz.ok]); st.k++;
  if (st.k >= st.total) { bump("elo", st.R); $("#app").innerHTML = `<div class="card"><h2>${ic("brain")}Your estimated level</h2><div class="tiles"><div class="tile"><small>Puzzle rating</small><b>${st.R}</b></div><div class="tile"><small>Solved</small><b>${st.log.filter((x) => x[1]).length} / ${st.total}</b></div><div class="tile"><small>Best estimate</small><b>${bestOf("elo")}</b></div></div><table class="tb"><tr><th>Puzzle rating</th><th>Result</th></tr>${st.log.map(([r, ok]) => `<tr><td>${r}</td><td>${ok ? "Solved" : "Missed"}</td></tr>`).join("")}</table><p class="fine" style="margin-top:10px">This is an estimate on the Lichess puzzle scale from ${st.total} puzzles, so it can be off by 200 points or more. It is not a FIDE or Lichess game rating.</p><div class="row"><button class="btn" data-go="elo">Try again</button><button class="btn ghost" data-go="home">Menu</button></div></div>`; return; }
  liveRender(backRow("Estimate my Elo", "brain", `Puzzle ${st.k} of ${st.total}`) + `<p class="sub"><b>${pz.ok ? "Solved." : "Missed."}</b> The next puzzle is ${pz.ok ? "harder" : "easier"}.</p>`, `<div class="row"><span class="fine">${esc(st.msg || "")}</span><button class="btn" id="enext2">Next puzzle</button></div>`);
}
/* ---------- Play my AI: a small engine (material plus a little position sense, searched 1 to 3 moves deep) ---------- */
const VAL = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
function evalPos(c) { if (c.in_checkmate()) return c.turn() === "w" ? -99999 : 99999; if (c.in_draw()) return 0; let s = 0; const b = c.board(); for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) { const p = b[r][f]; if (!p) continue; const cen = 3.5 - Math.abs(3.5 - f) + 3.5 - Math.abs(3.5 - r), v = VAL[p.type] + (p.type === "p" ? (p.color === "w" ? 6 - r : r - 1) * 6 : p.type === "n" || p.type === "b" ? cen * 7 : 0); s += p.color === "w" ? v : -v; } return s; }
function negamax(c, d, a, b) { if (d === 0 || c.game_over()) return (c.turn() === "w" ? 1 : -1) * evalPos(c); let best = -1e9; const ms = c.moves({ verbose: true }).sort((x, y) => (y.captured ? VAL[y.captured] : 0) - (x.captured ? VAL[x.captured] : 0)); for (const m of ms) { c.move(m); const v = -negamax(c, d - 1, -b, -a); c.undo(); if (v > best) best = v; if (best > a) a = best; if (a >= b) break; } return best; }
function engineMove(c, level) { const ms = c.moves({ verbose: true }); if (level === 1) { const caps = ms.filter((m) => m.captured); return Math.random() < 0.6 && caps.length ? rnd(caps) : rnd(ms); } const d = level === 2 ? 2 : 3; let best = -1e9, pick = []; for (const m of shuffle(ms)) { c.move(m); const v = -negamax(c, d - 1, -1e9, 1e9); c.undo(); if (v > best + 3) { best = v; pick = [m]; } else if (Math.abs(v - best) <= 3) pick.push(m); } return rnd(pick); }

/* ---------- the engine runs in a Web Worker, so thinking never freezes the page ---------- */
const ENGINE_SRC = () => `importScripts("https://cdnjs.cloudflare.com/ajax/libs/chess.js/0.10.3/chess.min.js");const VAL=${JSON.stringify(VAL)};const rnd=${rnd.toString()};const shuffle=${shuffle.toString()};${evalPos.toString()}
${negamax.toString()}
${engineMove.toString()}
const wc=(cp)=>50+50*(2/(1+Math.exp(-0.00368208*Math.max(-1000,Math.min(1000,cp))))-1);
self.onmessage=(e)=>{const d=e.data;if(d.type==="move"){const c=new Chess(d.fen);const m=engineMove(c,d.level);postMessage({type:"move",from:m.from,to:m.to,promotion:m.promotion});}
else if(d.type==="review"){const c=new Chess(),out=[];for(let i=0;i<d.sans.length;i++){const ms=c.moves({verbose:true}),sc=ms.map((m)=>{c.move(m);const v=-negamax(c,1,-1e9,1e9);c.undo();return [m,v];});const best=Math.max.apply(null,sc.map((s)=>s[1])),pl=sc.find((s)=>s[0].san===d.sans[i]),bm=sc.find((s)=>s[1]===best)[0];out.push({san:d.sans[i],best:best,played:pl?pl[1]:best,bestSan:bm.san});c.move(d.sans[i]);postMessage({type:"prog",p:i+1,n:d.sans.length});}postMessage({type:"review",out:out});}};`;
let worker = null, workerCb = null;
function engineWorker() { if (worker !== null) return worker; try { worker = new Worker(URL.createObjectURL(new Blob([ENGINE_SRC()], { type: "text/javascript" }))); worker.onmessage = (e) => { if (workerCb) workerCb(e.data); }; worker.onerror = () => { worker = false; }; } catch (err) { worker = false; } return worker; }
function askEngine(msg, cb) { const w = engineWorker(); if (w) { workerCb = cb; w.postMessage(msg); return; } setTimeout(() => { if (msg.type === "move") { const c = new Chess(msg.fen), m = engineMove(c, msg.level); cb({ type: "move", from: m.from, to: m.to, promotion: m.promotion }); } else cb({ type: "review", out: [] }); }, 30); }
const LVL = { 1: "Pip, warming up", 2: "Pip", 3: "Bishop Bea, gently", 4: "Bishop Bea", 5: "Queen Vera", 6: "Queen Vera, ruthless", 7: "The Council" };
const LVC = { 1: "pip", 2: "pip", 3: "bea", 4: "bea", 5: "vera", 6: "vera", 7: "vera" };   /* who sits across the board at each level */
const oppFace = (id, mood = "calm") => (id === "pip" ? pipSVGRaw(mood) : COACH_SVG[id](mood));
const SFL = { 4: [3, 6, 300], 5: [8, 8, 500], 6: [14, 10, 800], 7: [20, 14, 2000] };
function aiStart(){}
function aiEnd(){}
function aiPaint(){}

function aiMenu() {
  clearInterval(st.timer); live = null; st = { game: "ai", level: store.get("ai_level", 2), color: store.get("ai_color", "w"), clock: store.get("ai_clock", 0) };
  const o = [[1, LVL[1], "Pip only just learned how the pieces move. He looks no moves ahead and grabs whatever he can."], [2, LVL[2], "Pip on a good day: he looks two moves ahead."], [3, LVL[3], "Bea takes it easy on you: three moves ahead, no mercy for loose pieces."], [4, LVL[4], "Bea for real. Roughly a 1400 club player."], [5, LVL[5], "Vera at her club. Roughly a strong club player, about 1900."], [6, LVL[6], "Vera does not do friendly games. Roughly a master, about 2400."], [7, LVL[7], "Pip, Bea and Vera thinking together at full strength. Plan for a long defence."]];
  $("#app").className = "fresh"; $("#app").innerHTML = `<div class="crumbs"><button class="btn ghost" data-hub="bk">← Back</button></div><div class="card"><h2>${ic("robot")}Play the characters</h2><p class="sub">Choose your opponent. Pip and gentle Bea think with a small engine written for this site; from Bea upward they think with Stockfish, the free open-source engine, held back to different strengths (the ratings are rough guesses). It downloads once, about 1.5 MB.</p><div class="opps">${o.map(([l, n, d]) => `<button class="opp ${st.level === l ? "on" : ""}" data-lv="${l}"><div class="av oppface">${l === 7 ? `<span class="council">${["pip", "bea", "vera"].map((id) => oppFace(id, "happy")).join("")}</span>` : oppFace(LVC[l], l % 2 ? "happy" : "calm")}</div><b>${n}</b><span class="fine">${d}</span></button>`).join("")}</div><h3>${ic("clock")}Clock</h3><div class="chips">${[[0, "No clock"], [180, "3 min"], [300, "5 min"], [600, "10 min"]].map(([s, n]) => `<button class="chip ${(st.clock || 0) === s ? "on" : ""}" data-clk="${s}" type="button">${n}</button>`).join("")}</div><h3>${ic("flag")}You play</h3><div class="chips">${[["w", "White"], ["b", "Black"], ["r", "Random"]].map(([k, n]) => `<button class="chip ${st.color === k ? "on" : ""}" data-col="${k}" type="button">${n}</button>`).join("")}</div><div class="row"><button class="btn" id="aiGo">Start the game</button></div></div>`;
}
function aiStart(level, color, fen) {
  const clockSecs = st.clock || 0; clearInterval(st.timer); const c = fen ? new Chess(fen) : new Chess(); /* fen: play on from a position (the live board's "Play from here") */ level = level || store.get("ai_level", 2); color = color || store.get("ai_color", "w"); store.set("ai_level", level); store.set("ai_color", color); const me = color === "r" ? (Math.random() < 0.5 ? "w" : "b") : color;
  st = { game: "ai", level, msg: "", me, over: null, think: false, clockSecs, ms: { w: clockSecs * 1000, b: clockSecs * 1000 }, last: performance.now() };
  live = { c, color: me, sel: null, targets: [], last: null, lock: false, refresh: aiPaint, onMove: () => { if (st.clockSecs) { const now = performance.now(); st.ms[live.color] -= now - st.last; st.last = now; } if (aiEnd()) return; aiThink(); } };
  $("#app").className = "fresh"; aiPaint(); if (clockSecs) st.timer = setInterval(aiTick, 200); if (c.turn() !== me) aiThink();
}
function aiThink() { if (st.level >= 4) return aiThinkSf(); live.lock = true; st.think = true; aiPaint(); setTimeout(() => { if (!live || st.game !== "ai") return; askEngine({ type: "move", fen: live.c.fen(), level: st.level }, (r) => { if (!live || st.game !== "ai" || r.type !== "move") return; const m = live.c.move({ from: r.from, to: r.to, promotion: r.promotion || "q" }); live.last = [m.from, m.to]; Snd.move(m, live.c); st.think = false; live.lock = false; if (!aiEnd()) aiPaint(); }); }, 200); }

function aiThinkSf() {
  const me = st, L = live, [skill, depth, ms] = SFL[st.level]; L.lock = true; st.think = true; aiPaint();
  Sf.analyse(L.c.fen(), { skill, depth, ms }).then((l) => {
    if (st !== me || live !== L) return; const m = l.length ? L.c.move(uciMv(l[0].pv[0])) : null; if (!m) { st.think = false; L.lock = false; return aiPaint(); }
    L.last = [m.from, m.to]; Snd.move(m, L.c); st.think = false; L.lock = false; if (!aiEnd()) aiPaint();
  }).catch(() => { if (st !== me) return; me.msg = "Stockfish could not load, so the small engine took over."; me.level = 3; aiThink(); });
}
function aiTick() { if (st.game !== "ai" || !live || st.over || !st.clockSecs) return clearInterval(st.timer); const now = performance.now(), turn = live.c.turn(); st.ms[turn] -= now - st.last; st.last = now; document.querySelectorAll("[data-clk-side]").forEach((el) => { el.textContent = fmtClk(st.ms[el.dataset.clkSide]); el.classList.toggle("low", st.ms[el.dataset.clkSide] < 20000); });
  if (st.ms[turn] <= 0) { st.ms[turn] = 0; const youLost = turn === live.color, rec = store.get("ai_rec", { w: 0, d: 0, l: 0 }); youLost ? rec.l++ : rec.w++; store.set("ai_rec", rec); st.over = { won: !youLost, lost: youLost, why: "on time" }; live.lock = true; clearInterval(st.timer); Snd.end(!youLost); aiPaint(); } }
function aiEnd() {
  const c = live.c; if (!c.game_over()) return false; const rec = store.get("ai_rec", { w: 0, d: 0, l: 0 }), mate = c.in_checkmate(), won = mate && c.turn() !== live.color, lost = mate && c.turn() === live.color;
  won ? rec.w++ : lost ? rec.l++ : rec.d++; store.set("ai_rec", rec); st.over = { won, lost, why: mate ? "by checkmate" : c.in_stalemate() ? "by stalemate" : c.insufficient_material() ? "by insufficient material" : c.in_threefold_repetition() ? "by repetition" : "by the 50-move rule" }; live.lock = true; Snd.end(won); Voice.say(won ? "You win" : lost ? "You lost" : "Draw"); aiPaint(); return true;
}
function aiPaint() {
  const rec = store.get("ai_rec", { w: 0, d: 0, l: 0 }), L = live, c = L.c, opp = L.color === "w" ? "b" : "w", o = st.over;
  const bars = { top: pbar("robot", typeof botBarName === "function" ? botBarName(st.level) : LVL[st.level], typeof botBarSub === "function" ? botBarSub(st.level) : "", c, opp, st.clockSecs ? st.ms[opp] : 0), bottom: pbar("user", typeof PROG !== "undefined" ? PROG.youName() : "You", L.color === "w" ? "White" : "Black", c, L.color, st.clockSecs ? st.ms[L.color] : 0) };
  const over = o ? ENDC.card(o) : "";
  liveRender(backRow("Play the characters", "robot", `Record ${rec.w}-${rec.d}-${rec.l}`), `<div class="row" style="justify-content:center;margin-top:8px"><span class="fine">${st.think ? `${esc(LVL[st.level].split(",")[0])} is thinking…` : c.in_check() ? "Check!" : o ? "" : L.color === c.turn() ? "Your move." : ""}</span>${ENDC.controls()}${o && !st.hideEnd ? "" : `<button class="btn ghost" id="aiNew">New game</button>`}</div>`, bars, { over, say: st.saying || "" });
  if (o) ENDC.start();
  if (!L.shown) { L.shown = true; requestAnimationFrame(() => { const top = document.getElementById("lvMoves"); if (top) window.scrollTo(0, Math.max(0, top.getBoundingClientRect().top + window.scrollY - 6)); }); }   /* the whole board and both players on one screen */
}
/* ---------- Game review: real Stockfish (version 10, loaded from a CDN on first use), move by move ---------- */
const SF_URL = "https://cdn.jsdelivr.net/npm/stockfish.js@10.0.2/stockfish.js";
/* Stockfish 17.1 lite (NNUE, single-threaded, GPL-3, docs/engine/), served from this site; Stockfish 10 from the CDN is the fallback */
const SF17_URL = new URL("../engine/stockfish-17.1-lite-single.js", location.href).href;
let SF_MODERN = location.protocol !== "file:";
const mkSf = () => {
  let w = null, dead = false, cur = null, ready = null, pend = 0; const queue = [];
  const boot = () => {
    if (ready) return ready;
    ready = new Promise((res) => {
      const legacy = () => new Worker(URL.createObjectURL(new Blob([`importScripts("${SF_URL}");`], { type: "text/javascript" })));
      let modern = SF_MODERN; try { w = modern ? new Worker(SF17_URL) : legacy(); } catch (e) { try { modern = SF_MODERN = false; w = legacy(); } catch (e2) { dead = true; return res(false); } }
      const fallback = () => { if (!modern) return false; modern = SF_MODERN = false; try { w.terminate(); } catch (e) { /* gone */ } ready = null; boot().then(res); return true; };   // Stockfish 17 missing (private copy) or refused: use Stockfish 10
      const to = setTimeout(() => { if (!fallback()) { dead = true; res(false); } }, modern ? 20000 : 30000);
      w.onmessage = (e) => { const s = String(e.data); if (s === "uciok") { if (modern) w.postMessage("setoption name Hash value 32"); else { w.postMessage("setoption name Contempt value 0"); w.postMessage("setoption name Analysis Contempt value Off"); } w.postMessage("isready"); } else if (s === "readyok") { clearTimeout(to); res(true); } else onLine(s); };
      w.onerror = () => { clearTimeout(to); if (fallback()) return; dead = true; res(false); if (cur) { const c = cur; cur = null; c.rej(new Error("engine")); } };
      w.postMessage("uci");
    });
    return ready;
  };
  function onLine(s) {
    if (!cur) return;
    if (s.startsWith("info") && / pv /.test(s)) {
      const mp = +((s.match(/multipv (\d+)/) || [0, 1])[1]), d = +((s.match(/ depth (\d+)/) || [0, 0])[1]), sc = s.match(/score (cp|mate) (-?\d+)/), pv = s.split(" pv ")[1].trim().split(" ");
      if (sc) cur.lines[mp - 1] = { cp: sc[1] === "cp" ? +sc[2] : null, mate: sc[1] === "mate" ? +sc[2] : null, pv, depth: d };
    } else if (s.startsWith("bestmove")) { const c = cur; cur = null; c.res(c.lines.filter(Boolean)); next(); }
  }
  function next() {
    if (cur || !queue.length || dead) return; cur = queue.shift();
    w.postMessage("setoption name Skill Level value " + (cur.o.skill == null ? 20 : cur.o.skill)); w.postMessage("setoption name MultiPV value " + cur.o.multipv); w.postMessage("position fen " + cur.fen); w.postMessage("go " + (cur.o.depth ? "depth " + cur.o.depth + " " : "") + "movetime " + (cur.o.ms || 400) + (cur.o.moves && cur.o.moves.length ? " searchmoves " + cur.o.moves.join(" ") : ""));
  }
  return {
    load: () => pend,
    analyse(fen, o = {}) { pend++; return boot().then((ok) => { if (!ok) { pend--; throw new Error("engine"); } return new Promise((res, rej) => { queue.push({ fen, o: { multipv: 1, ...o }, lines: [], res: (v) => { pend--; res(v); }, rej: (e) => { pend--; rej(e); } }); next(); }); }, (e) => { pend--; throw e; }); },
    stopAll() { queue.splice(0).forEach((x) => x.rej(new Error("stop"))); if (cur && w) w.postMessage("stop"); },
  };
};
const Sf = (() => {
  const n = Math.max(1, Math.min(innerWidth < 700 ? 2 : 3, (navigator.hardwareConcurrency || 4) - 2)), ws = Array.from({ length: n }, mkSf);
  return { analyse(fen, o) { return ws.reduce((a, b) => (b.load() < a.load() ? b : a)).analyse(fen, o); }, stopAll() { ws.forEach((x) => x.stopAll()); } };
})();
const MATE_CP = 100000;
const wpct = (cp) => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * Math.max(-1000, Math.min(1000, cp)))) - 1);
const lineW = (ln, turn) => { const sg = turn === "w" ? 1 : -1; if (ln.mate != null) { const m = sg * ln.mate; return { mate: m, cp: m > 0 ? MATE_CP - m : -MATE_CP - m, w: m > 0 ? 100 : 0, pv: ln.pv, depth: ln.depth }; } const cp = sg * ln.cp; return { mate: null, cp, w: wpct(cp), pv: ln.pv, depth: ln.depth }; };
const fmtEv = (e) => (!e ? "…" : e.term ? e.term : e.mate != null ? (e.mate > 0 ? "M" : "-M") + Math.abs(e.mate) : (e.cp > 0 ? "+" : e.cp < 0 ? "-" : "") + Math.abs(e.cp / 100).toFixed(1));
const RVC = { brilliant: ["Brilliant", "!!", "a brilliant move"], great: ["Great move", "!", "a great move"], best: ["Best", "★", "the best move"], excellent: ["Excellent", "✓", "an excellent move"], good: ["Good", "✓", "a good move"], book: ["Book", `<svg class="bkic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5C4 4.7 4.7 4 5.5 4H11v15H5.5c-.8 0-1.5.5-1.5 1.2V5.5Z" fill="currentColor"/><path d="M20 5.5c0-.8-.7-1.5-1.5-1.5H13v15h5.5c.8 0 1.5.5 1.5 1.2V5.5Z" fill="currentColor" opacity=".8"/></svg>`, "a book move"], inaccuracy: ["Inaccuracy", "?!", "an inaccuracy"], mistake: ["Mistake", "?", "a mistake"], miss: ["Miss", "✗", "a miss"], blunder: ["Blunder", "??", "a blunder"], forced: ["Forced", `<svg class="bkic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h12M11 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M20.5 5v14" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>`, "the only legal move"], desperado: ["Desperado", `<svg class="bkic" viewBox="0 0 24 24" aria-hidden="true"><g fill="#0c3010"><rect x="3" y="6" width="6" height="6"/><rect x="15" y="6" width="6" height="6"/><rect x="9" y="12" width="6" height="3"/><rect x="6" y="15" width="12" height="6"/></g><g fill="#4caf50"><rect x="9" y="18" width="6" height="3"/></g></svg>`, "a desperado: a doomed piece goes out with a bang"], zugzwang: ["Zugzwang", `<svg class="bkic zz" viewBox="0 0 24 24" aria-hidden="true"><path d="M10.6 1.8h2.8v2.2h2.2v2.6h-2.2v1.4c2.6.8 4 2.7 4 5 0 1.4-.6 2.6-1.4 3.4l1.2 5.8H6.4l1.2-5.8c-.8-.8-1.4-2-1.4-3.4 0-2.3 1.4-4.2 4-5V6.6H8V4h2.6z" fill="currentColor"/><g fill="none" stroke="#2b1d6e" stroke-width="2.2" stroke-linecap="round"><path d="M4 22.5V8.5M9.4 22.5V4.5M14.6 22.5V4.5M20 22.5V8.5" opacity=".0"/></g><rect x="13.2" y="14.6" width="9.6" height="8" rx="1.8" fill="#ffd34d" stroke="#2b1d6e" stroke-width="1.5"/><path d="M15.4 14.6v-2a2.6 2.6 0 0 1 5.2 0v2" fill="none" stroke="#ffd34d" stroke-width="1.8"/><circle cx="18" cy="18.2" r="1.1" fill="#2b1d6e"/></svg>`, "a zugzwang: every move the opponent has makes their position worse"] };
const RVORDER = ["brilliant", "great", "zugzwang", "desperado", "best", "excellent", "good", "book", "forced", "inaccuracy", "mistake", "miss", "blunder"];
const uciMv = (u) => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
const uciSan = (fen, u) => { const m = new Chess(fen).move(uciMv(u)); return m ? m.san : u; };
const matOf = (c, col) => { let s = 0; c.board().forEach((r) => r.forEach((p) => { if (p && p.type !== "k") s += (p.color === col ? 1 : -1) * PV[p.type]; })); return s; };
function rvGain(fen, pv, plies, col) { const c = new Chess(fen), m0 = matOf(c, col); for (let k = 0; k < plies && k < pv.length; k++) if (!c.move(uciMv(pv[k]))) break; return matOf(c, col) - m0; }
function pvLine(fen, pv, n) {
  const c = new Chess(fen); let num = +fen.split(" ")[5] || 1, w = c.turn() === "w"; const out = [];
  for (let k = 0; k < Math.min(n, pv.length); k++) { const m = c.move(uciMv(pv[k])); if (!m) break; out.push((w ? num + ". " : k === 0 ? num + "... " : "") + m.san); if (!w) num++; w = !w; }
  return out.join(" ");
}
let BOOKMAP = null;
function bookMap() {
  if (BOOKMAP) return BOOKMAP; BOOKMAP = new Map();
  OPEN.forEach((o) => { const t = (o.pgn || "").replace(/\d+\./g, " ").split(/\s+/).filter(Boolean); for (let k = 1; k <= t.length; k++) { const key = t.slice(0, k).join(" "); if (!BOOKMAP.has(key) || k === t.length) BOOKMAP.set(key, o.name); } });
  return BOOKMAP;
}
const LOOKS = [["auto", "Auto"], ["cyber", "Cyber"], ["classic", "Classic"], ["light", "Light"]], lookNow = () => { try { return localStorage.getItem("bkc_look") || "auto"; } catch (e) { return "auto"; } };
/* ---------- first visit: pick a look (the Look button at the top changes it later) ---------- */
const CTP = [["cyber", "Cyber", "Neon glow on a dark board", ["#0a0f1f", "#3ef2ff", "#141b33"]], ["classic", "Classic", "Gold and deep green, like a club at night", ["#0e1411", "#e8c35a", "#16201b"]], ["light", "Light", "Warm paper and ink", ["#f2efe7", "#9a6200", "#fffdf8"]]];
function chessThemePick() {
  let picked = "1"; try { picked = localStorage.getItem("bkc_picked"); } catch (e) { /* blocked */ } if (picked) return;
  const m = Object.assign(document.body.appendChild(document.createElement("div")), { id: "ctp", className: "cmodal" });
  m.innerHTML = `<div class="sheet" style="max-width:560px"><h2>${ic("crown")}Pick your look</h2><div class="ctpip">${pipSVG("happy")}<div class="pipsay"><b>${esc(coachName())}</b>${esc(pipPick("start", 0))}</div></div><p class="fine">Tap a look to preview it. Settings, the gear at the top, changes it any time.</p><div class="tpgrid">${CTP.map(([k, n, d, c]) => `<button type="button" class="tpopt" data-ctp="${k}" aria-pressed="${lookNow() === k}"><span class="tpprev" style="--a:${c[0]};--b:${c[1]};--c:${c[2]}"><i></i><i></i><i></i></span><b>${n}</b><small>${d}</small></button>`).join("")}</div><h3 style="margin:16px 0 0">Pick your coach</h3><div class="tpgrid">${Object.entries(COACHES).map(([k, c]) => `<button type="button" class="tpopt" data-coach="${k}" aria-pressed="${coachId() === k}"><span class="tpprev" style="display:grid;place-items:center;background:var(--panel)">${k === "pip" ? pipSVGRaw("happy") : COACH_SVG[k]("happy")}</span><b>${c.name}</b><small>${c.blurb}</small></button>`).join("")}</div><label class="tpauto"><input type="checkbox" id="ctpAuto"> Follow my device's light and dark mode</label><div class="row" style="margin-top:12px"><button class="btn" id="ctpGo" type="button">Let's go</button></div></div>`;
}
document.addEventListener("click", (e) => {
  const o = e.target.closest && e.target.closest("[data-ctp]");
  if (o) { const k = o.dataset.ctp; try { localStorage.setItem("bkc_look", k); } catch (er) { /* blocked */ } document.documentElement.setAttribute("data-theme", lookResolve(k)); thPaint(); document.querySelectorAll("[data-ctp]").forEach((x) => x.setAttribute("aria-pressed", x === o)); return; }
  const co = e.target.closest && e.target.closest("[data-coach]"); if (co) { try { localStorage.setItem("bkc_coach", co.dataset.coach); } catch (er) { /* blocked */ } document.querySelectorAll("[data-coach]").forEach((x) => x.setAttribute("aria-pressed", x === co)); const pk = document.querySelector("#ctp .ctpip"); if (pk) pk.innerHTML = `${pipSVG("happy")}<div class="pipsay"><b>${esc(coachName())}</b>${esc(pipPick("start", 0))}</div>`; pipSay(pipPick("start", 0)); return; }
  if (e.target.id === "ctpGo") { if (document.getElementById("ctpAuto")?.checked) { try { localStorage.setItem("bkc_look", "auto"); } catch (er) { /* blocked */ } document.documentElement.setAttribute("data-theme", lookResolve("auto")); thPaint(); } try { localStorage.setItem("bkc_picked", "1"); } catch (er) { /* blocked */ } document.getElementById("ctp")?.remove(); }
});
const thPaint = () => { const l = document.getElementById("thLab"); if (l) l.textContent = "Look: " + (LOOKS.find((x) => x[0] === lookNow()) || LOOKS[0])[1]; };
try { matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => { if (lookNow() === "auto") { document.documentElement.setAttribute("data-theme", lookResolve("auto")); } }); } catch (e) { /* old browser */ }
{ const L = document.createElement("div"); L.id = "cyb"; L.innerHTML = "<i></i>"; document.body.appendChild(L); thPaint(); }
let rv = null, RVTOK = 0;
function rvStop() { if (!rv) return; clearInterval(rv.timer); RVTOK++; Sf.stopAll(); rv = null; }
function reviewStart(sans, color, o = {}) {
  clearInterval(st.timer); live = null; rvStop(); st = { game: "review" };
  const c = new Chess(), mv = [], fen = [c.fen()]; for (const s of sans) { const m = c.move(s); if (!m) break; mv.push(m); fen.push(c.fen()); }
  const bm = bookMap(), book = [false], openName = [""]; { let name = ""; for (let i = 1; i <= mv.length; i++) { const nm = i <= 24 ? bm.get(mv.slice(0, i).map((m) => m.san).join(" ")) : null; if (nm) name = nm; book[i] = !!nm; openName[i] = name; } }
  rv = { speed: o.speed || "", cc: !!o.cc, ratings: o.ratings || null, ccAcc: o.ccAcc || null, sans: mv.map((m) => m.san), mv, fen, N: mv.length, color: color || "w", flip: color === "b", names: o.names || ["White", "Black"], from: o.from || "pgn", result: o.result || "", i: 0, pos: [], data: [], book, openName, tok: ++RVTOK, showBest: store.get("rv_best", true), c: new Chess(), L: { lastKey: "", skipAnim: true, flipped: false }, done: false, failed: false, timer: null };
  $("#app").className = "fresh"; rvShell(); rvGo(0, { sound: false }); rvAnalyse(rv.tok); rvTheory(rv.tok);
}
/* theory from the masters database: a move counts as book while at least 5 master games played it from that position */
async function rvTheory(tok) {
  rv.mN = rv.mN || {}; let name = "";
  for (let i = 1; i <= Math.min(rv.N, 60); i++) {
    if (!rv || rv.tok !== tok) return; const d = await exFetch(rv.fen[i - 1]); if (!rv || rv.tok !== tok) return; if (!d) return;
    const m = d.moves.find((x) => x.san === rv.sans[i - 1]), n = m ? m.white + m.draws + m.black : 0; if (n < 5) break;
    rv.mN[i] = n; if (m.opening && m.opening.name) name = m.opening.name; const was = rv.book[i]; rv.book[i] = true; if (name) rv.openName[i] = name;
    if (!was && rv.pos[i] && rv.pos[i - 1] && rv.data[i - 1]) { rv.data[i - 1] = rvDerive(i); rvList(i); }
  }
  if (!rv || rv.tok !== tok) return; const lb = rv.book.lastIndexOf(true); for (let i = lb + 1; i <= rv.N; i++) if (name) rv.openName[i] = name;   /* the deepest name carries on */
  rv.theoryDone = true; rvSummary(); rvGraph(); const co = rvEl("rvCoach"); if (co) co._h = null; rvPaint(); if (rv.done) rvReport();
}
async function rvAnalyse(tok) {
  const jobs = rv.fen.map((fen) => (new Chess(fen).game_over() ? null : Sf.analyse(fen, SF_MODERN ? { multipv: 3, depth: 18, ms: 4000 } : { multipv: 2, depth: 12, ms: 2200 }).catch(() => "fail")));
  for (let i = 0; i <= rv.N; i++) {
    if (!rv || rv.tok !== tok) return;
    const c = new Chess(rv.fen[i]); let pos;
    if (c.in_checkmate()) { const whiteWon = c.turn() === "b"; pos = { lines: [], ev: { mate: 0, cp: whiteWon ? MATE_CP : -MATE_CP, w: whiteWon ? 100 : 0, term: whiteWon ? "1-0" : "0-1" } }; }
    else if (c.game_over()) pos = { lines: [], ev: { mate: null, cp: 0, w: 50, term: "½-½" } };
    else {
      const ln = await jobs[i]; if (!rv || rv.tok !== tok) return;
      if (ln === "fail" || !ln.length) { rv.failed = true; rvProg(); return; }
      const lines = ln.map((x) => lineW(x, c.turn())); pos = { lines, ev: lines[0] };
    }
    rv.pos[i] = pos; if (i > 0) rv.data[i - 1] = rvDerive(i);
    rvProg(); rvList(i); rvGraph(); rvSummary(); if (i === rv.i || i === rv.i + 1) rvPaint();
  }
  if (rv && rv.tok === tok) { rv.done = true; rvProg(); rvSummary(); rvTab("report"); const l = rv.data.filter((x) => x && x.cls !== "book"), a = l.length ? l.reduce((q, x) => q + x.acc, 0) / l.length : 0; pipSay(pipPick(a >= 85 ? "great_game" : a >= 70 ? "ok_game" : "rough_game", rv.N)); rvDeepen(tok); }
}
function rvSac(i) {
  const c = new Chess(rv.fen[i - 1]), col = i % 2 === 1 ? "w" : "b", m0 = matOf(c, col); c.move(rv.mv[i - 1]);
  const pv = rv.pos[i].lines[0] ? rv.pos[i].lines[0].pv : []; for (let k = 0; k < 2 && k < pv.length; k++) if (!c.move(uciMv(pv[k]))) break;
  return m0 - matOf(c, col);
}
/* ---------- Pip, the ballknowledge coach ----------
   A pawn who has spent his whole life six squares from promotion. Funny on the surface, a little deeper underneath.
   His spoken lines are a fixed bank (src/voice_lines.json "pip") turned into Kokoro clips by src/80_make_voice.py,
   so he speaks instantly; the move explanation underneath stays written. */
const PIP = {
  brilliant: ["Brilliant! You gave something up and got more back. I think about that a lot. Sometimes you have to let go of something to move forward.", "Wow. A sacrifice that works. I'd sacrifice myself too, if it meant something.", "That is the kind of move people remember. Most of us just want to be remembered for one good move.", "Brilliant! I had to sit down. Pawns do not usually see stuff like that!", "Wow! A sacrifice that works! I am telling every pawn in the village!", "Brilliant!! That is the best thing I have ever seen a piece do!", "A brilliant sacrifice! My little pawn heart is racing!", "WHAT! My little round head cannot hold this!"],
  great: ["Great move. The only one that worked. Funny how often there's only one right door, and we spend years knocking on the others.", "Only move, and you found it. Under pressure, too. Be proud of that one.", "Great find. Everything else lost something. You didn't.", "Great move! I am so proud, I might march straight to the eighth rank!", "That was great! Only move! You found it and I did a little dance!", "Great! You are really getting good at this!", "Great move! I almost fell off my square!", "Only move and you found it! I am so proud I could march to the end of the board!", "Only one good move and you found it! I can never even find my other sock. I have no socks."],
  best: ["Best move. Even the engine nods. I'm just a pawn, but I know greatness when I see it. Usually from very far down the board.", "Top choice. Clean and correct. If life had an engine, I'd want it to say that about me.", "Best move. No notes. I wish someone said that to me once.", "Best move! I hoped you would find it! I crossed all my squares!", "That is the best one! Wow! You and the engine are friends now!", "Best! I am not even surprised. Okay, I am a bit surprised. In a good way!", "The best move! My heart is going tick, tick, tick like a clock!", "Best move! Yes! Yes yes yes!", "That is the best one! I was hoping you would find it!", "Oh wow, the best! You are on fire!", "Best move! I am writing it on my hand so I remember!", "That is the one! I would have picked a different one and been very wrong!"],
  excellent: ["Excellent. Not perfect, but honestly, who is?", "Very close to best. Close is good. Close is where most of us live.", "Excellent move. Tiny bit better existed, but you're doing great.", "Excellent! So close to perfect! I am clapping!", "Very good move! I would have taken ages to find that!", "Excellent! My little pawn legs are tingling!", "Excellent! That was almost perfect! Almost! But so good!", "Very, very good! I could never think of that!", "Excellent! So close to perfect that I would round it up!"],
  good: ["Good move. Solid. Like me. Nobody notices solid until it's gone.", "A good, honest move. Not flashy. Flashy is overrated.", "Good. Not the best, but it keeps everything together.", "Good move! Solid, steady, like a pawn on the fourth rank!", "That is a good one! Keep going!", "Nice! Not perfect, but definitely good!", "Good move! Solid and steady! Like a pawn chain!", "Nice! Keep going!", "Good move! I give it one gold star and half a sticker!"],
  book: ["Book move. People have played this for a hundred years. Following the path is fine. Just don't forget you can leave it.", "Still in the book. Everyone starts by copying someone.", "Theory. Safe and known. The interesting part of your story starts later.", "Book move! The old masters played this, and now you do too!", "Theory! I love theory. It is like having a map!", "Still in the book! The path is clear for now!", "Book! The old masters would be happy!", "Theory! I love when it is like a map!", "Book move! I have read that book. Well, I have stood on it."],
  inaccuracy: ["An inaccuracy. Small slips add up. Ask me how I know. I've been one square from promotion for six years.", "Hmm. Not quite. It's fine, nobody plays a whole game without a wobble.", "A little inaccurate. The better move was hiding. They usually are.", "Hmm, a small inaccuracy. That is okay, little things add up and we fix them!", "Oh, a bit off. But we can fix it! I believe in us!", "An inaccuracy. Do not worry. I make those every other move!", "Not the best, but not a disaster! Keep going!", "A little inaccuracy! It is fine! We all do that!", "Hmm, not the best. But nothing is broken! Keep going!", "A tiny wobble! Like when I try to stand on one foot. I only have the one."],
  mistake: ["A mistake. It's okay. Pawns can't move backwards, so I've learned to just keep going.", "Ouch, a mistake. The board doesn't hold grudges. Try not to either.", "That one hurt a bit. Mistakes are just the board's way of teaching. Rude teacher, though.", "A mistake. It is okay. I have made loads. Mostly walking into forks.", "Oh no. That one hurt. But we get back up. Pawns always get back up!", "A mistake. We learn from it. I will help you!", "Ouch. It is alright. Take a breath. Let us look together.", "A mistake. Aww. That is okay. We learn from them!", "Oh dear. A mistake. Let us fix it together!", "Uh oh. I am going to look at the ceiling and pretend I did not see."],
  miss: ["A miss! The chance was right there. Most chances don't knock twice. But some do. Stay ready.", "You missed it. Your opponent gave you a gift and you left it on the table. We all do that, more than we admit.", "Missed chance. Don't beat yourself up. Look at it, learn it, and next time you'll see it.", "A miss! They gave you a chance. Next time we spot it together!", "You missed it, but I almost missed it too! Okay, I did miss it.", "A miss! They gave you a chance! We can spot it next time!", "It was right there! I was pointing! I have no arms but I was pointing!"],
  blunder: ["Oof. A blunder. I've seen pawns cry over less. Breathe. It's only a game. Mostly.", "Blunder. One move, and everything changes. Strange how fragile things are.", "That's a blunder. Don't close the review. The players who get better are the ones who look at moments like this.", "A blunder. Oh no. It is okay. It is really, really okay. Maybe.", "Oh! A big one! Deep breath. Everyone does it. Even queens. Okay, mostly pawns.", "A blunder. Do not be sad. I am right here. Look at me, I am right here!", "That was rough. But we will learn from it. I promise. Pawns promise.", "A blunder! Oh no! It is okay! I will be right here!", "Oof. A big one. It is alright. Even great players do it!", "AAH! Sorry. That was my inside scream. It got outside.", "Oh no. Quick, if we knock the board over, nobody has to know."],
  start: ["Hi, I'm Pip. I'm a pawn. My dream is to reach the other side and become a queen. Let's look at your game while I keep walking.", "Pip here. Let's go through it together, one move at a time. That's how I do everything.", "Ooh, a game to look at! I am so excited! Let us see!", "Show me the game! I will try to be helpful! And not cry!", "Review time! I brought a tiny magnifying glass and a very large amount of optimism!"],
  mate: ["Checkmate. Somewhere a king is lying down very quietly.", "And that's mate. Games end. That's what makes them matter.", "Checkmate! I got goosebumps! Pawn goosebumps!", "Mate! That was beautiful!", "Checkmate! I got goosebumps all the way up my little pawn head!"],
  great_game: ["What a game. If I played like that, I'd already be a queen.", "That was strong chess. Remember how this felt. You'll need it on the bad days.", "What a game! I am so proud of you! Pips for everyone!"],
  ok_game: ["A decent game, with some good and some not so good. Pretty much like everything else.", "Not bad at all. A few slips, but you kept walking. That's the whole trick.", "A decent game! Some good bits and some not so good bits! That is chess!"],
  rough_game: ["Rough game. But every grandmaster lost hundreds of these. The only real loss is never looking back at it, and you're looking back right now.", "That one didn't go well. That's okay. I've been stuck on the same square for years, and I'm still here.", "A rough one. It is okay. Let us find the good bits together!"],
};
const coachId = () => { try { const c = localStorage.getItem("bkc_coach"); return COACHES[c] ? c : "pip"; } catch (e) { return "pip"; } };
const coachName = () => COACHES[coachId()].name;
const pipPick = (k, seed) => { const c = coachId(), L = c === "pip" ? [...(PIP[k] || []), ...((COACH_LINES.pip || {})[k] || [])] : (COACH_LINES[c] || {})[k] || []; const A = L.length ? L : c === "pip" ? PIP.good : COACH_LINES[c].good; return A[Math.abs(seed | 0) % A.length]; };
/* one fun fact per opening, the first time its name shows up in the review */
const storyFact = (f) => (f.startsWith("Fun fact") ? f : "Fun fact: " + f);   /* the exact wording the voice clips were made from */
function rvFact(i) {   /* book moves walk through the opening's story: the name, the idea, then the facts and a famous game, a new one each move */
  const nm = rv.openName[i]; if (!nm) return null; rv.storyAt = rv.storyAt || {}; if (rv.storyAt[i] !== undefined) return rv.storyAt[i];
  const S = openStory(nm); let items;
  if (S) { const G = S.game && OPEN_GAMES[S.game]; items = [S.origin, "The idea: " + S.idea, ...S.facts.map(storyFact), ...(G ? [`A famous game in this opening: ${G.title}, ${G.who}, ${G.when}. ${G.note}`] : [])]; }
  else { const f = openFact(nm); items = f ? [f] : []; }
  rv.storyK = rv.storyK || {}; const key = S ? S.name : nm, k = rv.storyK[key] || 0; rv.storyK[key] = k + 1;
  if (items[k]) return (rv.storyAt[i] = items[k]);
  rv.genK = rv.genK == null ? (rv.N * 5 + 3) % CHESS_FACTS.length : rv.genK; const used = (rv.genN = (rv.genN || 0) + 1);   /* the opening story has run out: a general fact, at most three per game */
  return (rv.storyAt[i] = used <= 3 ? "Fun fact: " + CHESS_FACTS[(rv.genK + used) % CHESS_FACTS.length] : null);
}
const rvLineKey = (d) => { if (d.san.endsWith("#")) return "mate"; if (d.cls === "desperado" || d.cls === "zugzwang") return "great"; if (d.cls !== "brilliant") return d.cls; const sc = (rv.sac || {})[d.i] || {}; return sc.under ? "underpromo" : sc.piece === "q" ? "brilliant_q" : sc.piece === "r" ? "brilliant_r" : sc.piece ? "brilliant_minor" : "brilliant"; };
const PIP_MOOD = { desperado: "wow", zugzwang: "wow", forced: "calm", brilliant: "wow", great: "wow", best: "happy", excellent: "happy", good: "calm", book: "calm", inaccuracy: "hmm", mistake: "sad", miss: "hmm", blunder: "shock", start: "happy", mate: "wow", great_game: "wow", ok_game: "calm", rough_game: "sad" };
function coachFace(mood, cx, cy) { const ink = "#2a1a08", e = { happy: `<path d="M${cx - 12} ${cy}q4 -5 8 0M${cx + 4} ${cy}q4 -5 8 0" stroke="${ink}" stroke-width="3" fill="none" stroke-linecap="round"/>`, wow: `<circle cx="${cx - 8}" cy="${cy}" r="4.5" fill="${ink}"/><circle cx="${cx + 8}" cy="${cy}" r="4.5" fill="${ink}"/>`, shock: `<circle cx="${cx - 8}" cy="${cy}" r="5" fill="#fff" stroke="${ink}" stroke-width="2"/><circle cx="${cx + 8}" cy="${cy}" r="5" fill="#fff" stroke="${ink}" stroke-width="2"/>`, sad: `<path d="M${cx - 12} ${cy - 1}q4 3 8 1M${cx + 4} ${cy}q4 2 8 -1" stroke="${ink}" stroke-width="3" fill="none" stroke-linecap="round"/>`, hmm: `<circle cx="${cx - 8}" cy="${cy}" r="3" fill="${ink}"/><circle cx="${cx + 8}" cy="${cy}" r="3" fill="${ink}"/><path d="M${cx + 4} ${cy - 8}l9 -2" stroke="${ink}" stroke-width="3" stroke-linecap="round"/>`, calm: `<circle cx="${cx - 8}" cy="${cy}" r="3" fill="${ink}"/><circle cx="${cx + 8}" cy="${cy}" r="3" fill="${ink}"/>` }[mood] || "", m = { happy: `<path d="M${cx - 8} ${cy + 10}q8 8 16 0" stroke="${ink}" stroke-width="3" fill="none" stroke-linecap="round"/>`, wow: `<ellipse cx="${cx}" cy="${cy + 12}" rx="5" ry="6" fill="${ink}"/>`, shock: `<ellipse cx="${cx}" cy="${cy + 13}" rx="4" ry="5" fill="${ink}"/>`, sad: `<path d="M${cx - 7} ${cy + 15}q7 -6 14 0" stroke="${ink}" stroke-width="3" fill="none" stroke-linecap="round"/>`, hmm: `<path d="M${cx - 6} ${cy + 12}h11" stroke="${ink}" stroke-width="3" stroke-linecap="round"/>`, calm: `<path d="M${cx - 6} ${cy + 11}q6 4 12 0" stroke="${ink}" stroke-width="3" fill="none" stroke-linecap="round"/>` }[mood] || ""; return e + m; }
const COACH_SVG = {
  vera: (md) => `<svg class="pip ${md}" viewBox="0 0 100 120" aria-hidden="true"><defs><linearGradient id="vrg" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="#f6e7ff"/><stop offset="1" stop-color="#b48be0"/></linearGradient></defs><ellipse cx="50" cy="114" rx="30" ry="5" fill="#000" opacity=".18"/><path d="M20 108h60l-6-14H26z" fill="url(#vrg)" stroke="#4b2a6e" stroke-width="2.5"/><path d="M28 94c2-14 8-22 10-30h24c2 8 8 16 10 30z" fill="url(#vrg)" stroke="#4b2a6e" stroke-width="2.5"/><circle cx="50" cy="50" r="24" fill="url(#vrg)" stroke="#4b2a6e" stroke-width="2.5"/><path d="M26 34l6-18 9 12 9-16 9 16 9-12 6 18z" fill="#f2c14e" stroke="#7a5a10" stroke-width="2.5" stroke-linejoin="round"/>${[32, 41, 50, 59, 68].map((x, k) => `<circle cx="${x}" cy="${k % 2 ? 22 : 16}" r="3" fill="#e84a5f"/>`).join("")}${coachFace(md, 50, 50)}</svg>`,
  bea: (md) => `<svg class="pip ${md}" viewBox="0 0 100 120" aria-hidden="true"><defs><linearGradient id="bag" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="#e9fbf3"/><stop offset="1" stop-color="#7cc6a5"/></linearGradient></defs><ellipse cx="50" cy="114" rx="30" ry="5" fill="#000" opacity=".18"/><path d="M22 108h56l-6-14H28z" fill="url(#bag)" stroke="#1f5a45" stroke-width="2.5"/><path d="M32 94c0-12 6-20 8-26h20c2 6 8 14 8 26z" fill="url(#bag)" stroke="#1f5a45" stroke-width="2.5"/><path d="M50 10c18 10 26 26 24 42c-2 14-12 20-24 20s-22-6-24-20c-2-16 6-32 24-42z" fill="url(#bag)" stroke="#1f5a45" stroke-width="2.5"/><path d="M58 18l-14 22" stroke="#1f5a45" stroke-width="4" stroke-linecap="round"/><circle cx="50" cy="8" r="5" fill="url(#bag)" stroke="#1f5a45" stroke-width="2.5"/>${coachFace(md, 50, 50)}</svg>`,
};
function pipSVGRaw(mood) { const c = localStorage.getItem("bkc_coach"); try { localStorage.setItem("bkc_coach", "pip"); return pipSVG(mood); } finally { try { if (c) localStorage.setItem("bkc_coach", c); else localStorage.removeItem("bkc_coach"); } catch (e) { /* blocked */ } } }
function pipSVG(mood = "calm") {
  if (coachId() !== "pip") return COACH_SVG[coachId()](mood);
  const eyes = { happy: '<path d="M38 50q4-5 8 0M54 50q4-5 8 0" class="pe"/>', wow: '<circle cx="42" cy="49" r="4.5" class="pf"/><circle cx="58" cy="49" r="4.5" class="pf"/><circle cx="43.5" cy="47.5" r="1.5" fill="#fff"/><circle cx="59.5" cy="47.5" r="1.5" fill="#fff"/>', shock: '<circle cx="42" cy="49" r="5" fill="#fff" class="pe"/><circle cx="58" cy="49" r="5" fill="#fff" class="pe"/><circle cx="42" cy="50" r="2" class="pf"/><circle cx="58" cy="50" r="2" class="pf"/>', sad: '<path d="M38 48q4 3 8 1M54 49q4 2 8-1" class="pe"/>', hmm: '<circle cx="42" cy="49" r="3" class="pf"/><circle cx="58" cy="49" r="3" class="pf"/><path d="M54 42l9-2" class="pe"/>', calm: '<circle cx="42" cy="49" r="3" class="pf"/><circle cx="58" cy="49" r="3" class="pf"/>' }[mood] || "";
  const mouth = { happy: '<path d="M42 60q8 8 16 0" class="pe"/>', wow: '<ellipse cx="50" cy="61" rx="5" ry="6" class="pf"/>', shock: '<ellipse cx="50" cy="62" rx="4" ry="5" class="pf"/>', sad: '<path d="M43 64q7-6 14 0" class="pe"/>', hmm: '<path d="M44 62h11" class="pe"/>', calm: '<path d="M44 60q6 4 12 0" class="pe"/>' }[mood] || "";
  const cheeks = mood === "happy" || mood === "wow" ? '<circle cx="36" cy="57" r="4" fill="#ff9a8a" opacity=".55"/><circle cx="64" cy="57" r="4" fill="#ff9a8a" opacity=".55"/>' : "";
  const tear = mood === "sad" ? '<path d="M61 53q2 4 0 6q-2-2 0-6z" fill="#7cc6ff"/>' : "";
  const sweat = mood === "shock" ? '<path d="M70 38q3 5 0 7q-3-2 0-7z" fill="#7cc6ff"/>' : "";
  return `<svg class="pip ${mood}" viewBox="0 0 100 120" aria-hidden="true"><defs><linearGradient id="pipg" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="#fff3cf"/><stop offset="1" stop-color="#e8c35a"/></linearGradient></defs>
    <ellipse cx="50" cy="114" rx="30" ry="5" fill="#000" opacity=".18"/>
    <path d="M22 108h56l-6-14H28z" fill="url(#pipg)" stroke="#6b4e10" stroke-width="2.5" stroke-linejoin="round"/>
    <path d="M30 94c2-12 8-18 8-18h24s6 6 8 18z" fill="url(#pipg)" stroke="#6b4e10" stroke-width="2.5" stroke-linejoin="round"/>
    <circle cx="50" cy="52" r="26" fill="url(#pipg)" stroke="#6b4e10" stroke-width="2.5"/>
    <path d="M28 40q22-22 44 0" fill="none" stroke="#c0392b" stroke-width="5" stroke-linecap="round"/><path d="M68 39l10 10" stroke="#c0392b" stroke-width="5" stroke-linecap="round"/>
    ${cheeks}${eyes}${mouth}${tear}${sweat}</svg>`;
}
/* Pip pops into the corner on results across the chess page */
const PIP_POP = { "You win": ["wow", "You won! I'm going to tell every pawn I know."], "You lost": ["sad", "A loss. I've lost more games than I can count, and I still get up every morning and step forward."], "Draw": ["calm", "A draw. Nobody won, nobody lost. Sometimes that's exactly right."], "Checkmate": ["wow", "Checkmate. Somewhere a king is lying down very quietly."], "All three dailies done": ["happy", "All three dailies done! Same time tomorrow? I'll save you a square."] };
let pipT = null;
function pipPop(text, mood = "happy") {
  if (inMatch() || coachHidden()) return;   /* the opponent has the corner, or the coach was sent away */
  let el = document.getElementById("pipc"); if (!el) { el = Object.assign(document.body.appendChild(document.createElement("div")), { id: "pipc" }); el.setAttribute("role", "status"); el.addEventListener("click", () => el.classList.remove("on")); }
  el.innerHTML = `${pipSVG(mood)}<div class="pipsay"><b>${esc(coachName())}</b>${esc(text)}</div>`; el.classList.add("on", "talk"); clearTimeout(pipT); pipT = setTimeout(() => { el.classList.remove("talk"); el.innerHTML = pipSVG("calm"); }, Math.min(10000, 3200 + text.length * 50));
}
/* ---------- moments: a burst on right answers, a shake on wrong ones, streak banners and the end of a game ---------- */
const CFX = (() => {
  const RM = matchMedia("(prefers-reduced-motion: reduce)").matches; let px = innerWidth / 2, py = innerHeight / 2, lastStreak = 0;
  addEventListener("pointerdown", (e) => { px = e.clientX; py = e.clientY; }, { capture: true, passive: true });
  const add = (cls, html, at, ms) => { const e = document.createElement("div"); e.className = cls; e.innerHTML = html; e.setAttribute("aria-hidden", "true"); if (at) { e.style.left = at[0] + "px"; e.style.top = at[1] + "px"; } document.body.appendChild(e); setTimeout(() => e.remove(), ms); };
  const cols = ["--ok", "--gold", "--light", "--ok"];
  const burst = () => { let h = "<b></b>"; for (let k = 0; k < 16; k++) { const a = (k / 16) * Math.PI * 2, d = 60 + Math.random() * 70; h += `<i style="--c:var(${cols[k % 4]});--x:${(Math.cos(a) * d).toFixed(0)}px;--y:${(Math.sin(a) * d).toFixed(0)}px"></i>`; } add("fx-burst", h, [px, py], 900); };
  const confetti = () => { let h = ""; for (let k = 0; k < 44; k++) h += `<i style="left:${(Math.random() * 100).toFixed(1)}%;--c:var(${cols[k % 4]});--x:${((Math.random() - 0.5) * 240).toFixed(0)}px;--r:${(Math.random() * 720 - 360).toFixed(0)}deg;animation-delay:${(Math.random() * 0.4).toFixed(2)}s"></i>`; add("fx-conf", h, null, 2800); };
  const shake = () => { const el = document.querySelector("#app > .card") || document.querySelector("#app .card"); if (!el) return; el.classList.remove("fx-shake"); void el.offsetWidth; el.classList.add("fx-shake"); setTimeout(() => el.classList.remove("fx-shake"), 520); };
  const banner = (a, b) => { document.querySelectorAll(".fx-banner").forEach((e) => e.remove()); add("fx-banner", `${a}<small>${b}</small>`, null, 2000); confetti(); };
  const M = { 3: ["3 in a row", "Heating up"], 5: ["5 in a row", "On fire"], 10: ["10 in a row", "Unstoppable"], 15: ["15 in a row", "Grandmaster vibes"], 20: ["20 in a row", "Legendary"] };
  const api = {
    right() { if (RM) return; burst(); setTimeout(() => { const n = st && st.streak; if (n && n !== lastStreak && (M[n] || (n > 20 && n % 5 === 0))) { lastStreak = n; const m = M[n] || [n + " in a row", "Legendary"]; banner(m[0], m[1]); pipPop(pipPick("great", n), "wow"); } else if (!n) lastStreak = 0; }, 30); },
    wrong() { lastStreak = 0; shake(); },
    end(win) { if (win) { if (!RM) confetti(); } else shake(); },
  };
  const ok0 = Snd.ok.bind(Snd), bad0 = Snd.bad.bind(Snd), end0 = Snd.end.bind(Snd);
  Snd.ok = function () { api.right(); return ok0(); }; Snd.bad = function () { api.wrong(); return bad0(); }; Snd.end = function (w) { api.end(w); return end0(w); };
  return api;
})();
/* in a game against a character the coach leaves the corner: only the opponent's bubble appears there */
const coachHidden = () => { try { return localStorage.getItem("bkc_coach_hide") === "1"; } catch (e) { return false; } };
const inMatch = () => { try { return st.game === "ai" && !!live; } catch (e) { return false; } };
/* the coach waits in the corner from the start, like the sidekicks in the other sports; the review shows it in its panel instead */
setInterval(() => { let el = document.getElementById("pipc"); if (!el) { if (!document.getElementById("app") || document.getElementById("splash") || document.getElementById("ctp")) return; el = Object.assign(document.body.appendChild(document.createElement("div")), { id: "pipc" }); el.setAttribute("role", "status"); el.addEventListener("click", () => el.classList.remove("talk")); el.innerHTML = pipSVG("calm"); el.classList.add("on"); }
  const match = inMatch(); if (!match && el.dataset.bot) { delete el.dataset.bot; el.dataset.coach = ""; el.classList.remove("talk"); el.classList.add("on"); }
  el.classList.toggle("hide", typeof st !== "undefined" && (st.game === "review" || st.game === "sim" || (match && !el.dataset.bot) || (!match && coachHidden()))); if (!el.classList.contains("talk") && el.dataset.coach !== coachId()) { el.dataset.coach = coachId(); el.innerHTML = pipSVG("calm"); } }, 1000);
const PIPV = { on: (() => { try { return localStorage.getItem("bk_pip_voice") !== "0"; } catch (e) { return true; } })() };
function pipSay(text) { if (!PIPV.on) return; try { if (Snd && Snd.on === false) return; } catch (e) { /* no sound object */ } AIVoice.play(text, { voice: COACHES[coachId()].voice, volume: 0.95 }); }
/* ---------- the game report: estimated rating, phases, key moments ---------- */
const RV_ELO = [[0, 100], [40, 400], [50, 700], [60, 1000], [70, 1350], [75, 1550], [80, 1800], [85, 2050], [90, 2350], [93, 2550], [95, 2700], [97, 2850], [99, 3000]];
/* Game rating from average centipawn loss (ACPL): rating ~ 3100 x e^(-ACPL/100), a regression that fits rated games
   from about 800 to 2800. Book and forced moves are left out; with few moves the estimate is pulled toward 1500,
   because a handful of moves can't prove much. */
/* Game rating, calibrated on 63,815 real Lichess games with Stockfish evaluations (src/85): a quality score from the
   average loss and the shares of blunders (300+), mistakes (100-299) and slips (50-99), turned into a rating by
   percentile (a game among the best 10% gets the rating of the top 10% of players at that speed). Near-flawless long games
   are extended upward with the typical-loss-by-rating curve, since the sample has few players above 2500. Short games are
   pulled toward the middle. The scale is Lichess's. */
const RCAL = DATA.ratecal || null;
const rvSpeed = () => { const s = String(rv.speed || "").toLowerCase(); return s.includes("bullet") ? "Bullet" : s.includes("blitz") ? "Blitz" : s.includes("classical") || s.includes("daily") || s.includes("correspondence") ? "Classical" : "Rapid"; };
function rvRate(list) {
  if (!RCAL) return rvEloCpl0(list); let L = list.filter((x) => x.cpl != null && Math.ceil(x.i / 2) > RCAL.book && x.cls !== "forced" && Math.abs(x.cpb) < 300); const tight = L.length;   /* only moves made while the game was in the balance */
  if (L.length < 12) L = list.filter((x) => x.cpl != null && Math.ceil(x.i / 2) > RCAL.book && x.cls !== "forced" && Math.abs(x.cpb) < 800);   /* a one-sided game: count the decided moves too, so both players still get a rating */
  if (L.length < 4) return null;
  const n = L.length, acpl = L.reduce((a, x) => a + x.cpl, 0) / n, sh = (lo, hi) => L.filter((x) => x.cpl >= lo && x.cpl < hi).length / n, b = sh(300, 1e9), m = sh(100, 300), sl = sh(50, 100), sp = rvSpeed(), c = RCAL.coef;
  const q = c[0] + c[1] * Math.log(acpl + 5) + c[2] * b + c[3] * m + c[4] * sl + RCAL.speeds.slice(1).reduce((a, s2, k) => a + (s2 === sp ? c[5 + k] : 0), 0);
  const M = RCAL.maps[sp] || RCAL.maps.Rapid, qs = M.q, rs = M.r; let k = 0; while (k < 99 && qs[k + 1] < q) k++;
  let pct = q <= qs[0] ? 0 : q >= qs[100] ? 100 : k + Math.max(0, Math.min(1, (q - qs[k]) / ((qs[k + 1] - qs[k]) || 1)));
  pct = 50 + (pct - 50) * (n / (n + 8)); const j = Math.min(99, Math.floor(pct)); let r = rs[j] + (rs[j + 1] - rs[j]) * (pct - j);
  const cv = (RCAL.curve[sp] || RCAL.curve.Rapid).slice().sort((x, y) => x[0] - y[0]);
  if (n >= 20 && acpl < 15 && b === 0 && m === 0 && cv.length > 3) { const [r1, a1] = cv[cv.length - 1], [r0, a0] = cv[cv.length - 4], slope = (r1 - r0) / ((a0 - a1) || 1); r = Math.max(r, Math.min(2900, r1 + (a1 - acpl) * slope)); }
  let lo = r - 270, hi = r + 270, mid = r; const SPR = RCAL.spread;
  if (SPR && SPR.length > 2) { const x = Math.max(SPR[0][0], Math.min(SPR[SPR.length - 1][0], r)); let k2 = 0; while (k2 < SPR.length - 2 && SPR[k2 + 1][0] < x) k2++; const [c0, ...a] = SPR[k2], [c1, ...b2] = SPR[k2 + 1], t = (x - c0) / ((c1 - c0) || 1), at = (j) => a[j] + (b2[j] - a[j]) * t, sh = r - x; lo = at(0) + sh; mid = at(1) + sh; hi = at(2) + sh; }   /* where 80% of real players who played like this are rated */
  if (tight < 6) { lo = mid - (mid - lo) * 1.15; hi = mid + (hi - mid) * 1.15; }
  lo = Math.max(lo, mid - 450); hi = Math.min(hi, mid + 450);   /* never wider than about 900 points   /* very few contested moves: wider still */
  return { elo: Math.round(mid * 10) / 10, acpl: Math.round(acpl * 10) / 10, lo: Math.round(lo), hi: Math.round(hi), n };
}
/* rough Lichess -> chess.com conversion: about 300 lower at 1200, 200 at 1800, 100 at 2200, level by 2600 (an average of published comparisons, not exact) */
function rvToCC(r) { const T = [[800, 300], [1200, 300], [1800, 200], [2200, 100], [2600, 0], [3200, 0]]; let k = 1; while (k < T.length - 1 && r > T[k][0]) k++; const [x0, d0] = T[k - 1], [x1, d1] = T[k]; return r - (d0 + (d1 - d0) * Math.max(0, Math.min(1, (r - x0) / (x1 - x0)))); }
function rvEloCpl(list) { return rvEloCpl0(list); }
function rvEloCpl0(list) { const L = list.filter((x) => x.cls !== "book" && x.cls !== "forced" && x.cpl != null); if (L.length < 4) return null; const acpl = L.reduce((a, x) => a + x.cpl, 0) / L.length, raw = 3100 * Math.exp(-acpl / 100), w = L.length / (L.length + 10); return { elo: Math.round((w * raw + (1 - w) * 1500) / 50) * 50, acpl: Math.round(acpl) }; }
function rvElo(acc) { for (let k = 1; k < RV_ELO.length; k++) if (acc <= RV_ELO[k][0]) { const [a0, e0] = RV_ELO[k - 1], [a1, e1] = RV_ELO[k]; return Math.round((e0 + (e1 - e0) * (acc - a0) / (a1 - a0)) / 50) * 50; } return 3000; }
const rvNP = (fen) => { let s = 0; for (const ch of fen.split(" ")[0]) s += { q: 9, r: 5, b: 3, n: 3, Q: 9, R: 5, B: 3, N: 3 }[ch] || 0; return s; };
function rvPhaseOf(i) { const lastBook = rv.book.lastIndexOf(true); if (rvNP(rv.fen[i - 1]) <= 26) return "end"; return i <= Math.min(30, Math.max(lastBook, 16)) ? "open" : "mid"; }
const RV_PH = [["open", "Opening"], ["mid", "Middlegame"], ["end", "Endgame"]];
const rvGrade = (a) => (a == null ? null : a >= 95 ? "best" : a >= 88 ? "excellent" : a >= 78 ? "good" : a >= 65 ? "inaccuracy" : a >= 50 ? "mistake" : "blunder");
/* the report's opening card: how far the game followed theory, where it left the main line, the story, and doors to explore it */
function rvOpeningHTML() {
  const lastBook = rv.book.lastIndexOf(true); if (lastBook < 1) return ""; const nm = rv.openName[lastBook], S = openStory(nm), G = S && S.game && OPEN_GAMES[S.game];
  let dev = ""; if (S) { const L = S.line.split(" "); let k = 0; while (k < L.length && k < rv.N && rv.sans[k] === L[k]) k++; dev = k >= L.length ? `You followed the main line all the way, ${Math.ceil(L.length / 2)} moves deep.` : k >= rv.N ? "" : k >= 2 ? `You followed the main line until move ${Math.ceil((k + 1) / 2)}, where ${esc(rv.sans[k])} was played. The main line goes ${Math.ceil((k + 1) / 2)}${k % 2 ? "..." : "."} ${esc(L[k])}.` : ""; }
  return `<div class="rvop"><span class="label">${ic("book")}Opening</span><b>${esc(nm)}</b><p class="fine">In known theory for ${Math.ceil(lastBook / 2)} move${lastBook > 2 ? "s" : ""}. ${dev}</p>${S ? `<p>${esc(S.origin)}</p>` : ""}<div class="row"><button class="btn ghost" type="button" data-rvop="explore">${ic("compass")}Explore this opening</button>${G ? `<button class="btn ghost" type="button" data-rvop="game:${S.game}">${ic("trophy")}${esc(G.title)}</button>` : ""}</div></div>`;
}
document.addEventListener("click", (e) => {
  const t = e.target.closest && e.target.closest("[data-rvop]"); if (!t || !rv) return; const v = t.dataset.rvop;
  if (v === "explore") { const lb = rv.book.lastIndexOf(true); EX.sans = rv.sans.slice(0, Math.max(lb, 0)); EX.sel = null; EX.tab = "name"; EX.quiz = null; rvStop(); st = { game: "x" }; return explorerPage(); }
  if (v.startsWith("game:")) { st = { game: "x" }; return exClassic(v.slice(5), false); }
});
function rvReport() {
  const el = rvEl("rvRep"); if (!el) return; if (!rv.done) { el.innerHTML = ""; return; }
  const side = (w) => rv.data.filter((x) => x && x.white === w && x.cls !== "book"), accOf = (l) => (l.length ? l.reduce((s, x) => s + x.acc, 0) / l.length : null);
  const P = [true, false].map((w) => { const l = side(w), a = rvShownAcc(w), cc = rvCcRating(w); return { cc, w, n: l.length, acc: a, elo: (rvRate(l) || {}).elo || null, acpl: (rvRate(l) || {}).acpl, lo: (rvRate(l) || {}).lo, hi: (rvRate(l) || {}).hi, ph: RV_PH.map(([k]) => accOf(l.filter((x) => rvPhaseOf(x.i) === k))) }; });
  const moments = rv.data.filter((x) => x && x.cls !== "book").sort((a, b) => b.loss - a.loss).slice(0, 3).filter((x) => x.loss >= 8);
  const shine = rv.data.filter((x) => x && (x.cls === "brilliant" || x.cls === "great")).slice(0, 3);
  const notes = [];
  P.forEach((p) => { const nm = esc(rv.names[p.w ? 0 : 1]); const ph = RV_PH.map(([k, n], j) => [n, p.ph[j]]).filter((x) => x[1] != null); if (ph.length > 1) { const best = ph.reduce((a, b) => (b[1] > a[1] ? b : a)), worst = ph.reduce((a, b) => (b[1] < a[1] ? b : a)); if (best[0] !== worst[0]) notes.push(`${nm} was strongest in the ${best[0].toLowerCase()} (${Math.round(best[1])}%) and weakest in the ${worst[0].toLowerCase()} (${Math.round(worst[1])}%).`); } });
  const swing = rv.data.find((x) => x && x.before >= 85 && x.after < 60); if (swing) notes.push(`${esc(rv.names[swing.white ? 0 : 1])} had a winning position and let it slip with ${Math.ceil(swing.i / 2)}${swing.white ? "." : "..."} ${esc(swing.san)}.`);
  const cnt = (w, k) => rv.data.filter((x) => x && x.white === w && x.cls === k).length;
  [true, false].forEach((w) => { const b = cnt(w, "blunder"); if (!b && P[w ? 0 : 1].n >= 10) notes.push(`${esc(rv.names[w ? 0 : 1])} made no blunders.`); });
  el.innerHTML = `<div class="rvrep"><div class="rvelo">${P.map((p) => `<div class="rvel ${p.w ? "" : "dk"}"><small>${esc(rv.names[p.w ? 0 : 1])}</small>${p.cc ? `<b class="num">${p.cc}</b><span>game rating, chess.com style</span><span class="fine" title="chess.com does not publish its formula; this compares the accuracy with what is usual at your rating">our estimate, from chess.com's accuracy</span>` : `<b class="num">${p.elo == null ? "—" : p.elo.toFixed(1)}</b>${p.elo == null ? '<span class="fine" style="font-size:11px">decided too early to judge</span>' : ""}<span>game rating (Lichess scale)${p.lo ? ` · likely ${p.lo}–${p.hi}` : ""}</span>${p.elo == null ? "" : `<span class="fine" title="Lichess ratings run roughly 150 to 350 points above chess.com around club level and meet near 2500; this is a rough conversion, not exact">≈ ${rvToCC(p.elo).toFixed(1)} on chess.com (rough)</span>`}`}</div>`).join("")}</div>
    <table class="rvph"><tr><th></th>${P.map((p) => `<th>${p.w ? "White" : "Black"}</th>`).join("")}</tr>${RV_PH.map(([k, n], j) => `<tr><td>${n}</td>${P.map((p) => { const g = rvGrade(p.ph[j]); return `<td>${g ? `<i class="cls ${g}" title="${Math.round(p.ph[j])}% accuracy">${RVC[g][1]}</i>` : '<span class="fine">—</span>'}</td>`; }).join("")}</tr>`).join("")}</table>
    ${notes.length ? `<ul class="rvnotes">${notes.slice(0, 4).map((x) => `<li>${x}</li>`).join("")}</ul>` : ""}
    ${moments.length || shine.length ? `<div class="rvkm"><span class="label">Key moments</span>${[...shine, ...moments].map((x) => `<button type="button" class="rvkmb" data-ply="${x.i}"><i class="cls ${x.cls}">${RVC[x.cls][1]}</i>${Math.ceil(x.i / 2)}${x.white ? "." : "..."} ${esc(x.san)}</button>`).join("")}</div>` : ""}
    ${rvOpeningHTML()}
    ${(() => { const me = P[rv.color === "b" ? 1 : 0]; pipRemember(me.acc, me.cc || me.elo); return pipMemoryHTML(me.acc); })()}
    <p class="fine">Game rating (Lichess scale, ${rvSpeed().toLowerCase()}) is calibrated on 63,815 real rated games: how much each move gives away while the game is still in the balance and how often you blunder, matched to the ratings of players who play like that. One game is a weak signal: the range is where 80% of real players who played a game like this are rated, so it is wide on purpose, and it pulls strong and weak players toward the middle. Your average over several reviews is the number to trust. Phases: opening while in theory or the first moves, endgame once most pieces are off.</p></div>`;
}
/* ---------- review, part two: engine lines, retry a mistake, your own games, and Pip's memory ---------- */
function rvEngineHTML(i) {
  const pos = rv.pos[i]; if (!pos || !pos.lines || !pos.lines.length) return "";
  const fen = rv.fen[i], c = new Chess(fen); if (c.game_over()) return "";
  return `<div class="rveng"><div class="rvengh"><span class="label">Engine</span><span class="fine">depth ${pos.lines[0].depth || "?"}</span></div>${pos.lines.slice(0, 3).map((l, k) => `<div class="rvel2 ${k ? "" : "top"}"><b class="rvev ${l.cp >= 0 ? "w" : "b"}">${fmtEv(l)}</b><span class="pvl">${esc(pvLine(fen, l.pv, 8))}</span></div>`).join("")}</div>`;
}
/* retry: put the position back before the mistake and let the player look for something better */
function rvRetry() {
  const i = rv.i, d = rv.data[i - 1]; if (!d) return; if (rv.timer) rvPlay();
  rv.retry = { i, tries: 0, sel: null, c: new Chess(rv.fen[i - 1]), best: d.best };
  const L = rv.pos[i - 1].lines, w = (x) => (d.white ? x.w : 100 - x.w); rv.retry.ok = new Set(L.filter((x) => w(L[0]) - w(x) <= 3).map((x) => x.pv[0]));
  rvRetryPaint(`Your turn. ${d.san} was ${RVC[d.cls][2]}. Find a better move for ${d.white ? "White" : "Black"}.`, "hmm");
}
function rvRetryPaint(msg, mood, extra = "") {
  const R = rv.retry, targets = R.sel ? R.c.moves({ square: R.sel, verbose: true }).map((m) => m.to) : [];
  mkClear(document.getElementById("bd")); rvEl("rvBoard").innerHTML = boardHTML(R.c, { flip: rv.flip, sel: R.sel, targets }); rv.L.lastKey = "";
  setPart("rvOv", ""); setPart("rvCoach", `<div class="pipbox">${pipSVG(mood)}<div class="pipsay"><b>${esc(coachName())}</b>${esc(msg)}</div></div>${extra}<div class="row"><button class="btn ghost" data-rv="retryshow" type="button">${ic("bulb")}Show me</button><button class="btn ghost" data-rv="retryend" type="button">Back to the game</button></div>`);
}
function rvRetryClick(sq) {
  const R = rv.retry, p = R.c.get(sq);
  if (R.sel && R.c.moves({ square: R.sel, verbose: true }).some((m) => m.to === sq)) {
    const m = R.c.move({ from: R.sel, to: sq, promotion: "q" }), uci = m.from + m.to + (m.promotion || ""); R.sel = null;
    if (R.ok.has(uci) || uci === R.best) { try { Snd.move && Snd.move(m, R.c); } catch (e) { /* quiet */ } const L = rv.pos[R.i - 1].lines.find((x) => x.pv[0] === uci) || rv.pos[R.i - 1].lines[0]; rvRetryPaint(`That's it! ${m.san} keeps everything together.`, "wow", `<p class="fine">The line: <span class="pvl">${esc(pvLine(rv.fen[R.i - 1], L.pv, 8))}</span></p>`); pipSay(pipPick("best", R.i)); return; }
    R.tries++; R.c.undo(); try { Snd.wrong && Snd.wrong(); } catch (e) { /* quiet */ }
    if (R.tries >= 3) return rvRetryShow(`Three tries. Here it is: `);
    return rvRetryPaint(`${m.san}? Not quite. ${["Look again. What is the opponent threatening?", "Closer. Checks, captures, threats, in that order.", "One more try."][R.tries - 1]}`, "hmm");
  }
  R.sel = p && p.color === R.c.turn() ? sq : null; rvRetryPaint(`Your turn. Find a better move for ${R.c.turn() === "w" ? "White" : "Black"}.`, "calm");
}
function rvRetryShow(pre = "") { const R = rv.retry, L = rv.pos[R.i - 1].lines[0], san = uciSan(rv.fen[R.i - 1], L.pv[0]); R.sel = null; const c = new Chess(rv.fen[R.i - 1]); c.move(uciMv(L.pv[0])); R.c = c; rvRetryPaint(`${pre}${san} was the move.`, "calm", `<p class="fine">The line: <span class="pvl">${esc(pvLine(rv.fen[R.i - 1], L.pv, 8))}</span></p>`); }
function rvRetryEnd() { rv.retry = null; mkClear(document.getElementById("bd")); rvEl("rvBoard").innerHTML = boardHTML(rv.c, { flip: rv.flip, last: rv.i ? [rv.mv[rv.i - 1].from, rv.mv[rv.i - 1].to] : null }); rv.L.flipped = rv.flip; rvPaint(); }
document.addEventListener("click", (e) => { if (!rv || !rv.retry || (rv.pen && rv.pen.on)) return; const sq = e.target.closest && e.target.closest("#rvBoard [data-sq]"); if (sq) { e.stopPropagation(); rvRetryClick(sq.dataset.sq); } }, true);

/* explore: play any moves from the position on the board; Stockfish grades each one as it lands, on its own engine so it never waits behind the review */
let RVX_SF = null; const rvxSf = () => (RVX_SF = RVX_SF || mkSf());
function rvxAn(fen) {
  rv.xc = rv.xc || {}; if (rv.xc[fen]) return rv.xc[fen]; const c = new Chess(fen);
  if (c.in_checkmate()) { const ww = c.turn() === "b"; return (rv.xc[fen] = Promise.resolve({ lines: [], ev: { mate: 0, cp: ww ? MATE_CP : -MATE_CP, w: ww ? 100 : 0, term: ww ? "1-0" : "0-1" } })); }
  if (c.game_over()) return (rv.xc[fen] = Promise.resolve({ lines: [], ev: { mate: null, cp: 0, w: 50, term: "½-½" } }));
  const k = rv.fen.indexOf(fen), have = k >= 0 && rv.pos[k] && rv.pos[k].lines && rv.pos[k].lines.length ? rv.pos[k] : null; if (have) return (rv.xc[fen] = Promise.resolve(have));
  return (rv.xc[fen] = rvxSf().analyse(fen, SF_MODERN ? { multipv: 3, depth: 16, ms: 2500 } : { multipv: 2, depth: 12, ms: 1800 }).then((ln) => { const lines = ln.map((x) => lineW(x, c.turn())); return { lines, ev: lines[0] }; }).catch(() => { delete rv.xc[fen]; return null; }));
}
function rvxStart() {
  if (!rv) return; if (rv.timer) rvPlay(); if (rv.retry) rvRetryEnd(); const f0 = rv.fen[rv.i];
  rv.ex = { base: rv.i, f0, c: new Chess(f0), sel: null, steps: [], tok: 0 }; rvTab("moves"); rvxAn(f0); rvxPaint(); rvEl("rvCoach").scrollIntoView({ block: "nearest", behavior: "smooth" }); pipSay(pipPick("start", rv.i + 3));
}
function rvxGrade(st0, fenB, uci, a, b, recap) {
  const white = new Chess(fenB).turn() === "w", pov = (w) => (white ? w : 100 - w), L = a.lines || [], inTop = L.find((x) => x.pv[0] === uci), best = L[0] ? L[0].pv[0] : uci;
  const before = pov(a.ev.w); let after = inTop ? pov(inTop.w) : pov(b.ev.w); if (!inTop && L.length >= 2) after = Math.min(after, pov(L[L.length - 1].w)); if (b.ev.term) after = pov(b.ev.w);
  const loss = Math.max(0, before - after), isBest = uci === best || loss < 0.6, second = L[1] ? pov(L[1].w) : null, nLegal = new Chess(fenB).moves().length;
  let cls = nLegal === 1 ? "forced" : isBest ? "best" : loss <= 2 ? "excellent" : loss <= 5 ? "good" : loss <= 10 ? "inaccuracy" : loss <= 20 ? "mistake" : "blunder";
  if (cls === "best" && second != null && pov(L[0].w) - second >= 10 && after >= 30 && after <= 97 && !recap) cls = "great";   /* the only move that holds */
  Object.assign(st0, { cls, loss, before, after, best, isBest, bestSan: uciSan(fenB, best), white });
}
function rvxMove(m) {
  const X = rv.ex, fenB = X.c.fen(), mv = X.c.move(m); if (!mv) return; X.sel = null; const uci = mv.from + mv.to + (mv.promotion || ""), fenA = X.c.fen();
  X.steps.push({ san: mv.san, uci, fenB, fenA, from: mv.from, to: mv.to, cap: !!mv.captured, cls: null }); const stp = X.steps[X.steps.length - 1], tok = ++X.tok;
  try { Snd.move && Snd.move(mv, X.c); } catch (e) { /* quiet */ } rvxPaint();
  Promise.all([rvxAn(fenB), rvxAn(fenA)]).then(([a, b]) => {
    if (!rv || rv.ex !== X || X.steps.indexOf(stp) < 0) return; if (!a || !b) { stp.cls = "err"; return rvxPaint(); }
    const pv0 = X.steps[X.steps.indexOf(stp) - 1], recap = !!(mv.captured && (pv0 ? pv0.cap && pv0.to === mv.to : X.base && rv.mv[X.base - 1].captured && rv.mv[X.base - 1].to === mv.to)); rvxGrade(stp, fenB, uci, a, b, recap); stp.evA = b.ev; stp.evB = a.ev;
    if (X.steps[X.steps.length - 1] === stp) { rvxPaint(); if (tok === X.tok) { clearTimeout(rv.pipT); rv.pipT = setTimeout(() => { if (rv && rv.ex === X && X.tok === tok) pipSay(pipPick(stp.cls === "forced" ? "good" : stp.cls, X.steps.length * 5 + rv.i)); }, 500); } }
    else rvxPaint();
  });
}
function rvxPaint() {
  const X = rv && rv.ex; if (!X || !rvEl("rvCoach")) return; rvEl("rvXBtn")?.classList.add("on"); const f = rv.flip, c = X.c, last = X.steps[X.steps.length - 1], targets = X.sel ? c.moves({ square: X.sel, verbose: true }).map((m) => m.to) : [];
  if (X.painted !== c.fen()) { mkClear(document.getElementById("bd")); X.painted = c.fen(); if (rv.pen && rv.pen.from) { rv.pen.from = null; rvPenUI(); } } rvEl("rvBoard").innerHTML = boardHTML(c, { flip: f, sel: X.sel, targets, last: last ? [last.from, last.to] : X.base ? [rv.mv[X.base - 1].from, rv.mv[X.base - 1].to] : null }); rv.L.lastKey = ""; if (rv.pen && rv.pen.from) { const [pc0, pr0] = rv.pen.from, q0 = "abcdefgh"[f ? 7 - pc0 : pc0] + (f ? pr0 + 1 : 8 - pr0); document.querySelector(`#rvBoard [data-sq=${q0}]`)?.classList.add("penfrom"); }
  const fen = c.fen(), cachedP = rv.xc && rv.xc[fen]; let ov = "";
  if (last && last.cls && last.cls !== "err") { const [tc, tr] = rvSq(last.to, f), r = RVC[last.cls]; ov += `<span class="sqb cls ${last.cls}" style="left:${(tc + 1) * 12.5}%;top:${tr * 12.5}%">${r[1]}</span>`; }
  setPart("rvOv", ov);
  const num = (fenX) => { const p = fenX.split(" "); return +p[5] + (p[1] === "w" ? "." : "..."); };
  const chips = X.steps.map((s2, k) => `<span class="rvxs ${s2.cls || "wait"}" title="${s2.cls && RVC[s2.cls] ? RVC[s2.cls][0] : "Stockfish is looking"}">${k === 0 || s2.fenB.split(" ")[1] === "w" ? `<small>${num(s2.fenB)}</small>` : ""}${esc(s2.san)}${s2.cls && RVC[s2.cls] ? `<i class="cls ${s2.cls}">${RVC[s2.cls][1]}</i>` : s2.cls === "err" ? "<i>!</i>" : '<i><span class="spin"></span></i>'}</span>`).join("");
  let body;
  if (!last) body = `<p class="fine">Tap a piece, then a square. Any move for either side. Stockfish grades every move the moment it lands, and the game itself is left as it was.</p>`;
  else if (!last.cls) body = `<div class="coachhd"><b>${num(last.fenB)} ${esc(last.san)}</b></div><p class="fine"><span class="spin"></span> Stockfish is grading this move…</p>`;
  else if (last.cls === "err") body = `<p class="fine">Stockfish could not grade this move. It needs an internet connection the first time.</p>`;
  else { const r = RVC[last.cls], bad = ["inaccuracy", "mistake", "blunder"].includes(last.cls); body = `<div class="coachhd"><i class="cls big ${last.cls}">${r[1]}</i><div><b>${num(last.fenB)} ${esc(last.san)}</b> <span class="cname ${last.cls}">is ${r[2]}</span></div><span class="evtxt">${fmtEv(last.evB)} → ${fmtEv(last.evA)}</span></div><div class="wc"><span>Winning chance</span><b>${Math.round(last.before)}% → ${Math.round(last.after)}%</b></div>${last.isBest ? "" : `<p class="fine">Best was <b>${esc(last.bestSan)}</b>${bad ? "" : ", but this is close"}.</p>`}`; }
  const pk = last && last.cls && last.cls !== "err" ? (last.cls === "forced" ? "good" : last.cls) : "start";
  if (!rvEl("rvxPip")) setPart("rvCoach", `<div class="rvxhd"><b>${ic("compass")}Explore</b><span class="fine">from ${X.base ? `after ${Math.ceil(X.base / 2)}${X.base % 2 ? "." : "..."} ${esc(rv.sans[X.base - 1])}` : "the start"}</span></div><div id="rvxPip"></div><div id="rvxLine"></div><div id="rvxBody"></div><div id="rvxEng"></div><div id="rvxBtns"></div>`);   /* parts update on their own, so nothing replays its entrance */
  setPart("rvxPip", `<div class="pipbox">${pipSVG(PIP_MOOD[pk] || "calm")}<div class="pipsay"><b>${esc(coachName())}</b>${esc(pipPick(pk, X.steps.length * 5 + rv.i))}</div></div>`);
  setPart("rvxLine", chips ? `<div class="rvxline">${chips}</div>` : ""); setPart("rvxBody", body);
  setPart("rvxBtns", `<div class="row rvxbtns"><button class="btn ghost" data-rv="xundo" type="button" ${X.steps.length ? "" : "disabled"}>↶ Undo</button><button class="btn ghost" data-rv="xeng" type="button" ${c.game_over() ? "disabled" : ""}>${ic("bolt")}Engine move</button><button class="btn ghost" data-rv="xreset" type="button" ${X.steps.length ? "" : "disabled"}>⟲ Reset</button><button class="btn" data-rv="xend" type="button">Back to the game</button></div>`);
  const tok = X.tok; (cachedP || rvxAn(fen)).then((p) => {
    if (!p || !rv || rv.ex !== X) return; rv.xd = rv.xd || {}; rv.xd[fen] = 1; if (X.c.fen() !== fen) return; const W = p.ev.w, evl = rvEl("rvEvL"); rvEl("rvEvI").style.height = W + "%"; evl.textContent = fmtEv(p.ev); evl.className = "evl " + ((W >= 50) === f ? "top" : "bot") + (W >= 50 ? " onw" : " onb");
    const e2 = rvEl("rvxEng"); if (e2 && p.lines.length) setPart("rvxEng", `<div class="rveng"><div class="rvengh"><span class="label">Engine</span><span class="fine">depth ${p.lines[0].depth || "?"}</span></div>${p.lines.slice(0, 3).map((l, k) => `<div class="rvel2 ${k ? "" : "top"}"><b class="rvev ${l.cp >= 0 ? "w" : "b"}">${fmtEv(l)}</b><span class="pvl">${esc(pvLine(fen, l.pv, 8))}</span></div>`).join("")}</div>`);
    else if (e2) setPart("rvxEng", ""); void tok;
  });
  if (!(rv.xd && rv.xd[fen])) setPart("rvxEng", c.game_over() ? "" : `<p class="fine"><span class="spin"></span> Stockfish is looking at this position…</p>`);
}
function rvxClick(sq) {
  const X = rv.ex, c = X.c, p = c.get(sq);
  if (X.sel && c.moves({ square: X.sel, verbose: true }).some((m) => m.to === sq)) { const pr = c.moves({ square: X.sel, verbose: true }).find((m) => m.to === sq); return rvxMove({ from: X.sel, to: sq, promotion: pr.promotion ? "q" : undefined }); }
  X.sel = p && p.color === c.turn() && X.sel !== sq ? sq : null; rvxPaint();
}
function rvxEngine() { const X = rv.ex, fen = X.c.fen(); if (X.c.game_over() || X.busy) return; X.busy = true; rvxAn(fen).then((p) => { X.busy = false; if (!p || !rv || rv.ex !== X || X.c.fen() !== fen || !p.lines.length) return; rvxMove(uciMv(p.lines[0].pv[0])); }); }
function rvxUndo() { const X = rv.ex; if (!X.steps.length) return; X.steps.pop(); X.c.undo(); X.sel = null; X.tok++; rvxPaint(); }
function rvxReset() { const X = rv.ex; X.steps = []; X.c = new Chess(X.f0); X.sel = null; X.tok++; rvxPaint(); }
function rvxEnd() { if (!rv || !rv.ex) return; rv.ex = null; rvEl("rvXBtn")?.classList.remove("on"); if (RVX_SF) RVX_SF.stopAll(); mkClear(document.getElementById("bd")); rvEl("rvBoard").innerHTML = boardHTML(rv.c, { flip: rv.flip, last: rv.i ? [rv.mv[rv.i - 1].from, rv.mv[rv.i - 1].to] : null }); rv.L.lastKey = ""; rv.L.flipped = rv.flip; rv._h = null; const co = rvEl("rvCoach"); if (co) { co._h = null; co.innerHTML = ""; } rvPaint(); }
document.addEventListener("click", (e) => { if (!rv || !rv.ex || (rv.pen && rv.pen.on)) return; const sq = e.target.closest && e.target.closest("#rvBoard [data-sq]"); if (sq) { e.stopPropagation(); rvxClick(sq.dataset.sq); } }, true);

/* draw: a pen for arrows and square marks that works with taps (phones included); right-drag still works on a mouse */
function rvPenUI() { const P = rv && rv.pen, b = rvEl("rvPenBtn"); if (b) b.classList.toggle("on", !!(P && P.on)); setPart("rvPenBar", P && P.on ? `<div class="penbar"><span class="fine">${P.from ? "Now tap where the arrow ends (the same square marks it)." : "Tap a square, then another, to draw an arrow."}</span><span class="pencols">${Object.entries(MKC).map(([k, c]) => `<button type="button" class="pencol ${P.k === k ? "on" : ""}" data-pen="${k}" style="background:${c}" aria-label="${MKN[k]}" title="${MKN[k]}"></button>`).join("")}</span><button class="btn ghost" data-pen="clear" type="button">Clear</button></div>` : ""); }
function rvPenToggle() { if (!rv) return; rv.pen = rv.pen && rv.pen.on ? { on: false, k: rv.pen.k } : { on: true, k: (rv.pen && rv.pen.k) || "g", from: null }; document.querySelectorAll("#rvBoard .penfrom").forEach((x) => x.classList.remove("penfrom")); rvPenUI(); }
document.addEventListener("click", (e) => {
  if (!rv || !rvEl("rvBoard")) return; const pc = e.target.closest && e.target.closest("[data-pen]");
  if (pc) { const v = pc.dataset.pen; if (v === "clear") mkClear(document.getElementById("bd")); else rv.pen.k = v; return rvPenUI(); }
  if (!rv.pen || !rv.pen.on) return; const sq = e.target.closest && e.target.closest("#rvBoard [data-sq]"); if (!sq) return; e.stopPropagation(); e.preventDefault();
  const P = rv.pen, cell = rvSq(sq.dataset.sq, rv.flip);
  if (!P.from) { P.from = cell; sq.classList.add("penfrom"); return rvPenUI(); }
  document.querySelectorAll("#rvBoard .penfrom").forEach((x) => x.classList.remove("penfrom")); mkToggle(mkSvg(document.getElementById("bd")), P.from, cell, P.k); P.from = null; try { navigator.vibrate && navigator.vibrate(10); } catch (er) { /* none */ } rvPenUI();
}, true);

/* Pip remembers: your own reviewed games, kept in this browser */
const PIPH_KEY = "bkc_pip_hist";
const pipHist = () => { try { return JSON.parse(localStorage.getItem(PIPH_KEY) || "[]"); } catch (e) { return []; } };
const rvOwn = () => rv && ["import", "pgn", "ai", "online", "friend"].includes(rv.from);
function pipRemember(acc, elo) { if (!rvOwn() || acc == null || rv.saved) return; rv.saved = true; const h = pipHist(); h.push({ at: Date.now(), acc: Math.round(acc), elo, res: rv.result || "", vs: rv.names[rv.color === "w" ? 1 : 0] }); try { localStorage.setItem(PIPH_KEY, JSON.stringify(h.slice(-60))); } catch (e) { /* storage full */ } }
function pipMemoryHTML(acc) {
  if (!rvOwn()) return ""; const h = pipHist(); if (h.length < 2) return `<div class="pipmem"><b>${esc(coachName())} remembers</b><span class="fine">This is the first game I've seen from you. Review a few more and I'll start spotting patterns.</span></div>`;
  const prev = h.slice(0, -1), avg = prev.reduce((s, x) => s + x.acc, 0) / prev.length, diff = Math.round(acc - avg), best = Math.max(...prev.map((x) => x.acc));
  const pts = h.slice(-20), W = 240, H = 46, X = (k) => (pts.length < 2 ? W / 2 : (k / (pts.length - 1)) * (W - 8) + 4), Y = (a) => H - 4 - (a / 100) * (H - 8);
  const say = acc > best ? `Your most accurate game yet: ${Math.round(acc)}%. I'm writing this one on my square.` : diff >= 5 ? `${diff} points above your average of ${Math.round(avg)}%. You're improving, and I can see it.` : diff <= -5 ? `${-diff} points below your average. Off days happen. What matters is the next game.` : `Right around your average of ${Math.round(avg)}%. Steady. Steady is how pawns get to the other side.`;
  const er = h.filter((x) => x.elo), last = er.slice(-10), avgR = last.length ? Math.round(last.reduce((q, x) => q + x.elo, 0) / last.length / 25) * 25 : null, eloTxt = er.length >= 2 ? `<span class="fine">Your average game rating over your last ${last.length} reviewed games: <b>${avgR}</b> (single games swing a lot; this is the steadier number). Best single game: ${Math.max(...er.map((x) => x.elo))}.</span>` : "";
  return `<div class="pipmem"><b>${esc(coachName())} remembers · ${h.length} games</b>${eloTxt}<svg viewBox="0 0 ${W} ${H}" class="pipspark"><polyline points="${pts.map((x, k) => `${X(k).toFixed(1)},${Y(x.acc).toFixed(1)}`).join(" ")}" fill="none" stroke="var(--gold)" stroke-width="2.5" stroke-linejoin="round"/>${pts.map((x, k) => `<circle cx="${X(k).toFixed(1)}" cy="${Y(x.acc).toFixed(1)}" r="${k === pts.length - 1 ? 4 : 2}" fill="${k === pts.length - 1 ? "var(--ok)" : "var(--gold)"}"/>`).join("")}</svg><span>${esc(say)}</span></div>`;
}

/* your own games from Lichess or chess.com (both public APIs, no sign-in) */
let IMP = [];
const impUser = () => { try { return JSON.parse(localStorage.getItem("bkc_imp") || "{}"); } catch (e) { return {}; } };
async function impLoad(site, user) {
  const el = $("#impList"); if (!el) return; user = user.trim(); if (!/^[\w-]{2,30}$/.test(user)) { el.innerHTML = `<p class="fine">That doesn't look like a username.</p>`; return; }
  try { localStorage.setItem("bkc_imp", JSON.stringify({ site, user })); } catch (e) { /* blocked */ }
  el.innerHTML = `<p class="fine"><span class="spin"></span> Loading ${esc(user)}'s recent games from ${site === "li" ? "Lichess" : "chess.com"}…</p>`;
  try {
    if (site === "li") {
      const r = await fetch(`https://lichess.org/api/games/user/${encodeURIComponent(user)}?max=20&pgnInJson=true&opening=true&clocks=false&evals=false`, { headers: { Accept: "application/x-ndjson" } }); if (!r.ok) throw new Error(r.status);
      IMP = (await r.text()).trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((g) => g.variant === "standard" && g.pgn).map((g) => { const w = g.players.white, b = g.players.black, wn = (w.user && w.user.name) || (w.aiLevel ? "Stockfish " + w.aiLevel : "White"), bn = (b.user && b.user.name) || (b.aiLevel ? "Stockfish " + b.aiLevel : "Black"); return { pgn: g.pgn, w: wn, b: bn, wr: w.rating, br: b.rating, res: g.winner === "white" ? "1-0" : g.winner === "black" ? "0-1" : "1/2-1/2", at: g.createdAt, tc: g.speed, op: g.opening && g.opening.name, me: wn.toLowerCase() === user.toLowerCase() ? "w" : "b" }; });
    } else {
      const a = await fetch(`https://api.chess.com/pub/player/${encodeURIComponent(user.toLowerCase())}/games/archives`); if (!a.ok) throw new Error(a.status); const arch = (await a.json()).archives || [];
      let games = []; for (const u of arch.slice(-2).reverse()) { const r = await fetch(u); if (r.ok) games = games.concat(((await r.json()).games || []).reverse()); if (games.length >= 20) break; }
      IMP = games.filter((g) => g.rules === "chess" && g.pgn).slice(0, 20).map((g) => { const wr = g.white.result, res = wr === "win" ? "1-0" : g.black.result === "win" ? "0-1" : "1/2-1/2"; return { pgn: g.pgn, cc: true, ccAcc: g.accuracies ? [g.accuracies.white, g.accuracies.black] : null, w: g.white.username, b: g.black.username, wr: g.white.rating, br: g.black.rating, res, at: g.end_time * 1000, tc: g.time_class, op: ((g.pgn.match(/\[ECOUrl "[^"]*\/([^"]*)"/) || [])[1] || "").replace(/-/g, " "), me: g.white.username.toLowerCase() === user.toLowerCase() ? "w" : "b" }; });
    }
    if (!IMP.length) { el.innerHTML = `<p class="fine">No standard games found for ${esc(user)}.</p>`; return; }
    el.innerHTML = `<div class="cpgames">${IMP.map((g, k) => { const mine = g.me === "w", r = g.res === "1/2-1/2" ? "D" : (g.res === "1-0") === mine ? "W" : "L"; return `<button class="cpgame" type="button" data-imp="${k}"><span class="cpres r${r}">${r === "W" ? "Win" : r === "D" ? "Draw" : "Loss"}</span><span class="cpcol2"><b>vs ${esc(mine ? g.b : g.w)} ${(mine ? g.br : g.wr) ? `<small class="fine">(${mine ? g.br : g.wr})</small>` : ""}</b><span class="fine">${new Date(g.at).toLocaleDateString()} · ${esc(g.tc || "")} · ${mine ? "White" : "Black"}${g.op ? " · " + esc(g.op.slice(0, 40)) : ""}</span></span>${ic("arrow")}</button>`; }).join("")}</div>`;
  } catch (e) { el.innerHTML = `<p class="fine"><b>Could not load games.</b> Check the username, or try again in a minute.</p>`; }
}
document.addEventListener("click", (e) => {
  const t = e.target.closest && e.target.closest("[data-impsite],[data-imp]"); if (!t) return;
  if (t.dataset.impsite) { document.querySelectorAll("[data-impsite]").forEach((x) => x.classList.toggle("on", x === t)); return impLoad(t.dataset.impsite, ($("#impUser") || {}).value || ""); }
  const g = IMP[+t.dataset.imp]; if (!g) return; const c = new Chess(); c.load_pgn(g.pgn, { sloppy: true }); const sans = c.history(); if (sans.length < 2) return;
  reviewStart(sans, g.me, { from: "import", names: [g.w, g.b], result: g.res, speed: g.tc, cc: g.cc, ccAcc: g.ccAcc, ratings: [g.wr, g.br] });
});
document.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.id === "impUser") { const s = (document.querySelector("[data-impsite].on") || {}).dataset; impLoad((s && s.impsite) || "li", e.target.value); } });

/* Grading, chess.com style: the cost of a move is the winning chance it gives up (expected points x 100).
   A move that is one of Stockfish's top lines is scored from that same search, so the best move and the played move
   are compared at the same depth; other moves use the search after the move, capped at the worst top line. */
/* A sacrifice is material offered, not only material the engine's main line loses: after the move, can the opponent
   capture something and come out a knight or more ahead, even after our best recapture? (10.Ne5 in Legal's mate
   leaves the queen hanging; the engine's main line never takes it, because taking it walks into mate.) */
const SACV = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
function rvSacInfo(i) {
  const col = i % 2 === 1 ? "w" : "b", m0 = matOf(new Chess(rv.fen[i - 1]), col), c = new Chess(rv.fen[i]), mvI = rv.mv[i - 1];
  /* a piece that was already hanging before this move is not sacrificed by it: the same capture, already netting them two or more, in the position before with them to move */
  const flipped = rvTurn(rv.fen[i - 1], col === "w" ? "b" : "w"), already = new Set();
  if (flipped) for (const m of flipped.moves({ verbose: true })) { if (!m.captured || SACV[m.captured] < 3) continue; flipped.move(m); let back = matOf(flipped, col); for (const r of flipped.moves({ verbose: true })) if (r.captured) { flipped.move(r); back = Math.max(back, matOf(flipped, col)); flipped.undo(); } flipped.undo(); if (m0 - back >= 2) already.add(m.from + m.to); }
  const old = (m) => m.to !== mvI.to && already.has(m.from + m.to);
  let worst = matOf(c, col), piece = null, take = null, mate = null;
  for (const m of c.moves({ verbose: true })) {
    if (!m.captured || old(m)) continue; c.move(m); let best = matOf(c, col), mt = null;
    for (const r of c.moves({ verbose: true })) { c.move(r); if (c.in_checkmate()) mt = r.san; if (r.captured) { let v = matOf(c, col); if (r.to !== m.to) for (const z of c.moves({ verbose: true })) if (z.captured && z.to === r.to) { c.move(z); v = Math.min(v, matOf(c, col)); c.undo(); } best = Math.max(best, v); }   /* a grab elsewhere only counts for what is left once they take back (10.Nxb5!! in the Opera game: Bxf6 is just a trade) */
      c.undo(); if (mt) break; }
    if (mt) best = Math.max(best, m0 + 99);   // taking it walks into mate: the offer is free
    if (best < worst || (mt && !take && SACV[m.captured] >= 3)) { if (best < worst) worst = best; piece = m.captured; take = m.san; mate = mt; }
    c.undo();
  }
  const drop = m0 - Math.min(worst, matOf(new Chess(rv.fen[i]), col) - (piece ? SACV[piece] : 0) + (mate ? 0 : 0));
  if (piece) return { drop, piece, take, mate };
  /* a poisoned offer: a piece of ours (a knight or more) that can be taken and leaves us two or more points down at that moment, but
     where every such capture runs into a reply that wins it all back and more (Bxf7+ Kxf7?? Qxd8). Declining it is just a win. */
  const c2 = new Chess(rv.fen[i]); let bait = null, ok = true;
  const existed = new Set(flipped ? flipped.moves({ verbose: true }).filter((m) => m.captured).map((m) => m.from + m.to) : []);
  for (const m of c2.moves({ verbose: true })) {
    if (!m.captured || SACV[m.captured] < 3 || old(m)) continue; if (rv.mv[i - 3] && rv.mv[i - 3].to === m.to) continue;   /* the piece offered last move is still hanging: not a new sacrifice */
    c2.move(m); const def = m0 - matOf(c2, col);
    /* a plain exchange: we can take back on that very square, that restores the balance, and it is what the engine would play (or the capture is not even in its top lines): not a sacrifice */
    const L0 = (rv.pos[i] && rv.pos[i].lines) || [], ln0 = L0.find((x) => x.pv[0] === m.from + m.to + (m.promotion || "")); let simple = false;
    for (const r of c2.moves({ verbose: true })) if (r.captured && r.to === m.to) { c2.move(r); const ok = matOf(c2, col) >= m0 - 1; c2.undo(); if (ok && (existed.has(m.from + m.to) || !ln0 || ln0.pv[1] === r.from + r.to + (r.promotion || ""))) simple = true; }   /* a trade that was already on the board before this move is not a new offer */
    if (simple) { c2.undo(); continue; }
    if (def >= 2) {
      let top = -99; for (const r of c2.moves({ verbose: true })) { c2.move(r); let v = matOf(c2, col); for (const o of c2.moves({ verbose: true })) if (o.captured) { c2.move(o); v = Math.min(v, matOf(c2, col)); c2.undo(); } top = Math.max(top, v); c2.undo(); }
      const L = (rv.pos[i] && rv.pos[i].lines) || [], ln = L.find((x) => x.pv[0] === m.from + m.to + (m.promotion || "")), mine = ln ? (col === "w" ? ln.w : 100 - ln.w) : null;   /* engine view of their capture */
      if (top >= m0 + 2 || (L.length && (ln ? mine >= 60 : true))) bait = bait || { piece: m.captured, take: m.san, drop: def }; else ok = false;
    }
    c2.undo();
  }
  return ok && bait ? { drop: bait.drop, piece: bait.piece, take: bait.take, mate: null, bait: true } : { drop, piece, take, mate };
}
/* ---------- Brilliant moves: a multi-factor model ----------
   Objective soundness is a gate, never a score. Past the gate a move earns a brilliancy from four independent dimensions:
   T tactical/sacrificial value, D difficulty of discovery, C criticality, S quiet strategic content.
   Difficulty is measured, not guessed: a shallow search (depth 7) that does not rank the move in its top three means
   a human would not find it by looking, a deep search (depth 22) must still confirm it, and routine captures, free
   pieces, recaptures and book moves are discounted. A brilliant move does not have to sacrifice, check or capture. */
function rvFeat(i, x) {
  const fenA = rv.fen[i - 1], mv = rv.mv[i - 1], white = i % 2 === 1, c = new Chess(fenA), pre = new Chess(fenA);
  const rank = (sq) => +sq[1], fwd = white ? 1 : -1, bk = (new Chess(rv.fen[i])).moves({ verbose: true });
  const free = !!mv.captured && !bk.some((m) => m.captured && m.to === mv.to), check = /[+#]/.test(mv.san);
  const retreat = mv.piece !== "p" && mv.piece !== "k" && !mv.captured && !/^O/.test(mv.san) && (rank(mv.to) - rank(mv.from)) * fwd < 0;
  const intoAttack = !mv.captured && mv.piece !== "p" && bk.some((m) => m.captured && m.to === mv.to);
  const others = x.L.filter((l) => l.pv[0] !== x.played), otherMates = others.some((l) => l.mate != null && x.pov(l.w) >= 99.9), gap = others.length ? x.after - Math.max(...others.map((l) => x.pov(l.w))) : 0;
  let traps = 0; const trapSans = [];
  for (const l of others) { const m = new Chess(fenA).move(uciMv(l.pv[0])); if (m && (m.captured || /[+#]/.test(m.san)) && x.pov(l.w) <= x.after - 12) { traps++; trapSans.push(m.san); } }
  let pieces = 0; for (const r of pre.board()) for (const p of r) if (p && "nbrq".includes(p.type)) pieces += PV[p.type];
  const endgame = pieces <= 20, kingWalk = mv.piece === "k" && endgame && !mv.captured && !/^O/.test(mv.san);
  return { mv, free, check, retreat, intoAttack, otherMates, uniq: gap, traps, trapSans, endgame, kingWalk, recap: !!x.recapture, nLegal: x.nLegal, sac: x.sac, quiet: !mv.captured && !check && !x.sac.piece };
}
function rvBrilliance(i, F, H, x) {
  const out = { ok: false, cand: false, score: 0 }, sac = F.sac, mv = F.mv, defensive = x.before <= 40 && x.after >= 38;
  const isSac = !!(sac.piece && SACV[sac.piece] >= 3 && sac.drop >= 2);
  /* underpromotion: only when the queen is really worse (stalemate, or a clearly weaker line), never just because it was chosen */
  if (mv.promotion && mv.promotion !== "q" && F.nLegal > 1) {
    out.cand = true; if (!x.good) return out;
    const qc = new Chess(rv.fen[i - 1]), qm = qc.move({ from: mv.from, to: mv.to, promotion: "q" }); if (!qm) return out;
    const qUci = mv.from + mv.to + "q", ql = (rv.pos[i - 1].lines || []).find((l) => l.pv[0] === qUci), white = i % 2 === 1, why = qc.in_stalemate() ? "stale" : ql ? (x.pov(ql.w) <= x.after - 10 ? "weaker" : "") : (rv.pos[i - 1].lines.length >= 3 ? "weaker" : "");
    if (!why) return out;
    return { ok: true, cand: true, score: 0.9, info: { under: mv.promotion, kind: ["promotion"], why, qWin: ql ? Math.round(x.pov(ql.w)) : null } };
  }
  /* a brilliancy need not be the best move: a nasty sacrifice or trap counts while you stay at least level. A trap (taking it is
     punished) may cost up to 20 points of winning chance, short of a blunder; any other real sacrifice up to 10. */
  const sound = (x.good || (isSac && x.loss <= 20 && x.after >= 50))   /* the deeper check below holds a sacrifice that is not a trap to 10 */
     && (x.after >= 45 || x.mates || defensive);
  /* scores 0..1 */
  const T = isSac ? Math.min(1, 0.35 + 0.1 * Math.min(5, sac.drop) + (SACV[sac.piece] >= 9 ? 0.2 : SACV[sac.piece] >= 5 ? 0.1 : 0) + (sac.mate || sac.bait ? 0.1 : 0)) : 0;
  const C = Math.min(1, F.uniq / 30) * 0.7 + (defensive ? 0.4 : 0);
  let D = (H ? (H.hidden ? 0.45 : H.gap >= 12 ? 0.3 : 0) : 0) + (F.traps >= 2 ? 0.2 : F.traps === 1 ? 0.1 : 0) + (F.retreat || F.intoAttack || isSac ? 0.15 : 0) + (F.uniq >= 15 ? 0.15 : F.uniq >= 8 ? 0.08 : 0);
  D -= (F.recap ? 0.3 : 0) + (F.free ? 0.25 : 0) + (F.check && !isSac ? 0.1 : 0);
  const S = F.quiet ? Math.min(1, Math.max(0, F.uniq) / 25) * (F.endgame ? 1 : 0.8) : 0;
  out.score = Math.max(0, Math.min(1, 0.4 * Math.max(0, D) + 0.3 * T + 0.2 * C + 0.1 * S));
  if (!sound) return out;
  const quietCand = !isSac && x.loss <= 1.5 && F.uniq >= 12 && !F.recap && !F.free && F.nLegal > 2 && (x.before < 92 || F.uniq >= 25) && (x.after >= 55 || defensive);
  out.cand = isSac || quietCand;
  if (H && H.stable === false) return out;   /* collapses under a deeper search: not brilliant */
  const kind = []; if (isSac) kind.push(SACV[sac.piece] >= 9 ? "queen sacrifice" : sac.drop <= 2 && SACV[sac.piece] === 5 ? "exchange sacrifice" : "sacrifice"); if (defensive) kind.push("defensive"); if (F.quiet && !isSac) kind.push(F.kingWalk ? "endgame king move" : F.retreat ? "counterintuitive retreat" : mv.piece === "p" ? "quiet pawn move" : "quiet positional");
  const mateSac = x.mates && SACV[sac.piece] >= 5 && !F.otherMates;
  if (isSac && T >= 0.35 && (x.before < 92 || sac.bait || mateSac)) { out.ok = true; out.info = { ...sac, kind, D, C }; return out; }
  if (quietCand && H && H.hidden && D >= 0.65) { out.ok = true; out.info = { quiet: true, kind, D, C, H, traps: F.trapSans, uniq: Math.round(F.uniq) }; }
  return out;
}
/* run after the main pass: a shallow search for how findable each candidate is, a deeper one for whether it holds up */
/* zugzwang: the same position with the opponent allowed to pass is clearly better for them than with them to move */
async function rvZug(tok) {
  rv.zug = rv.zug || {}; let changed = false;
  for (let i = 1; i <= rv.N; i++) {
    if (!rv || rv.tok !== tok) return false; const d = rv.data[i - 1]; if (!d || !d.zcand || i in rv.zug) continue;
    const nf = rvTurn(rv.fen[i], i % 2 === 1 ? "w" : "b"); if (!nf) { rv.zug[i] = false; continue; }
    try { const ln = await Sf.analyse(nf.fen(), { multipv: 1, depth: 18, ms: 2500 }); if (!rv || rv.tok !== tok) return false; const w = lineW(ln[0], nf.turn()).w, passPov = i % 2 === 1 ? w : 100 - w;
      rv.zug[i] = d.after >= 60 && passPov <= d.after - 20 && !nf.in_check();
      if (rv.zug[i]) { const kind = ["zugzwang"], oppCol = i % 2 === 1 ? "b" : "w", pc = new Chess(rv.fen[i]); let pcs = 0; for (const r of pc.board()) for (const q of r) if (q && "nbrq".includes(q.type)) pcs += PV[q.type];
        if (passPov <= 55) kind.push("reciprocal: they would also like you to move"); kind.push(pcs <= 20 ? "endgame zugzwang" : "positional zugzwang");
        const ln0 = rv.pos[i] && rv.pos[i].lines[0]; if (ln0 && rvGain(rv.fen[i], ln0.pv, 4, oppCol) <= -2) kind.push("tactical: the forced move loses material");
        (rv.zugd = rv.zugd || {})[i] = { pass: Math.round(passPov), now: Math.round(d.after), kind }; } } catch (e) { rv.zug[i] = false; }
    if (rv.zug[i]) { rv.data[i - 1] = rvDerive(i); rvList(i); changed = true; }
    if (rv.zug[i] && i >= 3 && rv.data[i - 3] && rv.data[i - 3].loss <= 2 && ["best", "excellent", "good", "great"].includes(rv.data[i - 3].cls)) { (rv.zprep = rv.zprep || {})[i - 2] = true; rv.data[i - 3] = rvDerive(i - 2); rvList(i - 2); changed = true; }
  }
  return changed;
}
async function rvTb(fen) {
  rv.tbc = rv.tbc || {}; if (fen in rv.tbc) return rv.tbc[fen]; try { const r = await fetch("https://tablebase.lichess.ovh/standard?fen=" + encodeURIComponent(fen)); if (!r.ok) return ((rv.tbc = rv.tbc || {})[fen] = null); const j = await r.json(); return ((rv.tbc = rv.tbc || {})[fen] = j.category || null); } catch (e) { return ((rv.tbc = rv.tbc || {})[fen] = null); }
}
async function rvDeepen(tok) {
  rv.hard = rv.hard || {}; let changed = false;
  for (let i = 1; i <= rv.N; i++) {
    if (!rv || rv.tok !== tok) return; const d = rv.data[i - 1]; if (!d || !d.cand || rv.hard[i]) continue;
    const fen = rv.fen[i - 1], white = i % 2 === 1, pov = (w) => (white ? w : 100 - w), played = d.playedUci, c = new Chess(fen);
    try {
      const sh = (await Sf.analyse(fen, { multipv: 4, depth: 7, ms: 300 })).map((x) => lineW(x, c.turn())); if (!rv || rv.tok !== tok) return;
      const dp = (await Sf.analyse(fen, { multipv: 1, depth: 22, ms: 5000 })).map((x) => lineW(x, c.turn())); if (!rv || rv.tok !== tok) return;
      const pl = (await Sf.analyse(fen, { multipv: 1, depth: 22, ms: 5000, moves: [played] })).map((x) => lineW(x, c.turn())); if (!rv || rv.tok !== tok) return;
      const rank = sh.findIndex((l) => l.pv[0] === played), best = dp[0] && pl[0] ? pov(dp[0].w) : null, mine = pl[0] ? pov(pl[0].w) : null;
      const gap = rank >= 0 && sh[0] ? pov(sh[0].w) - pov(sh[rank].w) : 99;
      /* a nasty sacrifice or trap (16.Nd5!! exd5 17.Bg5+) need not be the engine's first choice: see rvBrilliance for the limits */
      let punish = null; const sc = rvSacInfo(i), after = new Chess(rv.fen[i]), tm = sc.take ? new Chess(rv.fen[i]).move(sc.take) : null;
      if (tm) { const tk = (await Sf.analyse(rv.fen[i], { multipv: 1, depth: 20, ms: 4000, moves: [tm.from + tm.to + (tm.promotion || "")] })).map((x) => lineW(x, after.turn())); if (!rv || rv.tok !== tok) return; if (tk[0]) punish = { win: pov(tk[0].w), pv: tk[0].pv }; }
      const trap = !!(punish && mine != null && mine >= 50 && punish.win >= mine + 10), offer = !!(sc.piece && SACV[sc.piece] >= 3 && sc.drop >= 2);
      rv.hard[i] = { hidden: rank < 0 || rank > 2, rank, gap, shBest: sh[0] ? sh[0].pv[0] : null, stable: best == null ? true : (best - mine <= (trap ? 20 : offer ? 10 : 5) && mine >= (offer && best - mine > 5 ? 50 : d.before <= 40 ? 35 : 40)), deepLoss: best == null ? 0 : best - mine, deepAfter: mine, trap: trap ? punish : null };
    } catch (e) { rv.hard[i] = { hidden: false, rank: 0, gap: 0, stable: true }; }
    const nd = rvDerive(i); if (nd.cls !== d.cls) changed = true; rv.data[i - 1] = nd; rvList(i);
  }
  /* endgame tablebases (Lichess, 7 pieces or fewer): the exact result decides win/draw/loss swings */
  rv.tb = rv.tb || {};
  for (let i = 1; i <= rv.N; i++) {
    if (!rv || rv.tok !== tok) return; const cnt = (f) => (f.split(" ")[0].match(/[a-zA-Z]/g) || []).length; if (cnt(rv.fen[i]) > 7 || !rv.data[i - 1]) continue;
    const cat = (c) => (c === "win" ? "W" : c === "loss" ? "L" : c ? "D" : null), inv = (v) => (v === "W" ? "L" : v === "L" ? "W" : v), bt = cat(await rvTb(rv.fen[i - 1])), at = await rvTb(rv.fen[i]), a2 = inv(cat(at));
    if (!rv || rv.tok !== tok) return; rv.tb[i] = { b: bt, a: a2 }; const old = rv.data[i - 1], nd = rvDerive(i); if (nd.cls !== old.cls) changed = true; rv.data[i - 1] = nd; rvList(i);
  }
  const zc = await rvZug(tok); if (zc) changed = true;
  if (!rv || rv.tok !== tok) return; rv.deepDone = true; rvSummary(); rvGraph(); if (changed) { const co = rvEl("rvCoach"); if (co) co._h = null; rvPaint(); if (rv.done) rvReport(); }
}
/* the position before move i with the opponent to move: what they could already take */
/* the same position with `col` to move, or null when that is impossible (the other king would be capturable: chess.js throws on it) */
function rvTurn(fen, col) { const f = fen.split(" "); try { if (f[1] !== col) { if (new Chess(fen).in_check()) return null; f[1] = col; f[3] = "-"; } const c = new Chess(f.join(" ")); return c.fen() ? c : null; } catch (e) { return null; } }
/* ---------- Doomed pieces and desperados ----------
   A piece is doomed when it is attacked, would lose material if taken (undefended, or taken by something cheaper), and NO single move
   of ours saves it (step away, defend, take the attacker, block). That is checked on the position itself, so it also finds pieces
   that were trapped two or more moves ago. A desperado is a doomed piece that takes something or gives check before it goes. */
function rvLostAt(fen, sq, col, type) {   /* with the opponent to move: what would take the piece on sq for a gain? returns the SAN or null */
  const ch = rvTurn(fen, col === "w" ? "b" : "w"); if (!ch) return null;
  for (const m of ch.moves({ verbose: true })) { if (m.to !== sq || !m.captured) continue; const av = m.piece === "k" ? 99 : PV[m.piece]; ch.move(m); const defended = ch.moves({ verbose: true }).some((r) => r.captured && r.to === sq); ch.undo(); if (!defended || av < PV[type]) return m.san; }
  return null;
}
function rvDoomed(fen, sq) {   /* { attacker } when the piece on sq (side to move's) is lost whatever the side to move does */
  let c; try { c = new Chess(fen); } catch (e) { return null; } const p = c.get(sq); if (!p || p.type === "k" || p.type === "p") return null;
  const attacker = rvLostAt(fen, sq, p.color, p.type); if (!attacker) return null;
  for (const m of c.moves({ verbose: true })) { c.move(m); const at = m.from === sq ? m.to : sq; const saved = !rvLostAt(c.fen(), at, p.color, p.type); c.undo(); if (saved) return null; }
  return { attacker, piece: p.type };
}
function rvDesperado(i) {
  const mv = rv.mv[i - 1]; if (mv.piece === "k" || PV[mv.piece] < 3) return null; const check = /[+#]/.test(mv.san); if (!mv.captured && !check) return null;
  const d0 = rvDoomed(rv.fen[i - 1], mv.from); if (!d0) return null;
  const multi = i >= 3 && !!rv.mv[i - 3] && rv.mv[i - 3].to !== mv.from && !!rvDoomed(rv.fen[i - 3], mv.from);
  let others = 0; const c = new Chess(rv.fen[i - 1]); for (const r of c.board()) for (const q of r) if (q && q.color === mv.color && q.type !== "k" && q.type !== "p" && q.square !== mv.from && rvDoomed(rv.fen[i - 1], q.square)) others++;
  const kind = [multi ? "multi-move desperado" : "desperado"]; if (check) kind.push("desperado check"); if (others) kind.push("exchange of doomed pieces");
  return { attacker: d0.attacker, taken: mv.captured || null, piece: mv.piece, check, multi, others, kind };
}
/* ---------- Tactical motifs: pins, skewers, forks, discovered attacks ---------- */
const MD = { n: [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]], k: [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] };
const MR = { b: [[1, 1], [1, -1], [-1, 1], [-1, -1]], r: [[1, 0], [-1, 0], [0, 1], [0, -1]] }; MR.q = [...MR.b, ...MR.r];
function rvRel(fen, col) {   /* relations our pieces have on the enemy: pins, skewers (sliders) and attacks on valuable pieces, as strings */
  const c = new Chess(fen), B = c.board(), out = new Set(), at = (f, r) => (f < 0 || f > 7 || r < 0 || r > 7 ? null : B[r][f]), sq = (f, r) => "abcdefgh"[f] + (8 - r), val = (p) => (p.type === "k" ? 100 : PV[p.type]);
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
    const p = B[r][f]; if (!p || p.color !== col) continue;
    if (MR[p.type]) for (const [df, dr] of MR[p.type]) {
      let x = f + df, y = r + dr, first = null;
      while (x >= 0 && x < 8 && y >= 0 && y < 8) {
        const q = B[y][x];
        if (q) { if (q.color === col) break; if (!first) { first = [q, x, y]; if (val(q) >= 3) out.add(`att:${sq(f, r)}:${sq(x, y)}`); } else { const Av = val(first[0]), Bv = val(q); if (Bv > Av && Bv >= 3) out.add(`pin:${sq(f, r)}:${sq(first[1], first[2])}:${sq(x, y)}`); else if (Av > Bv && Av >= 5 && Bv >= 1) out.add(`skew:${sq(f, r)}:${sq(first[1], first[2])}:${sq(x, y)}`); break; } }
        x += df; y += dr;
      }
    } else { const steps = p.type === "n" ? MD.n : p.type === "k" ? MD.k : [[1, p.color === "w" ? -1 : 1], [-1, p.color === "w" ? -1 : 1]]; for (const [df, dr] of steps) { const q = at(f + df, r + dr); if (q && q.color !== col && val(q) >= 3) out.add(`att:${sq(f, r)}:${sq(f + df, r + dr)}`); } }
  }
  return out;
}
function rvMotifs(i) {
  const mv = rv.mv[i - 1], col = mv.color, A = rvRel(rv.fen[i - 1], col), Bset = rvRel(rv.fen[i], col), tags = [];
  const fresh = [...Bset].filter((k) => !A.has(k)), ours = (k) => k.split(":")[1] === mv.to;
  if (fresh.some((k) => k.startsWith("pin:"))) tags.push("pin");
  if (fresh.some((k) => k.startsWith("skew:"))) tags.push("skewer");
  const forks = fresh.filter((k) => k.startsWith("att:") && ours(k)).length; if (forks >= 2) tags.push("fork");
  if (fresh.some((k) => k.startsWith("att:") && !ours(k))) tags.push("discovered attack");
  return tags;
}
/* ---------- Ideas behind a move: zwischenzug, deflection, decoy, overload, forced sequences, practically forced ---------- */
function rvGuards(fen, col) {   /* their sole defender -> the pieces of theirs we attack that only it guards */
  const fl = rvTurn(fen, col), by = {}; if (!fl) return by;
  for (const m of fl.moves({ verbose: true })) { if (!m.captured || PV[m.captured] < 3) continue; fl.move(m); const d = fl.moves({ verbose: true }).filter((z) => z.captured && z.to === m.to).map((z) => z.from); fl.undo(); if (d.length === 1) (by[d[0]] = by[d[0]] || new Set()).add(m.to); }
  return by;
}
function rvIdeas(i, x) {
  const mv = rv.mv[i - 1], col = mv.color, tags = [], b = x.b, good = x.loss <= 2, pm = rv.mv[i - 2], pv = b && b.lines && b.lines[0] ? b.lines[0].pv : [], nm = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen" };
  /* zwischenzug: they took, you do not take back but play a check or capture first */
  if (good && pm && pm.captured && mv.to !== pm.to && !x.recapture && !/#/.test(mv.san) && (/\+/.test(mv.san) || mv.captured) && pv.some((u, k) => k % 2 === 1 && u.slice(2, 4) === pm.to) && new Chess(rv.fen[i - 1]).moves({ verbose: true }).some((m) => m.captured && m.to === pm.to)) tags.push("zwischenzug: an in-between move before recapturing");
  /* forced sequence: the engine line after the move is a chain of replies with one or two legal moves each */
  if (good && pv.length >= 3) { const c = new Chess(rv.fen[i]); let chain = 0; for (let k = 0; k < pv.length; k += 2) { const n = c.moves().length; if (n <= 2 || (c.in_check() && n <= 3)) chain++; else break; if (!c.move(uciMv(pv[k])) || (k + 1 < pv.length && !c.move(uciMv(pv[k + 1])))) break; } if (chain >= 2) tags.push(`forced sequence: ${chain} forced replies in a row`); }
  /* practically forced: a piece of yours was under a winning attack, this parries it, and the alternatives are clearly worse */
  if (x.isBest && x.second != null && x.pov(x.L[0].w) - x.second >= 8) {
    const before = new Chess(rv.fen[i - 1]), threatened = []; for (const r of before.board()) for (const q of r) if (q && q.color === col && q.type !== "k" && PV[q.type] >= 3 && rvLostAt(rv.fen[i - 1], q.square, col, q.type)) threatened.push(q);
    if (threatened.length && !threatened.some((q) => rvLostAt(rv.fen[i], q.square === mv.from ? mv.to : q.square, col, q.type))) tags.push(`practically forced: parries the attack on your ${nm[threatened[0].type]}`);
  }
  /* deflection: their reply drags a defender off a square and you take there */
  if (good && pv.length >= 2) {
    const r = uciMv(pv[0]), fl = rvTurn(rv.fen[i], col), pre = new Chess(rv.fen[i]), rm = pre.move(r);
    if (fl && rm) { const o = fl.move(uciMv(pv[1])); const pulled = /\+/.test(mv.san) || r.to === mv.to || (rm.captured && PV[rm.captured] >= 3) || rvRel(rv.fen[i], col).has(`att:${mv.to}:${r.from}`); if (pulled && o && o.captured && PV[o.captured] >= 3 && fl.moves({ verbose: true }).some((z) => z.captured && z.to === o.to && z.from === r.from) && rm.to !== o.to) tags.push(`deflection: ${rm.san} pulls a defender away from ${o.to}`); }
  }
  /* decoy: a sacrifice that pulls the king onto an exposed square */
  if (x.sac && x.sac.piece && pv.length) { const m0 = new Chess(rv.fen[i]).move(uciMv(pv[0])); if (m0 && m0.piece === "k" && m0.captured) tags.push("decoy: the king is dragged out to take"); }
  /* overload: one defender is the only guard of two pieces (not pawns) that you attack, and this move is what brought that about */
  if (good) { const now = rvGuards(rv.fen[i], col), was = rvGuards(rv.fen[i - 1], col); if (Object.entries(now).some(([d, t]) => t.size >= 2 && [...t].some((sq) => !(was[d] && was[d].has(sq))))) tags.push("overload: one defender guards two pieces you attack"); }
  /* interesting / speculative: a real sacrifice that is not brilliant */
  if (x.sac && x.sac.piece && SACV[x.sac.piece] >= 3 && x.sac.drop >= 2 && x.cls !== "brilliant") { if (x.loss <= 6) tags.push("interesting: a real sacrifice that holds, though not the engine's first choice"); else if (x.loss <= 25 && x.after >= 35) tags.push("speculative: unclear compensation, practical chances only"); }
  return tags;
}
function rvDerive(i) {
  const a = rv.pos[i - 1], b = rv.pos[i], white = i % 2 === 1, mv = rv.mv[i - 1], pov = (w) => (white ? w : 100 - w), prev = rv.data[i - 2];
  const played = mv.from + mv.to + (mv.promotion || ""), L = a.lines || [], bestUci = L[0] ? L[0].pv[0] : played, inTop = L.find((x) => x.pv[0] === played);
  const before = pov(a.ev.w); let after = inTop ? pov(inTop.w) : pov(b.ev.w); if (!inTop && L.length >= 2) after = Math.min(after, pov(L[L.length - 1].w)); if (b.ev.term) after = pov(b.ev.w);
  const sg = white ? 1 : -1, cpB = sg * a.ev.cp, cpA = sg * (inTop ? inTop.cp : b.ev.cp), pawns = Math.max(0, Math.min(99, (cpB - cpA) / 100)), clampCp = (x) => Math.max(-800, Math.min(800, x)), cpl = Math.max(0, clampCp(cpB) - clampCp(cpA)), cpb = clampCp(cpB);   /* centipawn loss, with both sides clamped to +-8 pawns */
  const loss = Math.max(0, before - after), isBest = played === bestUci || loss < 0.6, second = L[1] ? pov(L[1].w) : null, nLegal = new Chess(rv.fen[i - 1]).moves().length;
  let cls = isBest ? "best" : loss <= 2 ? "excellent" : loss <= 5 ? "good" : loss <= 10 ? "inaccuracy" : loss <= 20 ? "mistake" : "blunder";
  const recapture = rv.mv[i - 2] && rv.mv[i - 2].captured && mv.to === rv.mv[i - 2].to;
  let cand = false, bscore = 0, zcand = false; const tags = [];
  if (nLegal === 1) cls = "forced";
  else if (rv.book[i] && loss <= 6) cls = "book";
  else {
    if (prev && prev.loss >= 10 && (prev.cls === "mistake" || prev.cls === "blunder" || prev.cls === "miss") && (cls === "inaccuracy" || cls === "mistake" || (cls === "blunder" && loss < 30))) cls = "miss";   // they slipped and you let them off
    if (cls === "best" && second != null && pov(L[0].w) - second >= 10 && after >= 30 && after <= 97 && !recapture) cls = "great";   // the only move that holds
    const mates = b.ev.mate != null && pov(b.ev.w) >= 99.9, sac = rvSacInfo(i), good = cls === "best" || cls === "great" || loss <= 2;
    const F = rvFeat(i, { after, L, played, recapture, nLegal, sac, pov }), br = rvBrilliance(i, F, (rv.hard || {})[i] || null, { before, after, loss, good, mates, pov });
    if (br.ok) { cls = "brilliant"; rv.sac = rv.sac || {}; rv.sac[i] = br.info; }
    cand = br.cand; bscore = br.score;
    const mover = white ? "w" : "b", dsn = loss <= 3 && cls !== "brilliant" && (cls === "best" || cls === "excellent" || cls === "good" || cls === "great") ? rvDesperado(i) : null;
    if (dsn) { tags.push(...dsn.kind); (rv.des = rv.des || {})[i] = dsn; if (cls !== "great") cls = "desperado"; }
    if (loss <= 2 && (cls === "best" || cls === "great" || cls === "excellent" || cls === "good" || cls === "desperado" || cls === "brilliant")) {
      const mt = rvMotifs(i); tags.push(...mt);
      if (cls === "best" && mt.length && second != null && pov(L[0].w) - second >= 6 && !recapture && after >= 30 && after <= 97) cls = "great";   // exploits a pin, fork, skewer or discovered attack and the alternatives are clearly worse
    }
    if (isBest && L.length >= 2 && !recapture) {   /* only-move kinds, from how far the second-best line falls */
      const l1 = L[1], mateAgainst = l1.mate != null && pov(l1.w) < 1;
      if (mateAgainst) tags.push("only move: avoids a forced mate"); else if (before >= 70 && second <= 55) tags.push("only move: keeps the win"); else if (before >= 35 && before <= 65 && second <= 25) tags.push("only move: keeps the draw");
    }
    if ((cls === "mistake" || cls === "blunder" || cls === "miss") && b.lines && b.lines[0]) {   /* what kind of error: judged against the position, not only the number */
      const g2 = rvGain(rv.fen[i], b.lines[0].pv, 2, mover), g6 = rvGain(rv.fen[i], b.lines[0].pv, 6, mover);
      if (b.ev.mate != null && pov(b.ev.w) < 1) tags.push("allows a forced mate"); else if (g2 <= -2.5) tags.push("loses material at once"); else if (g6 <= -2.5) tags.push("allows a multi-move tactic");
      if (before >= 75 && after < 60) tags.push("throws away a winning position"); else if (before >= 35 && before <= 65 && after < before - 20) tags.push("loses the balance");
      if (!tags.length) tags.push("positional error");
    }
    try { tags.push(...rvIdeas(i, { cls, loss, after, before, second, isBest, L, b, sac, recapture, pov })); } catch (e) { console.error("review ideas", i, e); }
    if (rv.zprep && rv.zprep[i]) tags.push("prepares a zugzwang two moves later");
    if (rv.tb && rv.tb[i]) { const t = rv.tb[i], ord = { L: 0, D: 1, W: 2 }; if (t.b && t.a) { if (ord[t.a] < ord[t.b]) { tags.push(`tablebase: ${t.b === "W" ? "win" : "draw"} to ${t.a === "L" ? "loss" : "draw"}`); const sev = t.a === "L" ? "blunder" : "mistake"; if (cls !== "blunder" && (sev === "blunder" || cls !== "mistake")) cls = sev; } else if (cls === "mistake" || cls === "blunder") { cls = "inaccuracy"; tags.push("tablebase: the theoretical result is kept"); } } }
    const zg = (rv.zug || {})[i];
    if (zg && (cls === "best" || cls === "excellent" || cls === "good" || cls === "great")) { cls = cls === "great" ? "great" : "zugzwang"; tags.push(...(((rv.zugd || {})[i] || {}).kind || ["zugzwang"])); }
    else if (loss <= 2 && F.quiet && after >= 60 && !b.ev.term && (cls === "best" || cls === "excellent" || cls === "good")) { const nb = new Chess(rv.fen[i]); if (!nb.in_check() && nb.moves().length <= 14 && !(rv.zug && i in rv.zug)) zcand = true; }
  }
  if (nLegal === 1) tags.push(new Chess(rv.fen[i - 1]).in_check() ? "forced: the only legal reply to check" : "forced: the only legal move");
  const acc = cls === "forced" || cls === "book" ? 100 : Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));
  return { i, white, san: mv.san, cls, tags: [...new Set(tags)], cand, zcand, bscore, playedUci: played, loss, pawns, cpl, cpb, acc, before, after, second, best: bestUci, isBest, bestSan: uciSan(rv.fen[i - 1], bestUci) };
}
function rvTab(t) { const r = document.querySelector(".rvright"); if (!r) return; r.dataset.tab = t; document.querySelectorAll("[data-rvtab].chip").forEach((x) => x.classList.toggle("on", x.dataset.rvtab === t)); }
document.addEventListener("click", (e) => { const t = e.target.closest && e.target.closest("[data-rvtab]"); if (!t || !rvActive()) return; rvTab(t.dataset.rvtab); if (t.classList.contains("rvstart") && rv.i === 0) rvGo(1); });
function rvExplain(d) {
  if (d.why) return d.why;
  const i = d.i, a = rv.pos[i - 1], b = rv.pos[i], mv = rv.mv[i - 1], mover = d.white ? "w" : "b", fenA = rv.fen[i - 1], fenB = rv.fen[i];
  const nm = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen" }, pct = (x) => Math.round(x) + "%", bs = d.bestSan, san = mv.san;
  const mateFor = (e, white) => e.mate != null && (white ? e.mate > 0 : e.mate < 0);
  let t;
  if (d.cls === "book") t = `A known opening move${rv.openName[i] ? ": " + rv.openName[i] : ""}.`;
  else if (d.cls === "brilliant") {
    const sc = (rv.sac || {})[i] || {}, kinds = (sc.kind || []).join(", "), H = (rv.hard || {})[i];
    const behind = d.loss > 2;   /* a trap offer can be brilliant without being the engine's first choice: say so */
    const sh = (H && H.trap ? ` The point: ${pvLine(fenB, H.trap.pv, 4)}.` : "") + (behind ? ` ${bs} keeps a little more on paper (${pct(d.before)} against ${pct(d.after)}), ${H && H.trap ? `but ${san} is the move that sets the trap` : `but ${san} still holds up`}.` : H && H.shBest && H.hidden ? ` At a quick glance Stockfish prefers ${uciSan(fenA, H.shBest)}; it takes a deeper look to see why ${san} is better.` : "");
    const brill = sc.under ? (sc.why === "stale" ? `Promoting to a ${nm[sc.under]} because a queen would be stalemate. ` : `Promoting to a ${nm[sc.under]}${sc.qWin != null ? ` instead of a queen: the queen leaves you at ${sc.qWin}% winning chances, this keeps ${pct(d.after)}` : " instead of a queen: the queen is clearly weaker here"}. `) + "Underpromotions like this are rare."
      : sc.quiet ? `${san} is a quiet move: no capture, no sacrifice${/[+#]/.test(san) ? "" : ", no check"}, yet it is the only one that keeps ${pct(d.after)} winning chances; the best alternative drops that by about ${sc.uniq} points.${sc.traps && sc.traps.length ? ` The tempting ${sc.traps.join(" and ")} ${sc.traps.length > 1 ? "do" : "does"} not work.` : ""}${sh}`
      : sc.piece ? `${san} offers your ${nm[sc.piece]}${sc.take ? ` (${sc.take} takes it)` : ""}, ${sc.bait ? `but taking it loses: they get punished and you win back more than you gave` : H && H.trap ? `and taking it backfires on them` : sc.mate ? `but then ${sc.mate} is checkmate` : d.after < 45 ? `but it rescues the game: you were in trouble and now it is about level (${pct(d.after)} winning chances)` : `yet Stockfish says you are still ${pct(d.after)} to win`}. A real sacrifice, and it still holds up at depth 22.${sh}`
      : `${san} gives up material, yet the position stays sound (${pct(d.after)} winning chances).`;
    t = brill + (kinds ? ` (${kinds})` : "");
  }
  else if (d.cls === "desperado") { const ds = (rv.des || {})[i] || {}; t = `Your ${nm[ds.piece] || "piece"} was already lost: ${ds.attacker ? `${ds.attacker} wins it` : "it is attacked"} and no single move saves it${ds.multi ? ", and it has been stuck like this for a couple of moves" : ""}. So ${san} ${ds.taken ? `takes the ${nm[ds.taken]}` : "gives check"}${ds.taken && ds.check ? " with check" : ""} before it goes. That is a desperado: a doomed piece collects what it can.${ds.others ? " Another of your pieces is also in trouble, so this is an exchange of doomed pieces." : ""}`; }
  else if (d.cls === "zugzwang") { const z = (rv.zugd || {})[i] || {}; t = `Zugzwang. Every move your opponent has now makes their position worse: if they could simply pass you would be at ${z.pass}% winning chances, but with them to move you are at ${z.now}%.`; }
  else if (d.cls === "great") t = `The only move that keeps your advantage. The next best option drops your winning chances from ${pct(d.before)} to ${pct(d.second)}.`;
  else if (d.cls === "best") t = `The engine's top choice${mv.captured ? `, taking the ${nm[mv.captured]}` : ""}${san.endsWith("#") ? " and checkmating." : san.endsWith("+") ? " with check." : "."}${b.ev.mate != null && mateFor(b.ev, d.white) ? ` It forces checkmate in ${Math.abs(b.ev.mate)}.` : ""}`;
  else if (d.cls === "forced") t = "The only legal move, so there was nothing to choose. The game was already deciding for you.";
  else if (d.cls === "excellent" || d.cls === "good") t = `${d.cls === "excellent" ? "Very close to the best" : "A reasonable move"}, giving up ${d.pawns.toFixed(1)} of a pawn. ${bs} was stronger.`;
  else {
    const why = [];
    if (b.ev.mate != null && mateFor(b.ev, !d.white) && !(a.ev.mate != null && mateFor(a.ev, !d.white))) why.push(`This allows a forced checkmate in ${Math.abs(b.ev.mate)}.`);
    if (a.ev.mate != null && mateFor(a.ev, d.white) && !(b.ev.mate != null && mateFor(b.ev, d.white))) why.push(`You had checkmate in ${Math.abs(a.ev.mate)}. ${bs} was winning on the spot.`);
    if (!why.length && b.lines[0]) {
      const g = rvGain(fenB, b.lines[0].pv, 2, mover);
      const sc = rvSacInfo(i); if (sc.piece && SACV[sc.piece] >= 3 && sc.drop >= 2 && !sc.mate) why.push(`A sacrifice, but not a sound one: after ${sc.take} you are simply ${sc.drop >= 5 ? "a lot of material" : "a piece"} down, and Stockfish finds no way to win it back.`);
      if (!why.length && g <= -2.5) { const rc = new Chess(fenB), rm = rc.move(uciMv(b.lines[0].pv[0])); why.push(rm && rm.captured ? (rm.to === mv.to ? `The ${nm[mv.piece] || "piece"} you just moved can be taken by ${rm.san}.` : `${rm.san} wins your ${nm[rm.captured]} on ${rm.to}.`) : `${rm ? rm.san : "The reply"} creates a threat that costs you about ${Math.abs(g)} points of material.`); }
    }
    if (!why.length && a.lines[0]) { const g = rvGain(fenA, a.lines[0].pv, 3, mover); if (g >= 2.5) why.push(`${bs} would have won material: ${pvLine(fenA, a.lines[0].pv, 4)}.`); }
    if (!why.length) why.push(`The evaluation slips from ${fmtEv(a.ev)} to ${fmtEv(b.ev)}, and ${bs} kept more of your position.`);
    t = (d.cls === "miss" ? "Your opponent had just slipped, and this lets them off the hook. " : "") + why[0];
  }
  if ((d.cls === "best" || d.cls === "great" || d.cls === "brilliant") && b.lines && b.lines[0] && !(b.ev.mate != null)) { const opp = b.lines[0].pv, g = rvGain(fenB, opp, 4, mover); if (g >= 2) t += ` It wins material: ${pvLine(fenB, opp, 4)}.`; }
  if (["desperado", "zugzwang", "great", "brilliant"].includes(d.cls) && b.lines && b.lines[0] && b.ev.mate == null && !b.ev.term) { const pl = pvLine(fenB, b.lines[0].pv, 5); if (pl) t += ` Likely continuation: ${pl}.`; }
  if (d.tags && d.tags.length) t += ` Tags: ${d.tags.join("; ")}.`;
  if (["desperado", "zugzwang", "great", "brilliant"].includes(d.cls)) { const H = (rv.hard || {})[i], conf = d.cls === "zugzwang" ? "high (checked with a separate search)" : d.cls === "brilliant" ? (H && H.stable ? "high (held up at depth 22)" : "medium") : "medium"; t += ` Confidence: ${conf}.`; }
  return (d.why = t);
}
const rvEl = (id) => document.getElementById(id);
/* "this badge is wrong": copies what is needed to turn it into a test. Nothing is sent anywhere, and no player names go in. */
function rvReportText(i) {
  const d = rv.data[i - 1], moves = rv.sans.slice(0, i).map((s, k) => (k % 2 ? "" : k / 2 + 1 + ". ") + s).join(" ");
  return ["ballknowledge badge report", `Move: ${Math.ceil(i / 2)}${d.white ? "." : "..."} ${d.san}`, `Badge shown: ${d.cls}`, `Tags: ${d.tags.join("; ") || "none"}`, `Position before: ${rv.fen[i - 1]}`, `Engine's choice: ${d.bestSan}. Winning chances ${Math.round(d.before)}% -> ${Math.round(d.after)}%`, `Game so far: ${moves}`, "What I think it should be: "].join("\n");
}
document.addEventListener("click", async (e) => {
  const t = e.target.closest && e.target.closest("[data-rvreport]"); if (!t || !rv) return;
  const text = rvReportText(+t.dataset.rvreport), out = rvEl("rvReportOut");
  try { await navigator.clipboard.writeText(text); t.textContent = "Copied. Paste it wherever you report it."; }
  catch (err) { if (!out) return; out.innerHTML = `<textarea class="rvreporttext" rows="8" readonly aria-label="Badge report"></textarea>`; const box = out.firstChild; box.value = text; box.select(); t.textContent = "Select and copy the text below"; }
});
const rvSq = (sq, flip) => { const f = "abcdefgh".indexOf(sq[0]), r = 8 - +sq[1]; return [flip ? 7 - f : f, flip ? 7 - r : r]; };
function rvShell() {
  const f = rv.flip, bar = (side) => `<div class="pbar rvp" id="rvP${side}"></div>`;
  $("#app").innerHTML = `<div class="card rvcard" data-rvcard><div class="row" style="justify-content:space-between"><h2>${ic("chart")}Game review</h2><button class="btn ghost" id="rvBack" type="button">Back</button></div>
  <div class="rvgrid"><div class="rvleft">${bar("T")}<div class="rvbd"><div class="evv ${f ? "flip" : ""}" id="rvEv" title="Stockfish evaluation"><i id="rvEvI"></i><b class="evl" id="rvEvL">0.0</b></div><div class="lvwrap" id="rvWrap"><div id="rvBoard">${boardHTML(rv.c, { flip: f })}</div><div class="rvov" id="rvOv"></div></div></div>${bar("B")}
    <div class="rvbtns"><button class="btn ghost" data-rv="0" type="button" title="Start (Home)">⏮</button><button class="btn ghost" data-rv="-1" type="button" title="Back (←)">◀</button><button class="btn" data-rv="play" id="rvPlay" type="button" title="Play (Space)">▶ Play</button><button class="btn ghost" data-rv="1" type="button" title="Forward (→)">▶</button><button class="btn ghost" data-rv="9999" type="button" title="End">⏭</button><button class="btn ghost" data-rv="best" id="rvBestBtn" type="button" title="Show the best move (B)">${ic("bulb")}</button><button class="btn ghost" data-rv="flip" type="button" title="Flip the board (F)">⇅ Flip</button><button class="btn ghost" id="rvPenBtn" data-rv="pen" type="button" title="Draw arrows and mark squares (D)">✎ Draw</button><button class="btn ghost" data-rv="xstart" id="rvXBtn" type="button" title="Explore: play your own moves (E)">${ic("compass")}Explore</button><button class="btn ghost ${PIPV.on ? "on" : ""}" data-rv="pipv" id="rvPipV" type="button" title="Pip's voice">🔊</button></div><div id="rvPenBar"></div><p class="fine" style="text-align:center;margin:0">Arrow keys step through the game. Space plays it. Explore (E) lets you try your own moves. Draw (D) puts arrows on the board; with a mouse, right-drag also draws in orange (hold Shift for red, Ctrl blue, Alt purple).</p></div>
  <div class="rvright" data-tab="moves"><div id="rvProg" class="rvprog"></div><div class="rvtabs"><button type="button" class="chip on" data-rvtab="moves">${ic("arrow")}Moves</button><button type="button" class="chip" data-rvtab="report">${ic("chart")}Game report</button></div><div class="rvt-report"><div class="rvacc" id="rvAcc"></div><div id="rvRep"></div><div id="rvCounts"></div><button class="btn rvstart" type="button" data-rvtab="moves">${ic("arrow")}Start the review</button></div><svg class="rvgraph" id="rvGraph" viewBox="0 0 300 80" preserveAspectRatio="none"><rect width="300" height="80" fill="#262421"/><path id="rvArea" fill="#e9e6df" opacity=".92"/><line x1="0" y1="40" x2="300" y2="40" stroke="#6b6761" stroke-width=".5"/><g id="rvDots"></g><line id="rvCur" y1="0" y2="80" stroke="#e8c35a" stroke-width="1.2"/></svg>
    <div class="rvcoach" id="rvCoach"></div><div class="rvlist" id="rvList">${Array.from({ length: Math.ceil(rv.N / 2) }, (_, k) => `<div class="rvrow"><span class="n">${k + 1}</span>${[0, 1].map((s) => { const p = k * 2 + s + 1; return p <= rv.N ? `<span class="m" data-ply="${p}" id="rvM${p}">${esc(rv.sans[p - 1])}</span>` : "<span></span>"; }).join("")}</div>`).join("")}</div>
    <p class="fine">Engine: ${SF_MODERN ? "Stockfish 17.1 (neural-network evaluation, running in your browser, about 16 moves deep)" : "Stockfish 10 (running in your browser, about 12 moves deep)"}. Stockfish is free software under the GPL; source at <a href="https://github.com/official-stockfish/Stockfish" target="_blank" rel="noopener">github.com/official-stockfish</a>. Grades come from how much each move changes your winning chances. Accuracy uses the same formula as Lichess.</p></div></div></div>`;
  rv.L.lastKey = ""; rv.L.flipped = f; rvProg(); rvSummary(); rvGraph();
}
function rvProg() {
  const el = rvEl("rvProg"); if (!el) return; const n = rv.pos.filter(Boolean).length, tot = rv.N + 1;
  el.innerHTML = rv.failed ? `<b>Stockfish could not load.</b> It needs an internet connection to download the engine (about 1.5 MB). <button class="btn" data-rv="retry" type="button">Try again</button>` : rv.done ? `<span class="fine">${ic("chart")} Analysis complete</span>` : `<div class="row" style="justify-content:space-between"><span class="fine"><span class="spin"></span> Analysing with Stockfish… ${n} of ${tot}</span></div><div class="progress"><i style="width:${100 * n / tot}%"></i></div>`;
}
function rvList(i) {
  const d = rv.data[i - 1], el = d && rvEl("rvM" + i); if (!el) return; const r = RVC[d.cls];
  el.innerHTML = `${esc(d.san)}<i class="cls ${d.cls}">${r[1]}</i>`;
}
/* Accuracy, fitted to chess.com's published numbers. Their formula is private, so this was fitted on 402 results from 201 reviewed
   games: a flatter winning-chance curve than the move grades use, then the average of the per-move scores and a harmonic mean
   floored at 60, so one game-losing move cannot halve an otherwise good game. Typical miss on those games: about 4 points. */
function rvAccuracy(w) {
  const wp = (cp) => 50 + 50 * (2 / (1 + Math.exp(-0.00184104 * Math.max(-1000, Math.min(1000, cp)))) - 1);
  const a = []; for (const x of rv.data) { if (!x || x.white !== w) continue; const p = rv.pos[x.i - 1], q = rv.pos[x.i]; if (!p || !q) continue;
    const loss = x.isBest ? 0 : Math.max(0, (w ? 1 : -1) * (wp(p.ev.cp) - wp(q.ev.cp)));
    a.push(x.cls === "book" || x.cls === "forced" ? 100 : Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669))); }
  if (!a.length) return null;
  const mean = a.reduce((s, v) => s + v, 0) / a.length, harm = a.length / a.reduce((s, v) => s + 1 / Math.max(60, v), 0);
  return Math.round(Math.max(10, Math.min(100, 1.69967 * mean + 1.39272 * harm - 210)));
}
/* chess.com-style game rating, only for chess.com games that carry chess.com's own accuracy (our accuracy is too far off to feed it). chess.com says it compares your moves with what is
   expected at your own rating, and publishes no formula. Expected accuracy per rating is from GM Larry Kaufman's study of chess.com
   games; the 81 points per accuracy point comes from ONE real game rating (1549 player, 88.2 accuracy, shown 2200) and is close to
   the study's 93. Treat it as an estimate. */
const CC_EXPECT = { rapid: [[400, 68.8], [1000, 75.7], [1600, 80.6], [1700, 81.2], [1800, 81.9], [1900, 82.6], [2000, 83.9], [2200, 85.6], [2400, 89.2]], blitz: [[400, 69.8], [1000, 76.5], [1600, 78.8], [2000, 81.7], [2400, 85.9], [2800, 87.4]] };
function rvCcRating(w) {
  const R = rv.cc && rv.ratings && rv.ratings[w ? 0 : 1]; if (!R || !rv.ccAcc) return null; const acc = rv.ccAcc[w ? 0 : 1]; if (acc == null || rv.data.filter((x) => x && x.white === w).length < 8) return null;
  const T = CC_EXPECT[/blitz|bullet/i.test(rv.speed) ? "blitz" : "rapid"]; let k = 1; while (k < T.length - 1 && R > T[k][0]) k++;
  const [x0, y0] = T[k - 1], [x1, y1] = T[k], expect = y0 + (y1 - y0) * Math.max(0, Math.min(1, (R - x0) / (x1 - x0)));
  return Math.round(Math.max(100, Math.min(3200, R + 81 * (acc - expect))) / 50) * 50;
}
const rvShownAcc = (w) => (rv.ccAcc ? Math.round(rv.ccAcc[w ? 0 : 1] * 10) / 10 : rvAccuracy(w));
function rvSummary() {
  const acc = (w) => rvShownAcc(w), cnt = (w, k) => rv.data.filter((x) => x && x.white === w && x.cls === k).length;
  const a = rvEl("rvAcc"), c = rvEl("rvCounts"); if (!a) return;
  const A = acc(true), B = acc(false), nm = (s) => esc(rv.names[s]);
  a.innerHTML = `<div class="accb"><small>${nm(0)}</small><b>${A == null ? "…" : A}</b><span>${rv.ccAcc ? "chess.com accuracy" : "accuracy"}</span></div><div class="accb dk"><small>${nm(1)}</small><b>${B == null ? "…" : B}</b><span>${rv.ccAcc ? "chess.com accuracy" : "accuracy"}</span></div>`;
  c.innerHTML = `<table class="rvtab">${RVORDER.filter((k) => cnt(true, k) + cnt(false, k) > 0 || ["best", "inaccuracy", "mistake", "blunder"].includes(k)).map((k) => `<tr><td><i class="cls ${k}">${RVC[k][1]}</i> ${RVC[k][0]}</td><td>${cnt(true, k)}</td><td>${cnt(false, k)}</td></tr>`).join("")}</table>`;
  rvReport();
}
function rvGraph() {
  const area = rvEl("rvArea"); if (!area) return; const N = Math.max(1, rv.N), pts = [];
  for (let i = 0; i <= rv.N; i++) { const p = rv.pos[i]; if (!p) break; pts.push([i / N * 300, 80 - p.ev.w * 0.8]); }
  if (!pts.length) { area.setAttribute("d", ""); return; }
  area.setAttribute("d", `M0,80 ${pts.map((p) => `L${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ")} L${pts[pts.length - 1][0].toFixed(1)},80 Z`);
  rvEl("rvDots").innerHTML = rv.data.map((d, k) => (d && ["blunder", "mistake", "miss", "inaccuracy", "brilliant", "great"].includes(d.cls) && pts[k + 1] ? `<circle cx="${pts[k + 1][0].toFixed(1)}" cy="${pts[k + 1][1].toFixed(1)}" r="1.7" class="gd ${d.cls}"/>` : "")).join("");
}
function rvGo(i, o = {}) {
  if (!rv) return; if (rv.ex) rvxEnd(); if (rv.retry) rvRetryEnd(); i = Math.max(0, Math.min(rv.N, i)); const prev = rv.i, step = i === prev + 1 && o.sound !== false; rv.i = i; rv.c.load(rv.fen[i]);
  rv.L.skipAnim = !(i === prev + 1); if (i !== prev) mkClear(document.getElementById("bd")); boardUpdate(rv.c, { play: false, last: i ? [rv.mv[i - 1].from, rv.mv[i - 1].to] : null }, rv.L);
  if (step && typeof Snd !== "undefined") Snd.move(rv.mv[i - 1], rv.c);
  rvPaint();
  clearTimeout(rv.pipT); if (step) { const say = (n) => { if (!rv || rv.i !== i) return; const d = rv.data[i - 1]; if (!d) { if (n < 24) rv.pipT = setTimeout(() => say(n + 1), 500); return; } pipSay((d.cls === "book" && rvFact(i)) || pipPick(rvLineKey(d), i * 7 + rv.N)); }; rv.pipT = setTimeout(() => say(0), rv.timer ? 200 : 700); }   // the coach says the line after every move, also while it plays; if Stockfish has not reached that move yet, he waits for it
}
function rvPaint() {
  if (!rv || !rvEl("rvCoach") || rv.retry || rv.ex) return; const i = rv.i, d = i ? rv.data[i - 1] : null, pos = rv.pos[i], c = rv.c, f = rv.flip;
  const W = pos ? pos.ev.w : 50, evl = rvEl("rvEvL"); rvEl("rvEvI").style.height = W + "%"; evl.textContent = fmtEv(pos && pos.ev); evl.className = "evl " + ((W >= 50) === f ? "top" : "bot") + (W >= 50 ? " onw" : " onb");
  const bar = (side, sd) => setPart("rvP" + side, `<div class="av">${ic(sd === "w" ? "crown" : "user")}</div><div class="nm"><span><b>${esc(rv.names[sd === "w" ? 0 : 1])}</b><small>${sd === "w" ? "White" : "Black"}</small></span><span>${matHTML(c, sd)}</span></div>`);
  bar("T", f ? "w" : "b"); bar("B", f ? "b" : "w");
  document.querySelectorAll("#rvList .m.cur").forEach((x) => x.classList.remove("cur")); const cm = i ? rvEl("rvM" + i) : null;
  if (cm) { cm.classList.add("cur"); const L = rvEl("rvList"), top = cm.offsetTop - L.offsetTop; if (top < L.scrollTop + 8 || top > L.scrollTop + L.clientHeight - 40) L.scrollTop = top - L.clientHeight / 2; }
  rvEl("rvCur").setAttribute("x1", (i / Math.max(1, rv.N) * 300).toFixed(1)); rvEl("rvCur").setAttribute("x2", (i / Math.max(1, rv.N) * 300).toFixed(1));
  rvEl("rvBestBtn").classList.toggle("on", rv.showBest); rvEl("rvPlay").textContent = rv.timer ? "⏸ Pause" : "▶ Play";
  let coach, ov = "";
  const pk = !i ? "start" : d ? rvLineKey(d) : null, fact = d && d.cls === "book" ? rvFact(i) : null, line = fact || (pk ? pipPick(pk, i * 7 + rv.N) : ""), pipHTML = pk ? `<div class="pipbox">${pipSVG(PIP_MOOD[pk] || (pk.startsWith("brilliant") || pk === "underpromo" ? "wow" : "calm"))}<div class="pipsay"><b>${esc(coachName())}</b>${esc(line)}</div></div>` : "";
  if (!i) coach = `<div class="coachhd"><b>Start of the game</b>${rv.result ? `<span class="fine">Result ${esc(rv.result)}</span>` : ""}</div><p class="fine">Step through with the arrow keys or the buttons. Each move gets a grade and, when it is a mistake, an explanation and the better line.</p>`;
  else if (!d) coach = `<div class="coachhd"><b>${Math.ceil(i / 2)}${i % 2 ? "." : "..."} ${esc(rv.sans[i - 1])}</b></div><p class="fine"><span class="spin"></span> Stockfish is still looking at this move…</p>`;
  else {
    const r = RVC[d.cls], bad = ["inaccuracy", "mistake", "miss", "blunder"].includes(d.cls), a = rv.pos[i - 1], b = pos;
    coach = `<div class="coachhd"><i class="cls big ${d.cls}">${r[1]}</i><div><b>${Math.ceil(i / 2)}${d.white ? "." : "..."} ${esc(d.san)}</b> <span class="cname ${d.cls}">is ${r[2]}</span></div><span class="evtxt">${fmtEv(a.ev)} → ${fmtEv(b.ev)}</span></div><p>${esc(rvExplain(d))}</p>${d.cls !== "book" && d.cls !== "forced" ? `<button class="rvreport" data-rvreport="${i}" type="button">Badge look wrong? Copy this position</button><div id="rvReportOut"></div>` : ""}${d.cls === "book" && rv.mN && rv.mN[i] ? `<p class="fine">${ic("book")}Played in ${rv.mN[i].toLocaleString()} master games from this position.</p>` : ""}${bad && !d.isBest ? `<button class="btn rvretry" data-rv="retry1" type="button">${ic("target")}Retry: find a better move</button>` : ""}${bad && !d.isBest ? `<p class="fine">Best was <b>${esc(d.bestSan)}</b>${a.lines[0] ? `: <span class="pvl">${esc(pvLine(rv.fen[i - 1], a.lines[0].pv, 6))}</span>` : ""}</p>` : ""}${d.cls !== "book" && d.cls !== "forced" ? `<div class="wc"><span>Winning chance</span><b>${Math.round(d.before)}% → ${Math.round(d.after)}%</b></div><div class="wc"><span>Cost of this move</span><b>${d.isBest ? "nothing" : `${d.pawns.toFixed(1)} pawns · ${Math.round(d.loss)}%`}</b></div>${!d.isBest && !bad ? `<p class="fine">Best was <b>${esc(d.bestSan)}</b>.</p>` : ""}` : ""}`;
    const [tc, tr] = rvSq(rv.mv[i - 1].to, f);
    ov += `<span class="sqb cls ${d.cls}" style="left:${(tc + 1) * 12.5}%;top:${tr * 12.5}%">${r[1]}</span>`;
    if (bad && !d.isBest && rv.showBest) {
      const [x1, y1] = rvSq(d.best.slice(0, 2), f), [x2, y2] = rvSq(d.best.slice(2, 4), f);
      ov = `<svg viewBox="0 0 8 8">${mkArrow(x1, y1, x2, y2, "#2f86ff", { op: .88 })}</svg>` + ov;   /* the better move, in blue: it reads on both square colours */
    }
  }
  setPart("rvCoach", pipHTML + coach + rvEngineHTML(i)); setPart("rvOv", ov);
}
function rvFlip() { rv.flip = !rv.flip; if (rv.from === "pgn") store.set("rv_me", rv.names[rv.flip ? 1 : 0]);   /* remember which name is you, so the next pasted game opens from your side */
  rvEl("rvEv").classList.toggle("flip", rv.flip); mkClear(document.getElementById("bd")); rvEl("rvBoard").innerHTML = boardHTML(rv.c, { flip: rv.flip, last: rv.i ? [rv.mv[rv.i - 1].from, rv.mv[rv.i - 1].to] : null }); rv.L.flipped = rv.flip; rvPaint(); }
function rvPlay() { if (rv.timer) { clearInterval(rv.timer); rv.timer = null; } else { if (rv.i >= rv.N) rvGo(0, { sound: false }); rv.timer = setInterval(() => { if (!rv || rv.i >= rv.N) { if (rv) { clearInterval(rv.timer); rv.timer = null; rvPaint(); } return; } rvGo(rv.i + 1); }, 1100); } rvPaint(); }
const rvActive = () => rv && rvEl("rvList");
document.addEventListener("keydown", (e) => {
  if (!rvActive() || rv.retry || /INPUT|TEXTAREA|SELECT/.test((e.target && e.target.tagName) || "")) return; const k = e.key; if (k === "d" || k === "D") return rvPenToggle(); if (rv.ex) { if (k === "Escape" || k === "e" || k === "E") rvxEnd(); else if (k === "ArrowLeft" || k === "Backspace") { e.preventDefault(); rvxUndo(); } return; } if (k === "e" || k === "E") return rvxStart();
  if (k === "ArrowRight") { e.preventDefault(); rvGo(rv.i + 1); } else if (k === "ArrowLeft") { e.preventDefault(); rvGo(rv.i - 1); } else if (k === "Home") { e.preventDefault(); rvGo(0); } else if (k === "End") { e.preventDefault(); rvGo(rv.N); }
  else if (k === " ") { e.preventDefault(); rvPlay(); } else if (k === "f" || k === "F") rvFlip(); else if (k === "b" || k === "B") { rv.showBest = !rv.showBest; store.set("rv_best", rv.showBest); rvPaint(); }
});
document.addEventListener("pointerdown", (e) => {
  const g = e.target.closest && e.target.closest("#rvGraph"); if (!g || !rvActive()) return;
  const go = (ev) => { const r = g.getBoundingClientRect(); rvGo(Math.round(Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)) * rv.N), { sound: false }); };
  go(e); const mv = (ev) => go(ev), up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); }; addEventListener("pointermove", mv); addEventListener("pointerup", up);
});
/* ---------- Who is this player? (like the football quiz: clues appear on their own, buzz when you know it) ---------- */
function whoMatch(t, full) { const a = norm(t), b = norm(full); if (!a) return false; if (a === b) return true; const parts = b.split(" "), last = parts[parts.length - 1]; if (a === last && last.length >= 4) return true; if (parts.length > 1 && a === parts[0] + " " + last) return true; const lev = (x, y) => { const d = Array.from({ length: x.length + 1 }, (_, i) => [i]); for (let j = 1; j <= y.length; j++) d[0][j] = j; for (let i = 1; i <= x.length; i++) for (let j = 1; j <= y.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1)); return d[x.length][y.length]; }; return (a.length >= 5 && lev(a, last) <= 1) || (a.length >= 8 && lev(a, b) <= 2); }
const WHO_EVERY = 5;                                       // seconds between clues
function whoStart() { clearInterval(st.timer); st = { game: "who", round: 0, rounds: 5, score: 0, streak: 0, best: 0, timer: null, used: new Set() }; whoNext(); }
function whoNext() {
  clearInterval(st.timer); st.round++; if (st.round > st.rounds) return whoEnd();
  let p; for (let k = 0; k < 30; k++) { p = rnd(DIFF === "easy" ? PLAYERS.slice(0, 30) : DIFF === "medium" ? PLAYERS.slice(0, 80) : DIFF === "hard" ? PLAYERS.slice(0, 170) : PLAYERS.slice(100)); if (!st.used.has(p.n)) break; } st.used.add(p.n);
  const age = new Date().getFullYear() - p.born, cl = [];
  cl.push(["Born", "clock", `In ${p.born}`]); if (p.country) cl.push(["Country", "flag", p.country]); cl.push(["Peak rating", "chart", `${p.peak} (the very best are above 2800)`]);
  cl.push(["Status", "clock", p.died ? `Died in ${p.died}, aged ${p.died - p.born}` : `Still alive, ${age} years old`]); if (p.champ) cl.push(["Title", "crown", "A former World Chess Champion"]);
  cl.push(["Name", "user", `${p.n.split(" ").length} words, ${p.n.replace(/ /g, "").length} letters, starts with ${p.n[0]}`]); if (p.img) cl.push(["Photo", "eye", "IMG"]);
  st.q = { p, cl, shown: 1, t: 0, phase: "play", pen: 0, msg: "", ans: 0, pts: 0 }; whoRender(); st.timer = setInterval(whoTick, 1000);
}
const whoWorth = (q) => Math.max(100, Math.round(1000 - 900 * (q.t / (WHO_EVERY * q.cl.length))));
function whoTick() {
  const q = st.q; if (!q || st.game !== "who") return clearInterval(st.timer);
  if (q.phase === "play") { q.t++; if (q.t % WHO_EVERY === 0) { if (q.shown < q.cl.length) q.shown++; else return whoEndRound(false, "Time is up."); } whoPaint(); }
  else if (q.phase === "answer") { q.ans--; if (q.ans <= 0) { q.pen += 150; q.msg = "Too slow (−150)."; q.phase = "play"; whoRender(); } else { const m = $("#whoAns"); if (m) m.textContent = q.ans; } }
}
function whoClues(q) { const p = q.p; return q.cl.slice(0, q.shown).map(([l, i, t]) => `<div class="clue"><span class="label">${ic(i)}${l}</span>${t === "IMG" ? `<img class="photo" src="${esc(p.img.replace("http://", "https://"))}?width=300" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : `<span>${esc(t)}</span>`}</div>`).join(""); }
function whoPaint() { const q = st.q, el = $("#whoClues"); if (!el) return; el.innerHTML = whoClues(q); const m = $("#whoMeter"); if (m) m.style.width = Math.max(0, 100 - (q.t / (WHO_EVERY * q.cl.length)) * 100) + "%"; const w = $("#whoWorth"); if (w) w.textContent = Math.max(0, whoWorth(q) - q.pen); }
function whoRender() {
  const q = st.q, p = q.p;
  if (q.phase === "done") { $("#app").innerHTML = `<div class="card">${backRow("Who is this player?", "user", `Round ${st.round} of ${st.rounds} · score ${st.score}`)}<div class="clues">${q.cl.map(([l, i, t]) => `<div class="clue"><span class="label">${ic(i)}${l}</span>${t === "IMG" ? `<img class="photo" src="${esc(p.img.replace("http://", "https://"))}?width=300" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : `<span>${esc(t)}</span>`}</div>`).join("")}</div><div class="card" style="background:var(--panel)"><h3 style="margin-top:0">${q.won ? ic("trophy") + "Yes, " : ""}${esc(p.n)}${q.won ? "!" : ""}</h3><p class="fine">${esc(q.msg)}</p><b style="font:800 30px Fraunces,serif;color:var(--gold)">+${q.pts}</b></div><div class="row" style="margin-top:12px"><button class="btn" id="wnext">${st.round >= st.rounds ? "See the final score" : "Next player"}</button></div></div>`; return; }
  $("#app").innerHTML = `<div class="card">${backRow("Who is this player?", "user", `Round ${st.round} of ${st.rounds} · score ${st.score}`)}<p class="sub">A new clue appears every ${WHO_EVERY} seconds. Buzz when you know who it is: the sooner you are right, the more you score.</p>
    <div class="row" style="justify-content:space-between"><span class="fine">Worth <b id="whoWorth" style="color:var(--gold);font-size:18px">${Math.max(0, whoWorth(q) - q.pen)}</b> points now</span><span class="fine">Wrong guess: −150</span></div><div class="meter"><i id="whoMeter" style="width:${Math.max(0, 100 - (q.t / (WHO_EVERY * q.cl.length)) * 100)}%"></i></div>
    <div class="clues" id="whoClues">${whoClues(q)}</div>
    ${q.phase === "answer" ? `<div class="row"><input class="t" id="win" placeholder="Type a name, a surname is fine" autocomplete="off"><button class="btn" id="wgo">Answer</button><span class="fine"><b id="whoAns">${q.ans}</b> s</span></div><p class="fine">${esc(q.msg)}</p>` : `<button class="buzz" id="wbuzz" type="button">${ic("bolt")}BUZZ <small>space bar</small></button><p class="fine">${esc(q.msg)}</p>`}</div>`;
  const i = $("#win"); if (i) i.focus();
}
function whoBuzz() { const q = st.q; if (!q || q.phase !== "play") return; q.phase = "answer"; q.ans = 15; q.msg = ""; whoRender(); }
function whoGuess() {
  const q = st.q, v = ($("#win") || {}).value || ""; if (q.phase !== "answer" || !v.trim()) return;
  if (whoMatch(v, q.p.n)) { q.pts = Math.max(0, whoWorth(q) - q.pen); st.score += q.pts; st.streak++; st.best = Math.max(st.best, st.streak); whoEndRound(true, `Answered with ${q.shown} clue${q.shown === 1 ? "" : "s"} showing.`); }
  else { q.pen += 150; q.msg = "Not him (−150). Keep watching the clues."; q.phase = "play"; whoRender(); }
}
function whoEndRound(won, msg) { clearInterval(st.timer); const q = st.q; q.phase = "done"; q.won = won; q.msg = msg; if (!won) { st.streak = 0; q.pts = 0; } whoRender(); }
function whoEnd() { clearInterval(st.timer); bump("who", st.score); $("#app").innerHTML = `<div class="card"><h2>${ic("trophy")}Final score</h2><div class="tiles"><div class="tile"><small>Score</small><b>${st.score}</b></div><div class="tile"><small>Best streak</small><b>${st.best}</b></div><div class="tile"><small>Your best score</small><b>${bestOf("who")}</b></div></div><div class="row"><button class="btn" data-go="who">Play again</button><button class="btn ghost" data-go="home">Menu</button></div></div>`; }
function countUp(root) { if (matchMedia("(prefers-reduced-motion: reduce)").matches) return; (root || document).querySelectorAll(".tile b").forEach((el) => { const m = /^([\d,]+(?:\.\d+)?)(%?)$/.exec(el.textContent.trim()); if (!m) return; const end = parseFloat(m[1].replace(/,/g, "")), dec = (m[1].split(".")[1] || "").length, t0 = performance.now(); (function f(ts) { const k = Math.min(1, (ts - t0) / 800), e = 1 - Math.pow(1 - k, 3); el.textContent = (end * e).toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec }) + m[2]; if (k < 1 && el.isConnected) requestAnimationFrame(f); })(t0); }); }
/* ---------- look up a player or a tournament ---------- */
const LK = DATA.lookup, LKP = LK.players, LKE = LK.events, LKG = LK.games;
const LKN = new Array(LKP.length).fill(0); LKG.forEach((g) => { LKN[g[2]]++; LKN[g[3]]++; });
const PBIO = (() => { const m = {}; PLAYERS.forEach((p) => { m[norm(p.n)] = p; }); return m; })();
const resFor = (g, i) => (g[4] === 2 ? "D" : (g[4] === 1) === (g[2] === i) ? "W" : "L");
const scoreOf = (r) => (r === "W" ? 1 : r === "D" ? 0.5 : 0);
const lkCard = () => `<div class="card"><h2>${ic("eye")}Look up a player or a tournament</h2><p class="sub">Type a name or an event. You get how a player did at the biggest events, or how a tournament ended.</p><div class="row"><input class="t" id="lkIn" aria-label="Look up a player or tournament" placeholder="e.g. Carlsen, Candidates, Tata Steel" autocomplete="off"></div><div class="opts" id="lkSug"></div><div id="lkRes"></div></div>`;
function lkSearch(q) { const n = norm(q); if (n.length < 2) return []; const out = [];
  LKP.forEach((name, i) => { const nm = norm(nice(name)); if (LKN[i] >= 4 && nm.includes(n)) out.push({ k: "p" + i, label: nice(name), sub: `${LKN[i]} games`, s: nm.startsWith(n) || nm.split(" ").some((w) => w.startsWith(n)) ? 0 : 1, f: -LKN[i] }); });
  LKE.forEach((e, i) => { if (norm(e.n + " " + e.kind).includes(n)) out.push({ k: "e" + i, label: e.n, sub: e.kind, s: 0, f: 0 }); });
  return out.sort((a, b) => a.s - b.s || a.f - b.f).slice(0, 8); }
function lkPlayer(i) {
  const name = nice(LKP[i]), G = LKG.filter((g) => g[2] === i || g[3] === i), bio = PBIO[norm(name)], by = new Map(); let w = 0, d = 0, l = 0, ex = 0;
  G.forEach((g) => { const r = resFor(g, i), e = by.get(g[0]) || { ev: g[0], w: 0, d: 0, l: 0, n: 0, opp: 0, date: "" }; e[r.toLowerCase()]++; e.n++; e.opp += g[2] === i ? g[6] : g[5]; if (g[1] && (!e.date || g[1] < e.date)) e.date = g[1]; by.set(g[0], e); if (r === "W") w++; else if (r === "D") d++; else l++; const ew = (g[9] == null ? 500 : g[9]) / 1000; ex += g[2] === i ? ew : 1 - ew; });
  const evs = [...by.values()].sort((a, b) => (a.date || "9") < (b.date || "9") ? -1 : 1), dated = G.filter((g) => g[1]).sort((a, b) => (a[1] < b[1] ? -1 : 1)), recent = dated.slice(-10).reverse(), scored = w + d / 2;
  let cum = 0, cumE = 0; const pts = dated.map((g) => { const r = resFor(g, i), ew = (g[9] == null ? 500 : g[9]) / 1000; cum += scoreOf(r); cumE += g[2] === i ? ew : 1 - ew; return [cum, cumE]; }), top = Math.max(1, ...pts.map((p) => Math.max(p[0], p[1]))), X = (k) => (pts.length < 2 ? 0 : k / (pts.length - 1) * 300).toFixed(1), Y = (v) => (66 - v / top * 60).toFixed(1);
  const spark = pts.length > 3 ? `<svg class="spark" viewBox="0 0 300 70" preserveAspectRatio="none"><polyline fill="none" stroke="#8a8f8c" stroke-width="1.4" stroke-dasharray="3 3" points="${pts.map((p, k) => X(k) + "," + Y(p[1])).join(" ")}"/><polyline fill="none" stroke="#e8c35a" stroke-width="2" points="${pts.map((p, k) => X(k) + "," + Y(p[0])).join(" ")}"/></svg><p class="fine" style="margin:2px 0 0">Gold: points scored over time. Dashed: what the model expected.</p>` : "";
  const best = evs.filter((e) => e.n >= 5).sort((a, b) => (b.w + b.d / 2) / b.n - (a.w + a.d / 2) / a.n)[0], N = G.length;
  const row = (e) => `<tr><td>${esc(LKE[e.ev].n)}</td><td>${e.date ? esc(e.date.slice(0, 7)) : ""}</td><td>${e.n}</td><td>${e.w}-${e.d}-${e.l}</td><td>${pct((e.w + e.d / 2) / e.n, 0)}</td><td>${Math.round(e.opp / e.n)}</td></tr>`;
  return `<div class="card" style="background:var(--panel);margin-top:12px"><div class="phead">${bio && bio.img ? `<img class="photo" src="${esc(bio.img.replace("http://", "https://"))}?width=240" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : avatar(LKP[i], 84)}<div><h3 style="margin:0;font-size:26px">${esc(name)}</h3><p class="fine" style="margin:2px 0 0">${bio ? [bio.country, `born ${bio.born}`, `peak rating ${bio.peak}`, bio.champ ? "former World Champion" : "", bio.died ? `died ${bio.died}` : ""].filter(Boolean).join(" · ") : "No profile in our player list (peak rating under 2600 or not on Wikidata)."}</p></div></div>
  <div class="wdl"><i class="w" style="width:${w / N * 100}%"></i><i class="d" style="width:${d / N * 100}%"></i><i class="l" style="width:${l / N * 100}%"></i></div><p class="fine" style="margin:0">${w} wins · ${d} draws · ${l} losses</p>
  <div class="tiles"><div class="tile"><small>Games in our data</small><b>${N}</b></div><div class="tile"><small>Score</small><b>${(scored / N * 100).toFixed(0)}%</b></div><div class="tile"><small>Points scored</small><b>${scored}</b><span class="fine">model expected ${ex.toFixed(1)}</span></div>${best ? `<div class="tile"><small>Best event (5+ games)</small><b style="font-size:16px">${esc(LKE[best.ev].n)}</b><span class="fine">${pct((best.w + best.d / 2) / best.n, 0)}</span></div>` : ""}</div>
  ${spark}<h3>${ic("trophy")}Events</h3><table class="tb"><tr><th>Event</th><th>When</th><th>Games</th><th>W-D-L</th><th>Score</th><th>Avg opponent</th></tr>${evs.map(row).join("")}</table>
  ${recent.length ? `<h3>${ic("clock")}Latest games</h3><table class="tb">${recent.map((g) => `<tr><td>${esc(g[1])}</td><td>${g[2] === i ? "White" : "Black"} vs ${esc(nice(LKP[g[2] === i ? g[3] : g[2]]))}</td><td><b>${resFor(g, i)}</b></td><td class="fine">${esc(LKE[g[0]].n)}</td></tr>`).join("")}</table>` : ""}
  <p class="fine" style="margin-top:8px">Only games from the events and months in our data. A player's full career is much longer. "Model expected" uses a model that never saw the event.</p></div>`;
}
function avatar(name, size) { const b = PBIO[norm(nice(name))], s = size || 34, init = nice(name).split(" ").map((w) => w[0]).slice(0, 2).join(""); return b && b.img ? `<img class="av2" style="width:${s}px;height:${s}px" src="${esc(b.img.replace("http://", "https://"))}?width=${s * 2}" alt="" referrerpolicy="no-referrer" onerror="this.outerHTML='<span class=&quot;av2 ini&quot; style=&quot;width:${s}px;height:${s}px&quot;>${esc(init)}</span>'">` : `<span class="av2 ini" style="width:${s}px;height:${s}px">${esc(init)}</span>`; }
function lkEvent(ei) {
  const E_ = LKE[ei], G = LKG.filter((g) => g[0] === ei), real = new Map(), exp = new Map(), cnt = new Map(), rating = new Map(); let d0 = "", d1 = "";
  G.forEach((g) => { const sw = g[4] === 1 ? 1 : g[4] === 2 ? 0.5 : 0, ew = (g[9] == null ? 500 : g[9]) / 1000; [[g[2], sw, ew, g[5]], [g[3], 1 - sw, 1 - ew, g[6]]].forEach(([p, s, e, r]) => { real.set(p, (real.get(p) || 0) + s); exp.set(p, (exp.get(p) || 0) + e); cnt.set(p, (cnt.get(p) || 0) + 1); rating.set(p, r); }); if (g[1]) { if (!d0 || g[1] < d0) d0 = g[1]; if (!d1 || g[1] > d1) d1 = g[1]; } });
  const players = [...real.keys()], byReal = players.slice().sort((a, b) => real.get(b) - real.get(a) || cnt.get(a) - cnt.get(b)), byExp = players.slice().sort((a, b) => exp.get(b) - exp.get(a) || cnt.get(a) - cnt.get(b));
  const rr = new Map(byReal.map((p, k) => [p, k + 1])), er = new Map(byExp.map((p, k) => [p, k + 1])), big = players.length > 24 || /Cup|Rapid|Blitz/.test(E_.n + E_.kind), N = big ? 10 : players.length, showR = byReal.slice(0, N), showE = byExp.slice(0, N);
  const mx = Math.max(...[...real.values(), ...[...exp.values()]]), err = byReal.slice(0, N).reduce((a, p) => a + Math.abs(rr.get(p) - er.get(p)), 0) / N, podHit = byReal.slice(0, 3).filter((p) => byExp.slice(0, 3).includes(p)).length;
  const row = (p, k, val, other, kind) => `<div class="prow" style="--d:${k * 55}ms"><span class="rk">${k + 1}</span>${avatar(LKP[p], 34)}<div class="pn"><b>${esc(nice(LKP[p]))}</b><div class="pb"><i style="--w:${(val / mx * 100).toFixed(1)}%"></i></div></div><div class="pv"><b>${val % 1 ? val.toFixed(1) : val}</b><small>${kind === "real" ? `model had ${ordn(other)}` : `really ${ordn(other)}`}</small></div></div>`;
  const pod = byReal.slice(0, 3), podOrder = [pod[1], pod[0], pod[2]].filter((x) => x != null), medal = ["🥈", "🥇", "🥉"];
  const gl = (g) => `<tr><td class="fine">${esc(g[7] || "")}</td><td>${esc(nice(LKP[g[2]]))}</td><td><b>${g[4] === 1 ? "1-0" : g[4] === 0 ? "0-1" : "½-½"}</b></td><td>${esc(nice(LKP[g[3]]))}</td><td class="fine">${g[8]} moves</td></tr>`;
  const roundSort = (a, b) => (+a[7] || 0) - (+b[7] || 0) || (a[1] < b[1] ? -1 : 1), games = G.slice().sort(roundSort), last = G.filter((g) => g[1]).sort((a, b) => (a[1] < b[1] ? 1 : -1)).slice(0, 10);
  return `<div class="evhead"><div class="evic">${ic("trophy")}</div><div><h3 style="margin:0;font-size:24px">${esc(E_.n)}</h3><p class="fine" style="margin:0">${esc(E_.kind)} · ${d0 ? esc(d0) + (d1 !== d0 ? " to " + esc(d1) : "") : "dates not given"} · ${G.length} games · ${players.length} players</p></div></div>
  <div class="tiles"><div class="tile"><small>Winner (most points)</small><b style="font-size:20px">${esc(nice(LKP[byReal[0]]))}</b></div><div class="tile"><small>Model's pick</small><b style="font-size:20px;${byExp[0] === byReal[0] ? "color:var(--ok)" : ""}">${esc(nice(LKP[byExp[0]]))}</b><span class="fine">${byExp[0] === byReal[0] ? "got it right" : "missed"}</span></div><div class="tile"><small>Podium names right</small><b>${podHit}/3</b></div><div class="tile"><small>Average rank miss</small><b>${err.toFixed(1)}</b><span class="fine">places</span></div></div>
  ${big ? `<p class="fine">A big or knockout event: points below are from the games in our data and are <b>not</b> the final result. Showing the top ${N}.</p>` : ""}
  <div class="podium">${podOrder.map((p, k) => `<div class="pod p${[2, 1, 3][k]}" style="--d:${k * 140}ms">${avatar(LKP[p], 64)}<b>${esc((() => { const parts = nice(LKP[p]).split(" "); return parts[parts.length - 1].length <= 2 ? parts[0] : parts[parts.length - 1]; })())}</b><span>${medal[k]} ${real.get(p)}</span><div class="step"></div></div>`).join("")}</div>
  <div class="vs2"><div><h3>${ic("chart")}Real table</h3>${showR.map((p, k) => row(p, k, real.get(p), er.get(p), "real")).join("")}</div><div><h3>${ic("brain")}Model's predicted table</h3>${showE.map((p, k) => row(p, k, +exp.get(p).toFixed(1), rr.get(p), "pred")).join("")}<p class="fine">Expected points added up over every game, from a model trained on the <b>other</b> events. It never saw this one.</p></div></div>
  <details style="margin-top:12px"><summary class="fine" style="cursor:pointer">${big ? "Latest games" : "All games"}</summary><div style="max-height:360px;overflow:auto"><table class="tb">${(big ? last : games).map(gl).join("")}</table></div></details>
  <p class="fine" style="margin-top:8px">Built from the games in our data (Lichess broadcasts). If a round is missing from the broadcast, it is missing here too, so check the game count.</p>`;
}
document.addEventListener("input", (e) => { if (e.target.id !== "lkIn") return; const r = lkSearch(e.target.value); $("#lkSug").innerHTML = r.map((x) => `<button class="opt" data-lk="${x.k}" type="button">${esc(x.label)}<br><span class="fine">${esc(x.sub)}</span></button>`).join(""); });
/* ---------- Our model ---------- */
function modelPage() { setTimeout(() => countUp($("#app")), 60);
  const by = S.bySpeed, es = E.summary;
  $("#app").innerHTML = `<div class="crumbs"><button class="btn ghost" data-go="home">← Menu</button></div>${lkCard()}<div class="card" style="margin-top:12px"><h2>${ic("chart")}Our model</h2>
  <h3>${ic("bulb")}What it does</h3><p>Given two players' ratings and the time control, it estimates the chance of a White win, a draw and a Black win, and how long the game lasts. It is a logistic regression: a simple way of turning the rating gap into probabilities. It learns from 80% of the games and is scored only on the other 20%, which it never saw.</p>
  <h3>${ic("target")}Everyday games (Lichess, January 2024)</h3><div class="tiles"><div class="tile"><small>Result right</small><b>${pct(S.acc)}</b></div><div class="tile"><small>Always pick White</small><b>${pct(S.white)}</b></div><div class="tile"><small>Always pick the higher rating</small><b>${pct(S.higher)}</b></div><div class="tile"><small>Length bucket right</small><b>${pct(S.len_acc)}</b><span class="fine">guessing the commonest: ${pct(S.len_base)}</span></div></div>
  <p class="fine">Tested on ${S.n.toLocaleString()} unseen games. Most opponents are within 100 rating points, so results are close to coin flips and the edge is small.</p>
  <table class="tb"><tr><th>Speed</th><th>Games</th><th>Model</th><th>Higher rating</th></tr>${Object.entries(by).map(([k, v]) => `<tr><td>${k}</td><td>${v.n.toLocaleString()}</td><td>${pct(v.acc)}</td><td>${pct(v.higher)}</td></tr>`).join("")}</table>
  <h3>${ic("trophy")}The biggest events</h3><div class="tiles"><div class="tile"><small>Result right</small><b>${pct(es.acc)}</b></div><div class="tile"><small>Always pick White</small><b>${pct(es.white)}</b></div><div class="tile"><small>Higher rating wins</small><b>${pct(es.higher)}</b></div><div class="tile"><small>Games drawn</small><b>${pct(es.draw)}</b></div></div>
  <p class="fine">Separate model for elite games, scored on ${es.n.toLocaleString()} unseen games (it learned from ${es.train.toLocaleString()}). Events: ${es.events.map(esc).join("; ")}. Only the World Championship match, the Candidates, Norway Chess, Tata Steel Masters, the FIDE World Rapid and Blitz Championships and the World Cup are used; qualifiers, team events and side tournaments are left out.</p>
  <table class="tb"><tr><th>Event</th><th>Test games</th><th>Model</th><th>Drawn</th></tr>${Object.entries(es.byEvent).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${v.n}</td><td>${pct(v.acc)}</td><td>${pct(v.draw)}</td></tr>`).join("")}</table>
  <h3>${ic("warn")}Honest limits</h3><ul><li>Everyday games: one month (January 2024), a 250 MB slice of the standard rated games. Lichess players, not tournament chess.</li><li>Elite games: Lichess's official broadcast feeds for 14 chosen months from 2023 to 2026. The World Championship has only the 2024 match (14 games) and the Candidates only 2024 and 2026, so those results are too few to say much; the page shows the counts.</li><li>Blunder or fine?: Stockfish's own evaluations stored in about 70,000 Lichess games. A move is a blunder if the evaluation fell by 3 pawns or more. <b>"Brilliant" moves are not included</b>: they need multi-line engine analysis I do not have.</li><li>Estimate my Elo uses Lichess puzzle ratings, not game ratings, and ten puzzles only.</li><li>Play my AI is a small home-made engine, not Stockfish.</li><li>Player facts come from Wikidata and only cover players with a peak rating of 2600 or more.</li></ul></div>`;
}
/* ---------- events ---------- */
/* page transitions: the browser's own view transitions where it has them, a short fade-in otherwise; never during a match or with Reduce motion */
function pageTo(fn, box) {
  const calm = (typeof REDUCED !== "undefined" && REDUCED) || document.hidden || (typeof live !== "undefined" && live && !live.watch && st && st.game === "ai" && !st.over);
  if (!calm && document.startViewTransition) { try { const vt = document.startViewTransition(() => { fn(); }); [vt.ready, vt.finished, vt.updateCallbackDone].forEach((x) => x && x.catch(() => {})); return; }   /* an overlapping transition is skipped on purpose; don't report it as an error */ catch (e) { /* fall through */ } }
  fn(); if (calm) return; const els = box ? [box] : [...document.querySelectorAll("#home:not([hidden]), #lobby:not([hidden]), #league:not([hidden]), #profilePage:not([hidden]), #setPage:not([hidden]), #aboutPage:not([hidden]), #discPage:not([hidden])")].slice(0, 2); els.forEach((x) => { if (!x) return; x.classList.remove("pgin"); void x.offsetWidth; x.classList.add("pgin"); });
}
function fresh() { if (typeof rvStop === "function") rvStop(); if (typeof olClose === "function") olClose(); const a = $("#app"); a.className = "fresh"; clearTimeout(fresh.t); fresh.t = setTimeout(() => { a.className = ""; }, 500); }
function reviewIntro() {
  rvStop(); clearInterval(st.timer); live = null; st = { game: "reviewIntro" };
  $("#app").className = "fresh"; $("#app").innerHTML = `<div class="crumbs"><button class="btn ghost" data-go="home">← Menu</button></div><div class="card"><h2>${ic("chart")}Review a game</h2><p class="sub">Paste a game in PGN or just the moves (like <span class="fine">1. e4 e5 2. Nf3 Nc6</span>), or take a real game between top players.</p><textarea id="pgnIn" aria-label="Paste a game in PGN" rows="6" placeholder="Paste your PGN here" style="width:100%;background:var(--panel2);border:1px solid var(--line);border-radius:12px;color:var(--ink);padding:12px;font:13px ui-monospace,Menlo,monospace"></textarea><p class="fine" id="pgnMsg"></p><div class="row"><button class="btn" id="pgnGo">Review it</button><button class="btn ghost" id="pgnElite">Use a real top-level game</button></div></div><div class="card" style="margin-top:12px"><h3 style="margin:0 0 6px">${ic("user")}Your own games</h3><p class="fine" style="margin-top:0">Type your username and pick the site. Your last 20 games appear; tap one and Pip reviews it with you.</p><div class="row"><input class="t" id="impUser" aria-label="Lichess or chess.com username" placeholder="Username" value="${esc(impUser().user || "")}" autocomplete="off" style="flex:1;min-width:160px"><button class="chip ${impUser().site !== "cc" ? "on" : ""}" data-impsite="li" type="button">Lichess</button><button class="chip ${impUser().site === "cc" ? "on" : ""}" data-impsite="cc" type="button">Chess.com</button></div><div id="impList" style="margin-top:10px"></div></div>`;
  const iu = impUser(); if (iu.user) impLoad(iu.site || "li", iu.user);   // your games come back where you left them
}
/* =====================================================================================================================
   Four games with four different mechanics:
   Human bar (drag the evaluation bar), Spot the tactic (tap free pieces against a clock), Blindfold memory (rebuild a board
   from memory), Endgame verdict (call the result, then play it out against Stockfish).
   ===================================================================================================================== */
const cpFromW = (w) => { const x = Math.max(0.5, Math.min(99.5, w)); return Math.round(-Math.log(2 / ((x - 50) / 50 + 1) - 1) / 0.00368208); };
const evTxt = (cp) => (cp > 0 ? "+" : cp < 0 ? "-" : "") + Math.abs(cp / 100).toFixed(1);
/* ---------- the finale for chess: a trophy that pops in (gold win, silver draw, bronze otherwise), light rays and confetti on a win,
   numbers that count up, and your coach reacting with a line ---------- */
const CH_TROPHY = (tone) => `<svg viewBox="0 0 64 64" class="fintro ${tone}" aria-hidden="true"><defs><linearGradient id="cfg-${tone}" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="${tone === "gold" ? "#ffe27a" : tone === "silver" ? "#f2f4f8" : "#e7b07a"}"/><stop offset="1" stop-color="${tone === "gold" ? "#d49a12" : tone === "silver" ? "#9aa3b2" : "#a8642c"}"/></linearGradient></defs><path d="M18 8h28v12a14 14 0 0 1-28 0z" fill="url(#cfg-${tone})" stroke="#0006" stroke-width="2"/><path d="M18 12H9a9 9 0 0 0 11 12M46 12h9a9 9 0 0 1-11 12" fill="none" stroke="url(#cfg-${tone})" stroke-width="4" stroke-linecap="round"/><rect x="29" y="33" width="6" height="11" fill="url(#cfg-${tone})"/><rect x="20" y="44" width="24" height="8" rx="2" fill="url(#cfg-${tone})" stroke="#0006" stroke-width="2"/><path d="M27 15l5-3 5 3-2 6h-6z" fill="#fff" opacity=".55"/></svg>`;
const endCoach = (res) => { const bx = typeof botEnd === "function" && botEnd(res); if (bx) return bx; const k = res === "win" ? "great_game" : res === "draw" ? "ok_game" : "rough_game"; return `<div class="endcoach">${pipSVG(res === "win" ? "wow" : res === "draw" ? "calm" : "sad")}<span><b>${esc(coachName())}</b>${esc(pipPick(k, Date.now() % 97))}</span></div>`; };
const endTop = (res) => `<div class="endrays"></div>${CH_TROPHY(res === "win" ? "gold" : res === "draw" ? "silver" : "bronze")}`;
function chCount() { document.querySelectorAll(".chnum").forEach((el, i) => { const to = +el.dataset.to || 0; setTimeout(() => { const t0 = performance.now(); (function f(t) { const k = Math.min(1, (t - t0) / 900), e = 1 - Math.pow(1 - k, 3); if (!el.isConnected) return; el.textContent = Math.round(to * e).toLocaleString(); if (k < 1) requestAnimationFrame(f); else el.classList.add("land"); })(t0); }, 250 + i * 150); }); }
const sumCard = (title, icn, score, outOf, key, rows, again) => { const prev = bestOf(key); bump(key, score); const pct = outOf ? score / outOf : 0, res = pct >= 0.6 ? "win" : pct >= 0.35 ? "draw" : "loss", best = score > prev && score > 0; setTimeout(() => { chCount(); if (res === "win") { try { Snd.end(true); } catch (e) { /* quiet */ } } }, 30); return `<div class="card">${backRow(title, icn, "")}<div class="chfin ${res}">${endTop(res)}<div class="finkick">Final score</div><div class="chfinv">${res === "win" ? "Brilliant run." : res === "draw" ? "Solid." : "Keep at it."}${best ? ' <span class="newbest">New best!</span>' : ""}</div><div class="tiles chtiles"><div class="tile"><small>Score</small><b class="chnum" data-to="${score}">0</b><span class="fine">of ${outOf}</span></div><div class="tile"><small>Best</small><b class="chnum" data-to="${Math.max(prev, score)}">0</b></div></div>${endCoach(res)}</div>${rows}<div class="row" style="margin-top:12px;justify-content:center"><button class="btn" data-go="${again}">Play again</button><button class="btn ghost" data-hub="bk">All games</button></div></div>`; };
const needNet = (title) => `<div class="card">${backRow(title, "warn", "")}<p class="sub"><b>Stockfish could not load.</b> This game needs an internet connection to download the engine (about 1.5 MB).</p><div class="row"><button class="btn" data-go="${st.game}">Try again</button><button class="btn ghost" data-hub="bk">Back</button></div></div>`;

/* ---------- Human bar ---------- */
function hbCand() { const g = rnd(EM.filter((x) => x.moves.length >= 44)), ply = 14 + Math.floor(Math.random() * Math.min(44, g.moves.length - 16)), c = fenOf(g.moves.slice(0, ply)); return c.game_over() ? hbCand() : { fen: c.fen(), g, ply }; }
async function hbPick() {
  const band = dpick([240, 900], [110, 320], [40, 160], [0, 80]);
  const res = (await Promise.all(Array.from({ length: 4 }, hbCand).map((c) => Sf.analyse(c.fen, { multipv: 1, depth: 11, ms: 1800 }).then((l) => (l.length ? { c, ev: lineW(l[0], new Chess(c.fen).turn()), l } : null)).catch(() => null)))).filter(Boolean);
  if (!res.length) throw new Error("engine");
  const dist = (r) => { const a = Math.min(1000, Math.abs(r.ev.cp)); return a < band[0] ? band[0] - a : a > band[1] ? a - band[1] : 0; };
  return res.sort((x, y) => dist(x) - dist(y))[0];
}
function hbStart() { st = { game: "hbar", round: 0, score: 0, rounds: 5, log: [] }; hbNext(); }
async function hbNext() {
  const me = st; me.round++; me.phase = "load"; me.cur = null; hbPaint();
  try { me.cur = await (me.pre || hbPick()); } catch (e) { if (st === me) $("#app").innerHTML = needNet("Human bar"); return; }
  if (st !== me) return; me.pre = me.round < me.rounds ? hbPick().catch(() => null) : null; me.gw = 50; me.phase = "ask"; hbPaint();
}
function hbPaint() {
  const s = st, cur = s.cur, c = new Chess(cur ? cur.c.fen : undefined), head = backRow("Human bar", "chart", `Round ${s.round} of ${s.rounds} · ${s.score} points`);
  const turn = cur ? sideName(c) : "";
  let msg, btn;
  if (s.phase === "load") { msg = `<p class="sub"><span class="spin"></span> Stockfish is choosing a position…</p>`; btn = ""; }
  else if (s.phase === "ask") { msg = `<p class="sub">${turn} to move. Drag the bar to where you think Stockfish puts this position. Top is Black winning, bottom is White winning.</p>`; btn = `<div class="row"><b class="num" id="hbVal">${evTxt(cpFromW(s.gw))}</b><button class="btn" id="hbLock" type="button">Lock it in</button></div>`; }
  else {
    const t = cur.ev, d = Math.abs(s.gw - t.w), pts = s.pts;
    msg = `<p class="sub"><b>${d < 6 ? "Spot on." : d < 15 ? "Close." : d < 30 ? "A bit off." : "Way off."}</b> Stockfish says <b>${fmtEv(t)}</b> (White's winning chances ${Math.round(t.w)}%). You said <b>${evTxt(cpFromW(s.gw))}</b>. <span class="fine">Best line: ${esc(pvLine(cur.c.fen, cur.l[0].pv, 5))}</span></p>`;
    btn = `<div class="row"><b>+${pts}</b><button class="btn" id="hbNext" type="button">${s.daily ? "Back to daily" : s.round >= s.rounds ? "See results" : "Next position"}</button></div>`;
  }
  $("#app").innerHTML = `<div class="card rvcard" style="max-width:640px">${head}${msg}<div class="rvbd"><div class="evv hb" id="hbBar"><i id="hbFill" style="height:${s.phase === "reveal" ? s.gw : s.gw || 50}%"></i>${s.phase === "reveal" ? `<u class="evm" style="bottom:${cur.ev.w}%"></u>` : ""}</div><div class="lvwrap" id="rvWrap">${s.phase === "load" ? `<div class="board" style="opacity:.45"></div>` : boardHTML(c, {})}</div></div>${btn}</div>`;
}
document.addEventListener("pointerdown", (e) => {
  const bar = e.target.closest && e.target.closest("#hbBar"); if (!bar || st.game !== "hbar" || st.phase !== "ask") return;
  const set = (ev) => { const r = bar.getBoundingClientRect(), w = Math.max(0, Math.min(100, 100 - 100 * (ev.clientY - r.top) / r.height)); st.gw = w; $("#hbFill").style.height = w + "%"; $("#hbVal").textContent = evTxt(cpFromW(w)); };
  set(e); const mv = (ev) => set(ev), up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); }; addEventListener("pointermove", mv); addEventListener("pointerup", up);
});
document.addEventListener("click", (e) => {
  const t = e.target.closest && e.target.closest("button"); if (!t || st.game !== "hbar") return;
  if (t.id === "hbLock") { const d = Math.abs(st.gw - st.cur.ev.w); st.pts = Math.max(0, Math.round(100 - d * 3)); st.score += st.pts; st.phase = "reveal"; st.log.push([evTxt(cpFromW(st.gw)), fmtEv(st.cur.ev), st.pts]); Snd.ok && Snd.ok(); hbPaint(); }
  else if (t.id === "hbNext") { if (st.daily) { dailyMark("h", st.score); return dailyPage(); } if (st.round >= st.rounds) $("#app").innerHTML = sumCard("Human bar", "chart", st.score, 500, "hbar", `<table class="tb"><tr><th>Round</th><th>You</th><th>Stockfish</th><th>Points</th></tr>${st.log.map((r, i) => `<tr><td>${i + 1}</td><td>${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td></tr>`).join("")}</table><p class="fine" style="margin-top:8px">Stockfish 10, searched to about 11 moves deep, so close calls can differ from a stronger engine.</p>`, "hbar"); else hbNext(); }
});

/* ---------- Spot the tactic ---------- */
function freeSquares(c, minNet) {
  const out = new Set();
  c.moves({ verbose: true }).forEach((m) => {
    if (!m.captured || m.captured === "k" || m.promotion || /e/.test(m.flags) || out.has(m.to)) return;
    const val = VAL[m.captured]; c.move(m); const recap = c.moves({ verbose: true }).some((x) => x.to === m.to && x.captured); c.undo();
    if (val - (recap ? VAL[m.piece] : 0) >= minNet) out.add(m.to);
  });
  return [...out];
}
function tactPos(minNet) {
  const pool = shuffle(PZ.filter((p) => pzBand(p)).concat(PZ.slice(0, 200)));
  for (let k = 0; k < pool.length && k < 700; k++) { const p = pool[k], c = new Chess(p.fen), f = p.moves[0]; c.move(uciMv(f)); const free = freeSquares(c, minNet); if (free.length) return { c, free, last: [f.slice(0, 2), f.slice(2, 4)] }; }
  return null;
}
function tactStart() { st = { game: "tact", round: 0, score: 0, rounds: 6, log: [], minNet: dpick(300, 200, 100, 100), secs: dpick(30, 22, 16, 12) }; tactNext(); }
function tactNext() {
  const s = st; s.round++; s.pos = s.daily ? seeded(todayK() + "t", () => tactPos(s.minNet)) : tactPos(s.minNet); if (!s.pos) { $("#app").innerHTML = `<div class="card">${backRow("Spot the tactic", "target", "")}<p class="sub">I could not find a position. Try again.</p><button class="btn" data-go="tact">Retry</button></div>`; return; }
  s.marks = new Set(); s.phase = "ask"; s.left = s.secs * 1000; s.t0 = Date.now(); clearInterval(s.timer); s.timer = setInterval(tactTick, 100); tactPaint();
}
function tactTick() { const s = st; if (s.game !== "tact" || s.phase !== "ask") return clearInterval(s.timer); s.left = Math.max(0, s.secs * 1000 - (Date.now() - s.t0)); const b = $("#tbar"), l = $("#tleft"); if (b) b.style.width = (100 * s.left / (s.secs * 1000)) + "%"; if (l) l.textContent = Math.ceil(s.left / 1000) + "s"; if (s.left <= 0) tactReveal(); }
function tactPaint() {
  const s = st, c = s.pos.c, side = sideName(c), foe = side === "White" ? "Black" : "White";
  $("#app").innerHTML = `<div class="card rvcard" style="max-width:640px">${backRow("Spot the tactic", "target", `Position ${s.round} of ${s.rounds} · ${s.score} points`)}<p class="sub">${side} to move. Tap every ${foe} piece you could win for free: nothing can take it back, or it is worth more than the piece that takes it. Then press Done.</p><div class="meter"><i id="tbar" style="width:100%"></i></div><div class="lvwrap" id="rvWrap">${boardHTML(c, { flip: c.turn() === "b", last: s.pos.last })}</div><div class="row" style="justify-content:space-between;margin-top:8px"><span class="fine">Free pieces: ${s.pos.free.length > 1 ? "more than one" : "at least one"} · <b id="tleft">${s.secs}s</b></span><button class="btn" id="tactDone" type="button">Done</button></div></div>`;
}
function tactReveal() {
  const s = st; if (s.phase !== "ask") return; s.phase = "reveal"; clearInterval(s.timer);
  const free = new Set(s.pos.free), hit = [...s.marks].filter((x) => free.has(x)), bad = [...s.marks].filter((x) => !free.has(x)), miss = s.pos.free.filter((x) => !s.marks.has(x));
  const bonus = !bad.length && !miss.length ? Math.round(40 * s.left / (s.secs * 1000)) : 0, pts = Math.max(0, hit.length * 100 - bad.length * 60 + bonus); s.score += pts; s.log.push([hit.length, free.size, bad.length, pts]);
  document.querySelectorAll("#rvWrap i[data-sq]").forEach((el) => { const q = el.dataset.sq; el.classList.remove("mk"); if (hit.includes(q)) el.classList.add("hit"); else if (bad.includes(q)) el.classList.add("fp"); else if (miss.includes(q)) el.classList.add("ms"); });
  const row = document.querySelector("#app .row:last-child"); row.innerHTML = `<span><b>+${pts}</b> · ${hit.length} of ${free.size} found${bad.length ? `, ${bad.length} wrong` : ""}${bonus ? `, +${bonus} speed` : ""}</span><button class="btn" id="tactNext" type="button">${s.daily ? "Back to daily" : s.round >= s.rounds ? "See results" : "Next position"}</button>`;
  Snd.ok && (!bad.length && !miss.length ? Snd.ok() : 0);
}
document.addEventListener("click", (e) => {
  if (st.game !== "tact") return; const sq = e.target.closest && e.target.closest("#rvWrap i[data-sq]");
  if (sq && st.phase === "ask") { const q = sq.dataset.sq; if (st.marks.has(q)) { st.marks.delete(q); sq.classList.remove("mk"); } else { st.marks.add(q); sq.classList.add("mk"); } return; }
  const t = e.target.closest && e.target.closest("button"); if (!t) return;
  if (t.id === "tactDone") tactReveal(); else if (t.id === "tactNext") { if (st.daily) { dailyMark("t", st.score); return dailyPage(); } if (st.round >= st.rounds) $("#app").innerHTML = sumCard("Spot the tactic", "target", st.score, 6 * 340, "tact", `<table class="tb"><tr><th>Position</th><th>Found</th><th>Wrong taps</th><th>Points</th></tr>${st.log.map((r, i) => `<tr><td>${i + 1}</td><td>${r[0]} / ${r[1]}</td><td>${r[2]}</td><td>${r[3]}</td></tr>`).join("")}</table>`, "tact"); else tactNext(); }
});

/* ---------- Blindfold memory ---------- */
const BL_PCS = ["wk", "wq", "wr", "wb", "wn", "wp", "bk", "bq", "br", "bb", "bn", "bp"];
function blindPos() {
  const n = dpick(6 + Math.floor(Math.random() * 3), 10 + Math.floor(Math.random() * 4), 15 + Math.floor(Math.random() * 5), 22 + Math.floor(Math.random() * 4)), g = rnd(EM.filter((x) => x.moves.length >= 40)), c = fenOf(g.moves.slice(0, dpick(36, 30, 26, 18)));
  const list = []; c.board().forEach((r, ri) => r.forEach((p, fi) => { if (p) list.push({ sq: "abcdefgh"[fi] + (8 - ri), p }); }));
  const keep = shuffle(list.filter((x) => x.p.type !== "k")).slice(0, Math.max(0, n - 2)).concat(list.filter((x) => x.p.type === "k")), b = new Chess(); b.clear(); keep.forEach((x) => b.put(x.p, x.sq));
  return { c: b, n: keep.length };
}
function blindStart() { st = { game: "blind", round: 0, score: 0, rounds: 5, log: [] }; blindNext(); }
function blindNext() {
  const s = st; s.round++; s.pos = blindPos(); s.cb = new Chess(); s.cb.clear(); s.tool = "wp"; s.phase = "show"; s.secs = dpick(14, 10, 8, 7); s.t0 = Date.now(); clearInterval(s.timer); s.timer = setInterval(() => { const left = s.secs * 1000 - (Date.now() - s.t0), b = $("#tbar"); if (b) b.style.width = Math.max(0, 100 * left / (s.secs * 1000)) + "%"; if (left <= 0) { clearInterval(s.timer); blindBuild(); } }, 100); blindPaint();
}
function blindBuild() { st.phase = "build"; blindPaint(); }
function blindPaint() {
  const s = st, head = backRow("Blindfold memory", "eye", `Board ${s.round} of ${s.rounds} · ${s.score} points`);
  if (s.phase === "show") { $("#app").innerHTML = `<div class="card rvcard" style="max-width:640px">${head}<p class="sub">Memorise the ${s.pos.n} pieces. The board disappears when the bar runs out.</p><div class="meter"><i id="tbar" style="width:100%"></i></div><div class="lvwrap" id="rvWrap">${boardHTML(s.pos.c, {})}</div><div class="row"><button class="btn ghost" id="blSkip" type="button">I have it</button></div></div>`; return; }
  const pal = [...BL_PCS.map((k) => `<button type="button" class="pal ${s.tool === k ? "on" : ""}" data-pal="${k}" title="${k}"><b class="pcz pc-${k}"></b></button>`), `<button type="button" class="pal ${s.tool === "x" ? "on" : ""}" data-pal="x" title="Erase">✕</button>`].join("");
  if (s.phase === "build") { $("#app").innerHTML = `<div class="card rvcard" style="max-width:640px">${head}<p class="sub">Rebuild the position. Pick a piece, then tap squares. There were <b>${s.pos.n}</b> pieces.</p><div class="lvwrap" id="rvWrap">${boardHTML(s.cb, {})}</div><div class="pals">${pal}</div><div class="row"><span class="fine">${s.cb.board().flat().filter(Boolean).length} placed</span><button class="btn" id="blDone" type="button">Check it</button></div></div>`; return; }
  const want = {}, got = {}; s.pos.c.board().forEach((r, ri) => r.forEach((p, fi) => { if (p) want["abcdefgh"[fi] + (8 - ri)] = p.color + p.type; })); s.cb.board().forEach((r, ri) => r.forEach((p, fi) => { if (p) got["abcdefgh"[fi] + (8 - ri)] = p.color + p.type; }));
  $("#app").innerHTML = `<div class="card rvcard" style="max-width:640px">${head}<p class="sub"><b>${s.ok} of ${s.pos.n} right</b>${s.extra ? `, ${s.extra} in the wrong place` : ""}. Green is correct, red is wrong, amber is what you missed. Points: <b>+${s.pts}</b></p><div class="lvwrap" id="rvWrap">${boardHTML(s.cb, {})}</div><div class="row"><span></span><button class="btn" id="blNext" type="button">${s.round >= s.rounds ? "See results" : "Next board"}</button></div></div>`;
  document.querySelectorAll("#rvWrap i[data-sq]").forEach((el) => { const q = el.dataset.sq; if (got[q] && got[q] === want[q]) el.classList.add("hit"); else if (got[q]) el.classList.add("fp"); else if (want[q]) { el.classList.add("ms"); el.insertAdjacentHTML("afterbegin", `<b class="pcz pc-${want[q]}" style="opacity:.55"></b>`); } });
}
document.addEventListener("click", (e) => {
  if (st.game !== "blind") return; const t = e.target.closest && e.target.closest("button"), sq = e.target.closest && e.target.closest("#rvWrap i[data-sq]");
  if (sq && st.phase === "build") { const q = sq.dataset.sq, cur = st.cb.get(q), want = st.tool; if (want === "x" || (cur && cur.color + cur.type === want)) st.cb.remove(q); else st.cb.put({ color: want[0], type: want[1] }, q); const keep = $("#rvWrap"); keep.innerHTML = boardHTML(st.cb, {}); const f = $("#app .fine"); if (f) f.textContent = st.cb.board().flat().filter(Boolean).length + " placed"; return; }
  if (!t) return;
  if (t.dataset.pal) { st.tool = t.dataset.pal; document.querySelectorAll(".pal").forEach((x) => x.classList.toggle("on", x.dataset.pal === st.tool)); return; }
  if (t.id === "blSkip") { clearInterval(st.timer); blindBuild(); }
  else if (t.id === "blDone") { const want = {}, got = {}; st.pos.c.board().forEach((r, ri) => r.forEach((p, fi) => { if (p) want["abcdefgh"[fi] + (8 - ri)] = p.color + p.type; })); st.cb.board().forEach((r, ri) => r.forEach((p, fi) => { if (p) got["abcdefgh"[fi] + (8 - ri)] = p.color + p.type; })); st.ok = Object.keys(got).filter((q) => got[q] === want[q]).length; st.extra = Object.keys(got).length - st.ok; st.pts = Math.round(100 * Math.max(0, st.ok - 0.5 * st.extra) / st.pos.n); st.score += st.pts; st.log.push([st.ok, st.pos.n, st.extra, st.pts]); st.phase = "reveal"; blindPaint(); }
  else if (t.id === "blNext") { if (st.round >= st.rounds) $("#app").innerHTML = sumCard("Blindfold memory", "eye", st.score, 500, "blind", `<table class="tb"><tr><th>Board</th><th>Right</th><th>Misplaced</th><th>Points</th></tr>${st.log.map((r, i) => `<tr><td>${i + 1}</td><td>${r[0]} / ${r[1]}</td><td>${r[2]}</td><td>${r[3]}</td></tr>`).join("")}</table>`, "blind"); else blindNext(); }
});

/* ---------- Endgame verdict: call the result, then play it out against Stockfish ---------- */
function egCand() { const g = rnd(EM.filter((x) => x.moves.length >= 70)), c = fenOf(g.moves.slice(0, g.moves.length - Math.floor(Math.random() * 14))); return { fen: c.fen(), n: c.board().flat().filter(Boolean).length, over: c.game_over() }; }
async function egPick() {
  const want = rnd(["w", "d", "b"]), cands = []; for (let k = 0; k < 60 && cands.length < 4; k++) { const x = egCand(); if (!x.over && x.n <= dpick(7, 9, 11, 13) && x.n >= 3) cands.push(x); }
  if (!cands.length) throw new Error("none");
  const res = (await Promise.all(cands.map((c) => Sf.analyse(c.fen, { depth: 14, ms: 2500 }).then((l) => (l.length ? { c, ev: lineW(l[0], new Chess(c.fen).turn()), l } : null)).catch(() => null)))).filter(Boolean);
  if (!res.length) throw new Error("engine");
  const vd = (r) => (r.ev.cp >= 150 ? "w" : r.ev.cp <= -150 ? "b" : Math.abs(r.ev.cp) <= 50 ? "d" : null), ok = res.filter((r) => vd(r)); const pick = ok.find((r) => vd(r) === want) || ok[0]; if (!pick) return egPick(); pick.v = vd(pick); return pick;
}
function egStart() { st = { game: "endg", round: 0, score: 0, rounds: 5, log: [] }; egNext(); }
async function egNext() {
  const me = st; me.round++; me.phase = "load"; me.cur = null; live = null; egPaint();
  try { me.cur = await (me.pre || egPick()); } catch (e) { if (st === me) $("#app").innerHTML = needNet("Endgame verdict"); return; }
  if (st !== me) return; me.pre = me.round < me.rounds ? egPick().catch(() => null) : null; me.phase = "ask"; egPaint();
}
const EGV = { w: "White wins", d: "Draw", b: "Black wins" };
function egPaint() {
  const s = st, cur = s.cur, c = new Chess(cur ? cur.c.fen : undefined), head = backRow("Endgame verdict", "crown", `Endgame ${s.round} of ${s.rounds} · ${s.score} points`);
  if (s.phase === "load") { $("#app").innerHTML = `<div class="card rvcard" style="max-width:640px">${head}<p class="sub"><span class="spin"></span> Stockfish is finding an endgame…</p></div>`; return; }
  if (s.phase === "play") { liveRender(head + `<p class="sub">You are ${sideName(c)}. Stockfish plays the other side. Click a piece, then a square.</p>`, `<div class="row"><span class="fine">${esc(s.msg || "Stockfish thinks quickly, so be careful.")}</span><button class="btn ghost" id="egStop" type="button">Stop</button></div>`, null, { moves: false }); return; }
  const info = s.phase === "ask" ? `<p class="sub">${sideName(c)} to move. With best play, how does this end?</p><div class="row">${["w", "d", "b"].map((k) => `<button class="btn ghost" data-egv="${k}" type="button">${EGV[k]}</button>`).join("")}</div>` : `<p class="sub"><b>${s.pick === cur.v ? "Right." : "Not quite."}</b> Stockfish says <b>${EGV[cur.v]}</b> (${fmtEv(cur.ev)}). You said ${EGV[s.pick]}. <span class="fine">Best line: ${esc(pvLine(cur.c.fen, cur.l[0].pv, 6))}</span></p><div class="row"><button class="btn" id="egPlay" type="button">Play it out</button><button class="btn ghost" id="egNext" type="button">${s.round >= s.rounds ? "See results" : "Next endgame"}</button></div>${s.result ? `<p class="fine">${esc(s.result)}</p>` : ""}`;
  $("#app").innerHTML = `<div class="card rvcard" style="max-width:640px">${head}<div class="lvwrap" id="rvWrap">${boardHTML(c, { flip: c.turn() === "b" })}</div>${info}</div>`;
}
function egEndPlay(msg) { live = null; st.result = msg; st.phase = "reveal"; egPaint(); }
function egMachine() {
  const L = live; if (!L) return; const c = L.c; if (c.game_over()) return egEndPlay(c.in_checkmate() ? (c.turn() === L.color ? "Stockfish checkmated you." : "You checkmated Stockfish!") : "The game ended in a draw."); if (c.history().length >= 80) return egEndPlay("Stopped after 40 moves each.");
  L.lock = true; st.msg = "Stockfish is thinking…"; egPaint();
  Sf.analyse(c.fen(), { depth: 9, ms: 400 }).then((l) => { if (live !== L) return; const m = l.length ? c.move(uciMv(l[0].pv[0])) : null; L.lock = false; if (m) { L.last = [m.from, m.to]; Snd.move(m, c); } st.msg = ""; if (c.game_over() || c.history().length >= 80) return egMachine(); egPaint(); }).catch(() => egEndPlay("Stockfish stopped responding."));
}
document.addEventListener("click", (e) => {
  if (st.game !== "endg") return; const t = e.target.closest && e.target.closest("button"); if (!t) return;
  if (t.dataset.egv) { st.pick = t.dataset.egv; const ok = st.pick === st.cur.v; st.pts = ok ? 100 : 0; st.score += st.pts; st.log.push([EGV[st.pick], EGV[st.cur.v], fmtEv(st.cur.ev), st.pts]); st.phase = "reveal"; egPaint(); }
  else if (t.id === "egPlay") { const c = new Chess(st.cur.c.fen); st.phase = "play"; st.msg = ""; live = { c, color: c.turn(), sel: null, targets: [], caps: [], last: null, lock: false, refresh: () => egPaint(), onMove: () => { egMachine(); } }; egPaint(); }
  else if (t.id === "egStop") egEndPlay("You stopped the game.");
  else if (t.id === "egNext") { live = null; if (st.round >= st.rounds) $("#app").innerHTML = sumCard("Endgame verdict", "crown", st.score, 500, "endg", `<table class="tb"><tr><th>#</th><th>You said</th><th>Stockfish</th><th>Eval</th><th>Points</th></tr>${st.log.map((r, i) => `<tr><td>${i + 1}</td><td>${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td><td>${r[3]}</td></tr>`).join("")}</table>`, "endg"); else { st.result = ""; egNext(); } }
});

/* =====================================================================================================================
   Chess accounts and leaderboards (a separate `chess` schema in the same Supabase project; logins are shared with the other sports),
   and the Daily challenges page (three things, the same for everyone today, with a streak).
   ===================================================================================================================== */
const mb32 = (a) => () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const hashS = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
const seeded = (key, fn) => { const o = Math.random; Math.random = mb32(hashS(key)); try { return fn(); } finally { Math.random = o; } };
const todayK = () => new Date().toISOString().slice(0, 10);
const weekK = (d = new Date()) => { const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())), day = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - day); const y = new Date(Date.UTC(t.getUTCFullYear(), 0, 1)); return t.getUTCFullYear() * 100 + Math.ceil(((t - y) / 864e5 + 1) / 7); };
const Cloud = {
  cfg: DATA.board || null, session: null, nick: store.get("nick", ""), live: null,
  get on() { return !!(this.cfg && this.cfg.url && this.cfg.key); },
  get signedIn() { return !!(this.session && this.session.user); },
  hdr(t) { return { apikey: this.cfg.key, Authorization: "Bearer " + (t || this.cfg.key), "Content-Type": "application/json", "Accept-Profile": "chess", "Content-Profile": "chess" }; },
  authHdr(t) { return { apikey: this.cfg.key, Authorization: "Bearer " + (t || this.cfg.key), "Content-Type": "application/json" }; },
  load() { try { const s = JSON.parse(localStorage.getItem("arena-session") || "null"); if (s && s.refresh_token) this.session = s; } catch (e) { /* storage unavailable */ } },
  persist() { try { if (this.session) localStorage.setItem("arena-session", JSON.stringify(this.session)); else localStorage.removeItem("arena-session"); } catch (e) { /* storage unavailable */ } },
  take(j) { if (!j || !j.access_token) return false; this.session = { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: j.expires_at || Math.floor(Date.now() / 1000) + (j.expires_in || 3600), user: { id: j.user.id, email: j.user.email } }; this.persist(); return true; },
  async auth(path, body) { const r = await fetch(`${this.cfg.url}/auth/v1/${path}`, { method: "POST", headers: this.authHdr(), body: JSON.stringify(body) }); let j = {}; try { j = await r.json(); } catch (e) { /* empty body */ } return { ok: r.ok, j }; },
  err(j) { return (j && (j.error_description || j.msg || j.message)) || "Something went wrong. Please try again."; },
  async token() { if (!this.session) return null; if (this.session.expires_at - 60 > Date.now() / 1000) return this.session.access_token; const { ok, j } = await this.auth("token?grant_type=refresh_token", { refresh_token: this.session.refresh_token }); if (ok && this.take(j)) return this.session.access_token; this.session = null; this.persist(); acctPaint(); return null; },
  async signUp(email, pw) { const { ok, j } = await this.auth("signup", { email, password: pw }); if (!ok) return { error: this.err(j) }; if (this.take(j)) { await this.after(); return { ok: true }; } return { ok: true, confirm: true }; },
  async signIn(email, pw) { const { ok, j } = await this.auth("token?grant_type=password", { email, password: pw }); if (!ok || !this.take(j)) return { error: this.err(j) }; await this.after(); return { ok: true }; },
  async signOut() { try { if (this.session) await fetch(`${this.cfg.url}/auth/v1/logout`, { method: "POST", headers: this.authHdr(this.session.access_token) }); } catch (e) { /* offline */ } this.session = null; this.persist(); this.nick = ""; store.set("nick", ""); acctPaint(); },
  async rpc(fn, args, tok) { try { const r = await fetch(`${this.cfg.url}/rest/v1/rpc/${fn}`, { method: "POST", headers: this.hdr(tok), body: JSON.stringify(args || {}) }); this.netDown = false; if (!r.ok) { this.live = false; return null; } this.live = true; const t = await r.text(); return t ? JSON.parse(t) : null; } catch (e) { this.live = false; this.netDown = true; return null; } },
  async setNick(n) { const t = await this.token(); if (!t) return { error: "Please sign in first." }; const all = await NameSync.setAll(this.cfg, t, n), j = all.chess; if (j === "ok") { this.nick = n; store.set("nick", n); acctPaint(); return { ok: true }; } if (j == null) return { error: "Leaderboards are not switched on yet. Your nickname will work once they are." }; return { error: j === "taken" ? "That nickname is taken. Try another." : "Use 3 to 16 letters, numbers, spaces, dots, dashes or underscores." }; },   /* saved in all three sports at once */
  async syncName() {   /* adopt the master (football) name; with no name anywhere, ask for one */
    const t = await this.token(); if (!t) return; const master = await NameSync.master(this.cfg, t);
    if (master) { if (this.nick !== master) { this.nick = master; store.set("nick", master); acctPaint(); } const mine = await NameSync.own(this.cfg, t, "chess"); if (mine !== master) await this.setNick(master); return; }
    const mine = await NameSync.own(this.cfg, t, "chess"); if (mine) { this.nick = mine; store.set("nick", mine); acctPaint(); await NameSync.setAll(this.cfg, t, mine); return; }
    NameSync.ask(NameSync.suggest(this.session.user.email), (v) => this.setNick(v));
  },
  async after() { await this.pull(); acctPaint(); await this.syncName(); await this.push(); },
  bests() { const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith("bkc_best_")) { try { o[k.slice(4)] = JSON.parse(localStorage.getItem(k)); } catch (e) { /* skip */ } } } return o; },
  async pull() { const t = await this.token(); if (!t) return; try { const r = await fetch(`${this.cfg.url}/rest/v1/progress?select=data`, { headers: this.hdr(t) }); if (!r.ok) return; const rows = await r.json(); const d = rows[0] && rows[0].data; if (d && d.look && !localStorage.getItem("bkc_look")) { try { localStorage.setItem("bkc_look", d.look); document.documentElement.setAttribute("data-theme", lookResolve(d.look)); thPaint(); } catch (e) { /* ignore */ } } if (d) Object.entries(d).forEach(([k, v]) => { if (k.startsWith("best_") && typeof v === "number" && v > store.get(k, 0)) store.set(k, v); }); } catch (e) { /* offline */ } },
  async push() { const t = await this.token(); if (!t) return; try { await fetch(`${this.cfg.url}/rest/v1/progress`, { method: "POST", headers: { ...this.hdr(t), Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify({ user_id: this.session.user.id, data: { ...this.bests(), look: lookNow() }, updated_at: new Date().toISOString() }) }); } catch (e) { /* offline */ } },
  async submit(game, score) {
    if (!this.on || !this.signedIn || !/^[a-z0-9_]{2,24}$/.test(game)) return; const t = await this.token(); if (!t) return;
    try { await fetch(`${this.cfg.url}/rest/v1/results`, { method: "POST", headers: { ...this.hdr(t), Prefer: "return=minimal" }, body: JSON.stringify({ game, score, week: weekK(), day: todayK() }) }); clearTimeout(this.pt); this.pt = setTimeout(() => this.push(), 3000); } catch (e) { /* offline: the best stays on this device */ }
  },
  async top(game, period) { return this.on ? this.rpc("leaderboard", { p_game: game, p_period: period, p_week: weekK(), p_day: todayK() }) : null; },
};
Cloud.load();
function acctPaint() { const b = document.getElementById("acctLab"); if (b) b.textContent = Cloud.signedIn ? (Cloud.nick || "Account") : "Sign in"; }
function acctModal(mode) {
  const up = mode === "up", m = document.getElementById("cmodal") || Object.assign(document.body.appendChild(document.createElement("div")), { id: "cmodal", className: "cmodal" });
  if (!Cloud.on) { m.innerHTML = `<div class="sheet"><h2>${ic("user")}Accounts</h2><p class="sub">Accounts are not switched on for this copy of the site, so your results stay on this device.</p><div class="row"><button class="btn" data-cm="close" type="button">OK</button></div></div>`; m.hidden = false; return; }
  if (Cloud.signedIn) { m.innerHTML = `<div class="sheet"><h2>${ic("user")}${esc(Cloud.nick || "Your account")}</h2><p class="fine">Signed in as ${esc(Cloud.session.user.email)}. Your best scores sync to your chess profile and appear on the leaderboards.</p><label class="fine">Nickname</label><div class="row"><input id="cNick" value="${esc(Cloud.nick)}" maxlength="16" placeholder="3 to 16 characters"><button class="btn" data-cm="nick" type="button">Save</button></div><p class="fine" id="cMsg"></p><div class="row"><button class="btn ghost" data-cm="out" type="button">Sign out</button><button class="btn ghost" data-cm="close" type="button">Close</button></div></div>`; m.hidden = false; return; }
  m.innerHTML = `<div class="sheet"><h2>${ic("user")}${up ? "Create an account" : "Sign in"}</h2><p class="fine">Your football, basketball and chess profiles are separate, but one login works for all of them. Guests can keep playing without one.</p><div class="authf"><input id="cEmail" type="email" autocomplete="email" placeholder="Email"><input id="cPass" type="password" autocomplete="${up ? "new-password" : "current-password"}" placeholder="Password (6 or more characters)"></div><p class="fine" id="cMsg"></p><div class="row"><button class="btn" data-cm="${up ? "up" : "in"}" type="button">${up ? "Create account" : "Sign in"}</button><button class="btn ghost" data-cm="${up ? "swin" : "swup"}" type="button">${up ? "I have an account" : "Create an account"}</button><button class="btn ghost" data-cm="close" type="button">Cancel</button></div></div>`; m.hidden = false;
}
document.addEventListener("click", async (e) => {
  const t = e.target.closest && e.target.closest("[data-cm],#acctBtn"); if (!t) return; if (t.id === "acctBtn") return acctModal(Cloud.signedIn ? "in" : "in");
  const k = t.dataset.cm, m = document.getElementById("cmodal"), msg = document.getElementById("cMsg");
  if (k === "close") { m.hidden = true; return; } if (k === "swup") return acctModal("up"); if (k === "swin") return acctModal("in");
  if (k === "out") { await Cloud.signOut(); m.hidden = true; return; }
  if (k === "nick") { const v = (document.getElementById("cNick").value || "").trim(); msg.textContent = "Saving…"; const r = await Cloud.setNick(v); if (r.ok) { Cloud.push && Cloud.push(); acctModal("in"); const m2 = document.getElementById("cMsg"); if (m2) m2.textContent = `Saved. You are ${v} now.`; } else msg.textContent = r.error; return; }
  if (k === "in" || k === "up") {
    const email = (document.getElementById("cEmail").value || "").trim(), pw = document.getElementById("cPass").value || "";
    if (!/^\S+@\S+\.\S+$/.test(email)) { msg.textContent = "Please enter a valid email address."; return; } if (pw.length < 6) { msg.textContent = "The password needs at least 6 characters."; return; }
    t.disabled = true; msg.textContent = "One moment…"; const r = k === "up" ? await Cloud.signUp(email, pw) : await Cloud.signIn(email, pw); t.disabled = false;
    if (r.error) { msg.textContent = r.error; return; } if (r.confirm) { msg.textContent = "Check your email to confirm the account, then sign in."; return; } m.hidden = true; if (st.game === "board") boardPage();
  }
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") { const m = document.getElementById("cmodal"); if (m) m.hidden = true; } });

/* ---------- Leaderboards ---------- */
const BOARDS = [["hbar", "Human bar", "points (of 500)"], ["tact", "Spot the tactic", "points"], ["blind", "Blindfold memory", "points (of 500)"], ["endg", "Endgame verdict", "points (of 500)"], ["next", "Next move", "best streak"], ["recog", "Who played it", "best streak"], ["blunder", "Blunder or fine?", "best streak"], ["open", "Name the opening", "best streak"], ["mate", "Mate puzzles", "best streak"], ["elo", "Estimate my Elo", "best estimate"], ["call", "Call it", "points ahead"], ["elite", "Real games", "points"], ["who", "Who is this player?", "points"]];
function boardPage(game, period) {
  clearInterval(st.timer); live = null; rvStop(); game = game || (st.game === "board" && st.bg) || "hbar"; period = period || (st.game === "board" && st.bp) || "all"; st = { game: "board", bg: game, bp: period };
  const nm = (BOARDS.find((x) => x[0] === game) || [])[1] || game;
  $("#app").innerHTML = `<div class="crumbs"><button class="btn ghost" data-go="home">← Menu</button></div><h2 style="font-size:32px">${ic("trophy")}Leaderboards</h2><div class="chips"><button class="chip" data-go="rank" type="button">${ic("chart")}World (FIDE top 100)</button><button class="chip on" type="button">${ic("user")}Players on this site</button></div><p class="sub">Best scores from signed-in players. Each game has its own board.</p>
    <div class="chips">${BOARDS.map(([id, n]) => `<button class="chip ${id === game ? "on" : ""}" data-bg="${id}" type="button">${n}</button>`).join("")}</div><div class="chips">${[["all", "All time"], ["week", "This week"], ["day", "Today"]].map(([id, n]) => `<button class="chip ${id === period ? "on" : ""}" data-bp="${id}" type="button">${n}</button>`).join("")}</div>
    <div class="card" id="bdRows"><p class="fine"><span class="spin"></span> Loading ${esc(nm)}…</p></div>`;
  Cloud.top(game, period).then((rows) => {
    const el = document.getElementById("bdRows"); if (!el || st.game !== "board" || st.bg !== game || st.bp !== period) return;
    if (rows == null && Cloud.on && Cloud.netDown) { el.innerHTML = `<p class="sub"><b>Could not reach the leaderboards.</b> Check your connection and try again. Your own bests are saved on this device.</p><div class="row"><button class="btn" type="button" data-bg="${game}">Try again</button></div>`; return; }
    if (rows == null) { el.innerHTML = `<p class="sub"><b>Leaderboards are not switched on yet.</b> Once the chess database is set up, signed-in players' best scores appear here. Your own bests are still saved on this device.</p>`; return; }
    if (!rows.length) { el.innerHTML = `<p class="sub">Nobody has a score here yet. ${Cloud.signedIn ? "Be the first." : "Sign in and be the first."}</p>`; return; }
    el.innerHTML = `<table class="tb"><tr><th>#</th><th>Player</th><th>${esc((BOARDS.find((x) => x[0] === game) || [, , "score"])[2])}</th></tr>${rows.map((r, i) => `<tr class="${r.nick === Cloud.nick ? "me" : ""}"><td>${i + 1}</td><td>${esc(r.nick)}</td><td>${Math.round(+r.value)}</td></tr>`).join("")}</table>`;
  });
}
document.addEventListener("click", (e) => { const t = e.target.closest && e.target.closest("[data-bg],[data-bp]"); if (!t || st.game !== "board") return; boardPage(t.dataset.bg || st.bg, t.dataset.bp || st.bp); });

/* ---------- Daily challenges: three things, the same for everyone today ---------- */
const dGet = (k) => store.get("daily_" + k, {});
function dailyMark(id, val) { const k = todayK(), d = dGet(k); if (d[id] != null) return; d[id] = val; store.set("daily_" + k, d); Cloud.submit("daily_" + id, val); const left = DAILIES.filter((x) => d[x[0]] == null).length; Voice.say(left ? "Daily done. " + left + " to go" : "All three dailies done"); }
function dStreak() { let s = 0; const now = Date.now(); for (let k = 0; k < 400; k++) { const key = new Date(now - k * 864e5).toISOString().slice(0, 10); if (Object.keys(dGet(key)).length) s++; else if (k > 0) break; } return s; }
const DAILIES = [["p", "Daily puzzle", "bolt", "Today's puzzle, the same for everyone. Find the winning moves.", "dp", (v) => (v ? "Solved" : "Missed")], ["h", "Daily bar", "chart", "One position. Drag the bar to Stockfish's evaluation.", "dh", (v) => v + " / 100"], ["t", "Daily tactic", "target", "One position. Tap every piece you could win for free.", "dt", (v) => v + " points"]];
function gamesPage() {
  clearInterval(st.timer); live = null; rvStop(); st = { game: "games" }; const key = todayK(), d = dGet(key), done = DAILIES.filter((x) => d[x[0]] != null).length, streak = dStreak();
  const card = (attr, icon, name, tag, meta, k) => `<button class="cpcard gpk" type="button" ${attr} style="animation-delay:${k * 70}ms"><span class="gpki">${ic(icon)}</span><b class="cpcname">${name}</b><span class="fine">${tag}</span>${meta ? `<span class="cpwinner">${meta}</span>` : ""}</button>`;
  $("#app").className = "fresh";
  $("#app").innerHTML = `<div class="crumbs"><button class="btn ghost" data-go="home">← Menu</button></div><h2 style="font-size:32px">${ic("puzzle")}Games</h2><p class="sub">Pick where to play.</p><div class="cpgrid">
    ${card('data-hub="bk"', "puzzle", "ballknowledge originals", "Puzzles, openings, the next move, blunders, a game against my AI and more.", `${CG.filter((x) => x.g === "bk" && x.id !== "review").length} games`, 0)}
    ${card('data-hub="model"', "target", "Beat the model", "Call real games against a model that never saw them, from everyday play to the biggest events.", `${CG.filter((x) => x.g === "model").length} game${CG.filter((x) => x.g === "model").length === 1 ? "" : "s"}`, 1)}
    ${card('data-go="daily"', "clock", "Daily challenges", "A puzzle, a position to judge and a tactic to spot, new every day.", `${done} of ${DAILIES.length} today${streak ? ` · ${streak}-day streak` : ""}`, 2)}
    ${card('data-go="sim"', "swords", "Simulate a match", "Pick anyone, from Carlsen to your friend on chess.com, and play 1,000 games against them in a second.", "New", 4)}
    ${card('data-go="wk"', "trophy", "Weekly cup", "Five puzzles, the same for everyone this week. One attempt, faster solves score more.", wkMine() ? `Your score: ${wkMine().score}` : "Not played yet this week", 3)}</div>`;
  scrollTo({ top: 0, behavior: "instant" });
}
function dailyPage() {
  clearInterval(st.timer); live = null; rvStop(); st = { game: "daily" }; const key = todayK(), d = dGet(key), n = DAILIES.filter((x) => d[x[0]] != null).length, streak = dStreak();
  const dots = Array.from({ length: 14 }, (_, i) => { const k = new Date(Date.now() - (13 - i) * 864e5).toISOString().slice(0, 10), c = Object.keys(dGet(k)).length; return `<i class="dd ${c >= 3 ? "full" : c ? "some" : ""} ${k === key ? "today" : ""}" title="${k}: ${c} of 3"></i>`; }).join("");
  $("#app").innerHTML = `<div class="crumbs"><button class="btn ghost" data-go="games">← Games</button></div><h2 style="font-size:32px">${ic("clock")}Daily challenges</h2><p class="sub">Three short challenges, the same for everyone, new every day. Do any one to keep your streak.</p>
    <div class="card"><div class="row" style="justify-content:space-between"><div><div class="label">Streak</div><div class="bigstreak"><span class="flame">🔥</span> <b class="num">${streak}</b> day${streak === 1 ? "" : "s"}</div></div><div style="text-align:right"><div class="label">Today</div><b class="num" style="font-size:28px">${n} / 3</b></div></div><div class="dots">${dots}</div></div>
    <div class="hubgrid" style="margin-top:12px">${DAILIES.map(([id, name, icn, tag, go, fmt]) => `<button class="gcard ${d[id] != null ? "done" : ""}" data-go="${go}"><div class="gi"><div class="di">${ic(icn)}</div></div><div class="gname">${name}</div><div class="gtag">${tag}</div><div class="grec">${d[id] != null ? "Done · " + fmt(d[id]) : "Play"}</div></button>`).join("")}</div>
    <div class="row" style="margin-top:12px"><button class="btn ghost" id="dShare" type="button">Copy today's result</button><span class="fine" id="dMsg"></span></div>`;
}
document.addEventListener("click", (e) => { const t = e.target.closest && e.target.closest("#dShare"); if (!t) return; const d = dGet(todayK()), txt = `ballknowledge chess daily ${todayK()}: ` + DAILIES.map(([id, name, , , , fmt]) => `${name} ${d[id] != null ? fmt(d[id]) : "-"}`).join(" · ") + ` · streak ${dStreak()}`; const done = (ok) => { const m = document.getElementById("dMsg"); if (m) m.textContent = ok ? "Copied." : txt; }; try { navigator.clipboard.writeText(txt).then(() => done(true), () => done(false)); } catch (err) { done(false); } });
const dpStart = () => { const key = todayK(), pool = PZ.filter((p) => p.rating >= 1100 && p.rating < 1900 && p.themes.some((x) => /^mateIn[123]$/.test(x))); st = { game: "mate", streak: 0, n: 0, daily: "p" }; puzzleLoad(seeded(key + "p", () => rnd(pool))); st.msg = ""; puzzlePaint(); };
const dhStart = () => { st = { game: "hbar", round: 0, score: 0, rounds: 1, log: [], daily: "h" }; st.pre = seeded(todayK() + "h", () => hbPick()); hbNext(); };
const dtStart = () => { st = { game: "tact", round: 0, score: 0, rounds: 1, log: [], minNet: 200, secs: 25, daily: "t" }; tactNext(); };

acctPaint(); if (Cloud.signedIn) Cloud.pull().then(() => { acctPaint(); return Cloud.syncName(); });
/* =====================================================================================================================
   Play a friend: a room code, a clock, resign, draw offers, rematch and a review afterwards.
   Messages travel over free public MQTT brokers (and BroadcastChannel for two tabs on one device), the same way the other sports do two-device play.
   ===================================================================================================================== */
function mqttConnect(url, topic, onMsg, onState) {
  const enc = new TextEncoder(), dec = new TextDecoder(), st = { open: false, ws: null, ping: null, stopped: false, tries: 0 }; let buf = new Uint8Array(0);
  const str = (s) => { const b = enc.encode(s); return [b.length >> 8, b.length & 255, ...b]; };
  const rl = (n) => { const o = []; do { let d = n % 128; n = Math.floor(n / 128); if (n) d |= 128; o.push(d); } while (n); return o; };
  const pkt = (hdr, body) => { const b = Uint8Array.from(body); return Uint8Array.from([hdr, ...rl(b.length), ...b]); };
  const cat = (a, b) => { const o = new Uint8Array(a.length + b.length); o.set(a); o.set(b, a.length); return o; };
  function connect() {
    let ws; try { ws = new WebSocket(url, "mqtt"); } catch (e) { retry(); return; }
    st.ws = ws; ws.binaryType = "arraybuffer"; buf = new Uint8Array(0);
    ws.onopen = () => {
      ws.send(pkt(0x10, [...str("MQTT"), 4, 2, 0, 60, ...str("bk" + Math.random().toString(36).slice(2, 10))]));
      ws.send(pkt(0x82, [0, 1, ...str(topic), 0]));
      st.ping = setInterval(() => { try { ws.send(Uint8Array.from([0xC0, 0])); } catch (e) { /* closed */ } }, 30000);
    };
    ws.onmessage = (ev) => {
      buf = cat(buf, new Uint8Array(ev.data));
      while (buf.length >= 2) {
        let i = 1, mul = 1, len = 0, b; do { if (i >= buf.length) return; b = buf[i++]; len += (b & 127) * mul; mul *= 128; } while (b & 128);
        if (buf.length < i + len) return;
        const hdr = buf[0], body = buf.slice(i, i + len); buf = buf.slice(i + len);
        if (hdr >> 4 === 2) { st.open = true; st.tries = 0; if (onState) onState(true); }
        else if (hdr >> 4 === 3) { const tl = (body[0] << 8) | body[1], off = 2 + tl + (((hdr >> 1) & 3) ? 2 : 0); try { onMsg(JSON.parse(dec.decode(body.slice(off)))); } catch (e) { /* not ours */ } }
      }
    };
    ws.onclose = () => { const was = st.open; st.open = false; clearInterval(st.ping); if (was && onState) onState(false); retry(); };
    ws.onerror = () => { /* onclose follows */ };
  }
  function retry() { if (st.stopped) return; st.tries++; setTimeout(() => { if (!st.stopped) connect(); }, Math.min(8000, 800 * st.tries)); }
  st.send = (obj) => { if (!st.open) return; const tb = str(topic), pb = enc.encode(JSON.stringify(obj)); try { st.ws.send(pkt(0x30, [...tb, ...pb])); } catch (e) { /* closed */ } };
  st.close = () => { st.stopped = true; clearInterval(st.ping); try { st.ws.close(); } catch (e) { /* ignore */ } st.open = false; };
  connect(); return st;
}

const OL_BROKERS = ["wss://broker.hivemq.com:8884/mqtt", "wss://broker.emqx.io:8084/mqtt", "wss://test.mosquitto.org:8081"];
const OL_TC = [["1+0", 60, 0], ["3+2", 180, 2], ["5+0", 300, 0], ["10+0", 600, 0]];
let OL = null, OG = null;
const olNick = () => (Cloud.nick || store.get("ol_nick", "") || "Guest");
/* a name for this tab, so a room can tell its two players from a third person who has the code */
const olPid = () => { let v = null; try { v = sessionStorage.getItem("ol_pid"); if (!v) sessionStorage.setItem("ol_pid", (v = Math.random().toString(36).slice(2, 12))); } catch (e) { /* private mode */ } return v || (olPid.mem = olPid.mem || Math.random().toString(36).slice(2, 12)); };
function olSend(m) { if (!OL) return; m.from = OL.role; m.pid = olPid(); m.i = Math.random().toString(36).slice(2); try { OL.bc && OL.bc.postMessage(m); } catch (e) { /* closed */ } OL.mq.forEach((q) => q.send(m)); }
function olOpen(role, code) {
  olClose(); OL = { role, code, seen: new Set(), mq: [], bc: null, since: Date.now(), welcomed: false };
  try { OL.bc = new BroadcastChannel("bkc-" + code); OL.bc.onmessage = (e) => olRecv(e.data); } catch (e) { OL.bc = null; }
  OL.mq = OL_BROKERS.map((u) => mqttConnect(u, "ballknowledge/chess/v1/" + code, (m) => olRecv(m), () => olStatus()));
  OL.sti = setInterval(olStatus, 1000);
}
function olClose() {
  if (OL) { if (OG && !OG.over && OL.welcomed) olSend({ k: "leave" }); clearInterval(OL.sti); clearInterval(OL.hi); try { OL.bc && OL.bc.close(); } catch (e) { /* ignore */ } OL.mq.forEach((q) => q.close()); }
  if (OG) clearInterval(OG.timer); OL = null; OG = null;
}
const olLinked = () => (OL ? OL.mq.filter((q) => q.open).length : 0);
function olStatus() {
  const el = document.getElementById("olStatus"); if (!el || !OL) return; const secs = Math.round((Date.now() - OL.since) / 1000);
  if (OL.role === "host") el.innerHTML = olLinked() ? `Room <b class="num" style="font-size:24px">${OL.code}</b> is open. Waiting for your friend…` : secs > 12 ? "Could not reach the room server. Check your connection and try again." : "Connecting to the room server…";
  else el.textContent = OL.full ? `Room ${OL.code} already has its two players. Ask your friend for a new room, or for the watch link.` : !olLinked() ? (secs > 12 ? "Could not reach the room server. Check your connection and try again." : "Connecting to the room server…") : secs > 20 ? `Connected, but nobody is hosting ${OL.code}. Check the code with your friend.` : "Connected. Waiting for the host…";
}
function olMenu(joinCode) {
  rvStop(); clearInterval(st.timer); live = null; olClose(); st = { game: "online", tc: store.get("ol_tc", 1), col: store.get("ol_col", "r") };
  $("#app").className = "fresh"; $("#app").innerHTML = `<div class="crumbs"><button class="btn ghost" data-hub="bk">← Back</button></div><div class="card" style="max-width:640px"><h2>${ic("user")}Play a friend</h2><p class="sub">Two devices (or two tabs), one room code. Moves arrive live, with a clock.</p>
    <h3>${ic("clock")}Time control</h3><div class="chips">${OL_TC.map((x, i) => `<button class="chip ${st.tc === i ? "on" : ""}" data-oltc="${i}" type="button">${x[0]}</button>`).join("")}</div><p class="fine">Minutes plus seconds added per move. The clock starts after each side's first move.</p>
    <h3>${ic("flag")}You play</h3><div class="chips">${[["w", "White"], ["b", "Black"], ["r", "Random"]].map(([k, n]) => `<button class="chip ${st.col === k ? "on" : ""}" data-olcol="${k}" type="button">${n}</button>`).join("")}</div>
    <div class="row" style="margin-top:12px"><button class="btn" id="olCreate" type="button">Create a room</button></div>
    <h3 style="margin-top:18px">Or join a friend</h3><div class="row"><input id="olCode" maxlength="4" placeholder="Room code" autocapitalize="characters" value="${esc(joinCode || "")}" style="text-transform:uppercase;width:150px;background:var(--panel2);border:1px solid var(--line);border-radius:10px;color:var(--ink);padding:11px 12px;font:700 18px Inter;letter-spacing:.2em"><button class="btn" id="olJoin" type="button">Join</button></div><p class="fine" id="olMsg"></p></div>`;
  if (joinCode && /^[A-Z]{4}$/.test(joinCode)) setTimeout(() => olJoin(joinCode), 50);
}
function olCreate() {
  const code = Array.from({ length: 4 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ"[Math.floor(Math.random() * 24)]).join(""), tc = st.tc, col = st.col === "r" ? (Math.random() < 0.5 ? "w" : "b") : st.col; store.set("ol_tc", tc); store.set("ol_col", st.col);
  olOpen("host", code); OL.tc = tc; OL.hostColor = col; const link = location.origin + location.pathname + "#join-" + code;
  $("#app").innerHTML = `<div class="crumbs"><button class="btn ghost" data-go="online">← Cancel</button></div><div class="card" style="max-width:640px"><h2>${ic("user")}Your room</h2><p class="sub" id="olStatus"></p><div class="bigcode">${code}</div><p class="fine">Tell your friend the code, or send this link:</p><div class="row"><input readonly value="${esc(link)}" id="olLink" style="flex:1;min-width:0;background:var(--panel2);border:1px solid var(--line);border-radius:10px;color:var(--ink);padding:10px;font:13px ui-monospace,Menlo,monospace"><button class="btn" id="olCopy" type="button">Copy</button></div><p class="fine">You play ${col === "w" ? "White" : "Black"} · ${OL_TC[tc][0]}</p></div>`; olStatus();
}
function olJoin(code) {
  code = (code || document.getElementById("olCode").value || "").trim().toUpperCase(); if (!/^[A-Z]{4}$/.test(code)) { const m = document.getElementById("olMsg"); if (m) m.textContent = "Room codes are four letters."; return; }
  olOpen("guest", code); $("#app").innerHTML = `<div class="crumbs"><button class="btn ghost" data-go="online">← Cancel</button></div><div class="card" style="max-width:640px"><h2>${ic("user")}Joining ${code}</h2><p class="sub" id="olStatus"></p></div>`; olStatus();
  const hello = () => { if (OL && !OL.welcomed) olSend({ k: "hello", nick: olNick() }); }; OL.hi = setInterval(hello, 2000); setTimeout(hello, 1200);
}
function olRecv(m) {
  if (!OL || !m || m.from === OL.role) return; if (m.i) { if (OL.seen.has(m.i)) return; OL.seen.add(m.i); if (OL.seen.size > 300) OL.seen = new Set([...OL.seen].slice(-100)); }
  /* two seats only: the first friend to say hello keeps the other one */
  if (OL.role === "host" && m.from === "guest") { const who = String(m.pid || "old"); if (m.k === "hello" && OL.guestId == null) OL.guestId = who; if (who !== OL.guestId) { if (m.k === "hello") olSend({ k: "full", to: who }); return; } }
  if (OL.role === "guest") {
    if (m.from !== "host" || (m.to && m.to !== olPid())) return;   /* the other guest-side traffic is not for us */
    if (OL.hostId && m.pid && m.pid !== OL.hostId) return;
    if (m.k === "full") { if (!OL.welcomed) { clearInterval(OL.hi); OL.full = true; olStatus(); } return; }
    if (m.k === "welcome") OL.hostId = m.pid || null; else if (!OL.welcomed) return;
  }
  if (OL.role === "host" && m.k === "hello") { OL.welcomed = true; OL.guestNick = m.nick || "Guest"; const g = OG, sans = g ? g.c.history() : [], ms = g ? g.ms : null; olSend({ k: "welcome", to: m.pid, tc: OL.tc, hostColor: OL.hostColor, nick: olNick(), sans, ms }); if (!OG) olBegin(OL.hostColor, OL.tc, [olNick(), OL.guestNick]); return; }
  if (OL.role === "guest" && m.k === "welcome") { if (OL.welcomed && OG) return; OL.welcomed = true; clearInterval(OL.hi); OL.hostNick = m.nick || "Host"; if (!OG) olBegin(m.hostColor === "w" ? "b" : "w", m.tc, [m.hostColor === "w" ? OL.hostNick : olNick(), m.hostColor === "w" ? olNick() : OL.hostNick]); if (m.sans && m.sans.length && OG && OG.c.history().length < m.sans.length) { OG.c.reset(); m.sans.forEach((s) => OG.c.move(s)); if (m.ms) OG.ms = m.ms; OG.last = performance.now(); olPaint(); } return; }
  if (!OG) return;
  if (m.k === "move") { const c = OG.c; if (m.ply !== c.history().length + 1) return; const mv = c.move({ from: m.a, to: m.b, promotion: m.promo || "q" }); if (!mv) return; if (m.ms != null) OG.ms[mv.color] = m.ms; OG.last = performance.now(); live.last = [mv.from, mv.to]; live.sel = null; live.targets = []; Snd.move(mv, c); OG.offerIn = false; olCheckEnd(); olPaint(); }
  else if (m.k === "resign") olOver("win", "Your opponent resigned");
  else if (m.k === "flag") olOver("win", "Your opponent ran out of time");
  else if (m.k === "leave") { if (!OG.over) olOver("win", "Your opponent left the game"); }
  else if (m.k === "draw") { OG.offerIn = true; olPaint(); }
  else if (m.k === "drawyes") olOver("draw", "Draw agreed");
  else if (m.k === "drawno") { OG.offerOut = false; OG.msg = "Draw declined."; olPaint(); }
  else if (m.k === "rematch") { OG.rmIn = true; if (OG.rmOut && OL.role === "host") olRematch(); else olPaint(); }
  else if (m.k === "newgame") { if (OL.role === "guest") olBegin(m.hostColor === "w" ? "b" : "w", m.tc, m.names); }
}
function olBegin(me, tc, names) {
  const base = OL_TC[tc][1] * 1000; clearInterval(OG && OG.timer); live = { c: new Chess(), color: me, sel: null, targets: [], caps: [], last: null, lock: false, refresh: olPaint, onMove: olOnMove };
  OG = { c: live.c, me, tc, inc: OL_TC[tc][2] * 1000, ms: { w: base, b: base }, last: performance.now(), over: null, names, offerIn: false, offerOut: false, rmIn: false, rmOut: false, msg: "" }; OG.timer = setInterval(olTick, 200);
  st = { game: "online" }; $("#app").className = "fresh"; olPaint();
}
function olRunning() { return OG && !OG.over && OG.c.history().length >= 2; }
function olTick() {
  if (!OG || OG.over) return; const now = performance.now(), dt = now - OG.last; OG.last = now; if (!olRunning()) return; const turn = OG.c.turn(); OG.ms[turn] -= dt;
  document.querySelectorAll("[data-clk-side]").forEach((el) => { const v = OG.ms[el.dataset.clkSide]; el.textContent = fmtClk(Math.max(0, v)); el.classList.toggle("low", v < 20000); });
  if (OG.ms[turn] <= 0) { OG.ms[turn] = 0; if (turn === OG.me) { olSend({ k: "flag" }); olOver("loss", "You ran out of time"); } else if (!OG.grace) OG.grace = setTimeout(() => { if (OG && !OG.over && OG.ms[OG.c.turn()] <= 0) olOver("win", "Your opponent ran out of time"); }, 3000); }
}
function olOnMove(mv) {
  const c = OG.c, n = c.history().length; if (n > 2) { OG.ms[mv.color] -= performance.now() - OG.last; OG.ms[mv.color] += OG.inc; } OG.last = performance.now(); OG.offerIn = false;
  olSend({ k: "move", ply: n, a: mv.from, b: mv.to, promo: mv.promotion || null, ms: OG.ms[mv.color] }); olCheckEnd(); olPaint();
}
function olCheckEnd() {
  const c = OG.c; if (!c.game_over()) return; const mate = c.in_checkmate(), me = OG.me;
  if (mate) olOver(c.turn() === me ? "loss" : "win", "Checkmate"); else olOver("draw", c.in_stalemate() ? "Stalemate" : c.insufficient_material() ? "Insufficient material" : c.in_threefold_repetition() ? "Repetition" : "The 50-move rule");
}
function olOver(res, why) { if (!OG || OG.over) return; OG.over = { res, why }; live.lock = true; Snd.end(res === "win"); Voice.say(res === "win" ? "You win" : res === "loss" ? "You lost" : "Draw"); olPaint(); }
function olRematch() { const hc = OL.hostColor === "w" ? "b" : "w"; OL.hostColor = hc; const me = OL.role === "host" ? hc : (hc === "w" ? "b" : "w"), names = hc === "w" ? [olNick(), OL.guestNick] : [OL.guestNick, olNick()]; olSend({ k: "newgame", hostColor: hc, tc: OG.tc, names }); olBegin(me, OG.tc, names); }
function olPaint() {
  if (!OG || !live) return; const L = live, c = OG.c, me = OG.me, opp = me === "w" ? "b" : "w", o = OG.over, nm = (s) => OG.names[s === "w" ? 0 : 1];
  const bars = { top: pbar("user", esc(nm(opp)), opp === "w" ? "White" : "Black", c, opp, Math.max(1, OG.ms[opp])), bottom: pbar("user", esc(nm(me)) + " (you)", me === "w" ? "White" : "Black", c, me, Math.max(1, OG.ms[me])) };
  const over = o ? `<div class="endov ${o.res === "win" ? "win" : o.res === "loss" ? "loss" : "draw"}">${o.res === "win" ? Array.from({ length: 26 }, (_, i) => `<i class="conf" style="left:${(i * 37) % 100}%;background:${["#e8c35a", "#5ee6a8", "#ff8a3d", "#fff"][i % 4]};animation-delay:${(i % 9) * 0.18}s"></i>`).join("") : ""}${endTop(o.res)}<h3>${o.res === "win" ? "You win!" : o.res === "loss" ? "You lost" : "A draw"}</h3><p class="fine" style="color:#ddd">${o.why}</p>${endCoach(o.res)}<div class="row" style="justify-content:center"><button class="btn" id="olReview" type="button">${ic("chart")}Game review</button><button class="btn ghost" id="olRm" type="button">${OG.rmIn ? "Accept rematch" : OG.rmOut ? "Waiting…" : "Rematch"}</button><button class="btn ghost" data-go="online" type="button">Menu</button></div></div>` : "";
  const status = o ? "" : OG.msg || (c.in_check() ? "Check!" : c.turn() === me ? "Your move." : "Waiting for your friend…");
  const ctl = o ? "" : OG.offerIn ? `<span class="fine">Your friend offers a draw.</span><button class="btn" id="olDrawYes" type="button">Accept</button><button class="btn ghost" id="olDrawNo" type="button">Decline</button>` : `<button class="btn ghost" id="olDraw" type="button" ${OG.offerOut ? "disabled" : ""}>${OG.offerOut ? "Draw offered" : "Offer a draw"}</button><button class="btn ghost" id="olResign" type="button">Resign</button>`;
  liveRender(backRow("Play a friend", "user", `Room ${OL ? OL.code : ""} · ${OL_TC[OG.tc][0]}`), `<div class="row" style="justify-content:center;margin-top:8px"><span class="fine">${status}</span>${ctl}</div>`, bars, { over });
}
document.addEventListener("click", (e) => {
  const t = e.target.closest && e.target.closest("button"); if (!t) return;
  if (t.dataset.oltc != null) { st.tc = +t.dataset.oltc; document.querySelectorAll("[data-oltc]").forEach((x) => x.classList.toggle("on", x.dataset.oltc === t.dataset.oltc)); return; }
  if (t.dataset.olcol) { st.col = t.dataset.olcol; document.querySelectorAll("[data-olcol]").forEach((x) => x.classList.toggle("on", x.dataset.olcol === t.dataset.olcol)); return; }
  if (t.id === "olCreate") return olCreate(); if (t.id === "olJoin") return olJoin();
  if (t.id === "olCopy") { const i = document.getElementById("olLink"); i.select(); try { navigator.clipboard.writeText(i.value); t.textContent = "Copied"; } catch (err) { /* selected instead */ } return; }
  if (!OG) return;
  if (t.id === "olResign") { olSend({ k: "resign" }); olOver("loss", "You resigned"); }
  else if (t.id === "olDraw") { OG.offerOut = true; olSend({ k: "draw" }); olPaint(); }
  else if (t.id === "olDrawYes") { olSend({ k: "drawyes" }); olOver("draw", "Draw agreed"); }
  else if (t.id === "olDrawNo") { OG.offerIn = false; olSend({ k: "drawno" }); olPaint(); }
  else if (t.id === "olRm") { if (OG.rmOut) return; OG.rmOut = true; olSend({ k: "rematch" }); if (OG.rmIn && OL.role === "host") olRematch(); else olPaint(); }
  else if (t.id === "olReview") { const sans = OG.c.history(); if (sans.length < 4) { OG.msg = "The game is too short to review."; return olPaint(); } clearInterval(OG.timer); return reviewStart(sans, OG.me, { from: "online", names: OG.names }); }
});
document.addEventListener("input", (e) => { if (e.target.id === "olCode") e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, ""); });
addEventListener("pagehide", () => { if (OL && OG && !OG.over) olSend({ k: "leave" }); });

if (/^#join-[A-Za-z]{4}$/.test(location.hash)) { const jc = location.hash.slice(6).toUpperCase(); setTimeout(() => olMenu(jc), 800); }
/* ---------- Arrows and square marks, like chess.com: right-drag draws an arrow, right-click marks a square (Shift red, Ctrl blue, Alt yellow), left-click clears ---------- */
const MKC = { g: "#ff9a1f", r: "#f03e52", b: "#2f86ff", y: "#a66bff" }, MKN = { g: "Orange", r: "Red", b: "Blue", y: "Purple" };   /* none of them green or cream, so they stand out on both square colours */
/* one arrow, in square units (0-8): a dark outline under a bright body, a rounded head, and an L for knight jumps (long leg first) */
function mkArrow(c1, r1, c2, r2, col, o = {}) {
  const ax = c1 + .5, ay = r1 + .5, bx = c2 + .5, by = r2 + .5, adx = Math.abs(c2 - c1), ady = Math.abs(r2 - r1), knight = (adx === 1 && ady === 2) || (adx === 2 && ady === 1);
  const pts = knight ? [[ax, ay], ady === 2 ? [ax, by] : [bx, ay], [bx, by]] : [[ax, ay], [bx, by]];
  const [px, py] = pts[pts.length - 2], dx = bx - px, dy = by - py, L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L, hl = .44, hw = .3, tipx = bx - ux * .06, tipy = by - uy * .06, bsx = tipx - ux * hl, bsy = tipy - uy * hl;
  const [sx0, sy0] = pts[0], [nx, ny] = pts[1], l0 = Math.hypot(nx - sx0, ny - sy0) || 1, start = [sx0 + (nx - sx0) / l0 * .22, sy0 + (ny - sy0) / l0 * .22];
  const body = [start, ...pts.slice(1, -1), [bsx + ux * .02, bsy + uy * .02]].map((p) => p[0].toFixed(3) + "," + p[1].toFixed(3)).join(" "), head = `${tipx},${tipy} ${bsx - uy * hw},${bsy + ux * hw} ${bsx + uy * hw},${bsy - ux * hw}`, w = o.w || .16;
  return `<g opacity="${o.op || .92}"><polyline points="${body}" fill="none" stroke="#0b0f0d" stroke-opacity=".55" stroke-width="${w + .07}" stroke-linecap="round" stroke-linejoin="round"/><polygon points="${head}" fill="#0b0f0d" fill-opacity=".55" stroke="#0b0f0d" stroke-opacity=".55" stroke-width=".07" stroke-linejoin="round"/><polyline points="${body}" fill="none" stroke="${col}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/><polygon points="${head}" fill="${col}" stroke="${col}" stroke-width=".04" stroke-linejoin="round"/></g>`;
}
function mkSvg(bd) {
  const wrap = bd.closest(".lvwrap") || bd.parentElement; let svg = wrap.querySelector(":scope > .mk");
  if (!svg) { svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"); svg.setAttribute("class", "mk"); svg.setAttribute("viewBox", "0 0 8 8"); svg.setAttribute("preserveAspectRatio", "none"); svg._m = { sq: [], ar: [] }; wrap.appendChild(svg); }
  return svg;
}
function mkDraw(svg) {
  const m = svg._m; let h = "";
  m.sq.forEach(([c, r, k]) => { h += `<rect x="${c + .07}" y="${r + .07}" width=".86" height=".86" rx=".14" fill="${MKC[k]}" fill-opacity=".22" stroke="${MKC[k]}" stroke-width=".09"/>`; });   /* a ring with a soft fill: the piece stays readable */
  m.ar.forEach(([c1, r1, c2, r2, k]) => { h += mkArrow(c1, r1, c2, r2, MKC[k]); });
  svg.innerHTML = h;
}
function mkClear(bd) { const w = bd && (bd.closest(".lvwrap") || bd.parentElement), svg = w && w.querySelector(":scope > .mk"); if (svg && (svg._m.sq.length || svg._m.ar.length)) { svg._m = { sq: [], ar: [] }; svg.innerHTML = ""; } }
const mkCell = (bd, e) => { const r = bd.getBoundingClientRect(), c = Math.floor((e.clientX - r.left) / r.width * 8), q = Math.floor((e.clientY - r.top) / r.height * 8); return c < 0 || c > 7 || q < 0 || q > 7 ? null : [c, q]; };
const mkKind = (e) => (e.shiftKey ? "r" : e.ctrlKey || e.metaKey ? "b" : e.altKey ? "y" : "g");
function mkToggle(svg, a, b, k) {
  const m = svg._m;
  if (a[0] === b[0] && a[1] === b[1]) { const i = m.sq.findIndex((x) => x[0] === a[0] && x[1] === a[1]); if (i >= 0) { const same = m.sq[i][2] === k; m.sq.splice(i, 1); if (same) return mkDraw(svg); } m.sq.push([a[0], a[1], k]); }
  else { const i = m.ar.findIndex((x) => x[0] === a[0] && x[1] === a[1] && x[2] === b[0] && x[3] === b[1]); if (i >= 0) { const same = m.ar[i][4] === k; m.ar.splice(i, 1); if (same) return mkDraw(svg); } m.ar.push([a[0], a[1], b[0], b[1], k]); }
  mkDraw(svg);
}
document.addEventListener("contextmenu", (e) => { if (e.target.closest && e.target.closest(".board")) e.preventDefault(); });
document.addEventListener("pointerdown", (e) => {
  const bd = e.target.closest && e.target.closest(".board"); if (!bd) return;
  if (rv && rv.pen && rv.pen.on && bd.closest("#rvBoard")) return;   /* the pen handles taps itself */
  if (e.button === 0 && e.pointerType === "mouse") { mkClear(bd); return; }
  const start = mkCell(bd, e); if (!start) return;
  if (e.button === 2) {
    const svg = mkSvg(bd), up = (ev) => { removeEventListener("pointerup", up); const end = mkCell(bd, ev); if (end) mkToggle(svg, start, end, mkKind(ev)); }; addEventListener("pointerup", up); return;
  }
  if (e.pointerType === "touch") { const svg = mkSvg(bd); let moved = false; const mv = (ev) => { if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) > 10) { moved = true; clearTimeout(tm); } }, tm = setTimeout(() => { if (!moved) { mkToggle(svg, start, start, "g"); try { navigator.vibrate && navigator.vibrate(15); } catch (er) { /* none */ } } cleanup(); }, 450), cleanup = () => { clearTimeout(tm); removeEventListener("pointermove", mv); removeEventListener("pointerup", cleanup); }; addEventListener("pointermove", mv); addEventListener("pointerup", cleanup); }
});
/* =====================================================================================================================
   Championships: the Total Chess World Championship Tour pilot (Budapest, 10 to 20 November 2026), the FIDE World Championship match
   (Gukesh v Sindarov, Geneva), the women's side, and the reigning champions. Games come live from the Lichess broadcast API (open, no key).
   Facts that are written here were read from the sources listed on the page on 20 November 2026 (Total Chess final result added 21 November from Wikipedia and ETV Bharat); nothing is guessed.
   ===================================================================================================================== */
const LI = "https://lichess.org/api/broadcast";
const liJson = async (u) => { const r = await fetch(u, { headers: { Accept: "application/json" } }); if (!r.ok) throw new Error("http " + r.status); return r.json(); };
const TC_TOURS = [["6PTzCQFL", "Finals"], ["qEXour3L", "Semifinals"], ["9lqCcStZ", "Group A"], ["h7DnvIHQ", "Group B"], ["UPwHJSZj", "Group C"], ["OW6wzikj", "Group D"], ["WbAxpbqH", "Blitz tiebreak"]];
const TC_GROUPS = { "Group A": [["Firouzja", 15], ["Duda", 14], ["van Foreest", 14], ["Aronian", 11], ["Hong", 11], ["Abdusattorov", 9]], "Group B": [["Caruana", 17], ["Le Quang Liem", 14], ["Rapport", 11], ["Keymer", 10], ["Artemiev", 10], ["Praggnanandhaa", 7]], "Group C": [["Giri", 15], ["Nepomniachtchi", 13], ["Martirosyan", 13], ["Mamedyarov", 11], ["Carlsen", 9], ["Mishra", 8]], "Group D": [["Vachier-Lagrave", 17], ["Niemann", 16], ["Erigaisi", 16], ["So", 13], ["Assaubayeva", 10], ["Vaishali Rameshbabu", 7]] };
/* ---------- Championships, laid out by section: Open and Women, each with its tournaments and its champions ----------
   Total Chess data is a snapshot of the Lichess broadcast (src/78_champ_data.py); photos, federations and ratings come
   from Lichess's FIDE player API, with the photo credit shown on each player. */
const CP = DATA.champ || { players: {}, stages: [] };
const CP_ID = { firouzja: "12573981", giri: "24116068", caruana: "2020009", mvl: "623539", carlsen: "1503014", gukesh: "46616543", sindarov: "14205483", ju: "8603006", vaishali: "5091756", gory: "4147103", bibi: "13708694" };
const CP_ISO = { FRA: "FR", POL: "PL", NED: "NL", USA: "US", UZB: "UZ", VIE: "VN", HUN: "HU", GER: "DE", IND: "IN", ARM: "AM", AZE: "AZ", NOR: "NO", KAZ: "KZ", CHN: "CN" };
const CP_NAME = { "12401137": "Le Quang Liem", "5091756": "Vaishali Rameshbabu", "35009192": "Arjun Erigaisi", "25059530": "Praggnanandhaa R", "46616543": "Gukesh D", "2093596": "Hans Niemann", "13306553": "Haik Martirosyan", "8603006": "Ju Wenjun", "1039784": "Jorden van Foreest", "14205483": "Javokhir Sindarov" };   // how these players are usually written
Object.entries(CP.players).forEach(([k, p]) => { p.id = k; });
const cpP = (id) => CP.players[id] || null;
const cpName = (p) => (!p ? "?" : CP_NAME[p.id] || (p.n.includes(", ") ? p.n.split(", ").reverse().join(" ") : p.n));
const cpInit = (p) => cpName(p).split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
const cpFlag = (p) => { if (!p || !p.fed) return ""; const iso = CP_ISO[p.fed]; return iso ? `<span class="cpflag" title="${p.fed}">${String.fromCodePoint(...[...iso].map((c) => 127397 + c.charCodeAt(0)))}</span>` : `<span class="cpfid" title="Plays under the FIDE flag">FIDE</span>`; };
const cpFace = (p, cls = "") => `<span class="cpf ${cls}" data-i="${p ? cpInit(p) : "?"}">${p && p.sm ? `<img src="${esc(cls.includes("big") ? p.img || p.sm : p.sm)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="cpImgErr(this)">` : ""}</span>`;
function cpImgErr(im) { if (im.dataset.r) return im.remove(); im.dataset.r = 1; const u = im.src; setTimeout(() => { im.src = ""; im.src = u; }, 1500 + Math.random() * 1500); }   // one retry: Lichess sometimes throttles a burst of photos
const cpFed = (p) => (p && p.fed ? cpFlag(p) + (CP_ISO[p.fed] ? p.fed : "") : "");
const cpWho = (id, extra = "") => { const p = cpP(id); return `<span class="cpwho">${cpFace(p)}<span class="cpnm">${cpFlag(p)}${esc(cpName(p))}${extra}</span></span>`; };
const cpStage = (sid) => { if (String(sid).startsWith("ev:")) { const e = evById(sid.slice(3)); return e ? { id: sid, name: e.name, games: e.games } : { games: [] }; } return CP.stages.find((x) => x.id === sid) || { games: [] }; };
const cpRes = (g, id) => (g.r === "1/2-1/2" ? "D" : (g.r === "1-0") === (g.w === id) ? "W" : g.r === "*" ? "" : "L");
const CP_KIND = { classical: ["Classical", "clock"], rapid: ["Rapid", "bolt"], blitz: ["Blitz", "bolt"], armageddon: ["Armageddon", "swords"] };

function cpTable(games, scoring, order) {
  const t = {};
  games.forEach((g) => [g.w, g.b].forEach((id) => { const r = cpRes(g, id); if (!r) return; const x = t[id] || (t[id] = { id, W: 0, D: 0, L: 0, pts: 0, form: [] }); x[r]++; x.pts += scoring[r]; x.form.push(r); }));
  const qn = (x) => x.toLowerCase().replace(/[^a-z]/g, ""), oi = (id) => (order ? order.findIndex((n) => qn(cpName(cpP(id))).includes(qn(n))) : 0);
  return Object.values(t).sort((a, b) => b.pts - a.pts || oi(a.id) - oi(b.id) || b.W - a.W);
}
const cpDots = (form) => `<span class="cpdots">${form.slice(-5).map((r) => `<i class="d${r}"></i>`).join("")}</span>`;
const cpTableHTML = (rows, opts = {}) => `<table class="cpt"><thead><tr><th>#</th><th>Player</th><th title="Wins">W</th><th title="Draws">D</th><th title="Losses">L</th><th class="cpform-h">Form</th><th>Pts</th></tr></thead><tbody>${rows.map((x, i) => `<tr class="${i < (opts.q || 0) ? "q" : ""}" data-cpp="${x.id}" tabindex="0"><td class="num">${i + 1}</td><td>${cpWho(x.id)}</td><td class="num">${x.W}</td><td class="num">${x.D}</td><td class="num">${x.L}</td><td class="cpform-h">${cpDots(x.form)}</td><td class="num"><b>${x.pts % 1 ? x.pts.toFixed(1) : x.pts}</b></td></tr>`).join("")}</tbody></table>`;

/* the six knockout brackets: semifinal pairs come from the Semifinals broadcast, the final and third-place pairs from the Finals one */
function cpMatches(sid) { const m = {}; cpStage(sid).games.forEach((g, i) => { const k = [g.w, g.b].sort().join("|"), x = m[k] || (m[k] = { key: sid + ":" + k, ids: k.split("|"), games: [], bd: 99 }); x.games.push(i); x.bd = Math.min(x.bd, g.bd || 99); }); return Object.values(m); }
function cpBrackets() {
  const semis = cpMatches("semi"), fins = cpMatches("final"), out = [];
  for (let k = 1; k <= 6; k++) {
    const sm = semis.filter((m) => m.bd === 2 * k - 1 || m.bd === 2 * k), fin = fins.find((m) => m.bd === 2 * k - 1), third = fins.find((m) => m.bd === 2 * k);
    out.push({ k, sm, fin, third, inFinal: new Set(fin ? fin.ids : []) });
  }
  return out;
}
function cpMatchTile(m, label, win) {
  if (!m) return "";
  const st = cpStage(m.key.split(":")[0]), gs = m.games.map((i) => st.games[i]), rec = (id) => { const r = { W: 0, D: 0, L: 0 }; gs.forEach((g) => { const x = cpRes(g, id); if (x) r[x]++; }); return r; };
  return `<button class="cpmatch" type="button" data-cpm="${m.key}"><span class="cplab">${label}</span>${m.ids.map((id) => { const r = rec(id); return `<span class="cpmrow ${win === id ? "win" : ""}">${cpFace(cpP(id))}<span class="cpnm">${cpFlag(cpP(id))}${esc(cpName(cpP(id)))}</span><span class="num cpwdl">${r.W}<small>W</small> ${r.D}<small>D</small></span>${win === id ? ic("trophy") : ""}</span>`; }).join("")}</button>`;
}

const CP_EVENTS = {
  open: [
    { v: "tc", name: "Total Chess Tour Pilot", where: "Budapest", when: "10–20 Nov 2026", badge: ["done", "Finished"], faces: ["firouzja", "giri", "caruana"], win: "firouzja" },
    { v: "wcc", name: "World Championship", where: "Geneva", when: "24 Nov – 10 Dec 2026", badge: ["done", "Sindarov won"], faces: ["sindarov", "gukesh"], win: "sindarov" },
    { v: "cho", name: "Reigning champions", where: "Classical, rapid, blitz, freestyle", when: "As of Dec 2026", badge: ["info", "Titles"], faces: ["sindarov", "carlsen", "firouzja"] },
  ],
  women: [
    { v: "wwc", name: "Women's World Championship", where: "Host to be announced", when: "Dates not confirmed", badge: ["soon", "Upcoming"], faces: ["ju", "vaishali"], vs: true },
    { v: "chw", name: "Reigning champions", where: "Classical, rapid, blitz", when: "As of Nov 2026", badge: ["info", "Titles"], faces: ["ju", "gory", "bibi"] },
  ],
};
const cpCard = (e) => `<button class="cpcard" type="button" data-cpv="${e.v}"><span class="cpbadge ${e.badge[0]}">${e.badge[1]}</span><span class="cpfaces ${e.vs ? "vs" : ""}">${e.faces.map((f, i) => (e.vs && i ? '<b class="cpvs">vs</b>' : "") + cpFace(cpP(CP_ID[f]), "md")).join("")}</span><b class="cpcname">${e.name}</b><span class="cpmeta">${ic("flag")}${e.where}</span><span class="cpmeta">${ic("clock")}${e.when}</span>${e.win ? `<span class="cpwinner">${ic("trophy")}${esc(cpName(cpP(CP_ID[e.win])))}</span>` : ""}</button>`;

let CH = { v: "home", stage: "groups", tour: "6PTzCQFL", round: null, games: [] };
const chLink = (u, t) => `<a href="${u}" target="_blank" rel="noopener">${t}</a>`;
const cpBack = (to = "home", label = "Championships") => `<div class="crumbs"><button class="btn ghost" ${to === "menu" ? 'data-go="home"' : `data-cpv="${to}"`}>← ${label}</button></div>`;
function champPage(v) {
  rvStop(); olClose(); clearInterval(st.timer); live = null; st = { game: "champ" }; if (typeof v === "string") CH.v = v; const app = $("#app"); app.className = "fresh";
  if (CH.v === "home") app.innerHTML = `${cpBack("menu", "Menu")}<h2 style="font-size:32px">${ic("crown")}Championships</h2>
    <div class="cpsec"><h3>${ic("crown")}Open</h3><span class="fine">Open to everyone; nearly every player is a man.</span></div><div class="cpgrid">${CP_EVENTS.open.map(cpCard).join("")}${evCards("open")}${rkCard("open")}</div>
    <div class="cpsec"><h3>${ic("crown")}Women</h3><span class="fine">Titles only women can play for.</span></div><div class="cpgrid">${CP_EVENTS.women.map(cpCard).join("")}${evCards("women")}${rkCard("women")}</div>`;
  else if (CH.v === "tc") app.innerHTML = cpBack() + cpTC();
  else if (CH.v.startsWith("ev:")) app.innerHTML = cpBack() + evPage(CH.v.slice(3));
  else if (CH.v === "wcc") { wccHub(app); }
  else if (CH.v === "wwc") app.innerHTML = cpBack() + cpVs("ju", "vaishali", "Women's World Championship", [["flag", "Host to be announced"], ["clock", "Dates not confirmed"], ["swords", "12 games"], ["trophy", "Vaishali won the Candidates, 8.5/14"]], `Sources disagree on the dates and FIDE lists them as to be announced, so there are no games to show yet. ${chLink("https://www.fide.com/vaishali-conquers-womens-candidates-to-set-up-world-title-showdown-against-ju-wenjun/", "FIDE")} · ${chLink("https://en.wikipedia.org/wiki/Women%27s_World_Chess_Championship_2026", "Wikipedia")}`, ["Champion", "Challenger"]);
  else if (CH.v === "cho") app.innerHTML = cpBack() + cpChamps("Open champions", [["sindarov", ["Classical"], "Beat Gukesh 7½–5½ in Geneva, December 2026"], ["carlsen", ["Rapid", "Blitz", "Freestyle"], "2025 World Rapid and Blitz; first FIDE Freestyle title, Feb 2026"], ["firouzja", ["Total Chess pilot"], "Won the Budapest pilot on Armageddon, Nov 2026"]], `The World Rapid and Blitz are in December, so those can change. Sources: ${chLink("https://en.chessbase.com/post/world-rapid-blitz-2025-5", "ChessBase")}, ${chLink("https://en.chessbase.com/post/freestyle-chess-wc-2026-3", "ChessBase on Freestyle")}, ${chLink("https://www.chess.com/news/view/geneva-gukesh-sindarov-2026-fide-world-championship", "chess.com")}, ${chLink("https://en.wikipedia.org/wiki/Total_Chess_World_Championship_2026", "Wikipedia")}.`);
  else if (CH.v === "chw") app.innerHTML = cpBack() + cpChamps("Women's champions", [["ju", ["Classical"], "Challenger: Vaishali Rameshbabu, dates not confirmed"], ["gory", ["Rapid"], "Won the 2025 Women's World Rapid"], ["bibi", ["Blitz"], "Won the 2025 Women's World Blitz, her third"]], `The World Rapid and Blitz are in December, so those can change. Sources: ${chLink("https://en.chessbase.com/post/world-rapid-blitz-2025-5", "ChessBase")}, ${chLink("https://www.fide.com/vaishali-conquers-womens-candidates-to-set-up-world-title-showdown-against-ju-wenjun/", "FIDE")}.`);
  scrollTo({ top: 0, behavior: "instant" });
}
function cpVs(a, b, title, facts, note, roles) {
  const side = (k, role) => { const p = cpP(CP_ID[k]); return `<button class="cpside" type="button" data-cpp="${CP_ID[k]}">${cpFace(p, "big")}<span class="cprole">${role}</span><b>${esc(cpName(p))}</b><span class="cpmeta">${cpFed(p)}</span>${p && p.std ? `<span class="cprat"><span><b class="num">${p.std}</b><small>Classical</small></span></span>` : ""}</button>`; };
  return `<div class="card cphero"><h2>${title}</h2><div class="cpvsrow">${side(a, roles[0])}<span class="cpvsbig">VS</span>${side(b, roles[1])}</div><div class="cpfacts">${facts.map(([i, t]) => `<span>${ic(i)}${t}</span>`).join("")}</div><p class="fine" style="margin:12px 0 0">${note}</p></div>`;
}
function cpChamps(title, rows, note) {
  return `<h2 style="font-size:30px">${ic("trophy")}${title}</h2><div class="cpchamps">${rows.map(([k, titles, line]) => { const p = cpP(CP_ID[k]); return `<button class="cpchamp" type="button" data-cpp="${CP_ID[k]}">${cpFace(p, "big")}<span class="cptitles">${titles.map((t) => `<span>${ic("crown")}${t}</span>`).join("")}</span><b>${esc(cpName(p))}</b><span class="cpmeta">${cpFed(p)}</span><span class="fine">${line}</span></button>`; }).join("")}</div><p class="fine" style="margin-top:12px">${note}</p>`;
}
function cpTC() {
  const pod = [["giri", "2", "Runner-up"], ["firouzja", "1", "Champion"], ["caruana", "3", "Third"]];
  const tabs = [["groups", "Groups"], ["ko", "Knockouts"], ["blitz", "Opening blitz"]];
  return `<div class="card cphero"><span class="cpbadge done">Finished</span><h2>Total Chess Tour Pilot</h2><div class="cpfacts"><span>${ic("flag")}Budapest</span><span>${ic("clock")}10–20 Nov 2026</span><span>${ic("user")}24 players</span><span>${ic("trophy")}$650,000</span><span>${ic("bolt")}Classical, rapid, blitz</span></div>
    <div class="cppodium">${pod.map(([k, n, l]) => `<button class="cppod p${n}" type="button" data-cpp="${CP_ID[k]}">${cpFace(cpP(CP_ID[k]), "big")}<span class="cpmedal">${n}</span><b>${esc(cpName(cpP(CP_ID[k])))}</b><span class="fine">${l}</span><span class="cpstep"></span></button>`).join("")}</div>
    <p class="fine" style="margin:10px 0 0">Firouzja and Giri won a day each in the final, so it went to Armageddon: Firouzja held a draw with Black and won on draw odds. Caruana beat Vachier-Lagrave for third. ${chLink("https://en.wikipedia.org/wiki/Total_Chess_World_Championship_2026", "Wikipedia")} · ${chLink("https://www.etvbharat.com/en/sports/total-chess-world-championship-tour-pilot-alireza-firouzja-triumphs-in-budapest-enn26112101045", "ETV Bharat")}</p></div>
    <div class="cptabs" role="tablist">${tabs.map(([k, n]) => `<button class="chip ${CH.stage === k ? "on" : ""}" type="button" role="tab" aria-selected="${CH.stage === k}" data-cpstage="${k}">${n}</button>`).join("")}</div><div id="cpBody">${cpStageHTML()}</div>`;
}
function cpStageHTML() {
  if (CH.stage === "groups") return `<p class="fine cphint">${ic("arrow")}Four groups of six, each player meeting the others twice in Fast Classical (3 points a win, 1 a draw). Group winners went to the title bracket. Tap a player for their games.</p><div class="cpgroups">${["A", "B", "C", "D"].map((g) => `<div class="card cpgroup"><h3>Group ${g}</h3>${cpTableHTML(cpTable(cpStage(g).games, { W: 3, D: 1, L: 0 }, TC_GROUPS["Group " + g].map((r) => r[0])), { q: 1 })}</div>`).join("")}</div>`;
  if (CH.stage === "blitz") return `<p class="fine cphint">${ic("arrow")}The opening 9-round blitz Swiss (1 point a win, ½ a draw). Tap a player for their games.</p><div class="card">${cpTableHTML(cpTable(cpStage("blitz").games, { W: 1, D: 0.5, L: 0 }), { q: 1 })}</div>`;
  const names = ["Title bracket (group winners)", "Second places", "Third places", "Fourth places", "Fifth places", "Sixth places"];
  return `<p class="fine cphint">${ic("arrow")}Each group place had its own bracket. A match is two days of 4 blitz, 2 rapid and 1 Fast Classical game, with Armageddon if level. Tap a match for its games.</p><div class="cpbrackets">${cpBrackets().map((b) => `<div class="card cpbracket ${b.k === 1 ? "title" : ""}"><h3>${b.k === 1 ? ic("crown") : ""}${names[b.k - 1]}</h3><div class="cpbr"><div class="cpcol"><span class="cplab2">Semifinals</span>${b.sm.map((m) => cpMatchTile(m, "", m.ids.find((id) => b.inFinal.has(id)))).join("")}</div><div class="cpcol"><span class="cplab2">Final</span>${cpMatchTile(b.fin, "", b.k === 1 ? CP_ID.firouzja : null)}<span class="cplab2">Third place</span>${cpMatchTile(b.third, "", b.k === 1 ? CP_ID.caruana : null)}</div></div></div>`).join("")}</div>`;
}
function cpGameRow(sid, i, me) {
  const st = cpStage(sid), g = st.games[i], opp = g.w === me ? g.b : g.w, r = cpRes(g, me), k = CP_KIND[g.tc] || ["", "clock"];
  return `<button class="cpgame" type="button" data-cpg="${sid}|${i}"><span class="cpres r${r}">${r === "W" ? "Win" : r === "D" ? "Draw" : r === "L" ? "Loss" : "…"}</span><span class="cpcol2">${me ? cpWho(opp) : `${cpWho(g.w)}<span class="fine">v</span>${cpWho(g.b)}`}<span class="fine">${st.name}${g.rd ? " · round " + +g.rd : ""} · ${ic(k[1])}${k[0]} · ${me ? (g.w === me ? "White" : "Black") : g.r.replace("1/2-1/2", "½-½")}</span></span>${me ? eloTag(eloDelta(g, me)) : ""}${ic("arrow")}</button>`;
}
function cpSheet(html) { cpClose(); const m = document.body.appendChild(document.createElement("div")); m.className = "cpov"; m.id = "cpov"; m.innerHTML = `<div class="cpsheet" role="dialog" aria-modal="true"><button class="cpx" type="button" data-cpclose aria-label="Close">×</button>${html}</div>`; requestAnimationFrame(() => m.classList.add("on")); }
function cpClose() { const m = document.getElementById("cpov"); if (m) m.remove(); }
function cpPlayer(id) {
  const p = cpP(id); if (!p) return; const mine = [];
  CP.stages.forEach((s) => s.games.forEach((g, i) => { if (g.w === id || g.b === id) mine.push([s.id, i, g]); }));
  const all = { W: 0, D: 0, L: 0 }; mine.forEach(([, , g]) => { const r = cpRes(g, id); if (r) all[r]++; }); const n = all.W + all.D + all.L;
  const byStage = CP.stages.map((s) => [s, mine.filter((x) => x[0] === s.id).reverse()]).filter(([, l]) => l.length).reverse();   // newest first
  cpSheet(`<div class="cphead">${cpFace(p, "big")}<div><h2>${esc(cpName(p))}</h2><div class="cpmeta">${cpFed(p)}${p.t ? " · " + p.t : ""}${p.y ? " · born " + p.y : ""}</div><div class="cprat">${[["Classical", p.std], ["Rapid", p.rap], ["Blitz", p.blz]].filter((x) => x[1]).map(([k, v]) => `<span><b class="num">${v}</b><small>${k}</small></span>`).join("")}</div></div></div>
    ${n ? `<div class="cpstats"><span><b class="num">${n}</b><small>Games</small></span><span class="sW"><b class="num">${all.W}</b><small>Wins</small></span><span class="sD"><b class="num">${all.D}</b><small>Draws</small></span><span class="sL"><b class="num">${all.L}</b><small>Losses</small></span><span><b class="num">${Math.round((100 * (all.W + all.D / 2)) / n)}%</b><small>Score</small></span></div><div class="fine" style="margin-bottom:4px">Every game, first to last</div><div class="cpstrip">${mine.map(([, , g]) => `<i class="d${cpRes(g, id)}"></i>`).join("")}</div>
    ${byStage.map(([s, l]) => `<h4 class="cpsh">${s.name}<span class="fine">${l.filter((x) => cpRes(x[2], id) === "W").length}W ${l.filter((x) => cpRes(x[2], id) === "D").length}D ${l.filter((x) => cpRes(x[2], id) === "L").length}L</span></h4><div class="cpgames">${l.map(([sid, i]) => cpGameRow(sid, i, id)).join("")}</div>`).join("")}` : `<p class="fine">Did not play in the Total Chess pilot.</p>`}
    ${RK.players[id] ? `<button class="btn cpprof" type="button" data-cpprof="${id}">${ic("user")}Full profile, ratings and history</button>` : ""}${p.cr ? `<p class="fine cpcredit">Photo: ${esc(p.cr.replace(/<[^>]*>/g, ""))}</p>` : ""}`);
}
function cpMatch(key) {
  const [sid, pair] = key.split(":"), ids = pair.split("|"), st = cpStage(sid), m = cpMatches(sid).find((x) => x.key === key); if (!m) return;
  cpSheet(`<div class="cpvsrow sm">${ids.map((id, k) => (k ? '<span class="cpvsbig">VS</span>' : "") + `<button class="cpside" type="button" data-cpp="${id}">${cpFace(cpP(id), "big")}<b>${esc(cpName(cpP(id)))}</b></button>`).join("")}</div><h4 class="cpsh">${st.name}<span class="fine">${m.games.length} games</span></h4><div class="cpgames">${m.games.map((i) => cpGameRow(sid, i, ids[0])).join("")}</div><p class="fine">Results are from ${esc(cpName(cpP(ids[0])))}'s side.</p>`);
}
document.addEventListener("click", (e) => {
  if (st.game !== "champ" && st.game !== "rank") return;
  const t = e.target.closest && e.target.closest("[data-cpv],[data-cpstage],[data-cpp],[data-cpm],[data-cpg],[data-cpclose],.cpov"); if (!t) return;
  if (t.classList.contains("cpov") && e.target !== t) return;
  if (t.dataset.cpclose != null || t.classList.contains("cpov")) return cpClose();
  try { Snd.tick && Snd.tick(); } catch (er) { /* quiet */ }
  if (t.dataset.cpv) { cpClose(); return champPage(t.dataset.cpv); }
  if (t.dataset.cpstage) { CH.stage = t.dataset.cpstage; document.querySelectorAll("[data-cpstage]").forEach((x) => { x.classList.toggle("on", x === t); x.setAttribute("aria-selected", x === t); }); $("#cpBody").innerHTML = cpStageHTML(); return; }
  if (t.dataset.cpp) return cpPlayer(t.dataset.cpp);
  if (t.dataset.cpm) return cpMatch(t.dataset.cpm);
  if (t.dataset.cpg) { const [sid, i] = t.dataset.cpg.split("|"), g = cpStage(sid).games[+i], c = new Chess(); c.load_pgn(g.m, { sloppy: true }); const sans = c.history(); if (sans.length < 2) return; cpClose(); reviewStart(sans, "w", { from: st.game === "rank" ? "rank" : "champ", names: [cpName(cpP(g.w)), cpName(cpP(g.b))], result: g.r }); }
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") cpClose(); if (e.key === "Enter" && st.game === "champ" && e.target.dataset && e.target.dataset.cpp) cpPlayer(e.target.dataset.cpp); });

/* ---------- World rankings and player profiles ----------
   The official FIDE top-100 lists (src/79_chess_ratings.py): open and women, classical, rapid and blitz, with each
   player's monthly FIDE rating history. Photos from Lichess's FIDE API. Profiles add what this site knows: Total Chess
   games (src/78) and the elite-games records behind the lookup. */
const RK = DATA.ratings || { lists: {}, players: {} };
Object.entries(RK.players).forEach(([k, p]) => { p.id = k; if (!CP.players[k]) CP.players[k] = p; });
const RK_LIST = { open: ["open", "open_rapid", "open_blitz"], women: ["women", "women_rapid", "women_blitz"] };
const RK_TC = [["Classical", "std", 1], ["Rapid", "rap", 2], ["Blitz", "blz", 3]];
const RK_TITLES = {   // sourced world titles, as on the Championships page (November 2026)
  "46616543": [["World Champion", "Classical"]], "1503014": [["World Champion", "Rapid"], ["World Champion", "Blitz"], ["World Champion", "Freestyle"]], "12573981": [["Total Chess", "Pilot winner, Budapest 2026"]],
  "8603006": [["Women's World Champion", "Classical"]], "4147103": [["Women's World Champion", "Rapid"]], "13708694": [["Women's World Champion", "Blitz"]],
};
let RKS = { sec: "open", tc: 0, q: "", prof: null, per: 12 };
const RK_PER = [[1, "1 month"], [3, "3 months"], [6, "6 months"], [12, "1 year"], [60, "5 years"]];
const rkCard = (sec) => { const rows = (RK.lists[sec] || []).slice(0, 3); if (!rows.length) return ""; return `<button class="cpcard" type="button" data-rksec="${sec}"><span class="cpbadge info">FIDE top 100</span><span class="cpfaces">${rows.map((r) => cpFace(RK.players[r[1]], "md")).join("")}</span><b class="cpcname">${sec === "open" ? "Men's rankings" : "Women's rankings"}</b><span class="cpmeta">${ic("chart")}Classical, rapid and blitz</span><span class="cpmeta">${ic("clock")}${esc(RK.list || "")}</span><span class="cpwinner">${ic("trophy")}#1 ${esc(cpName(RK.players[rows[0][1]]))} · ${rows[0][2]}</span></button>`; };
const rkAge = (p) => (p.y ? 2026 - p.y : null);
const rkPlace = (fid) => { const out = []; Object.entries(RK.lists).forEach(([k, rows]) => { const r = rows.find((x) => x[1] === fid); if (r) out.push([k, r[0], r[2]]); }); return out; };
const rkLabel = (k) => ({ open: "World", open_rapid: "World rapid", open_blitz: "World blitz", women: "Women", women_rapid: "Women rapid", women_blitz: "Women blitz" }[k] || k);
function rkTrend(p, col = 1, months = 12) { const h = (p.h || []).filter((x) => x[col]); if (h.length < 2) return null; const last = h[h.length - 1], [y, m] = last[0].split("-").map(Number), t = (y * 12 + m - 1) - months, ts = `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`, prev = [...h].reverse().find((x) => x[0] <= ts); return prev ? last[col] - prev[col] : null; }
const rkDelta = (d, lab = "12 months") => (d == null ? `<span class="rkd" title="No rating ${lab} ago">new</span>` : `<span class="rkd ${d > 0 ? "up" : d < 0 ? "dn" : ""}" title="Change over ${lab}">${d > 0 ? "▲" : d < 0 ? "▼" : "•"}${Math.abs(d) || ""}</span>`);

function rankPage(sec, tc) {
  rvStop(); olClose(); clearInterval(st.timer); live = null; cpClose(); st = { game: "rank" }; RKS.prof = null; if (sec) RKS.sec = sec; if (tc != null) RKS.tc = tc;
  const key = RK_LIST[RKS.sec][RKS.tc], rows = RK.lists[key] || [], [tcName, tcKey] = RK_TC[RKS.tc];
  $("#app").className = "fresh";
  $("#app").innerHTML = `<div class="crumbs"><button class="btn ghost" data-go="home">← Menu</button></div><h2 style="font-size:32px">${ic("chart")}World rankings</h2><p class="sub">The official FIDE top 100, ${esc(RK.list || "")}. Tap a player for their profile.</p>
    <div class="rkbar"><div class="chips" role="tablist">${[["open", "Men"], ["women", "Women"]].map(([k, n]) => `<button class="chip ${k === RKS.sec ? "on" : ""}" type="button" data-rksec="${k}">${n}</button>`).join("")}</div><div class="chips">${RK_TC.map(([n], i) => `<button class="chip ${i === RKS.tc ? "on" : ""}" type="button" data-rktc="${i}">${n}</button>`).join("")}</div><div class="chips rkper"><span class="fine">Change over</span>${RK_PER.map(([m, n]) => `<button class="chip ${m === RKS.per ? "on" : ""}" type="button" data-rkper="${m}">${n}</button>`).join("")}</div><input class="t rkq" id="rkQ" placeholder="Find a player" value="${esc(RKS.q)}" autocomplete="off" aria-label="Find a player"></div>
    ${rows.length ? `<div class="rkpod">${rows.slice(0, 3).map((r, i) => { const p = RK.players[r[1]] || {}; return `<button class="rkpc p${i + 1}" type="button" data-rkp="${r[1]}"><span class="rkn">#${r[0]}</span>${cpFace(p, "big")}<b>${esc(cpName(p))}</b><span class="cpmeta">${cpFed(p)}${p.t ? " · " + p.t : ""}</span><span class="rkr num">${r[2]}</span><span class="fine">${tcName}</span></button>`; }).join("")}</div>
    <div class="card rklist" id="rkRows">${rkRows(rows, tcKey)}</div>` : `<div class="card"><p class="fine">This list is not in the data yet.</p></div>`}
    <p class="fine" style="margin-top:10px">Source: ${chLink("https://ratings.fide.com/top_lists.phtml", "FIDE ratings")}; photos via ${chLink("https://lichess.org/fide", "Lichess")} (credits on each profile). “Men” is FIDE's open list, which anyone can enter. ▲▼ is the FIDE rating change over the period you pick.</p>`;
  scrollTo({ top: 0, behavior: "instant" });
}
function rkRows(rows, tcKey) {
  const q = norm(RKS.q || ""), col = { std: 1, rap: 2, blz: 3 }[tcKey];
  const list = rows.filter((r) => !q || norm(cpName(RK.players[r[1]] || {})).includes(q));
  return list.length ? list.map((r) => { const p = RK.players[r[1]] || {}; return `<button class="rkrow ${r[0] <= 10 ? "top" : ""}" type="button" data-rkp="${r[1]}"><span class="rkn num">${r[0]}</span>${cpFace(p)}<span class="rknm"><b>${cpFlag(p)}${esc(cpName(p))}</b><small>${p.t || ""}${rkAge(p) ? " · " + rkAge(p) + " yrs" : ""}${p.fed ? " · " + p.fed : ""}</small></span>${rkDelta(rkTrend(p, col, RKS.per), (RK_PER.find((x) => x[0] === RKS.per) || [])[1])}<span class="rkr num">${r[2]}</span></button>`; }).join("") : `<p class="fine">No player matches “${esc(RKS.q)}”.</p>`;
}

/* the profile */
const rkKey = (n) => norm(n || "").split(/\s+/).filter(Boolean).sort().join(" ");
const LKIDX = (() => { const m = new Map(); LKP.forEach((n, i) => { const k = rkKey(nice(n).replace(/,/g, " ")); if (!m.has(k) || LKN[i] > LKN[m.get(k)]) m.set(k, i); }); return m; })();
function rkChart(p, col) {
  const h = (p.h || []).filter((x) => x[col]); if (h.length < 3) return `<p class="fine">Not enough rating history for a chart.</p>`;
  const W = 640, Hh = 200, vals = h.map((x) => x[col]), lo = Math.floor((Math.min(...vals) - 20) / 50) * 50, hi = Math.ceil((Math.max(...vals) + 20) / 50) * 50;
  const X = (i) => 34 + (i / (h.length - 1)) * (W - 44), Y = (v) => 12 + (1 - (v - lo) / (hi - lo)) * (Hh - 34);
  const line = h.map((x, i) => `${X(i).toFixed(1)},${Y(x[col]).toFixed(1)}`).join(" "), pk = vals.indexOf(Math.max(...vals)), last = h.length - 1;
  const years = [...new Set(h.map((x) => x[0].slice(0, 4)))], step = Math.ceil(years.length / 7), ticks = years.filter((_, i) => i % step === 0).map((y) => [y, h.findIndex((x) => x[0].startsWith(y))]);
  const grid = []; for (let v = lo; v <= hi; v += (hi - lo) > 400 ? 100 : 50) grid.push(v);
  return `<svg class="rkchart" viewBox="0 0 ${W} ${Hh}" role="img" aria-label="Rating history"><defs><linearGradient id="rkg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="var(--gold)" stop-opacity=".35"/><stop offset="1" stop-color="var(--gold)" stop-opacity="0"/></linearGradient></defs>
    ${grid.map((v) => `<line x1="34" x2="${W - 10}" y1="${Y(v)}" y2="${Y(v)}" class="rkgl"/><text x="28" y="${Y(v) + 4}" class="rkax" text-anchor="end">${v}</text>`).join("")}
    ${ticks.map(([y, i]) => `<text x="${X(i)}" y="${Hh - 6}" class="rkax" text-anchor="middle">${y}</text>`).join("")}
    <polygon points="${X(0)},${Hh - 22} ${line} ${X(last)},${Hh - 22}" fill="url(#rkg)"/><polyline points="${line}" class="rkline"/>
    <circle cx="${X(pk)}" cy="${Y(vals[pk])}" r="5" class="rkpk"/><text x="${Math.min(X(pk), W - 60)}" y="${Math.max(Y(vals[pk]) - 10, 12)}" class="rklab" text-anchor="middle">Peak ${vals[pk]}</text>
    <circle cx="${X(last)}" cy="${Y(vals[last])}" r="4" class="rknow"/></svg>`;
}
function rkMilestones(p) {
  const out = (RK_TITLES[p.id] || []).map(([a, b]) => ["crown", a, b, true]);
  const bio = PBIO[norm(cpName(p))]; if (bio && bio.champ && !out.some((x) => x[1] === "World Champion" && x[2] === "Classical")) out.push(["crown", "World Champion", "Classical, past", true]);
  rkPlace(p.id).forEach(([k, r]) => { if (r <= 10) out.push(["trophy", rkLabel(k) + " #" + r, "FIDE " + (RK.list || ""), r === 1]); });
  const h = (p.h || []).filter((x) => x[1]); [2800, 2700].forEach((t) => { const f = h.find((x) => x[1] >= t); if (f && !out.some((x) => x[1].endsWith("club"))) out.push(["bolt", t + " club", "Since " + f[0].slice(0, 4), false]); });
  if (p.peak) out.push(["chart", "Peak " + p.peak, "Classical, " + (p.peakAt || "").replace(/-(\d\d)$/, (m, mm) => " " + ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][+mm]), false]);
  const tc = CP.stages.length && rkTcFinish(p.id); if (tc) out.push(["swords", "Total Chess pilot", tc, tc.startsWith("1st")]);
  if (p.t) out.push(["user", p.t === "GM" ? "Grandmaster" : p.t === "IM" ? "International Master" : p.t === "WGM" ? "Woman Grandmaster" : p.t, "FIDE title", false]);
  return out;
}
function rkTcFinish(fid) { if (!CP.stages.some((s) => s.games.some((g) => g.w === fid || g.b === fid))) return null; const pod = { [CP_ID.firouzja]: "1st, champion", [CP_ID.giri]: "2nd", [CP_ID.caruana]: "3rd", [CP_ID.mvl]: "4th" }; return pod[fid] || "Played"; }
function rkRecent(p) {
  const rows = [];
  CP.stages.forEach((s) => s.games.forEach((g, i) => { if (g.w === p.id || g.b === p.id) rows.push({ d: (g.d || "").replace(/\./g, "-"), ev: "Total Chess · " + s.name, opp: g.w === p.id ? g.b : g.w, r: cpRes(g, p.id), col: g.w === p.id ? "White" : "Black", tc: g.tc, ref: s.id + "|" + i }); }));
  const li = LKIDX.get(rkKey(cpName(p))); if (li != null) LKG.forEach((g) => { if ((g[2] === li || g[3] === li) && g[1]) rows.push({ d: g[1], ev: LKE[g[0]].n, oppName: nice(LKP[g[2] === li ? g[3] : g[2]]), r: resFor(g, li), col: g[2] === li ? "White" : "Black" }); });
  rows.sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : 0)); return { rows: rows.slice(0, 12), li };
}
function profPage(fid) {
  const p = RK.players[fid] || CP.players[fid]; if (!p) return; rvStop(); olClose(); clearInterval(st.timer); live = null; cpClose(); st = { game: "rank", prof: fid }; RKS.prof = fid;
  const places = rkPlace(fid), ms = rkMilestones(p), rec = rkRecent(p), form = rec.rows.slice(0, 10);
  const tiles = RK_TC.map(([n, k, col]) => { const d = rkTrend(p, col); return p[k] ? `<div class="rktile"><small>${n}</small><b class="num">${p[k]}</b>${rkDelta(d)}</div>` : ""; }).join("");
  $("#app").className = "fresh";
  $("#app").innerHTML = `<div class="crumbs"><button class="btn ghost" data-rkback>← Rankings</button></div>
    <div class="card rkhero">${cpFace(p, "big")}<div class="rkhi"><h2>${esc(cpName(p))}</h2><div class="cpmeta">${cpFed(p)}${p.t ? " · " + p.t : ""}${rkAge(p) ? " · " + rkAge(p) + " years old" : ""}</div>
      <div class="rkplaces">${places.length ? places.map(([k, r]) => `<span class="${r <= 3 ? "gold" : ""}">${rkLabel(k)} <b>#${r}</b></span>`).join("") : '<span>Outside the FIDE top 100</span>'}</div><button class="btn ghost h2hbtn" type="button" data-h2ha="${fid}">${ic("swords")}Head to head</button></div></div>
    <div class="rktiles">${tiles}</div>
    <div class="card rkchg"><h3>${ic("chart")}Rating change</h3><table class="rvph"><tr><th></th>${RK_PER.map(([, n]) => `<th>${n}</th>`).join("")}</tr>${RK_TC.filter(([, k]) => p[k]).map(([n, , col]) => `<tr><td>${n}</td>${RK_PER.map(([m]) => { const d = rkTrend(p, col, m); return `<td>${d == null ? '<span class="fine">—</span>' : rkDelta(d)}</td>`; }).join("")}</tr>`).join("")}</table></div>
    <div class="card"><div class="rkch"><h3>${ic("chart")}Rating history</h3><div class="chips">${RK_TC.map(([n], i) => `<button class="chip ${i === 0 ? "on" : ""}" type="button" data-rkch="${i + 1}">${n}</button>`).join("")}</div></div><div id="rkChart">${rkChart(p, 1)}</div></div>
    ${ms.length ? `<h3 class="rksh">${ic("trophy")}Titles and milestones</h3><div class="rkms">${ms.map(([i, a, b, gold]) => `<div class="rkm ${gold ? "gold" : ""}">${ic(i)}<b>${esc(a)}</b><small>${esc(b)}</small></div>`).join("")}</div>` : ""}
    <h3 class="rksh">${ic("clock")}Recent results ${form.length ? `<span class="cpdots big">${form.slice().reverse().map((x) => `<i class="d${x.r}"></i>`).join("")}</span>` : ""}</h3>
    ${rec.rows.length ? `<div class="cpgames">${rec.rows.map((x) => { const o = x.opp ? cpP(x.opp) : null; return `<${x.ref ? `button type="button" data-cpg="${x.ref}"` : "div"} class="cpgame ${x.ref ? "" : "static"}"><span class="cpres r${x.r}">${x.r === "W" ? "Win" : x.r === "D" ? "Draw" : "Loss"}</span><span class="cpcol2">${o ? cpWho(x.opp) : `<span class="cpwho"><span class="cpnm">${esc(x.oppName || "")}</span></span>`}<span class="fine">${esc(x.ev)} · ${x.d} · ${x.col}</span></span>${x.ref ? ic("arrow") : ""}</${x.ref ? "button" : "div"}>`; }).join("")}</div>` : `<p class="fine">No games for this player in the site's records yet.</p>`}
    ${rec.li != null ? `<h3 class="rksh">${ic("eye")}At the biggest events</h3><div class="card" id="rkLk">${lkPlayer(rec.li)}</div>` : ""}
    <p class="fine" style="margin-top:12px">Ratings and history: ${chLink("https://ratings.fide.com/profile/" + fid, "FIDE profile")}.${p.cr ? " Photo: " + esc(p.cr.replace(/<[^>]*>/g, "")) : ""}</p>`;
  countUp($("#app")); scrollTo({ top: 0, behavior: "instant" });
}
document.addEventListener("click", (e) => {
  const t = e.target.closest && e.target.closest("[data-rksec],[data-rktc],[data-rkper],[data-rkp],[data-rkch],[data-rkback],[data-cpprof]"); if (!t) return;
  try { Snd.tick && Snd.tick(); } catch (er) { /* quiet */ }
  if (t.dataset.rksec) return rankPage(t.dataset.rksec);
  if (t.dataset.rktc) return rankPage(null, +t.dataset.rktc);
  if (t.dataset.rkper) { RKS.per = +t.dataset.rkper; return rankPage(); }
  if (t.dataset.rkp) return profPage(t.dataset.rkp);
  if (t.dataset.cpprof) return profPage(t.dataset.cpprof);
  if (t.dataset.rkback != null) return rankPage();
  if (t.dataset.rkch) { document.querySelectorAll("[data-rkch]").forEach((x) => x.classList.toggle("on", x === t)); const p = RK.players[st.prof] || CP.players[st.prof]; $("#rkChart").innerHTML = rkChart(p, +t.dataset.rkch); }
});
document.addEventListener("input", (e) => { if (e.target.id === "rkQ") { RKS.q = e.target.value; const key = RK_LIST[RKS.sec][RKS.tc]; $("#rkRows").innerHTML = rkRows(RK.lists[key] || [], RK_TC[RKS.tc][1]); } });

/* ---------- 2026 tournaments (src/81_chess_events.py): standings, rounds, every game with its rating change ---------- */
const EVD = DATA.events || { events: [], players: {} };
const EVS = [];
/* Public build: the tournaments come in their own file (DATA.eventsFile), fetched just after the page opens, so the first
   screen does not wait for them. Until then the screens that list them say so. */
const EVL = { ok: !DATA.eventsFile, failed: false };
function evAdd(d) { Object.entries(d.players || {}).forEach(([k, p]) => { p.id = k; if (!CP.players[k]) CP.players[k] = p; }); EVS.push(...(d.events || [])); }
function evRepaint() { if (st && st.game === "champ" && (CH.v === "home" || String(CH.v).startsWith("ev:"))) champPage(); }
function evLoad() {
  EVL.failed = false; const sc = document.createElement("script"); sc.src = DATA.eventsFile; sc.async = true;
  sc.onload = () => { evAdd(window.__BK_EV || {}); window.__BK_EV = null; EVL.ok = true; evRepaint(); };
  sc.onerror = () => { sc.remove(); EVL.failed = true; evRepaint(); };
  document.head.appendChild(sc);
}
const evWait = () => (EVL.failed ? `<div class="card"><p>The 2026 tournaments could not be loaded. Check your connection.</p><button class="btn" type="button" data-evretry="1">Try again</button></div>` : `<div class="card"><p class="fine">Loading the 2026 tournaments…</p></div>`);
document.addEventListener("click", (e) => { if (e.target.closest && e.target.closest("[data-evretry]")) { evLoad(); evRepaint(); } });
if (DATA.eventsFile) setTimeout(evLoad, 0); else evAdd(EVD);
const evById = (id) => EVS.find((e) => e.id === id);
/* FIDE rating change for one game: K 10 at 2400+ in classical (20 below), 20 in rapid and blitz; Armageddon is not rated */
function eloDelta(g, me) {
  if (g.r === "*" || g.tc === "armageddon") return null; const white = g.w === me, R = +(white ? g.we : g.be), O = +(white ? g.be : g.we); if (!R || !O) return null;
  const S = g.r === "1/2-1/2" ? 0.5 : (g.r === "1-0") === white ? 1 : 0, d = Math.max(-400, Math.min(400, O - R)), E = 1 / (1 + Math.pow(10, d / 400)), K = g.tc === "classical" ? (R >= 2400 ? 10 : 20) : 20;
  return Math.round(K * (S - E) * 10) / 10;
}
const eloTag = (v) => (v == null ? "" : `<span class="rkd ${v > 0 ? "up" : v < 0 ? "dn" : ""}" title="FIDE rating change for this game">${v > 0 ? "+" : ""}${v.toFixed(1)}</span>`);
const evDates = (e) => { const f = (d) => (d ? new Date(d + "T12:00:00Z").toLocaleDateString([], { day: "numeric", month: "short" }) : ""); return e.from ? `${f(e.from)} – ${f(e.to)} ${e.to ? e.to.slice(0, 4) : ""}` : ""; };
/* a tie on points settled by a playoff: the winner of the last decisive playoff game (a drawn Armageddon goes to Black) */
function evPlayoffWinner(e) { const po = e.games.filter((g) => g.st === "Playoff" && g.r !== "*"); for (let k = po.length - 1; k >= 0; k--) { const g = po[k]; if (g.r === "1-0") return g.w; if (g.r === "0-1") return g.b; if (g.tc === "armageddon") return g.b; } return null; }
const evTop = (e) => { if (e.scoring === "ko") { const st = evKO(e), f = st[st.length - 1], fm = f && f.list.find((m) => m.label === "Final"); if (e.koWin && fm) { const tp = f.list.find((m) => m.label === "Third place"); return [fm.win, fm.ids.find((p) => p !== fm.win), ...(tp ? [tp.win] : [])]; } return [...new Set((f ? f.list : []).flatMap((m) => m.ids))]; } const ids = e.table.map((r) => r[0]), pw = evPlayoffWinner(e); return pw && ids.includes(pw) ? [pw, ...ids.filter((x) => x !== pw)] : ids; };
function evWinner(e) { if (!e.done) return null; if (e.scoring === "ko") { if (!e.koWin) return null; const id = evTop(e)[0]; return id ? cpName(cpP(id)) : null; } const t = e.table; if (!t.length) return null; const pw = evPlayoffWinner(e); if (pw) return cpName(cpP(pw)) + " (playoff)"; const top = t.filter((r) => r[1] === t[0][1]); return top.length === 1 ? cpName(cpP(top[0][0])) : "Shared: " + top.map((r) => cpName(cpP(r[0])).split(" ").pop()).join(", "); }
const evCard = (e) => `<button class="cpcard" type="button" data-cpv="ev:${e.id}"><span class="cpbadge ${e.done ? "done" : "soon"}">${e.done ? "Finished" : "In progress"}</span><span class="cpfaces">${evTop(e).slice(0, 3).map((id) => cpFace(cpP(id), "md")).join("")}</span><b class="cpcname">${esc(e.name)}</b><span class="cpmeta">${ic("flag")}${esc((e.site || "").replace(/,\s*\w\w$/, ""))}</span><span class="cpmeta">${ic("clock")}${evDates(e)}</span>${evWinner(e) ? `<span class="cpwinner">${ic("trophy")}${esc(evWinner(e))}</span>` : ""}</button>`;
const evCards = (sec) => !EVL.ok ? evWait() : EVS.filter((e) => e.sec === sec).sort((a, b) => (a.to < b.to ? 1 : -1)).map(evCard).join("");
function evPage(id) {
  const e = evById(id); if (!e && !EVL.ok) return evWait(); if (!e) return champPage("home"); CH.ev = id; CH.evTab = CH.evTab || "table";
  const ko = e.scoring === "ko", top = evTop(e).slice(0, 3), pod = ko && !e.koWin ? [] : [[top[1], "2"], [top[0], "1"], [top[2], "3"]].filter((x) => x[0]);
  return `<div class="card cphero"><span class="cpbadge ${e.done ? "done" : "soon"}">${e.done ? "Finished" : "In progress"}</span><h2>${esc(e.name)}</h2><div class="cpfacts"><span>${ic("flag")}${esc(e.site || "")}</span><span>${ic("clock")}${evDates(e)}</span><span>${ic("user")}${new Set(e.games.flatMap((g) => [g.w, g.b])).size} players</span><span>${ic("swords")}${e.games.length} games</span></div>
    ${pod.length && e.done ? `<div class="cppodium">${pod.map(([pid, n]) => `<button class="cppod p${n}" type="button" data-evp="${pid}">${cpFace(cpP(pid), "big")}<span class="cpmedal">${n}</span><b>${esc(cpName(cpP(pid)))}</b><span class="fine">${ko ? ["", "Champion", "Runner-up", "Third"][+n] : (e.table.find((r) => r[0] === pid) || [])[1] + " pts"}</span><span class="cpstep"></span></button>`).join("")}</div>` : ""}
    <p class="fine" style="margin:10px 0 0">${esc(e.fmt)} Standings are by points; official tiebreaks are not applied. Games from the ${chLink("https://lichess.org/broadcast", "Lichess broadcast")}.</p></div>
    <div class="cptabs">${(ko ? [["rounds", "Matches"]] : [["table", "Standings"], ["rounds", "Rounds"]]).map(([k, n]) => `<button class="chip ${(ko ? "rounds" : CH.evTab) === k ? "on" : ""}" type="button" data-evtab="${k}">${n}</button>`).join("")}</div><div id="evBody">${ko ? evKOHTML(e) : CH.evTab === "table" ? evTable(e) : evRounds(e)}</div>`;
}
function evTable(e) {
  const first = {}, sum = {}; e.games.forEach((g) => { [g.w, g.b].forEach((p) => { if (!first[p]) first[p] = +(p === g.w ? g.we : g.be); const v = eloDelta(g, p); if (v != null) sum[p] = (sum[p] || 0) + v; }); });
  return `<div class="card"><table class="cpt"><thead><tr><th>#</th><th>Player</th><th title="Rating at the start">Elo</th><th>W</th><th>D</th><th>L</th><th title="Rating change over the event">±</th><th>Pts</th></tr></thead><tbody>${e.table.map(([p, pts, W, D, L], i) => `<tr class="${i === 0 ? "q" : ""}" data-evp="${p}" tabindex="0"><td class="num">${i + 1}</td><td>${cpWho(p)}</td><td class="num">${first[p] || ""}</td><td class="num">${W}</td><td class="num">${D}</td><td class="num">${L}</td><td>${eloTag(sum[p] == null ? null : Math.round(sum[p] * 10) / 10)}</td><td class="num"><b>${pts % 1 ? pts.toFixed(1) : pts}</b></td></tr>`).join("")}</tbody></table></div>`;
}
function evRounds(e) {
  const rounds = [...new Set(e.games.map((g) => (g.st ? g.st + " · " : "") + "Round " + g.rd))];
  const cur = CH.evRound && rounds.includes(CH.evRound) ? CH.evRound : rounds[rounds.length - 1]; CH.evRound = cur;
  const list = e.games.map((g, i) => [g, i]).filter(([g]) => (g.st ? g.st + " · " : "") + "Round " + g.rd === cur);
  return `<div class="chips evrounds">${rounds.map((r) => `<button class="chip ${r === cur ? "on" : ""}" type="button" data-evround="${esc(r)}">${esc(r.replace("Round ", "R"))}</button>`).join("")}</div><div class="cpgames">${list.map(([g, i]) => evGameRow(e, g, i)).join("")}</div>`;
}
function evGameRow(e, g, i) {
  const k = CP_KIND[g.tc] || ["", "clock"], res = g.r === "1/2-1/2" ? "½–½" : g.r === "*" ? "live" : g.r.replace("-", "–");
  return `<button class="evg" type="button" data-cpg="ev:${e.id}|${i}"><span class="evside">${cpWho(g.w)}${eloTag(eloDelta(g, g.w))}</span><span class="evres">${res}<small>${ic(k[1])}${k[0]}</small></span><span class="evside r">${eloTag(eloDelta(g, g.b))}${cpWho(g.b)}</span></button>`;
}
/* knockouts: matches per stage, the match score over every game (classical and tiebreaks), and the winner */
function evKO(e) {
  const stages = []; e.games.forEach((g, i) => { let st = stages.find((x) => x.name === g.st); if (!st) stages.push((st = { name: g.st, m: {} })); const k = [g.w, g.b].sort().join("|"), m = st.m[k] || (st.m[k] = { key: e.id + "§" + g.st + "§" + k, ids: k.split("|"), pts: {}, games: [] }); m.games.push(i); [g.w, g.b].forEach((p) => { m.pts[p] = (m.pts[p] || 0) + (g.r === "1/2-1/2" ? 0.5 : (g.r === "1-0") === (p === g.w) && g.r !== "*" ? 1 : 0); }); m.last = g; });
  stages.forEach((st) => { st.list = Object.values(st.m); st.list.forEach((m) => { const [a, b] = m.ids; m.win = m.pts[a] !== m.pts[b] ? (m.pts[a] > m.pts[b] ? a : b) : null; if (!m.win) { for (let k = m.games.length - 1; k >= 0; k--) { const g = e.games[m.games[k]]; if (g.r === "1-0") { m.win = g.w; break; } if (g.r === "0-1") { m.win = g.b; break; } } } }); });
  const fin = stages[stages.length - 1], semi = stages[stages.length - 2];
  if (fin && semi && fin.list.length === 2) { const sw = new Set(semi.list.map((m) => m.win)); fin.list.sort((x, y) => (y.ids.every((p) => sw.has(p)) ? 1 : 0) - (x.ids.every((p) => sw.has(p)) ? 1 : 0)); fin.list[0].label = "Final"; fin.list[1].label = "Third place"; }
  return stages;
}
function evKOHTML(e) {
  const stages = evKO(e);
  return `<div class="kocols">${stages.map((st) => `<div class="kocol"><span class="cplab2">${esc(st.name)}</span>${st.list.map((m) => `<button class="cpmatch" type="button" data-evm="${esc(m.key)}">${m.label ? `<span class="cplab">${m.label}</span>` : ""}${m.ids.map((p) => { const w = e.koWin && m.win === p; return `<span class="cpmrow ${w ? "win" : ""}">${cpFace(cpP(p))}<span class="cpnm">${cpFlag(cpP(p))}${esc(cpName(cpP(p)))}</span><span class="num kosc">${m.pts[p] % 1 ? m.pts[p].toFixed(1) : m.pts[p]}</span>${w && m.label === "Final" ? ic("trophy") : ""}</span>`; }).join("")}</button>`).join("")}</div>`).join("")}</div>${e.koWin ? "" : '<p class="fine">Match scores count every game equally; the event\'s own scoring weights classical, rapid and blitz differently, so no winner is marked here.</p>'}`;
}
function evMatchSheet(key) {
  const [eid, stn, pair] = key.split("§"), e = evById(eid); if (!e) return; const m = evKO(e).find((x) => x.name === stn).m[pair], [a, b] = m.ids;
  cpSheet(`<div class="cpvsrow sm">${[a, b].map((id, k) => (k ? '<span class="cpvsbig">VS</span>' : "") + `<button class="cpside" type="button" data-cpprof="${RK.players[id] ? id : ""}" ${RK.players[id] ? "" : "disabled"}>${cpFace(cpP(id), "big")}<b>${esc(cpName(cpP(id)))}</b><span class="rktile" style="padding:4px 12px"><b class="num">${m.pts[id] % 1 ? m.pts[id].toFixed(1) : m.pts[id]}</b></span></button>`).join("")}</div><h4 class="cpsh">${esc(e.name)} · ${esc(stn)}${m.label ? " · " + m.label : ""}<span class="fine">${m.games.length} games</span></h4><div class="cpgames">${m.games.map((i) => evGameRow(e, e.games[i], i)).join("")}</div>`);
}
function evPlayer(eid, pid) {
  const e = evById(eid), p = cpP(pid); if (!e || !p) return; const mine = e.games.map((g, i) => [g, i]).filter(([g]) => g.w === pid || g.b === pid);
  const rec = { W: 0, D: 0, L: 0 }; let tot = 0; mine.forEach(([g]) => { const r = cpRes(g, pid); if (r && g.tc !== "armageddon") rec[r]++; const v = eloDelta(g, pid); if (v != null) tot += v; });
  const row = e.table.findIndex((r) => r[0] === pid);
  cpSheet(`<div class="cphead">${cpFace(p, "big")}<div><h2>${esc(cpName(p))}</h2><div class="cpmeta">${cpFed(p)}${p.t ? " · " + p.t : ""}</div><div class="cprat">${row >= 0 ? `<span><b class="num">${row + 1}</b><small>Place</small></span>` : ""}<span><b class="num">${rec.W}-${rec.D}-${rec.L}</b><small>W-D-L</small></span><span><b class="num">${tot > 0 ? "+" : ""}${tot.toFixed(1)}</b><small>Rating</small></span></div></div></div>
    <h4 class="cpsh">${esc(e.name)}<span class="fine">${mine.length} games</span></h4><div class="cpgames">${mine.slice().reverse().map(([g, i]) => { const r = cpRes(g, pid), opp = g.w === pid ? g.b : g.w, kk = CP_KIND[g.tc] || ["", "clock"]; return `<button class="cpgame" type="button" data-cpg="ev:${e.id}|${i}"><span class="cpres r${r}">${r === "W" ? "Win" : r === "D" ? "Draw" : r === "L" ? "Loss" : "…"}</span><span class="cpcol2">${cpWho(opp)}<span class="fine">${g.st ? esc(g.st) + " · " : ""}round ${esc(g.rd)} · ${ic(kk[1])}${kk[0]} · ${g.w === pid ? "White" : "Black"}</span></span>${eloTag(eloDelta(g, pid))}${ic("arrow")}</button>`; }).join("")}</div>
    ${RK.players[pid] ? `<button class="btn cpprof" type="button" data-cpprof="${pid}">${ic("user")}Full profile, ratings and history</button>` : ""}${p.cr ? `<p class="fine cpcredit">Photo: ${esc(p.cr.replace(/<[^>]*>/g, ""))}</p>` : ""}`);
}
document.addEventListener("click", (ev) => {
  if (st.game !== "champ") return; const t = ev.target.closest && ev.target.closest("[data-evtab],[data-evround],[data-evp],[data-evm]"); if (!t) return; if (t.dataset.evm) return evMatchSheet(t.dataset.evm);
  const e = evById(CH.ev); if (!e) return;
  if (t.dataset.evtab) { CH.evTab = t.dataset.evtab; document.querySelectorAll("[data-evtab]").forEach((x) => x.classList.toggle("on", x === t)); $("#evBody").innerHTML = CH.evTab === "table" ? evTable(e) : evRounds(e); return; }
  if (t.dataset.evround) { CH.evRound = t.dataset.evround; $("#evBody").innerHTML = evRounds(e); return; }
  if (t.dataset.evp) return evPlayer(e.id, t.dataset.evp);
});

/* ---------- head-to-head: any two players, every game between them that this site has ---------- */
function h2hGames(a, b) {
  const out = [], pa = cpP(a), pb = cpP(b);
  EVS.forEach((e) => e.games.forEach((g, i) => { if ((g.w === a && g.b === b) || (g.w === b && g.b === a)) out.push({ d: g.d || e.from || "", ev: e.name + (g.st ? " · " + g.st : ""), w: g.w, r: g.r, tc: g.tc, ref: "ev:" + e.id + "|" + i }); }));
  CP.stages.forEach((s) => s.games.forEach((g, i) => { if ((g.w === a && g.b === b) || (g.w === b && g.b === a)) out.push({ d: (g.d || "").replace(/\./g, "-"), ev: "Total Chess · " + s.name, w: g.w, r: g.r, tc: g.tc, ref: s.id + "|" + i }); }));
  const ia = LKIDX.get(rkKey(cpName(pa))), ib = LKIDX.get(rkKey(cpName(pb)));
  if (ia != null && ib != null) LKG.forEach((g) => { if ((g[2] === ia && g[3] === ib) || (g[2] === ib && g[3] === ia)) out.push({ d: g[1] || "", ev: LKE[g[0]].n, w: g[2] === ia ? a : b, r: g[4] === 2 ? "1/2-1/2" : g[4] === 1 ? "1-0" : "0-1", tc: /Blitz/i.test(LKE[g[0]].kind + LKE[g[0]].n) ? "blitz" : /Rapid/i.test(LKE[g[0]].kind + LKE[g[0]].n) ? "rapid" : "classical" }); });
  return out.sort((x, y) => (x.d < y.d ? 1 : -1));
}
function h2hChart(pa, pb) {
  const ha = (pa.h || []).filter((x) => x[1]), hb = (pb.h || []).filter((x) => x[1]); if (ha.length < 3 || hb.length < 3) return "";
  const from = ha[0][0] > hb[0][0] ? ha[0][0] : hb[0][0], A = ha.filter((x) => x[0] >= from), B = hb.filter((x) => x[0] >= from); if (A.length < 3 || B.length < 3) return "";
  const months = [...new Set([...A, ...B].map((x) => x[0]))].sort(), idx = new Map(months.map((m, k) => [m, k])), vals = [...A, ...B].map((x) => x[1]);
  const W = 640, H = 190, lo = Math.floor((Math.min(...vals) - 20) / 50) * 50, hi = Math.ceil((Math.max(...vals) + 20) / 50) * 50, X = (m) => 34 + (idx.get(m) / Math.max(1, months.length - 1)) * (W - 44), Y = (v) => 10 + (1 - (v - lo) / (hi - lo)) * (H - 32);
  const line = (L) => L.map((x) => `${X(x[0]).toFixed(1)},${Y(x[1]).toFixed(1)}`).join(" "), years = [...new Set(months.map((m) => m.slice(0, 4)))], step = Math.ceil(years.length / 7);
  return `<svg class="rkchart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Rating histories">${[lo, (lo + hi) / 2, hi].map((v) => `<line x1="34" x2="${W - 10}" y1="${Y(v)}" y2="${Y(v)}" class="rkgl"/><text x="28" y="${Y(v) + 4}" class="rkax" text-anchor="end">${Math.round(v)}</text>`).join("")}${years.filter((_, k) => k % step === 0).map((y) => `<text x="${X(months.find((m) => m.startsWith(y)))}" y="${H - 6}" class="rkax" text-anchor="middle">${y}</text>`).join("")}<polyline points="${line(A)}" fill="none" stroke="var(--gold)" stroke-width="2.5" stroke-linejoin="round"/><polyline points="${line(B)}" fill="none" stroke="var(--ok)" stroke-width="2.5" stroke-linejoin="round"/></svg><div class="h2hleg"><span><i style="background:var(--gold)"></i>${esc(cpName(pa))}</span><span><i style="background:var(--ok)"></i>${esc(cpName(pb))}</span></div>`;
}
function h2hPage(a, b) {
  const pa = RK.players[a] || cpP(a), pb = RK.players[b] || cpP(b); /* the rankings copy carries the rating history */ if (!pa || !pb) return; rvStop(); olClose(); clearInterval(st.timer); live = null; cpClose(); st = { game: "rank", h2h: [a, b] }; RKS.prof = a;
  const G = h2hGames(a, b), rec = { W: 0, D: 0, L: 0 }; G.forEach((g) => { if (g.r === "*" || g.tc === "armageddon") return; const r = g.r === "1/2-1/2" ? "D" : (g.r === "1-0") === (g.w === a) ? "W" : "L"; rec[r]++; });
  const n = rec.W + rec.D + rec.L, rows = [["Classical", "std"], ["Rapid", "rap"], ["Blitz", "blz"], ["Peak", "peak"]].filter(([, k]) => pa[k] || pb[k]).map(([lab, k]) => [lab, pa[k], pb[k]]);
  const rankOf = (id) => { const r = (RK.lists.open || []).find((x) => x[1] === id) || (RK.lists.women || []).find((x) => x[1] === id); return r ? r[0] : null; };
  rows.push(["World rank", rankOf(a), rankOf(b), true], ["Age", rkAge(pa), rkAge(pb), true]);
  const cell = (v, o, low) => `<td class="${v != null && o != null && v !== o && (low ? v < o : v > o) ? "better" : ""}">${v == null ? "—" : v}</td>`;
  $("#app").className = "fresh";
  $("#app").innerHTML = `<div class="crumbs"><button class="btn ghost" data-rkp="${a}">← ${esc(cpName(pa))}</button></div>
    <div class="card cphero"><h2>Head to head</h2><div class="cpvsrow">${[a, b].map((id, k) => (k ? '<span class="cpvsbig">VS</span>' : "") + `<button class="cpside" type="button" data-rkp="${id}">${cpFace(cpP(id), "big")}<b>${esc(cpName(cpP(id)))}</b><span class="cpmeta">${cpFed(cpP(id))}</span></button>`).join("")}</div>
    ${n ? `<div class="h2hrec"><span class="sW"><b class="num">${rec.W}</b><small>${esc(cpName(pa).split(" ").pop())} wins</small></span><span class="sD"><b class="num">${rec.D}</b><small>Draws</small></span><span class="sL"><b class="num">${rec.L}</b><small>${esc(cpName(pb).split(" ").pop())} wins</small></span></div><div class="h2hbar"><i style="flex:${rec.W || 0.001};background:var(--gold)"></i><i style="flex:${rec.D || 0.001};background:var(--muted)"></i><i style="flex:${rec.L || 0.001};background:var(--ok)"></i></div>` : `<p class="fine">No games between them in this site's records (the 2025 and 2026 events, Total Chess and the elite-games archive).</p>`}</div>
    <div class="card"><table class="rvph h2ht"><tr><th></th><th>${esc(cpName(pa))}</th><th>${esc(cpName(pb))}</th></tr>${rows.map(([l, x, y, low]) => `<tr><td>${l}</td>${cell(x, y, low)}${cell(y, x, low)}</tr>`).join("")}</table></div>
    ${h2hChart(pa, pb) ? `<div class="card" style="margin-top:12px"><h3 style="margin:0 0 4px">${ic("chart")}Classical rating, side by side</h3>${h2hChart(pa, pb)}</div>` : ""}
    ${G.length ? `<h3 class="rksh">${ic("swords")}Their games</h3><div class="cpgames">${G.map((g) => { const r = g.r === "1/2-1/2" ? "D" : g.r === "*" ? "" : (g.r === "1-0") === (g.w === a) ? "W" : "L", k = CP_KIND[g.tc] || ["", "clock"]; return `<${g.ref ? `button type="button" data-cpg="${g.ref}"` : "div"} class="cpgame ${g.ref ? "" : "static"}"><span class="cpres r${r}">${r === "W" ? esc(cpName(pa).split(" ").pop()) : r === "L" ? esc(cpName(pb).split(" ").pop()) : r === "D" ? "Draw" : "…"}</span><span class="cpcol2"><b>${esc(g.ev)}</b><span class="fine">${esc(g.d)} · ${ic(k[1])}${k[0]} · ${esc(cpName(cpP(g.w)))} had White</span></span>${g.ref ? ic("arrow") : ""}</${g.ref ? "button" : "div"}>`; }).join("")}</div>` : ""}`;
  scrollTo({ top: 0, behavior: "instant" });
}
function h2hPick(a) {
  const all = Object.values(RK.players).filter((p) => p.id !== a).sort((x, y) => (y.std || 0) - (x.std || 0));
  cpSheet(`<h3>${ic("swords")}Compare ${esc(cpName(cpP(a)))} with…</h3><input class="t" id="h2hQ" placeholder="Find a player" autocomplete="off" style="width:100%;margin:6px 0 10px"><div class="cpgames" id="h2hL" data-a="${a}">${h2hList(all, "")}</div>`);
  setTimeout(() => { const q = document.getElementById("h2hQ"); if (q) q.focus(); }, 50);
}
const h2hList = (all, q) => all.filter((p) => !q || norm(cpName(p)).includes(norm(q))).slice(0, 40).map((p) => `<button class="cpgame" type="button" data-h2hb="${p.id}">${cpWho(p.id, `<small class="fine"> · ${p.std || ""}</small>`)}${ic("arrow")}</button>`).join("");
document.addEventListener("input", (e) => { if (e.target.id === "h2hQ") { const L = document.getElementById("h2hL"), a = L.dataset.a; L.innerHTML = h2hList(Object.values(RK.players).filter((p) => p.id !== a).sort((x, y) => (y.std || 0) - (x.std || 0)), e.target.value); } });
document.addEventListener("click", (e) => { const t = e.target.closest && e.target.closest("[data-h2ha],[data-h2hb]"); if (!t) return; if (t.dataset.h2ha) return h2hPick(t.dataset.h2ha); const a = document.getElementById("h2hL").dataset.a; return h2hPage(a, t.dataset.h2hb); });

/* ---------- live board for a broadcast (the World Championship): board, eval bar, clocks, moves, Pip ----------
   Lichess puts Stockfish's evaluation and both clocks in every broadcast move ([%eval] [%clk]); the page polls the
   round's PGN every 15 seconds while it is being played. */
function liParse(pgn) {
  const h = Object.fromEntries([...pgn.matchAll(/^\[(\w+) "(.*)"\]$/gm)].map((m) => [m[1], m[2]])), body = pgn.replace(/^\[.*\]$/gm, " "), mv = [];
  for (const m of body.matchAll(/(\{[^}]*\})|(\d+\.(?:\.\.)?)|([^\s{}]+)/g)) {
    if (m[1]) { const L = mv[mv.length - 1]; if (!L) continue; const e = m[1].match(/%eval ([#\-\d.]+)/), c = m[1].match(/%clk ([\d:]+)/); if (e) L.ev = e[1]; if (c) L.clk = c[1]; }
    else if (m[3] && !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(m[3])) mv.push({ san: m[3] });
  }
  return { h, mv };
}
const liCp = (e) => (e == null ? null : e[0] === "#" ? (e[1] === "-" ? -MATE_CP : MATE_CP) : Math.round(parseFloat(e) * 100));
let WL = null;
async function wccLive(tourId, el) {
  if (!el) return; el.innerHTML = `<p class="fine"><span class="spin"></span> Checking the live board…</p>`;
  try {
    const d = await liJson(`${LI}/${tourId}`), rounds = d.rounds || [], now = Date.now();
    const on = rounds.find((r) => r.ongoing), done = rounds.filter((r) => r.finished), next = rounds.find((r) => !r.finished && !r.ongoing && r.startsAt > now);
    const pick = on || done[done.length - 1];
    if (!pick) { const t = next ? next.startsAt - now : 0, dd = Math.floor(t / 864e5), hh = Math.floor((t % 864e5) / 36e5), mm = Math.floor((t % 36e5) / 6e4); el.innerHTML = `<div class="lvsoon">${pipSVG("happy")}<div><b>${next ? esc(next.name) + " starts in" : "No game yet"}</b>${next ? `<div class="lvcount num">${dd}d ${hh}h ${mm}m</div><span class="fine">${new Date(next.startsAt).toLocaleString([], { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}</span>` : ""}<p class="fine">When it starts, this board goes live: moves, clocks, Stockfish's evaluation and Pip's take, every 15 seconds.</p></div></div>`; return; }
    await wccShow(pick.id, pick.name, !!pick.ongoing, el);
  } catch (e) { el.innerHTML = `<p class="fine">Could not reach Lichess for the live board.</p>`; }
}
async function wccShow(roundId, name, ongoing, el, board = 0) {
  clearInterval(WL && WL.timer); const keep = WL && WL.round === roundId && WL.ply != null && WL.ply < WL.g.mv.length ? WL.ply : null;
  const txt = await (await fetch(`${LI}/round/${roundId}.pgn`)).text(), games = txt.split(/\n\n(?=\[Event )/).map((x) => x.trim()).filter(Boolean).map(liParse);
  if (!games.length) { el.innerHTML = `<p class="fine">${esc(name)}: no moves yet.</p>`; return; }
  WL = { round: roundId, name, ongoing, games, board: Math.min(board, games.length - 1), el, timer: null }; WL.g = WL.games[WL.board]; WL.ply = keep != null ? keep : null;
  wccPaint();
  if (ongoing) WL.timer = setInterval(() => { if (!document.body.contains(el)) return clearInterval(WL.timer); wccShow(roundId, name, true, el, WL.board).catch(() => {}); }, 15000);
}
function wccPaint() {
  const { g, el } = WL, N = g.mv.length, ply = WL.ply == null ? N : WL.ply, c = new Chess(), fens = [c.fen()], moves = [];
  for (const m of g.mv) { const r = c.move(m.san, { sloppy: true }); if (!r) break; moves.push(r); fens.push(c.fen()); }
  const show = new Chess(fens[Math.min(ply, fens.length - 1)]), cur = g.mv[ply - 1], cp = cur ? liCp(cur.ev) : 20, W = cp == null ? 50 : wpct(cp);
  const prev = ply > 1 ? liCp(g.mv[ply - 2].ev) : 20, white = ply % 2 === 1, pov = (x) => (white ? x : 100 - x), loss = cur && cp != null && prev != null ? Math.max(0, pov(wpct(prev)) - pov(wpct(cp))) : 0;
  const cls = !cur ? "start" : cur.san.endsWith("#") ? "mate" : loss < 2 ? "good" : loss < 6 ? "excellent" : loss < 11 ? "inaccuracy" : loss < 21 ? "mistake" : "blunder";
  const clkOf = (side) => { for (let k = ply - 1; k >= 0; k--) if ((k % 2 === 0) === (side === "White") && g.mv[k].clk) return g.mv[k].clk; return ""; };
  const who = (k) => { const id = g.h[k + "FideId"], p = id ? cpP(id) : null; return `<div class="lvp">${p ? cpFace(p) : ""}<b>${esc(p ? cpName(p) : (g.h[k] || k))}</b>${g.h[k + "Elo"] ? `<small class="fine">${g.h[k + "Elo"]}</small>` : ""}<span class="lvclk num">${esc(clkOf(k))}</span></div>`; };
  const res = g.h.Result && g.h.Result !== "*" ? g.h.Result.replace("1/2-1/2", "½–½") : WL.ongoing ? "LIVE" : "";
  el.innerHTML = `<div class="lvhead"><b>${esc(WL.name)}</b>${res ? `<span class="lvbadge ${res === "LIVE" ? "on" : ""}">${res === "LIVE" ? "● LIVE" : res}</span>` : ""}${WL.games.length > 1 ? `<div class="chips">${WL.games.map((x, k) => `<button class="chip ${k === WL.board ? "on" : ""}" type="button" data-lvb="${k}">${esc((x.h.White || "").split(",")[0])}–${esc((x.h.Black || "").split(",")[0])}</button>`).join("")}</div>` : ""}</div>
    <div class="lvgrid"><div>${who("Black")}<div class="rvbd"><div class="evv" title="Stockfish's evaluation, from the broadcast"><i style="height:${W}%"></i><b class="evl ${W >= 50 ? "bot onw" : "top onb"}">${cur && cur.ev ? (cur.ev[0] === "#" ? "M" + cur.ev.replace("#", "").replace("-", "") : (cp > 0 ? "+" : "") + (cp / 100).toFixed(1)) : "0.0"}</b></div><div class="lvwrap">${boardHTML(show, { last: ply ? [moves[ply - 1].from, moves[ply - 1].to] : null })}</div></div>${who("White")}
    <div class="rvbtns"><button class="btn ghost" data-lvp="0" type="button">⏮</button><button class="btn ghost" data-lvp="${ply - 1}" type="button">◀</button><button class="btn ghost" data-lvp="${ply + 1}" type="button">▶</button><button class="btn" data-lvp="${N}" type="button">${WL.ongoing ? "Latest" : "⏭"}</button></div></div>
    <div><div class="pipbox">${pipSVG(PIP_MOOD[cls] || "calm")}<div class="pipsay"><b>${esc(coachName())}</b>${esc(cur ? `${Math.ceil(ply / 2)}${white ? "." : "..."} ${cur.san}. ` + pipPick(cls, ply) : PIP.start[1])}</div></div>
    <div class="rvlist lvmoves">${Array.from({ length: Math.ceil(N / 2) }, (_, k) => `<div class="rvrow"><span class="n">${k + 1}</span>${[0, 1].map((s) => { const p = k * 2 + s + 1; return p <= N ? `<span class="m ${p === ply ? "cur" : ""}" data-lvp="${p}">${esc(g.mv[p - 1].san)}</span>` : "<span></span>"; }).join("")}</div>`).join("")}</div>
    <div class="row" style="margin-top:10px">${N > 1 ? `<button class="btn" data-lvrev type="button">${ic("chart")}Full review</button>` : ""}${!show.game_over() ? `<button class="btn ghost" data-lvplay type="button">${ic("robot")}Play from here vs Stockfish</button>` : ""}</div></div></div>`;
  const ml = el.querySelector(".lvmoves .cur"); if (ml) ml.scrollIntoView({ block: "nearest" });
}
document.addEventListener("click", (e) => {
  if (!WL || !WL.el || !document.body.contains(WL.el)) return; const t = e.target.closest && e.target.closest("[data-lvp],[data-lvb],[data-lvrev],[data-lvplay]"); if (!t || !WL.el.contains(t)) return;
  if (t.dataset.lvp != null) { WL.ply = Math.max(0, Math.min(WL.g.mv.length, +t.dataset.lvp)); if (WL.ply === WL.g.mv.length) WL.ply = null; return wccPaint(); }
  if (t.dataset.lvb != null) { WL.board = +t.dataset.lvb; WL.g = WL.games[WL.board]; WL.ply = null; return wccPaint(); }
  if (t.dataset.lvplay != null) { clearInterval(WL.timer); const c = new Chess(); const n = WL.ply == null ? WL.g.mv.length : WL.ply; for (let k = 0; k < n; k++) if (!c.move(WL.g.mv[k].san, { sloppy: true })) break; st.clock = 0; return aiStart(6, c.turn(), c.fen()); }
  if (t.dataset.lvrev != null) { clearInterval(WL.timer); const g = WL.g, c = new Chess(); const sans = []; for (const m of g.mv) { if (!c.move(m.san, { sloppy: true })) break; sans.push(m.san); } reviewStart(sans, "w", { from: "champ", names: [g.h.White || "White", g.h.Black || "Black"], result: g.h.Result }); }
});

/* ---------- Simulate a match: you against anyone, 1,000 games ----------
   Win chances come from the Elo formula; draw rates come from real games at the same level, speed and rating gap
   (src/84: 810,453 Lichess games for club level, elite events above 2600). Lichess, chess.com and FIDE ratings are
   different scales, so a number is treated as a number. */
const SIMT = (DATA.sim || { table: {} }).table;
const SIM_TC = [["Classical", "std", "Classical"], ["Rapid", "rap", "Rapid"], ["Blitz", "blz", "Blitz"]];
let SIM = { tc: 0, me: null, opp: null, res: null };
function simCell(speed, avg, gapAbs) {
  const t = SIMT[speed] || {}, gaps = [800, 500, 250, 100, 0], gb = String(gaps.find((g) => g <= gapAbs) || 0), pts = [];
  Object.entries(t).forEach(([bd, row]) => { const c = row[gb] || row[Object.keys(row).sort((a, b) => Math.abs(+a - +gb) - Math.abs(+b - +gb))[0]]; if (c) pts.push([+bd + 100, c[2]]); });
  pts.sort((a, b) => a[0] - b[0]); if (!pts.length) return 0.06;
  if (avg <= pts[0][0]) return pts[0][1]; if (avg >= pts[pts.length - 1][0]) return pts[pts.length - 1][1];
  for (let k = 1; k < pts.length; k++) if (avg <= pts[k][0]) { const [a0, d0] = pts[k - 1], [a1, d1] = pts[k]; return d0 + (d1 - d0) * (avg - a0) / (a1 - a0); }
  return 0.06;
}
function simProbs(me, opp, speed, meWhite) {
  const adv = meWhite ? 20 : -20, E = 1 / (1 + Math.pow(10, (opp - me - adv) / 400)), D = Math.min(simCell(speed, (me + opp) / 2, Math.abs(me - opp)), 2 * Math.min(E, 1 - E));
  return [Math.max(0, E - D / 2), D, Math.max(0, 1 - E - D / 2)];
}
function simRun(me, opp, speed, n = 1000) {
  const out = []; let W = 0, D = 0, L = 0;
  for (let k = 0; k < n; k++) { const [w, d] = simProbs(me, opp, speed, k % 2 === 0), r = Math.random(); const x = r < w ? "W" : r < w + d ? "D" : "L"; out.push(x); if (x === "W") W++; else if (x === "D") D++; else L++; }
  const reps = []; for (let k = 0; k < 300; k++) { let w = 0; for (let j = 0; j < n; j++) { const [pw] = simProbs(me, opp, speed, j % 2 === 0); if (Math.random() < pw) w++; } reps.push(w); } reps.sort((a, b) => a - b);
  return { out, W, D, L, lo: reps[Math.floor(reps.length * 0.05)], hi: reps[Math.floor(reps.length * 0.95)], exp: Math.round(n * (simProbs(me, opp, speed, true)[0] + simProbs(me, opp, speed, false)[0]) / 2) };
}
async function simFetch(site, user, key) {
  user = user.trim(); if (!/^[\w-]{2,30}$/.test(user)) return { error: "That doesn't look like a username." };
  try {
    if (site === "li") { const r = await fetch(`https://lichess.org/api/user/${encodeURIComponent(user)}`); if (!r.ok) throw 0; const j = await r.json(), p = j.perfs || {}; const v = (p[{ std: "classical", rap: "rapid", blz: "blitz" }[key]] || p.rapid || p.blitz || {}).rating; return v ? { name: j.username, rating: v, note: "Lichess" } : { error: "No rating in that time control." }; }
    const r = await fetch(`https://api.chess.com/pub/player/${encodeURIComponent(user.toLowerCase())}/stats`); if (!r.ok) throw 0; const j = await r.json(), k = { std: "chess_rapid", rap: "chess_rapid", blz: "chess_blitz" }[key], v = ((j[k] || j.chess_rapid || j.chess_blitz || {}).last || {}).rating; return v ? { name: user, rating: v, note: "chess.com" } : { error: "No rating in that time control." };
  } catch (e) { return { error: "Could not find that player." }; }
}
function simPage() {
  rvStop(); clearInterval(st.timer); live = null; st = { game: "sim" }; const [tcName, tcKey] = SIM_TC[SIM.tc];
  const side = (who, label) => { const p = who && who.fid ? cpP(who.fid) || RK.players[who.fid] : null; return `<div class="simside"><span class="cprole">${label}</span>${p ? cpFace(p, "big") : `<span class="cpf big" data-i="${who ? esc((who.name || "?").slice(0, 2).toUpperCase()) : "?"}"></span>`}<b>${who ? esc(who.name) : "Not picked yet"}</b>${who ? `<span class="rkr num">${who.rating}</span><span class="fine">${esc(who.note || tcName)}</span>` : ""}</div>`; };
  $("#app").className = "fresh";
  $("#app").innerHTML = `<div class="crumbs"><button class="btn ghost" data-go="games">← Games</button></div><div class="card cphero"><h2>${ic("swords")}Simulate a match</h2><p class="sub">Pick an opponent, from the world's top 100 or any Lichess or chess.com player, and play 1,000 games against them in a second.</p>
    <div class="chips" style="justify-content:center">${SIM_TC.map(([n], i) => `<button class="chip ${i === SIM.tc ? "on" : ""}" type="button" data-simtc="${i}">${n}</button>`).join("")}</div>
    <div class="cpvsrow">${side(SIM.me, "You")}<span class="cpvsbig">VS</span>${side(SIM.opp, "Opponent")}</div>
    <div class="simgo"><button class="btn" type="button" id="simGo" ${SIM.me && SIM.opp ? "" : "disabled"}>${ic("bolt")}Play 1,000 games</button></div></div>
    <div id="simOut"></div>
    <div class="simpick"><div class="card"><h3>${ic("user")}You</h3><div class="row"><input class="t" id="simMeR" aria-label="Your rating" type="number" min="100" max="3500" placeholder="Your rating" value="${SIM.me ? SIM.me.rating : ""}" style="max-width:140px"><button class="btn ghost" type="button" data-simme="num">Use this rating</button></div><p class="fine">Or fetch it:</p><div class="row"><input class="t" id="simMeU" aria-label="Your Lichess or chess.com username" placeholder="Your username" value="${esc((impUser() || {}).user || "")}" style="flex:1;min-width:120px"><button class="chip" type="button" data-simme="li">Lichess</button><button class="chip" type="button" data-simme="cc">Chess.com</button></div><p class="fine" id="simMeMsg"></p></div>
    <div class="card"><h3>${ic("trophy")}Opponent</h3><div class="row"><input class="t" id="simOppU" aria-label="Opponent's Lichess or chess.com username" placeholder="Any username" style="flex:1;min-width:120px"><button class="chip" type="button" data-simopp="li">Lichess</button><button class="chip" type="button" data-simopp="cc">Chess.com</button></div><p class="fine" id="simOppMsg"></p><input class="t" id="simQ" aria-label="Search for a player" placeholder="Or find a top-100 player" autocomplete="off" style="width:100%;margin:6px 0"><div class="cpgames simlist" id="simList">${simList("")}</div></div></div>
    <p class="fine" style="margin-top:10px">How it works: your chances in each game come from the Elo formula (with a small edge for White, colours alternating); draw rates come from real games at the same level, speed and rating gap (810,453 Lichess games, plus elite events above 2600). Lichess, chess.com and FIDE ratings are different scales, so mixing them is only a rough guide.</p>`;
  if (SIM.res) simShow();
}
const simList = (q) => { const [, k] = SIM_TC[SIM.tc], rows = [...(RK.lists[{ std: "open", rap: "open_rapid", blz: "open_blitz" }[k]] || []), ...(RK.lists[{ std: "women", rap: "women_rapid", blz: "women_blitz" }[k]] || [])]; const seen = new Set(); return rows.filter((r) => { if (seen.has(r[1])) return false; seen.add(r[1]); const p = RK.players[r[1]]; return p && (!q || norm(cpName(p)).includes(norm(q))); }).sort((a, b) => b[2] - a[2]).slice(0, 30).map((r) => `<button class="cpgame" type="button" data-simfide="${r[1]}">${cpWho(r[1], `<small class="fine"> · ${r[2]}</small>`)}${ic("arrow")}</button>`).join(""); };
function simShow() {
  const el = $("#simOut"), R = SIM.res; if (!el || !R) return; const me = SIM.me, op = SIM.opp, mePts = R.W + R.D / 2;
  const verdict = R.W === 0 && R.D === 0 ? `A player rated ${me.rating} loses all 1,000 games against ${op.rating}.` : `A player rated ${me.rating} would win about ${R.exp} of 1,000 games against ${op.rating}${R.lo !== R.hi ? ` (anywhere from ${R.lo} to ${R.hi} in 9 matches out of 10)` : ""}.`;
  const mood = mePts > 500 ? "wow" : mePts > 300 ? "happy" : mePts > 50 ? "calm" : "sad";
  el.innerHTML = `<div class="card simres"><div class="simnums"><span class="sW"><b class="num" data-to="${R.W}">0</b><small>Wins</small></span><span class="sD"><b class="num" data-to="${R.D}">0</b><small>Draws</small></span><span class="sL"><b class="num" data-to="${R.L}">0</b><small>Losses</small></span></div>
    <div class="h2hbar"><i style="flex:${R.W || 0.001};background:var(--ok)"></i><i style="flex:${R.D || 0.001};background:var(--muted)"></i><i style="flex:${R.L || 0.001};background:var(--bad)"></i></div>
    <div class="simgrid" id="simGrid"></div><p class="sub" style="text-align:center;margin:10px 0 0"><b>${esc(verdict)}</b></p>
    <div class="pipbox" style="margin-top:10px">${pipSVG(mood)}<div class="pipsay"><b>${esc(coachName())}</b>${esc(simLine(mePts, op))}</div></div></div>`;
  const g = $("#simGrid"); let k = 0; const step = () => { if (!g || !document.body.contains(g)) return; let h = ""; for (let j = 0; j < 50 && k < R.out.length; j++, k++) h += `<i class="r${R.out[k]}"></i>`; g.insertAdjacentHTML("beforeend", h); if (k < R.out.length) requestAnimationFrame(step); }; step();
  el.querySelectorAll("[data-to]").forEach((b) => { const to = +b.dataset.to, t0 = performance.now(); (function f(t) { const q = Math.min(1, (t - t0) / 900); b.textContent = Math.round(to * (1 - Math.pow(1 - q, 3))); if (q < 1) requestAnimationFrame(f); })(t0); });
  if (mePts > 500) CFX.end(true);
}
function simLine(pts, op) {
  if (pts >= 700) return "You'd crush them. Maybe it's time to find a tougher opponent. Or a mirror.";
  if (pts >= 500) return "You'd come out on top. Not by much, but a win is a win.";
  if (pts >= 300) return "A real fight. You'd take plenty of games off them. That's how you get better.";
  if (pts >= 50) return "Tough. But every win in there is a story you'd tell for years.";
  if (pts >= 1) return `A handful of games out of a thousand. Against ${op.name}, honestly, that's something.`;
  return "Zero. Not one. But every player at the top started exactly where you are now.";
}
document.addEventListener("click", async (e) => {
  if (st.game !== "sim") return; const t = e.target.closest && e.target.closest("[data-simtc],[data-simme],[data-simopp],[data-simfide],#simGo"); if (!t) return; const [, key] = SIM_TC[SIM.tc];
  if (t.dataset.simtc) { SIM.tc = +t.dataset.simtc; SIM.res = null; if (SIM.opp && SIM.opp.fid) { const p = RK.players[SIM.opp.fid]; const k2 = SIM_TC[SIM.tc][1]; if (p && p[k2]) SIM.opp.rating = p[k2]; } return simPage(); }
  if (t.dataset.simme) { const m = $("#simMeMsg"); if (t.dataset.simme === "num") { const v = +$("#simMeR").value; if (!(v >= 100 && v <= 3500)) { m.textContent = "Type a rating between 100 and 3500."; return; } SIM.me = { name: "You", rating: v, note: "your rating" }; SIM.res = null; return simPage(); } m.textContent = "Looking it up…"; const r = await simFetch(t.dataset.simme, $("#simMeU").value, key); if (r.error) { m.textContent = r.error; return; } SIM.me = { name: r.name, rating: r.rating, note: r.note }; SIM.res = null; return simPage(); }
  if (t.dataset.simopp) { const m = $("#simOppMsg"); m.textContent = "Looking it up…"; const r = await simFetch(t.dataset.simopp, $("#simOppU").value, key); if (r.error) { m.textContent = r.error; return; } SIM.opp = { name: r.name, rating: r.rating, note: r.note }; SIM.res = null; return simPage(); }
  if (t.dataset.simfide) { const p = RK.players[t.dataset.simfide]; SIM.opp = { fid: t.dataset.simfide, name: cpName(p), rating: p[key] || p.std, note: "FIDE " + SIM_TC[SIM.tc][0].toLowerCase() }; SIM.res = null; return simPage(); }
  if (t.id === "simGo") { if (!SIM.me || !SIM.opp) return; SIM.res = simRun(SIM.me.rating, SIM.opp.rating, SIM_TC[SIM.tc][2]); try { Snd.tick(); } catch (er) { /* quiet */ } simShow(); $("#simOut").scrollIntoView({ behavior: "smooth", block: "start" }); }
});
document.addEventListener("input", (e) => { if (e.target.id === "simQ") $("#simList").innerHTML = simList(e.target.value); });

/* ---------- Learn: an opening explorer (Lichess masters database, live) and short lessons with your coach ---------- */
const OPST = DATA.openstats || {};
let EX = { sans: [], cache: {} };
function learnPage() {
  rvStop(); clearInterval(st.timer); live = null; st = { game: "learn" }; $("#app").className = "fresh";
  $("#app").innerHTML = `<div class="crumbs"><button class="btn ghost" data-go="home">← Menu</button></div><h2 style="font-size:32px">${ic("book")}Learn</h2><div class="pipbox">${pipSVG("happy")}<div class="pipsay"><b>${esc(coachName())}</b>${esc(LESSON_HELLO[coachId()] || LESSON_HELLO.pip)}</div></div>
    <div class="cpgrid"><button class="cpcard gpk" type="button" data-go="explorer"><span class="gpki">${ic("compass")}</span><b class="cpcname">Opening explorer</b><span class="fine">Step through any opening and see how masters and club players score with each move, with a fun fact for the big ones.</span></button>
    <button class="cpcard gpk" type="button" data-go="et"><span class="gpki">${ic("crown")}</span><b class="cpcname">Endgame trainer</b><span class="fine">Seven endings every player should know, against Stockfish at full strength. Win them, or hold the draw.</span>${(() => { const n = (typeof ETS !== "undefined" ? ETS : []).filter((e) => store.get("eg_" + e.id, 0)).length; return n ? `<span class="cpwinner">${ic("trophy")}${n} mastered</span>` : '<span class="cpwinner">New</span>'; })()}</button>
    <button class="cpcard gpk" type="button" data-go="famous"><span class="gpki">${ic("book")}</span><b class="cpcname">Guess the famous game</b><span class="fine">Sit in Morphy's chair at the opera, or Fischer's at 13. Guess every move of a classic.</span><span class="cpwinner">New</span></button>
    ${LESSONS.map((l, k) => `<button class="cpcard gpk" type="button" data-lesson="${k}"><span class="gpki">${ic(l.ic)}</span><b class="cpcname">${l.name}</b><span class="fine">${l.tag}</span>${store.get("lesson_" + l.id, 0) ? `<span class="cpwinner">${ic("trophy")}Done: ${store.get("lesson_" + l.id, 0)}/3</span>` : ""}</button>`).join("")}</div>`;
  scrollTo({ top: 0, behavior: "instant" });
}
const LESSON_HELLO = { pip: "Every master started by learning one trick at a time. Pick one. I'll walk it with you.", vera: "Lessons, darling. Short ones. Pick a topic and do try to keep up.", bea: "Choose a lesson. We'll go slowly, and you'll see more than you think." };
const LESSONS = [
  { id: "fork", theme: "fork", ic: "swords", name: "Forks", tag: "One piece attacks two things at once.", intro: "A fork is one piece attacking two things at once. Knights are the kings of forks. Find the move that hits two targets." },
  { id: "pin", theme: "pin", ic: "target", name: "Pins", tag: "Pin a piece to something more valuable behind it.", intro: "A pin freezes a piece, because moving it would expose something more valuable behind it. Find the pin, or use it." },
  { id: "skewer", theme: "skewer", ic: "arrow", name: "Skewers", tag: "Attack the big piece; win the one behind it.", intro: "A skewer is a pin turned around. Attack the valuable piece first, and when it moves, take what was behind it." },
  { id: "disc", theme: "discoveredAttack", ic: "eye", name: "Discovered attacks", tag: "Move one piece to unleash another.", intro: "Move one piece out of the way, and the piece behind it attacks. Two threats from one move. Look for the hidden line." },
  { id: "backrank", theme: "backRankMate", ic: "crown", name: "Back-rank mates", tag: "When the king is trapped behind its own pawns.", intro: "A king hiding behind its own pawns can be mated on the back rank. Find the rook or queen that lands there." },
  { id: "mate1", theme: "mateIn1", ic: "crown", name: "Mate in one", tag: "Find the checkmate. One move.", intro: "Checkmate in one move. Look at every check first. One of them ends the game." },
  { id: "mate2", theme: "mateIn2", ic: "crown", name: "Mate in two", tag: "A forcing move, then checkmate.", intro: "Mate in two. Start with a check or a sacrifice that leaves no choice, then finish it." },
  { id: "sac", theme: "sacrifice", ic: "bolt", name: "Sacrifices", tag: "Give something up to get more back.", intro: "Sometimes you have to give something up to get what you want. Find the sacrifice that breaks the position open." },
  { id: "hang", theme: "hangingPiece", ic: "warn", name: "Free pieces", tag: "Spot what your opponent left unprotected.", intro: "Before anything clever, check for free pieces. Something is unprotected. Take it." },
  { id: "deflect", theme: "deflection", ic: "arrow", name: "Deflection", tag: "Pull a defender away from its job.", intro: "A defender can only do one job. Pull it away with a check or a capture, and what it guarded falls." },
  { id: "promo", theme: "promotion", ic: "crown", name: "Promotion", tag: "Push the pawn all the way.", intro: "A pawn that reaches the end becomes a queen. Usually. Find the way to promote, or to stop it." },
  { id: "pawneg", theme: "pawnEndgame", ic: "puzzle", name: "Pawn endgames", tag: "Kings and pawns, where every tempo counts.", intro: "In pawn endgames, every single move counts. Count carefully, use your king, and look for the breakthrough." },
];
function lessonStart(k) {
  const L = LESSONS[k], pool = PZ.filter((p) => p.themes.includes(L.theme)), pick = [1000, 1400, 1800].map((t) => pool.slice().sort((a, b) => Math.abs(a.rating - t) - Math.abs(b.rating - t))[Math.floor(Math.random() * 4)]).filter(Boolean);
  st = { game: "lesson", L, k, set: pick, i: 0, ok: 0 }; pipSay(L.intro); lessonNext();
}
function lessonNext() { puzzleLoad(st.set[st.i]); st.msg = ""; puzzlePaint(); }
function lessonAfter(pz) {
  st.ok += pz.ok ? 1 : 0; st.i++; const done = st.i >= st.set.length;
  if (done) { store.set("lesson_" + st.L.id, Math.max(store.get("lesson_" + st.L.id, 0), st.ok)); if (st.ok === 3) Snd.end(true); }
  const line = pz.ok ? pipPick(st.ok === 3 && done ? "great_game" : "best", st.i) : pipPick("mistake", st.i);
  liveRender(backRow(st.L.name, st.L.ic, `Puzzle ${Math.min(st.i, 3)} of 3 · ${st.ok} solved`) + `<div class="pipbox">${pipSVG(pz.ok ? "wow" : "sad")}<div class="pipsay"><b>${esc(coachName())}</b>${esc(pz.ok ? line : (st.msg || "") + " " + line)}</div></div>`, `<div class="row">${done ? `<b>${st.ok} of 3.</b><button class="btn" data-lesson="${st.k}" type="button">Again</button><button class="btn ghost" data-go="learn" type="button">All lessons</button>` : `<button class="btn" id="lsnNext" type="button">Next puzzle</button>`}</div>`);
  pipSay(line);
}
const exChess = () => { const c = new Chess(); EX.sans.forEach((m) => c.move(m)); return c; };
const exLast = (c) => { const h = c.history({ verbose: true }), m = h[h.length - 1]; return m ? [m.from, m.to] : null; };
const exNum = (k) => (k % 2 === 0 ? `${k / 2 + 1}.` : "");
async function exFetch(fen) {
  let d = EX.cache[fen]; if (d) return d;
  try { const r = await fetch(`https://explorer.lichess.org/masters?fen=${encodeURIComponent(fen)}&moves=12&topGames=4`); d = r.ok ? await r.json() : null; if (d) EX.cache[fen] = d; } catch (e) { d = null; }
  return d;
}
/* the story tabs: where the name comes from, the idea, the main line (watch it or step into it), fun facts and a famous game */
function exStoryHTML(S) {
  if (!S) return ""; const tab = EX.tab || "name", line = S.line.split(" "), on = EX.sans.length <= line.length && EX.sans.every((m, k) => m === line[k]), G = S.game && OPEN_GAMES[S.game], fk = (EX.fact || 0) % S.facts.length;
  const tabs = [["name", "book", "The name"], ["idea", "bulb", "The idea"], ["line", "arrow", "Main line"], ["facts", "star", `Fun facts`]].concat(G ? [["game", "trophy", "Famous game"]] : []);
  let body;
  if (tab === "name") body = `<p>${esc(S.origin)}</p>`;
  else if (tab === "idea") body = `<p>${esc(S.idea)}</p>`;
  else if (tab === "line") body = `<div class="exml">${line.map((m, k) => `<button type="button" class="exmv ${on && k < EX.sans.length ? "done" : ""} ${on && k === EX.sans.length ? "next" : ""}" data-ex="to:${k + 1}">${exNum(k) ? `<small>${exNum(k)}</small>` : ""}${esc(m)}</button>`).join("")}</div><p class="fine">${on ? (EX.sans.length >= line.length ? "You are at the end of the main line. From here, masters go their own way: check the moves on the right." : `The highlighted move is next. ${line.length - EX.sans.length} moves of theory to go.`) : "You have left this main line. Tap any move to jump back into it."}</p><div class="row"><button class="btn" type="button" data-ex="play">${ic("arrow")}${EX.timer ? "Pause" : on && EX.sans.length >= line.length ? "Replay the main line" : on && EX.sans.length ? "Keep playing it" : "Play the main line"}</button></div>`;
  else if (tab === "facts") body = `<div class="exfact" key="${fk}"><b class="exfn">${fk + 1}/${S.facts.length}</b><p>${esc(S.facts[fk])}</p></div>${S.facts.length > 1 ? `<button class="btn ghost" type="button" data-ex="fact">${ic("star")}Another one</button>` : ""}`;
  else if (tab === "game" && G) body = `<div class="exgame"><div class="exgt">${ic("trophy")}<div><b>${esc(G.title)}</b><span class="fine">${esc(G.who)} · ${esc(G.when)}</span></div></div><p>${esc(G.note)}</p><div class="row"><button class="btn" type="button" data-ex="game:${S.game}">${ic("chart")}Replay it with the coach</button><button class="btn ghost" type="button" data-ex="gamehere:${S.game}">${ic("arrow")}Play it on this board</button></div></div>`;
  return `<div class="exstory"><div class="chips exstabs">${tabs.map(([k, i, n]) => `<button type="button" class="chip ${tab === k ? "on" : ""}" data-ex="tab:${k}">${ic(i)}${n}</button>`).join("")}</div><div class="exsbody">${body}</div></div>`;
}
function exQuizHTML(d) {
  const Q = EX.quiz; if (!Q) return "";
  return `<div class="exquiz"><div class="exqh"><b>${ic("target")}Guess the master move</b><span class="exqs num">${Q.pts} pts · ${Q.n} played${Q.streak >= 2 ? ` · streak ${Q.streak}` : ""}</span></div>${Q.msg ? `<p class="exqmsg ${Q.ok}">${Q.msg}</p>` : `<p class="fine">${d && d.moves.length ? `Play the move you think masters chose most often here, on the board. Top move 3 points, second or third 1 point.` : "Masters never reached this position. Go back or reset."}</p>`}</div>`;
}
async function explorerPage() {
  if (st.game !== "explorer") { rvStop(); clearInterval(st.timer); live = null; st = { game: "explorer" }; }
  const c = exChess(), fen = c.fen(), first = !$("#exApp");
  if (first) {
    $("#app").className = "fresh";
    $("#app").innerHTML = `<div id="exApp"><div class="crumbs"><button class="btn ghost" data-go="learn">← Learn</button></div><div class="card"><div class="row" style="justify-content:space-between"><h2 style="margin:0">${ic("compass")}Opening explorer</h2><button class="btn ghost ${EX.quiz ? "on" : ""}" type="button" data-ex="quiz" id="exQuizBtn">${ic("target")}Guess the master move</button></div><div class="exgrid"><div><div class="lvwrap exboard" id="exBoard"></div><div class="rvbtns"><button class="btn ghost" data-ex="reset" type="button">⏮ Start</button><button class="btn ghost" data-ex="back" type="button" id="exBackBtn">◀ Back</button></div><p class="fine exline" id="exLine"></p></div>
      <div><div id="exName"></div><div id="exStory"></div><div id="exQuiz"></div><div id="exMoves"></div><div id="exTop"></div></div></div><p class="fine">Master games and top games from the ${chLink("https://lichess.org/analysis#explorer", "Lichess opening explorer")} (over-the-board games, 2200+). Club results are from 810,453 rated Lichess games in this site's data. Opening stories, main lines and classic games are written for this site; every line and game is checked move by move.</p></div></div>`;
    scrollTo({ top: 0, behavior: "instant" });
  }
  $("#exQuizBtn").classList.toggle("on", !!EX.quiz);
  $("#exBoard").innerHTML = boardHTML(c, { sel: EX.sel, targets: EX.sel ? c.moves({ square: EX.sel, verbose: true }).map((m) => m.to) : [], last: exLast(c) });
  $("#exBackBtn").disabled = !EX.sans.length; $("#exLine").textContent = EX.sans.length ? pvLineSans(EX.sans) : "The starting position. Pick a move, or open a story below.";
  const S0 = openStory(EX.lastName); setPart("exStory", exStoryHTML(S0));
  if (EX.timer) return;   /* while the main line plays itself, only the board and the line move */
  if (!EX.cache[fen]) { setPart("exMoves", `<p class="fine"><span class="spin"></span> Asking the masters database…</p>`); setPart("exTop", ""); }
  const d = await exFetch(fen); if (st.game !== "explorer" || exChess().fen() !== fen) return;
  if (!d) { setPart("exMoves", `<p class="fine">Could not reach the explorer. Try again in a moment.</p>`); return; }
  const name = (d.opening && d.opening.name) || (EX.sans.length ? EX.lastName || "" : ""); if (name !== EX.lastName) { EX.lastName = name; EX.fact = 0; }
  const fam = name.split(":")[0].trim(), cs = OPST[fam], S = openStory(name);
  setPart("exName", name ? `<h3 style="margin:0 0 4px">${esc(name)}${d.opening && d.opening.eco ? ` <span class="fine">${d.opening.eco}</span>` : ""}</h3>${cs ? `<div class="exclub fine">Club level (${cs[0].toLocaleString()} games, average ${cs[4]}): White ${Math.round(cs[1] * 100)}% · draw ${Math.round(cs[2] * 100)}% · Black ${Math.round(cs[3] * 100)}%</div>` : ""}` : "");
  setPart("exStory", exStoryHTML(S));
  if (S && EX.saidStory !== S.name) { EX.saidStory = S.name; pipSay(S.origin); }
  setPart("exQuiz", exQuizHTML(d));
  const tot = (m) => m.white + m.draws + m.black;
  setPart("exMoves", EX.quiz ? `<div class="extable exhide">${d.moves.slice(0, 5).map(() => `<div class="exrow"><b>?</b><span class="exbar"><i class="d" style="width:100%"></i></span></div>`).join("")}</div>` : d.moves.length ? `<div class="label" style="margin-top:12px">What masters play here</div><div class="extable">${d.moves.map((m) => { const n = tot(m), w = (100 * m.white) / n, dr = (100 * m.draws) / n, b = 100 - w - dr; return `<button class="exrow" type="button" data-exm="${esc(m.san)}"><b>${esc(m.san)}</b><span class="fine num">${n.toLocaleString()}</span><span class="exbar"><i class="w" style="width:${w}%">${w >= 22 ? Math.round(w) + "%" : ""}</i><i class="d" style="width:${dr}%">${dr >= 22 ? Math.round(dr) + "%" : ""}</i><i class="b" style="width:${b}%">${b >= 22 ? Math.round(b) + "%" : ""}</i></span><span class="fine num">${m.averageRating || ""}</span></button>`; }).join("")}</div>` : `<p class="fine">No master games reach this position. You've left the book.</p>`);
  const tg = (d.topGames || []).slice(0, 4);
  setPart("exTop", tg.length && !EX.quiz ? `<div class="label" style="margin-top:14px">Top games from this position</div><div class="extop">${tg.map((g) => `<button type="button" class="extg" data-ex="mg:${esc(g.id)}"><span><b>${esc(g.white.name)}</b> <small class="num">${g.white.rating || ""}</small></span><span class="extr ${g.winner || "draw"}">${g.winner === "white" ? "1-0" : g.winner === "black" ? "0-1" : "½-½"}</span><span><b>${esc(g.black.name)}</b> <small class="num">${g.black.rating || ""}</small></span><span class="fine">${g.year}</span></button>`).join("")}</div><p class="fine">Tap a game to replay it with the coach.</p>` : "");
}
/* the main line plays itself, one move every 0.9 s, from where you are (or from the start if you have left it) */
function exPlayLine() {
  const S = openStory(EX.lastName); if (!S) return; if (EX.timer) { clearInterval(EX.timer); EX.timer = null; return explorerPage(); }
  const line = S.line.split(" "); if (!(EX.sans.length < line.length && EX.sans.every((m, k) => m === line[k]))) EX.sans = [];
  EX.sel = null; EX.timer = setInterval(() => {
    if (st.game !== "explorer" || !$("#exBoard")) { clearInterval(EX.timer); EX.timer = null; return; }
    if (EX.sans.length >= line.length) { clearInterval(EX.timer); EX.timer = null; return explorerPage(); }
    const c = exChess(), m = c.move(line[EX.sans.length]); if (!m) { clearInterval(EX.timer); EX.timer = null; return explorerPage(); }
    EX.sans.push(m.san); try { Snd.move(m, c); } catch (er) { /* quiet */ } explorerPage();
  }, 900); explorerPage();
}
function exGuess(m) {
  const Q = EX.quiz, c0 = exChess(), d = EX.cache[c0.fen()]; if (!d || !d.moves.length) return;
  const tot = d.moves.reduce((a, x) => a + x.white + x.draws + x.black, 0), k = d.moves.findIndex((x) => x.san === m.san), pct = (x) => Math.round((100 * (x.white + x.draws + x.black)) / tot), top = d.moves[0];
  const pts = k === 0 ? 3 : k === 1 || k === 2 ? 1 : 0; Q.pts += pts; Q.n++; Q.streak = k === 0 ? Q.streak + 1 : 0; Q.ok = k === 0 ? "good" : pts ? "close" : "bad";
  Q.msg = k === 0 ? `${esc(m.san)}! That's the masters' favourite here (${pct(top)}% of games). +3` : k > 0 ? `${esc(m.san)} is played in ${pct(d.moves[k])}% of master games, number ${k + 1} here. Their favourite is <b>${esc(top.san)}</b> (${pct(top)}%).${pts ? " +1" : ""}` : `Masters never played ${esc(m.san)} here. Their favourite is <b>${esc(top.san)}</b> (${pct(top)}%).`;
  try { k === 0 ? Snd.ok() : pts ? Snd.tick() : Snd.bad(); } catch (er) { /* quiet */ }
  if (k === 0 && Q.streak >= 3) pipSay(pipPick("great", Q.n)); else if (k < 0) pipSay(pipPick("inaccuracy", Q.n));
  EX.sans.push(top.san); explorerPage();   /* the game goes on with the masters' main move, so you keep learning the theory */
  clearTimeout(EX.qT); EX.qT = setTimeout(() => { if (EX.quiz && st.game === "explorer") { EX.quiz.msg = ""; explorerPage(); } }, 3200);
}
async function exMasterGame(id) {
  try { const r = await fetch(`https://explorer.lichess.org/masters/pgn/${encodeURIComponent(id)}`); const pgn = r.ok ? await r.text() : ""; const c = new Chess(); if (!pgn || !c.load_pgn(pgn, { sloppy: true })) throw new Error("pgn");
    const h = (k) => (pgn.match(new RegExp(`\\[${k} "([^"]*)"\\]`)) || [])[1] || ""; clearInterval(EX.timer); EX.timer = null;
    reviewStart(c.history(), "w", { from: "explorer", names: [h("White") || "White", h("Black") || "Black"], result: h("Result") }); }
  catch (e) { setPart("exTop", `<p class="fine">Could not load that game from Lichess. Try again in a moment.</p>`); }
}
function exClassic(k, here) {
  const G = OPEN_GAMES[k], c = new Chess(); if (!G || !c.load_pgn(G.pgn)) return; clearInterval(EX.timer); EX.timer = null;
  if (here) { const S = openStory(EX.lastName), all = c.history(); EX.sans = []; EX.sel = null; EX.timer = setInterval(() => { if (st.game !== "explorer" || !$("#exBoard") || EX.sans.length >= all.length) { clearInterval(EX.timer); EX.timer = null; if (st.game === "explorer") explorerPage(); return; } const cc = exChess(), m = cc.move(all[EX.sans.length]); EX.sans.push(m.san); try { Snd.move(m, cc); } catch (er) { /* quiet */ } explorerPage(); }, 1000); void S; return explorerPage(); }
  reviewStart(c.history(), "w", { from: "explorer", names: G.names, result: (G.pgn.match(/(1-0|0-1|1\/2-1\/2)\s*$/) || [])[1] || (c.in_checkmate() ? (c.turn() === "b" ? "1-0" : "0-1") : "") });
}
document.addEventListener("click", (e) => {   /* tap a piece, then a square: any legal move works, in or out of the book */
  if (st.game !== "explorer") return; const sq = e.target.closest && e.target.closest(".exboard [data-sq]"); if (!sq) return; if (EX.timer) { clearInterval(EX.timer); EX.timer = null; }
  const c = exChess(), to = sq.dataset.sq, p = c.get(to);
  if (EX.sel) { const m = c.move({ from: EX.sel, to, promotion: "q" }); EX.sel = null; if (m) { if (EX.quiz) return exGuess(m); EX.sans.push(m.san); try { Snd.move(m, c); } catch (er) { /* quiet */ } return explorerPage(); } }
  EX.sel = p && p.color === c.turn() ? to : null; explorerPage();
});
const pvLineSans = (sans) => sans.map((m, k) => (k % 2 === 0 ? `${k / 2 + 1}. ` : "") + m).join(" ");
document.addEventListener("click", (e) => {
  const t = e.target.closest && e.target.closest("[data-lesson],[data-exm],[data-ex],#lsnNext"); if (!t) return;
  if (t.dataset.lesson != null) return lessonStart(+t.dataset.lesson);
  if (t.id === "lsnNext" && st.game === "lesson") return lessonNext();
  const stop = () => { if (EX.timer) { clearInterval(EX.timer); EX.timer = null; } };
  if (t.dataset.exm) { stop(); if (EX.quiz) { const c = exChess(), m = c.move(t.dataset.exm); if (m) return exGuess(m); } EX.sans.push(t.dataset.exm); try { Snd.tick(); } catch (er) { /* quiet */ } return explorerPage(); }
  const v = t.dataset.ex; if (!v) return;
  if (v === "back") { stop(); EX.sel = null; EX.sans.pop(); return explorerPage(); }
  if (v === "reset") { stop(); EX.sans = []; EX.sel = null; return explorerPage(); }
  if (v === "play") return exPlayLine();
  if (v === "fact") { EX.fact = (EX.fact || 0) + 1; const S = openStory(EX.lastName); if (S) pipSay(storyFact(S.facts[EX.fact % S.facts.length])); return explorerPage(); }
  if (v === "quiz") { stop(); EX.quiz = EX.quiz ? null : { pts: 0, n: 0, streak: 0, msg: "" }; return explorerPage(); }
  if (v.startsWith("tab:")) { EX.tab = v.slice(4); const S = openStory(EX.lastName); if (S && EX.tab !== "line") pipSay(EX.tab === "name" ? S.origin : EX.tab === "idea" ? "The idea: " + S.idea : EX.tab === "facts" ? storyFact(S.facts[(EX.fact || 0) % S.facts.length]) : ""); return explorerPage(); }
  if (v.startsWith("to:")) { stop(); const S = openStory(EX.lastName); if (S) { EX.sans = S.line.split(" ").slice(0, +v.slice(3)); EX.sel = null; } return explorerPage(); }
  if (v.startsWith("mg:")) return exMasterGame(v.slice(3));
  if (v.startsWith("game:")) return exClassic(v.slice(5), false);
  if (v.startsWith("gamehere:")) return exClassic(v.slice(9), true);
});

async function chLoadTour(id) {
  const el = document.getElementById("chLive"); if (!el) return; el.innerHTML = `<p class="fine"><span class="spin"></span> Loading from Lichess…</p>`;
  try {
    const d = await liJson(`${LI}/${id}`); if (document.getElementById("chLive") !== el) return; const rounds = d.rounds || [], now = Date.now();
    const state = (r) => (r.finished ? "done" : r.ongoing ? "live" : r.startsAt && r.startsAt < now ? "played" : "soon"), fmt = (ms) => (ms ? new Date(ms).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
    const def = CH.round && rounds.find((r) => r.id === CH.round) ? CH.round : d.defaultRoundId || (rounds[0] && rounds[0].id); CH.round = def;
    el.innerHTML = `<div class="label">${esc(d.tour.name)}</div><div class="chips" id="chRounds">${rounds.map((r) => `<button class="chip ${r.id === def ? "on" : ""}" data-chround="${r.id}" type="button" title="${fmt(r.startsAt)}">${esc(r.name)}${state(r) === "live" ? " ●" : ""}</button>`).join("")}</div><div id="chGames"></div>`;
    if (def) chLoadRound(def, rounds.find((r) => r.id === def));
  } catch (e) { el.innerHTML = `<p class="sub"><b>Could not reach Lichess.</b> This page needs an internet connection. <button class="btn" data-chtour="${id}" type="button">Try again</button></p>`; }
}
async function chLoadRound(id, r) {
  const el = document.getElementById("chGames"); if (!el) return; CH.round = id; document.querySelectorAll("#chRounds .chip").forEach((x) => x.classList.toggle("on", x.dataset.chround === id));
  const when = r && r.startsAt ? new Date(r.startsAt).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
  el.innerHTML = `<p class="fine"><span class="spin"></span> Loading games…</p>`;
  try {
    const res = await fetch(`${LI}/round/${id}.pgn`); if (!res.ok) throw new Error("http"); const txt = await res.text(); if (document.getElementById("chGames") !== el) return;
    const games = txt.split(/\n\n(?=\[Event )/).map((g) => g.trim()).filter(Boolean).map((pgn) => { const c = new Chess(); const ok = c.load_pgn(pgn, { sloppy: true }); const h = c.header(); return { ok, sans: ok ? c.history() : [], w: h.White || "White", b: h.Black || "Black", res: h.Result || "*", tc: h.TimeControl || "" }; });
    CH.games = games;
    el.innerHTML = games.length ? `<div class="fine" style="margin:6px 0">${when ? "Starts " + esc(when) + " · " : ""}Press a game to step through it and run the Stockfish review.</div><div class="chgames">${games.map((g, i) => `<button class="chg" type="button" data-chg="${i}" ${g.sans.length < 2 ? "disabled" : ""}><span>${esc(g.w)}</span><b>${g.res === "1-0" ? "1-0" : g.res === "0-1" ? "0-1" : g.res === "1/2-1/2" ? "½-½" : g.sans.length ? "live" : "…"}</b><span>${esc(g.b)}</span><small>${g.sans.length ? Math.ceil(g.sans.length / 2) + " moves" : "not started"}</small></button>`).join("")}</div><button class="btn ghost" data-chround="${id}" type="button" style="margin-top:8px">Refresh</button>` : `<p class="fine">${when ? "Scheduled for " + esc(when) + ". " : ""}No games have been published for this round yet.</p>`;
  } catch (e) { el.innerHTML = `<p class="sub"><b>Could not load the games.</b> <button class="btn" data-chround="${id}" type="button">Try again</button></p>`; }
}
document.addEventListener("click", (e) => {
  const t = e.target.closest && e.target.closest("[data-chround],[data-chg]"); if (!t || st.game !== "champ") return;
  if (t.dataset.chround) return chLoadRound(t.dataset.chround, null);
  if (t.dataset.chg != null) { const g = CH.games[+t.dataset.chg]; if (g && g.sans.length >= 2) reviewStart(g.sans, "w", { from: "champ", names: [g.w, g.b], result: g.res }); }
});

const GO = { learn: learnPage, explorer: () => explorerPage(), sim: () => simPage(), games: gamesPage, wk: wkStart, champ: () => champPage(), rank: () => (RKS.prof ? profPage(RKS.prof) : rankPage()), online: olMenu, daily: dailyPage, board: () => boardPage(), dp: dpStart, dh: dhStart, dt: dtStart, hbar: hbStart, tact: tactStart, endg: egStart, blind: blindStart, call: callStart, elite: eliteStart, next: nextStart, recog: recogStart, blunder: blunderStart, open: openStart, trainer: trainerStart, mate: () => mateStart(2), elo: eloStart, ai: aiMenu, review: reviewIntro, who: whoStart, model: modelPage, home };
/* Chess extras (injected after the main game code, so LESSONS, GO, live, Sf and the board helpers exist).
   1. More puzzle themes: twelve more lessons from themes the puzzle set already has plenty of.
   2. Endgame trainer: seven textbook endings against full-strength Stockfish. Win the won ones (mate, or queen the pawn and keep
      the queen) or hold the drawn ones, within a move limit. Every starting position was checked with Stockfish: the wins are
      wins and the holds are draws with correct defence.
   3. Guess the famous game: replay a classic from the winner's side. Each move you guess: the real move scores 3, a move
      Stockfish rates about as good scores 1, and the real move is then played either way. */
LESSONS.push(
  { id: "attract", theme: "attraction", ic: "target", name: "Attraction", tag: "Lure a piece onto a fatal square.", intro: "Attraction drags an enemy piece, often the king, onto a square where it gets hit. Usually it starts with a sacrifice. Find the lure." },
  { id: "clear", theme: "clearance", ic: "arrow", name: "Clearance", tag: "Get your own piece out of the way.", intro: "Sometimes your own piece is in the way. Move it with tempo, and the line or square behind it opens up for something stronger." },
  { id: "zwisch", theme: "intermezzo", ic: "bolt", name: "In-between moves", tag: "Don't recapture yet: there's something better first.", intro: "An in-between move, or zwischenzug, is a surprise inserted before the obvious reply. A check or a threat first, then take back." },
  { id: "quiet", theme: "quietMove", ic: "eye", name: "Quiet moves", tag: "No check, no capture, and still winning.", intro: "The hardest moves to see don't check or capture anything. They just quietly set up a threat that can't be stopped." },
  { id: "defend", theme: "defensiveMove", ic: "warn", name: "Defence", tag: "Find the only move that saves you.", intro: "Not every puzzle is an attack. Here something is threatened, and only one move holds. Look at what your opponent wants first." },
  { id: "trap", theme: "trappedPiece", ic: "target", name: "Trapped pieces", tag: "A piece with nowhere to run.", intro: "A piece with no safe squares is as good as lost. Attack it and win it, or spot when one of yours is about to be caught." },
  { id: "zug", theme: "zugzwang", ic: "puzzle", name: "Zugzwang", tag: "Every move makes it worse for them.", intro: "Zugzwang: your opponent would love to pass, but has to move, and every move loses something. Find the move that hands them the turn." },
  { id: "kattack", theme: "kingsideAttack", ic: "swords", name: "King attacks", tag: "Break open the castled king.", intro: "The king has castled and thinks it's safe. Bring the pieces, break the pawn cover, and finish the job." },
  { id: "dcheck", theme: "discoveredCheck", ic: "eye", name: "Discovered checks", tag: "Move one piece, check with another.", intro: "A discovered check is a free move: the king must deal with the check, so the piece that moved can grab anything it likes." },
  { id: "rookeg", theme: "rookEndgame", ic: "puzzle", name: "Rook endgames", tag: "The most common ending of all.", intro: "Rook endings come up more than any other. Active rooks, cut-off kings and passed pawns: find the precise move." },
  { id: "mate3", theme: "mateIn3", ic: "crown", name: "Mate in three", tag: "Three forcing moves to checkmate.", intro: "Mate in three. Checks, captures and threats only. Find the first move and the rest should follow." },
  { id: "advpawn", theme: "advancedPawn", ic: "crown", name: "Advanced pawns", tag: "A pawn one step from glory.", intro: "A pawn deep in enemy territory changes everything. Push it, protect it, or deflect whatever is stopping it." }
);

/* ---------- 2. Endgame trainer ---------- */
const ETS = [
  { id: "kq", name: "Queen mate", fen: "8/8/8/4k3/8/8/8/4K2Q w - - 0 1", goal: "mate", lim: 20, tag: "King and queen against a lone king.", tip: "Use the queen to shrink the king's box a knight's move away, bring your own king up, and never leave it without a move (that's stalemate)." },
  { id: "kr", name: "Rook mate", fen: "8/8/8/4k3/8/8/8/R3K3 w - - 0 1", goal: "mate", lim: 35, tag: "King and rook against a lone king.", tip: "Cut the king off with the rook, walk your king up to face it, then check along the edge. When kings face each other, the rook checks." },
  { id: "kp6", name: "King on the sixth", fen: "4k3/8/4K3/4P3/8/8/8/8 w - - 0 1", goal: "queen", lim: 15, tag: "King in front of the pawn wins.", tip: "With your king on the sixth rank in front of the pawn, this is always a win. Keep the king ahead and push only when it's safe from stalemate." },
  { id: "keysq", name: "Key squares", fen: "4k3/8/8/3K4/3P4/8/8/8 w - - 0 1", goal: "queen", lim: 20, tag: "Only two moves win. Find them.", tip: "Get your king to a key square two ranks in front of the pawn (c6, d6 or e6) before pushing. Push too early and it's a draw." },
  { id: "lucena", name: "Lucena position", fen: "1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1", goal: "queen", lim: 25, tag: "The most famous winning rook ending.", tip: "'Build a bridge': bring the rook to the fourth rank, then walk the king out. When the checks come, the rook blocks on the fourth." },
  { id: "phil", name: "Philidor defence", fen: "4k3/7R/8/4PK2/8/8/8/r7 b - - 0 1", goal: "hold", lim: 25, me: "b", tag: "Hold the draw a rook down a pawn.", tip: "Put your rook on the third rank (your sixth from White's side) to keep the king out. When the pawn advances, swing the rook behind it and check from far away." },
  { id: "kpdef", name: "Stop the pawn", fen: "8/8/8/8/4k3/8/4PK2/8 b - - 0 1", goal: "hold", lim: 25, me: "b", tag: "King against king and pawn: take the opposition.", tip: "Stay in front of the pawn and face the white king with one square between you (the opposition). Never step back to a square that lets it past." },
];
function etMenu() {
  clearInterval(st.timer); live = null; st = { game: "egm" }; $("#app").className = "fresh";
  const done = (id) => store.get("eg_" + id, 0);
  $("#app").innerHTML = `<div class="crumbs"><button class="btn ghost" data-go="learn">← Learn</button></div><h2 style="font-size:32px">${ic("crown")}Endgame trainer</h2><p class="sub">Seven endings every player should know, against Stockfish at full strength. Win the won ones inside the move limit, or hold the drawn ones. ${ETS.filter((e) => done(e.id)).length} of ${ETS.length} mastered.</p>
    <div class="cpgrid">${ETS.map((e, k) => `<button class="cpcard gpk egcard ${done(e.id) ? "done" : ""}" type="button" data-et="${k}" style="animation-delay:${k * 60}ms"><span class="egmini">${etMini(e.fen)}</span><b class="cpcname">${e.name}</b><span class="fine">${e.tag}</span><span class="cpwinner">${done(e.id) ? ic("trophy") + "Mastered" : (e.goal === "mate" ? "Checkmate" : e.goal === "queen" ? "Queen the pawn" : "Hold the draw") + ` · ${e.lim} moves`}</span></button>`).join("")}</div>`;
  scrollTo({ top: 0, behavior: "instant" });
}
const ET_GLYPH = { K: "♔", Q: "♕", R: "♖", B: "♗", N: "♘", P: "♙", k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" };
function etMini(fen) { const rows = fen.split(" ")[0].split("/"); let h = ""; rows.forEach((r, y) => { let x = 0; for (const ch of r) { if (/\d/.test(ch)) { for (let i = 0; i < +ch; i++, x++) h += `<i class="${(x + y) % 2 ? "d" : ""}"></i>`; } else { h += `<i class="${(x + y) % 2 ? "d" : ""}"><b class="${ch === ch.toUpperCase() ? "w" : "k"}">${ET_GLYPH[ch]}</b></i>`; x++; } } }); return `<span class="egb">${h}</span>`; }
function etStart(k) {
  clearInterval(st.timer); const E = ETS[k], c = new Chess(E.fen), me = E.me || "w";
  st = { game: "et", k, E, n: 0, msg: E.tip, over: null, think: false, hint: null };
  live = { c, color: me, sel: null, targets: [], last: null, lock: false, refresh: etPaint, onMove: () => { st.n++; st.hint = null; if (etCheck()) return; etReply(); } };
  $("#app").className = "fresh"; etPaint(); if (c.turn() !== me) etReply();
}
function etMaterial(c, color) { const out = {}; c.board().flat().forEach((p) => { if (p && p.color === color) out[p.type] = (out[p.type] || 0) + 1; }); return out; }
function etCheck() {
  const E = st.E, c = live.c, me = live.color, opp = me === "w" ? "b" : "w", mine = etMaterial(c, me), theirs = etMaterial(c, opp);
  let res = null;
  if (c.in_checkmate()) res = c.turn() === opp ? ["win", "Checkmate. That's how it's done."] : ["loss", "You got mated. Try again: the tip above has the plan."];
  else if (c.in_stalemate()) res = ["loss", "Stalemate! The king had no moves and wasn't in check, so it's a draw. Always leave it a square."];
  else if (E.goal === "mate" && (c.insufficient_material() || !mine.q && !mine.r)) res = ["loss", "Without your heavy piece there's no mate left."];
  else if (E.goal === "queen" && !mine.p && !mine.q) res = ["loss", "The pawn is gone, and so is the win."];
  else if (E.goal === "queen" && mine.q && c.turn() === me) res = ["win", "Promoted and the queen is safe. The rest is the queen mate you already know."];
  else if (E.goal === "hold" && theirs.q) res = ["loss", "They got a queen. Try again: keep your king in front, or your rook checking from far."];
  else if (E.goal === "hold" && !mine.r && E.id === "phil") res = ["loss", "You lost the rook. Keep it away from the enemy king."];
  else if (E.goal === "hold" && (c.in_draw() || c.insufficient_material())) res = ["win", "A dead draw. You held it."];
  else if (st.n >= E.lim && c.turn() === me) res = E.goal === "hold" ? ["win", `${E.lim} moves and still standing. That's the draw.`] : ["loss", `Out of moves: ${E.lim} wasn't enough this time. Look at the tip and try a straighter route.`];
  if (!res) return false;
  st.over = { won: res[0] === "win", lost: res[0] === "loss", why: res[1] }; live.lock = true;
  if (st.over.won) { store.set("eg_" + E.id, 1); try { Snd.end(true); } catch (e) { /* quiet */ } } else { try { Snd.end(false); } catch (e) { /* quiet */ } }
  etPaint(); return true;
}
function etReply() {
  const me = st, L = live; L.lock = true; st.think = true; etPaint();
  Sf.analyse(L.c.fen(), { multipv: 1, depth: 16, ms: 700 }).then((l) => {
    if (st !== me || live !== L) return; const m = l.length ? L.c.move(uciMv(l[0].pv[0])) : null; st.think = false; L.lock = false;
    if (m) { L.last = [m.from, m.to]; Snd.move(m, L.c); } if (!etCheck()) etPaint();
  }).catch(() => { if (st !== me) return; st.think = false; st.msg = "Stockfish couldn't load. The trainer needs an internet connection the first time (about 1.5 MB)."; etPaint(); });
}
async function etHint() {
  if (!live || live.lock || st.over) return; const me = st; st.hint = "…"; etPaint();
  try { const l = await Sf.analyse(live.c.fen(), { multipv: 1, depth: 18, ms: 900 }); if (st !== me) return; const c2 = new Chess(live.c.fen()), m = c2.move(uciMv(l[0].pv[0])); st.hint = m ? m.san : null; } catch (e) { st.hint = null; }
  etPaint();
}
function etPaint() {
  const E = st.E, L = live, c = L.c, o = st.over, opp = L.color === "w" ? "b" : "w", left = Math.max(0, E.lim - st.n);
  const bars = { top: pbar("robot", "Stockfish", "Full strength", c, opp, 0), bottom: pbar("user", "You", L.color === "w" ? "White" : "Black", c, L.color, 0) };
  const over = o ? `<div class="endov ${o.won ? "win" : "loss"}">${o.won ? Array.from({ length: 22 }, (_, i) => `<i class="conf" style="left:${(i * 37) % 100}%;background:${["#e8c35a", "#5ee6a8", "#ff8a3d", "#fff"][i % 4]};animation-delay:${(i % 9) * 0.18}s"></i>`).join("") : ""}<h3>${o.won ? (E.goal === "hold" ? "Held!" : "Won!") : "Not this time"}</h3><p class="fine" style="color:#ddd">${esc(o.why)}</p><div class="row" style="justify-content:center"><button class="btn" data-et="${st.k}">${o.won ? "Play it again" : "Try again"}</button><button class="btn ghost" data-go="et">All endings</button></div></div>` : "";
  const goal = E.goal === "mate" ? "Checkmate" : E.goal === "queen" ? "Queen the pawn" : "Hold the draw";
  liveRender(`<div class="crumbs"><button class="btn ghost" data-go="et">← Endings</button></div>` + backRow(E.name, "crown", `${goal} · <b class="num">${left}</b> move${left === 1 ? "" : "s"} left`),
    `<div class="egtip"><b>${ic("bulb")}Plan</b> ${esc(st.msg)}</div><div class="row" style="justify-content:center;margin-top:8px"><span class="fine">${st.think ? "Stockfish is thinking…" : c.in_check() ? "Check!" : o ? "" : "Your move."}</span><button class="btn ghost" id="etHint" type="button" ${st.think || o ? "disabled" : ""}>${st.hint && st.hint !== "…" ? "Try " + esc(st.hint) : st.hint === "…" ? "Thinking…" : "Hint"}</button><button class="btn ghost" data-et="${st.k}" type="button">Restart</button></div>`, bars, { over }); $("#app").classList.add("egmode");
}

/* ---------- 3. Guess the famous game ---------- */
function fgMenu() {
  clearInterval(st.timer); live = null; st = { game: "fgm" }; $("#app").className = "fresh";
  const ks = Object.keys(OPEN_GAMES);
  $("#app").innerHTML = `<div class="crumbs"><button class="btn ghost" data-go="learn">← Learn</button></div><h2 style="font-size:32px">${ic("book")}Guess the famous game</h2><p class="sub">Play through a classic from the winner's chair. Guess each move: the real one scores 3, and a move Stockfish rates about as good scores 1. Then the real move is played and the game goes on.</p>
    <div class="cpgrid">${ks.map((k, i) => { const G = OPEN_GAMES[k], b = store.get("fg_" + k, null); return `<button class="cpcard gpk" type="button" data-fg="${k}" style="animation-delay:${i * 60}ms"><span class="gpki">${ic("crown")}</span><b class="cpcname">${esc(G.title)}</b><span class="fine">${esc(G.who)} · ${esc(G.when)}</span>${b ? `<span class="cpwinner">${ic("trophy")}Best ${b.pts} of ${b.max}</span>` : ""}</button>`; }).join("")}</div>`;
  scrollTo({ top: 0, behavior: "instant" });
}
function fgStart(k) {
  const G = OPEN_GAMES[k], full = new Chess(); if (!G || !full.load_pgn(G.pgn)) return; const mv = full.history({ verbose: true });
  const res = (G.pgn.match(/(1-0|0-1|1\/2-1\/2)\s*$/) || [])[1], winner = res === "0-1" ? "b" : res === "1-0" ? "w" : full.in_checkmate() ? (full.turn() === "w" ? "b" : "w") : "w";
  clearInterval(st.timer); const c = new Chess();
  st = { game: "fg", k, G, mv, i: 0, me: winner, pts: 0, max: mv.filter((_, j) => (j % 2 === 0 ? "w" : "b") === winner).length * 3, got: 0, msg: `You're ${winner === "w" ? "White" : "Black"}: ${esc(G.names[winner === "w" ? 0 : 1])}. ${esc(G.note)}`, ok: "", over: null, busy: false, log: [] };
  live = { c, color: winner, sel: null, targets: [], last: null, lock: false, refresh: fgPaint, onMove: (m) => fgGuess(m) };
  $("#app").className = "fresh"; fgPaint(); fgAuto();
}
function fgAuto() {   /* play the other side's real moves until it's your turn */
  const L = live, me = st; if (!L || st.game !== "fg") return;
  if (st.i >= st.mv.length) return fgEnd();
  if (L.c.turn() === st.me) { L.lock = false; return fgPaint(); }
  L.lock = true; setTimeout(() => { if (st !== me || live !== L) return; const r = st.mv[st.i++], m = L.c.move(r.san); L.last = [m.from, m.to]; Snd.move(m, L.c); fgPaint(); fgAuto(); }, 650);
}
async function fgGuess(m) {
  const L = live, me = st, real = st.mv[st.i]; L.lock = true;
  if (m.san === real.san) { st.pts += 3; st.got++; st.ok = "good"; st.msg = `<b>${esc(m.san)}!</b> Exactly what ${esc(st.G.names[st.me === "w" ? 0 : 1])} played. +3`; st.log.push(3); st.i++; fgPaint(); return setTimeout(() => { if (st === me) fgAuto(); }, 500); }
  const fenMine = L.c.fen(); L.c.undo(); const fenBefore = L.c.fen(), r2 = new Chess(fenBefore); r2.move(real.san); st.msg = "Checking your move with Stockfish…"; fgPaint();
  let pts = 0, gap = null; try { const [a, b] = await Promise.all([Sf.analyse(fenMine, { multipv: 1, depth: 12, ms: 500 }), Sf.analyse(r2.fen(), { multipv: 1, depth: 12, ms: 500 })]);
    const val = (l) => (l[0].mate != null ? (l[0].mate > 0 ? 10000 : -10000) : l[0].cp); gap = val(a) - val(b); if (gap <= 40) pts = 1; } catch (e) { /* engine missing: no partial credit */ }
  if (st !== me) return; st.pts += pts; st.log.push(pts); st.ok = pts ? "close" : "bad";
  st.msg = pts ? `${esc(m.san)} is about as good, says Stockfish. +1. The game went <b>${esc(real.san)}</b>.` : `${esc(m.san)} wasn't it${gap != null && gap > 300 ? ", and Stockfish doesn't like it" : ""}. The game went <b>${esc(real.san)}</b>.`;
  const rm = L.c.move(real.san); L.last = [rm.from, rm.to]; Snd.move(rm, L.c); st.i++; fgPaint(); setTimeout(() => { if (st === me) fgAuto(); }, 900);
}
function fgEnd() {
  const prev = store.get("fg_" + st.k, null); if (!prev || st.pts > prev.pts) store.set("fg_" + st.k, { pts: st.pts, max: st.max });
  const pct = st.max ? st.pts / st.max : 0; st.over = { won: pct >= 0.5, why: `${st.got} of ${st.max / 3} moves exactly right · ${st.pts} of ${st.max} points${prev ? ` · your best ${Math.max(prev.pts, st.pts)}` : ""}` }; live.lock = true;
  try { Snd.end(pct >= 0.5); } catch (e) { /* quiet */ } fgPaint();
}
function fgPaint() {
  const L = live, c = L.c, o = st.over, G = st.G, opp = L.color === "w" ? "b" : "w", nm = (s) => G.names[s === "w" ? 0 : 1];
  const bars = { top: pbar("user", esc(nm(opp)), opp === "w" ? "White" : "Black", c, opp, 0), bottom: pbar("user", "You as " + esc(nm(L.color)), L.color === "w" ? "White" : "Black", c, L.color, 0) };
  const dots = st.log.map((p) => `<i class="fgd p${p}"></i>`).join("");
  const over = o ? `<div class="endov ${o.won ? "win" : "draw"}">${o.won ? Array.from({ length: 22 }, (_, i) => `<i class="conf" style="left:${(i * 37) % 100}%;background:${["#e8c35a", "#5ee6a8", "#ff8a3d", "#fff"][i % 4]};animation-delay:${(i % 9) * 0.18}s"></i>`).join("") : ""}<h3>${esc(G.title)}</h3><p class="fine" style="color:#ddd">${esc(o.why)}</p><div class="row" style="justify-content:center"><button class="btn" data-fg="${st.k}">Play it again</button><button class="btn ghost" data-go="famous">Other games</button></div></div>` : "";
  liveRender(`<div class="crumbs"><button class="btn ghost" data-go="famous">← Famous games</button></div>` + backRow(esc(G.title), "book", `<b class="num">${st.pts}</b> of ${st.max} · move ${Math.ceil((st.i + 1) / 2)}`),
    `<div class="egtip fg-${st.ok}">${st.msg}</div><div class="fgdots">${dots}</div><div class="row" style="justify-content:center;margin-top:6px"><span class="fine">${o ? "" : c.turn() === L.color && !L.lock ? "Your guess: what did they play?" : "…"}</span></div>`, bars, { over });
}
GO.et = etMenu; GO.famous = fgMenu;
document.addEventListener("click", (e) => {
  const t = e.target.closest && e.target.closest("[data-et],[data-fg],#etHint"); if (!t) return;
  if (t.id === "etHint") return etHint();
  e.stopPropagation(); try { Snd.tick(); } catch (x) { /* quiet */ }
  if (t.dataset.et != null) return pageTo(() => { fresh(); etStart(+t.dataset.et); }, $("#app"));
  if (t.dataset.fg != null) return pageTo(() => { fresh(); fgStart(t.dataset.fg); }, $("#app"));
}, true);
(() => { const s = document.createElement("style"); s.textContent = `
.egb{display:grid;grid-template-columns:repeat(8,1fr);width:120px;height:120px;border-radius:10px;overflow:hidden;box-shadow:0 6px 16px -8px #000;margin-bottom:6px}.egb i{background:#efe3c8;position:relative;display:grid;place-items:center}.egb i.d{background:#a5825a}
.egb b{font-size:15px;line-height:1;font-weight:400}.egb b.w{color:#fff;text-shadow:0 0 1px #000,0 0 1px #000}.egb b.k{color:#111}
.egmode .mat .mp{display:none}.egcard.done{box-shadow:0 0 0 2px var(--gold,#e8c35a) inset}
.egtip{margin-top:10px;padding:10px 12px;border-radius:12px;background:var(--surface,#ffffff10);border:1px solid var(--line,#ffffff22);font-size:14px;line-height:1.45}.egtip b{margin-right:4px}.egtip .ic{width:16px;height:16px;vertical-align:-3px}
.egtip.fg-good{border-color:#5ee6a8;background:color-mix(in srgb,#5ee6a8 14%,transparent)}.egtip.fg-close{border-color:#e8c35a;background:color-mix(in srgb,#e8c35a 14%,transparent)}.egtip.fg-bad{border-color:#ff8a8a;background:color-mix(in srgb,#ff8a8a 10%,transparent)}
.fgdots{display:flex;gap:4px;flex-wrap:wrap;justify-content:center;margin-top:8px}.fgd{width:10px;height:10px;border-radius:50%;background:#ff8a8a;animation:fgPop .35s cubic-bezier(.2,1.6,.4,1)}.fgd.p1{background:#e8c35a}.fgd.p3{background:#5ee6a8}@keyframes fgPop{from{transform:scale(0)}}`; document.head.appendChild(s); })();
/* The chess front page, given the same rich treatment as football's (injected after the main code, with chess_extras.js).
   - Hero: the title and two quick buttons on one side; on the other a real board replaying a famous game on a loop
     (pieces slide, captures fade, the last move glows), with the game's name and year underneath.
   - Today: the three daily challenges with done ticks and your streak, plus the weekly cup.
   - Your coaches: Pip, Bishop Bea and Queen Vera, each with a face, a line of their own and a Play button.
   - New: the endgame trainer, Guess the famous game and the lessons.
   - Then the stats and the sections, as before. */
const HB = { timer: null, game: null, i: 0, els: {} };
function heroBoard() { let sq = ""; for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) sq += `<i class="${(r + f) % 2 ? "d" : "l"}" data-hs="${"abcdefgh"[f]}${8 - r}"></i>`; return `<div class="hbw"><div class="hbb" id="heroBoard">${sq}<div class="hbp" id="hbPieces"></div></div><div class="hbcap" id="hbCap"></div></div>`; }
const heroXY = (s) => ({ x: "abcdefgh".indexOf(s[0]) * 12.5, y: (8 - +s[1]) * 12.5 });
function heroPlace(el, s) { const p = heroXY(s); el.style.left = p.x + "%"; el.style.top = p.y + "%"; }
function heroSetup() {
  const box = document.getElementById("hbPieces"); if (!box) return; box.innerHTML = ""; HB.els = {};
  const c = new Chess(); c.board().forEach((row, r) => row.forEach((p, f) => { if (!p) return; const s = "abcdefgh"[f] + (8 - r), el = document.createElement("b"); el.className = `pc pc-${p.color}${p.type}`; heroPlace(el, s); box.appendChild(el); HB.els[s] = el; }));
}
function heroNext() {
  const ks = Object.keys(OPEN_GAMES); const k = ks[Math.floor(Math.random() * ks.length)], G = OPEN_GAMES[k], c = new Chess(); if (!c.load_pgn(G.pgn)) return;
  HB.game = { k, G, mv: c.history({ verbose: true }) }; HB.i = 0; heroSetup();
  const cap = document.getElementById("hbCap"); if (cap) cap.innerHTML = `<b>${esc(G.title)}</b><span>${esc(G.when)} · <button type="button" class="hblink" data-fg="${k}">Guess every move</button></span>`;
  document.querySelectorAll("#heroBoard i.hl").forEach((x) => x.classList.remove("hl"));
}
function heroStep() {
  if (!document.getElementById("heroBoard")) { clearInterval(HB.timer); HB.timer = null; return; }
  if (!HB.game || HB.i >= HB.game.mv.length) { if (HB.game && HB.i >= HB.game.mv.length && !HB.pause) { HB.pause = 1; return; } HB.pause = 0; return heroNext(); }
  const m = HB.game.mv[HB.i++], E = HB.els, kill = (s) => { const x = E[s]; if (x) { x.classList.add("gone"); setTimeout(() => x.remove(), 400); delete E[s]; } };
  if (m.flags.includes("e")) kill(m.to[0] + m.from[1]); else if (m.captured) kill(m.to);
  const el = E[m.from]; if (el) { delete E[m.from]; E[m.to] = el; heroPlace(el, m.to); if (m.promotion) setTimeout(() => { el.className = `pc pc-${m.color}${m.promotion}`; }, 300); }
  if (m.flags.includes("k") || m.flags.includes("q")) { const r = m.color === "w" ? "1" : "8", [rf, rt] = m.flags.includes("k") ? ["h" + r, "f" + r] : ["a" + r, "d" + r], re = E[rf]; if (re) { delete E[rf]; E[rt] = re; heroPlace(re, rt); } }
  document.querySelectorAll("#heroBoard i.hl").forEach((x) => x.classList.remove("hl")); [m.from, m.to].forEach((s) => { const q = document.querySelector(`#heroBoard [data-hs="${s}"]`); if (q) q.classList.add("hl"); });
}
function home() {
  try { CH.v = "home"; cpClose(); RKS.prof = null; } catch (e) { /* not set up yet */ }
  rvStop(); olClose(); clearInterval(st.timer); live = null; st = {}; clearInterval(HB.timer);
  const key = todayK(), d = dGet(key), streak = dStreak(), wk = wkMine(), mastered = (typeof ETS !== "undefined" ? ETS : []).filter((e) => store.get("eg_" + e.id, 0)).length;
  const coach = (id, lv, mood) => { const C = COACHES[id], L = (COACH_LINES[id] || {}), pool = L.start || [], line = pool.length ? pool[Math.floor(Math.random() * pool.length)] : C.blurb; return `<div class="chc c-${id}"><span class="chface">${oppFace(id, mood)}</span><div class="chtxt"><b>${esc(C.name)}</b><small>${esc(C.blurb)}</small><q>${esc(line)}</q></div><button class="btn" type="button" data-hlv="${lv}">Play ${esc(C.name.split(" ").pop())}</button></div>`; };
  $("#app").innerHTML = `<div class="hero hero2"><div class="wall" aria-hidden="true">${wallHTML()}</div>
    <div class="h2l"><div class="sec" style="margin-top:0">${ic("crown")}Chess, predicted and played</div><h1>ball<em>knowledge</em></h1><p class="sub" style="font-size:17px;max-width:520px">Out-call a model on real games, guess a grandmaster's next move, solve puzzles and test your level. Everything comes from real data; nothing is made up.</p>
      <div class="row h2cta"><button class="btn" type="button" data-go="dp">${ic("bolt")}Today's puzzle</button><button class="btn ghost" type="button" data-go="ai">${ic("robot")}Play a character</button></div></div>
    <div class="h2r">${heroBoard()}</div></div>
    <div class="hsec"><h2>${ic("clock")}Today</h2>${streak ? `<span class="hflame">🔥 ${streak}-day streak</span>` : ""}</div>
    <div class="htoday">${DAILIES.map(([k, n, icn, tag, go, fmt], i) => { const v = d[k]; return `<button class="ht ${v != null ? "done" : ""}" type="button" data-go="${go}" style="--d:${i * 80}ms"><span class="hti">${ic(icn)}</span><b>${n}</b><small>${v != null ? esc(fmt(v)) : esc(tag)}</small><span class="htk">${v != null ? "✓" : "Play"}</span></button>`; }).join("")}
      <button class="ht wk ${wk ? "done" : ""}" type="button" data-go="wk" style="--d:240ms"><span class="hti">${ic("trophy")}</span><b>Weekly cup</b><small>${wk ? `Your score: ${wk.score}` : "Five puzzles, one attempt, same for everyone."}</small><span class="htk">${wk ? "✓" : "Play"}</span></button></div>
    <div class="ggsecs cdoors">
      <button class="ggsec" type="button" data-csec="play" style="--tint:#ff8a3d"><span class="chrow">${["pip", "bea", "vera"].map((id) => `<span class="chface">${oppFace(id, "calm")}</span>`).join("")}</span><span class="ggsn">Play</span><span class="ggsl">Eight characters, or a friend.</span></button>
      <button class="ggsec" type="button" data-csec="quiz" style="--tint:#7c5cff"><span class="chrow">${ic("puzzle")}</span><span class="ggsn">Puzzles &amp; games</span><span class="ggsl">Solve, guess and beat the model.</span></button>
      <button class="ggsec" type="button" data-csec="train" style="--tint:#38bdf8"><span class="chrow">${ic("book")}</span><span class="ggsn">Learn</span><span class="ggsl">Lessons, openings, endgames and game review.</span></button>
      <button class="ggsec" type="button" data-go="world" style="--tint:#e8c35a"><span class="chrow">${ic("crown")}</span><span class="ggsn">World chess</span><span class="ggsl">Championship, rankings, players and our model.</span></button></div>`;
  cuRun($("#app")); heroNext(); HB.pause = 0;
  if (!(typeof REDUCED !== "undefined" && REDUCED)) HB.timer = setInterval(heroStep, 1300);
  document.querySelectorAll(".door").forEach((b) => { b.addEventListener("pointermove", (e) => { const r = b.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5; b.style.transform = `perspective(700px) rotateY(${x * 7}deg) rotateX(${-y * 7}deg) translateY(-2px)`; b.style.setProperty("--mx", (x + 0.5) * 100 + "%"); b.style.setProperty("--my", (y + 0.5) * 100 + "%"); }); b.addEventListener("pointerleave", () => { b.style.transform = ""; }); });
}
/* World chess: everything about the professional game, one tap from the front page. */
function worldPage() {
  clearInterval(st.timer); live = null; rvStop(); clearInterval(HB.timer); st = { game: "world" }; $("#app").className = "fresh";
  const door = (go, icn, name, tag) => `<button class="door" data-go="${go}"><div class="di">${ic(icn)}</div><div class="dname">${name}</div><div class="dtag">${tag}</div></button>`;
  $("#app").innerHTML = `<div class="crumbs"><button class="btn ghost" data-go="home">← Menu</button></div><h2 style="font-size:32px;margin:0 0 12px">${ic("crown")}World chess</h2>
    <div class="doors">${door("champ", "crown", "Championships", "The World Championship match, women's titles and the reigning champions.")}${(RK.lists.open || []).length ? door("rank", "chart", "World rankings", "The FIDE top 100, men and women. Tap anyone for their profile.") : ""}${door("model", "chart", "Our model", "How good it really is, and a lookup for any player or tournament.")}${door("board", "trophy", "Leaderboards", "Best scores from signed-in players, for every game.")}</div>
    <div class="statstrip" id="statstrip"><div><b class="cu" data-to="${PZ.length}">${PZ.length}</b><span>real puzzles</span></div><div><b class="cu" data-to="${EM.length}">${EM.length}</b><span>top-level games</span></div><div><b class="cu" data-to="${PLAYERS.length}">${PLAYERS.length}</b><span>players profiled</span></div><div><b class="cu" data-to="${Math.round(S.acc * 1000) / 10}" data-dec="1" data-suf="%">${pct(S.acc, 1)}</b><span>model accuracy</span></div></div>`;
  cuRun($("#app")); scrollTo({ top: 0, behavior: "instant" });
}
GO.world = worldPage;
GO.home = home;
document.addEventListener("click", (e) => { const t = e.target.closest && e.target.closest("[data-hlv]"); if (!t) return; e.stopPropagation(); try { Snd.tick(); } catch (x) { /* quiet */ } store.set("ai_level", +t.dataset.hlv); pageTo(() => { fresh(); aiStart(+t.dataset.hlv); }, $("#app")); }, true);
(() => { const s = document.createElement("style"); s.textContent = `
.hero2{display:grid;grid-template-columns:1.25fr 1fr;gap:22px;align-items:center}.h2cta{margin-top:14px;gap:8px}.h2cta .ic{width:18px;height:18px;margin-right:6px;vertical-align:-3px}
.hbw{display:flex;flex-direction:column;align-items:center;gap:8px}.hbb{position:relative;display:grid;grid-template-columns:repeat(8,1fr);width:min(100%,340px);aspect-ratio:1;border-radius:14px;overflow:hidden;box-shadow:0 24px 50px -22px #000,0 0 0 6px color-mix(in srgb,var(--panel2) 80%,transparent);transform:perspective(900px) rotateX(8deg) rotateY(-8deg);transition:transform .6s}
.hbb:hover{transform:none}.hbb i{display:block}.hbb i.l{background:var(--sq-l,#efe3c8)}.hbb i.d{background:var(--sq-d,#a5825a)}.hbb i.hl{box-shadow:inset 0 0 0 100px color-mix(in srgb,#f5d24a 45%,transparent)}
.hbp{position:absolute;inset:0;pointer-events:none}.hbp .pc{position:absolute;width:12.5%;height:12.5%;background-size:88%;background-position:center;background-repeat:no-repeat;transition:left .55s cubic-bezier(.3,1.2,.5,1),top .55s cubic-bezier(.3,1.2,.5,1),opacity .35s,transform .35s;filter:drop-shadow(0 3px 2px #0005)}.hbp .pc.gone{opacity:0;transform:scale(.4)}
.hbcap{text-align:center;font-size:13px;line-height:1.4}.hbcap b{display:block;font-family:var(--serif,Georgia);font-size:17px}.hblink{background:none;border:0;padding:0;font:inherit;color:var(--gold,#c79a3a);text-decoration:underline;cursor:pointer}
.hsec{display:flex;align-items:baseline;justify-content:space-between;gap:10px;margin:26px 0 10px}.hsec h2{margin:0;font-size:26px}.hsec h2 .ic{width:22px;height:22px;margin-right:8px;vertical-align:-3px}.hflame{font-weight:700;padding:4px 12px;border-radius:999px;background:linear-gradient(90deg,#ff8a3d33,#ffd23f33);border:1px solid #ff8a3d66}
.htoday{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}.ht{position:relative;text-align:left;font:inherit;color:inherit;cursor:pointer;display:flex;flex-direction:column;gap:4px;padding:14px;border-radius:18px;border:1px solid var(--line);background:linear-gradient(160deg,var(--panel2),var(--panel));animation:fadein .4s both;animation-delay:var(--d);transition:transform .2s}
.ht:hover{transform:translateY(-3px)}.hti{width:38px;height:38px;border-radius:12px;display:grid;place-items:center;background:color-mix(in srgb,var(--gold,#c79a3a) 22%,transparent)}.hti .ic{width:20px;height:20px}.ht b{font-size:16px}.ht small{opacity:.75;font-size:12.5px;line-height:1.35}
.htk{position:absolute;top:12px;right:12px;font:700 12px var(--mono,monospace);padding:3px 9px;border-radius:999px;background:var(--gold,#c79a3a);color:#111}.ht.done{border-color:#5ee6a8aa}.ht.done .htk{background:#5ee6a8;color:#111}:root[data-theme="light"] .ht .htk{color:#fff}:root[data-theme="light"] .ht.done .htk{color:#111}
.hcoach{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}.chc{display:flex;flex-direction:column;align-items:center;text-align:center;gap:8px;padding:16px;border-radius:20px;border:1px solid var(--line);background:radial-gradient(120% 80% at 50% 0%,var(--chtint) 0%,transparent 60%),linear-gradient(180deg,var(--panel2),var(--panel))}
.chc.c-pip{--chtint:#f2c14e44}.chc.c-bea{--chtint:#5ee6a840}.chc.c-vera{--chtint:#b78cff44}.chface{width:92px;height:92px;display:grid;place-items:center;animation:chBob 3.2s ease-in-out infinite}.chc.c-bea .chface{animation-delay:-1s}.chc.c-vera .chface{animation-delay:-2s}.chface svg{width:100%;height:100%}@keyframes chBob{50%{transform:translateY(-5px)}}
.chtxt b{font-family:var(--serif,Georgia);font-size:19px;display:block}.chtxt small{opacity:.7;font-size:12px;display:block}.chtxt q{display:block;margin-top:8px;font-style:italic;font-size:13.5px;line-height:1.4}
.hnew{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}.hn{display:flex;gap:12px;align-items:center;text-align:left;font:inherit;color:inherit;cursor:pointer;padding:12px;border-radius:18px;border:1px solid var(--line);background:linear-gradient(160deg,var(--panel2),var(--panel));transition:transform .2s}.hn:hover{transform:translateY(-3px)}
.hn b{display:block;font-size:16px}.hn small{opacity:.75;font-size:12.5px;line-height:1.35}.hnb .egb{width:84px;height:84px;margin:0}.hnb .egb b{font-size:10px}.hnic{width:84px;height:84px;border-radius:12px;display:grid;place-items:center;flex:0 0 auto;background:color-mix(in srgb,var(--gold,#c79a3a) 22%,transparent)}.hnic .ic{width:36px;height:36px}
.door::before{content:"";position:absolute;inset:0;background:radial-gradient(240px circle at var(--mx,50%) var(--my,50%),color-mix(in srgb,var(--gold,#c79a3a) 22%,transparent),transparent 60%);opacity:0;transition:opacity .25s;pointer-events:none}.door:hover::before{opacity:1}
@media (max-width:760px){.hero2{grid-template-columns:1fr}.hbb{width:min(100%,300px)}.htoday{grid-template-columns:repeat(2,1fr)}.hcoach,.hnew{grid-template-columns:1fr}.chc{flex-direction:row;text-align:left}.chface{width:64px;height:64px;flex:0 0 auto}}
@media (prefers-reduced-motion:reduce){.chface,.ht{animation:none}.hbb{transform:none}}`; document.head.appendChild(s); })();
/* ---------- the Games page, redesigned like football's and basketball's: every chess game on one page with filter chips
   (Puzzles and quizzes, Predict, Daily, Play someone, Train) and a search box, instead of folders. ---------- */
const CGG = { f: "all", q: "" };
const CGG_F = [["all", "All games"], ["quiz", "Puzzles & quizzes"], ["predict", "Predict"], ["daily", "Daily"], ["play", "Play someone"], ["train", "Train"]];
function cggItems() {
  const out = CG.map((x) => ({ id: x.id, name: x.name, tag: x.tag, modes: x.modes, ic: x.ic, attr: `data-intro="${x.id}"`, t: new Set([x.g === "model" ? "predict" : ["ai", "online"].includes(x.id) ? "play" : ["trainer", "open", "endg", "elo", "review"].includes(x.id) ? "train" : "quiz"]) }));
  DAILIES.forEach(([k, n, icn, tag, go]) => out.push({ id: go, name: n, tag, ic: icn, attr: `data-go="${go}"`, t: new Set(["daily", "quiz"]) }));
  out.push({ id: "wk", name: "Weekly cup", tag: "Five puzzles, the same for everyone this week. One attempt, faster solves score more.", ic: "trophy", attr: 'data-go="wk"', t: new Set(["daily", "quiz"]) });
  out.push({ id: "sim", name: "Simulate a match", tag: "Pick anyone, from Carlsen to your friend on chess.com, and play 1,000 games against them in a second.", ic: "swords", attr: 'data-go="sim"', t: new Set(["play"]) });
  out.push({ id: "et", name: "Endgame trainer", tag: "Seven endings every player should know, against full-strength Stockfish.", ic: "crown", attr: 'data-go="et"', t: new Set(["train"]) });
  out.push({ id: "famous", name: "Guess the famous game", tag: "Replay the Opera Game, the Immortal and more from the winner's chair.", ic: "book", attr: 'data-go="famous"', t: new Set(["train", "quiz"]) });
  out.push({ id: "learn", name: `${LESSONS.length} lessons`, tag: "Forks, pins, zugzwang and more, each a short set of real puzzles.", ic: "book", attr: 'data-go="learn"', t: new Set(["train"]) });
  return out;
}
const CGG_S = [["play", "Play", "Characters, a friend, or a simulation.", "#ff8a3d"], ["quiz", "Puzzles & games", "Solve, guess and beat the model.", "#7c5cff"], ["daily", "Daily", "New every day, the same for everyone.", "#f2c14e"], ["train", "Learn", "Lessons, openings, endgames and review.", "#38bdf8"]];
const cggIn = (x, k) => (k === "quiz" ? (x.t.has("quiz") || x.t.has("predict")) && !x.t.has("daily") : x.t.has(k));
function gamesPage() {
  clearInterval(st.timer); live = null; rvStop(); st = { game: "games" }; $("#app").className = "fresh";
  const all = cggItems(), q = CGG.q.trim().toLowerCase(), list = all.filter((x) => (CGG.f === "all" || cggIn(x, CGG.f)) && (!q || (x.name + " " + x.tag).toLowerCase().includes(q)));
  const lab = (k) => (CGG_F.find((f) => f[0] === k) || [, k])[1].replace("Puzzles & quizzes", "Puzzle");
  $("#app").innerHTML = `<div class="crumbs"><button class="btn ghost" data-go="home">← Menu</button></div><div class="cgghead"><div><h2 style="font-size:32px;margin:0">${ic("puzzle")}Play</h2><p class="sub" style="margin:4px 0 0">${CGG.f === "all" && !q ? "Pick what you feel like." : "Tap a game to start."}</p></div><label class="cggs">${ic("search")}<input id="cggQ" type="search" placeholder="Find a game" aria-label="Find a game" value="${esc(CGG.q)}" autocomplete="off"></label></div>
    ${CGG.f === "all" && !q ? `<div class="ggsecs">${CGG_S.map(([k, n, line, tint]) => { const l = all.filter((x) => cggIn(x, k)); return `<button class="ggsec" type="button" data-cggf="${k}" style="--tint:${tint}"><span class="chrow">${ic(l[0].ic || "puzzle")}</span><span class="ggsn">${n}</span><span class="ggsl">${line}</span><span class="ggsm">${l.slice(0, 3).map((x) => esc(x.name)).join(" · ")}${l.length > 3 ? ` · +${l.length - 3} more` : ""}</span></button>`; }).join("")}</div>` : `<div class="chips cggf"><button type="button" class="chip" data-cggf="all">← All sections</button>${CGG_S.map(([k, n]) => `<button type="button" class="chip ${CGG.f === k ? "on" : ""}" data-cggf="${k}" aria-pressed="${CGG.f === k}">${n}</button>`).join("")}</div>
    ${CGG.f === "quiz" && diffBar ? diffBar() : ""}
    <div class="hubgrid">${list.map((x, k) => `<button class="gcard" ${x.attr} style="animation-delay:${Math.min(k, 12) * 40}ms"><div class="gi"><div class="di">${ic(x.ic || "puzzle")}</div></div><div class="gname">${esc(x.name)}</div><div class="cggt">${[...x.t].map((t) => `<span class="t-${t}">${esc(lab(t))}</span>`).join("")}</div><div class="gtag">${esc(x.tag || "")}</div></button>`).join("") || `<p class="fine">No game matches "${esc(CGG.q)}".</p>`}</div>`}`;
  const i = document.getElementById("cggQ"); if (i && CGG.focus) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); CGG.focus = false; }
  scrollTo({ top: 0, behavior: "instant" });
}
GO.games = gamesPage;
document.addEventListener("click", (e) => { const b = e.target.closest && e.target.closest("[data-cggf]"); if (!b) return; e.stopPropagation(); CGG.f = b.dataset.cggf; try { Snd.tick(); } catch (x) { /* quiet */ } gamesPage(); }, true);
document.addEventListener("click", (e) => { const t = e.target.closest && e.target.closest("[data-csec]"); if (t) { CGG.f = t.dataset.csec; CGG.q = ""; try { Snd.tick(); } catch (x) { /* quiet */ } pageTo(() => { fresh(); gamesPage(); }, $("#app")); e.stopPropagation(); } else if (e.target.closest && e.target.closest('[data-go="games"]') && e.target.closest(".bar")) { CGG.f = "all"; CGG.q = ""; } }, true);
document.addEventListener("input", (e) => { if (e.target.id !== "cggQ") return; CGG.q = e.target.value; CGG.focus = true; gamesPage(); });
(() => { const s = document.createElement("style"); s.textContent = `.cgghead{display:flex;align-items:flex-end;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:12px}.cggs{display:flex;align-items:center;gap:8px;padding:8px 12px;border-radius:14px;border:1px solid var(--line);background:var(--panel2);min-width:min(260px,100%)}.cggs .ic{width:18px;height:18px;opacity:.6}.cggs input{border:0;background:transparent;color:var(--ink);font:inherit;outline:none;width:100%}.cggs:focus-within{border-color:var(--gold)}
.ggsecs{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin-top:14px}.ggsec{font:inherit;color:inherit;text-align:left;cursor:pointer;display:flex;flex-direction:column;gap:6px;padding:16px;min-height:170px;border-radius:24px;border:1px solid var(--line);background:radial-gradient(130% 90% at 0% 0%,color-mix(in srgb,var(--tint) 34%,transparent),transparent 65%),var(--panel2);transition:transform .2s,box-shadow .3s,border-color .2s}.ggsec:hover{transform:translateY(-4px);border-color:var(--tint);box-shadow:0 22px 40px -24px var(--tint)}.ggsn{font:800 clamp(20px,4.6vw,30px)/1.05 var(--serif,Georgia)}.ggsl{font-size:14px;opacity:.85}.ggsm{font-size:12px;opacity:.6;margin-top:auto}.chrow{display:flex;gap:4px;min-height:48px;align-items:center}.chrow .chface{width:46px;height:46px;animation:none}.chrow .ic{width:40px;height:40px;color:var(--tint)}.cggf{margin-bottom:12px}.cggf small{opacity:.6;font-weight:700;margin-left:3px}.cggt{display:flex;gap:4px;flex-wrap:wrap;margin:2px 0 4px}.cggt span{font:700 10px/1 var(--mono,monospace);letter-spacing:.06em;text-transform:uppercase;padding:4px 7px;border-radius:999px;background:color-mix(in srgb,var(--ink) 8%,transparent)}
.cggt .t-quiz{background:color-mix(in srgb,#7c5cff 22%,transparent)}.cggt .t-predict{background:color-mix(in srgb,#1fa463 24%,transparent)}.cggt .t-daily{background:color-mix(in srgb,#f2c14e 30%,transparent)}.cggt .t-play{background:color-mix(in srgb,#ff8a3d 26%,transparent)}.cggt .t-train{background:color-mix(in srgb,#38bdf8 26%,transparent)}`; document.head.appendChild(s); })();
/* Chess: three more ways to train (injected after chess_extras.js and chess_home.js, so GO, live, st, puzzleLoad, liveRender exist).
   1. Puzzle rush: three minutes, as many real puzzles as you can, three strikes and you're out. Puzzles get harder as you solve them
      and a little easier when you miss. Your best is kept, and goes on the leaderboards.
   2. Practise my mistakes: in a game review (your own game from Lichess or chess.com, or any PGN) a button turns each of your
      mistakes and blunders into a puzzle: the position where you went wrong, and the engine's better move to find. The deck is kept
      on this device; a puzzle leaves the deck once you solve it.
   3. Opening repertoire: pick opening lines (from the opening stories) as White or Black and drill them. Each line has a box from 1
      to 5 (spaced repetition): play it without a slip and it moves up and comes back later (1, 3, 7, 14 then 30 days); slip and it drops
      back. A badge says how many lines are due. */

/* ---------- 1. Puzzle rush ---------- */
const RUSH = { ms: 180000 };
const rushFmt = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };
function rushMenu() {
  clearInterval(st.timer); live = null; rvStop(); st = { game: "rushm" }; $("#app").className = "fresh";
  const best = bestOf("rush");
  $("#app").innerHTML = `<div class="crumbs"><button class="btn ghost" data-go="games">← Games</button></div><div class="card" style="max-width:640px"><h2>${ic("bolt")}Puzzle rush</h2><p class="sub">Three minutes. Solve as many real puzzles as you can. Three wrong moves and it's over. Puzzles get harder as you solve them.</p>
    <div class="tiles"><div class="tile"><small>Your best</small><b class="num">${best}</b></div><div class="tile"><small>Time</small><b class="num">3:00</b></div><div class="tile"><small>Strikes</small><b class="num">3</b></div></div>
    <div class="row" style="margin-top:14px"><button class="btn" id="rushGo" type="button">Start</button><button class="btn ghost" data-go="board">Leaderboards</button></div></div>`;
}
function rushStart() {
  clearInterval(st.timer); st = { game: "rush", t0: performance.now(), left: RUSH.ms, solved: 0, strikes: 0, target: 900, over: false, seen: new Set(), msg: "" };
  st.timer = setInterval(rushTick, 250); rushNext();
}
function rushNext() {
  if (st.game !== "rush" || st.over) return;
  let pool = PZ.filter((p) => p.moves.length <= 4 && Math.abs(p.rating - st.target) <= 150 && !st.seen.has(p.fen)); if (pool.length < 4) pool = PZ.filter((p) => Math.abs(p.rating - st.target) <= 350 && !st.seen.has(p.fen)); if (!pool.length) pool = PZ;
  const p = rnd(pool); st.seen.add(p.fen); puzzleLoad(p); st.msg = ""; rushPaint();
}
function rushTick() {
  if (st.game !== "rush" || st.over) return clearInterval(st.timer);
  st.left = RUSH.ms - (performance.now() - st.t0); const c = document.getElementById("rushClk"), b = document.getElementById("rushBar");
  if (c) { c.textContent = rushFmt(st.left); c.classList.toggle("low", st.left < 20000); } if (b) b.style.width = Math.max(0, (st.left / RUSH.ms) * 100) + "%";
  if (st.left <= 0) rushEnd("time");
}
function rushPaint() {
  const s = st, pz = s.pz, side = live.c.turn() === "w" ? "White" : "Black";
  liveRender(`<div class="crumbs"><button class="btn ghost" data-go="rush">← Rush</button></div><div class="row" style="justify-content:space-between"><h2>${ic("bolt")}Puzzle rush</h2><span class="num rushclk" id="rushClk">${rushFmt(s.left)}</span></div><div class="rushbar"><i id="rushBar" style="width:${Math.max(0, (s.left / RUSH.ms) * 100)}%"></i></div>`,
    `<div class="row" style="justify-content:space-between;margin-top:8px"><span>Solved <b class="num">${s.solved}</b></span><span class="rushx" aria-label="${3 - s.strikes} strikes left">${[0, 1, 2].map((i) => `<i class="${i < s.strikes ? "on" : ""}"></i>`).join("")}</span></div><p class="sub" style="margin:6px 0 0">${side} to move. ${esc(s.msg || "Find the best move.")}</p>`);
}
function rushEnd(why) {
  if (st.over) return; st.over = true; clearInterval(st.timer); if (live) live.lock = true; const before = bestOf("rush"), n = st.solved; bump("rush", n);
  try { Snd.end(n >= 5); } catch (e) { /* quiet */ }
  liveRender(`<div class="crumbs"><button class="btn ghost" data-go="rush">← Rush</button></div>${backRow("Puzzle rush", "bolt", why === "time" ? "Time's up" : "Three strikes")}`,
    `<div class="tiles" style="margin:10px 0"><div class="tile"><small>Solved</small><b class="num">${n}</b></div><div class="tile"><small>Best</small><b class="num">${Math.max(before, n)}</b></div><div class="tile"><small>Reached</small><b class="num">${st.target}</b></div></div><p class="sub">${n > before ? "A new personal best!" : n === 0 ? "Zero this time. The first few are the easiest, so settle in." : "Your best is " + before + ". One more try?"}</p><div class="row"><button class="btn" id="rushGo" type="button">Play again</button><button class="btn ghost" data-go="board">Leaderboards</button></div>`);
}

/* ---------- 2. Practise my mistakes ---------- */
const MYPZ = { key: "mypz", load() { return store.get(this.key, []); }, save(a) { store.set(this.key, a.slice(-60)); } };
function mypzFromReview() {
  if (typeof rv === "undefined" || !rv || !rv.data) return 0; const me = rv.color || "w", old = MYPZ.load(), seen = new Set(old.map((p) => p.fen)), add = [];
  rv.data.forEach((d, idx) => {
    const i = idx + 1; if (!d || !["mistake", "blunder", "miss"].includes(d.cls) || i < 2) return; if ((i % 2 === 1 ? "w" : "b") !== me) return;
    const a = rv.pos[i - 1], best = a && a.lines && a.lines[0] && a.lines[0].pv[0], prev = rv.mv[i - 2]; if (!best || !prev || !rv.fen[i - 2] || seen.has(rv.fen[i - 2])) return;
    seen.add(rv.fen[i - 2]); add.push({ fen: rv.fen[i - 2], moves: [prev.from + prev.to + (prev.promotion || ""), best], rating: 0, themes: ["mistake"], played: rv.sans ? rv.sans[i - 1] : "", move: Math.ceil(i / 2), cls: d.cls });
  });
  if (add.length) MYPZ.save(old.concat(add)); return add.length;
}
function mypzMenu() {
  clearInterval(st.timer); live = null; rvStop(); st = { game: "mypzm" }; $("#app").className = "fresh"; const n = MYPZ.load().length;
  $("#app").innerHTML = `<div class="crumbs"><button class="btn ghost" data-go="games">← Games</button></div><div class="card" style="max-width:640px"><h2>${ic("target")}Practise my mistakes</h2><p class="sub">Your own mistakes and blunders, turned into puzzles: the position where you went wrong, and the move to find instead. Add them from <b>Game review</b>: load a game, let it finish analysing, then press "Turn my mistakes into puzzles".</p>
    <div class="tiles"><div class="tile"><small>Puzzles waiting</small><b class="num">${n}</b></div></div><div class="row" style="margin-top:14px">${n ? '<button class="btn" id="mypzGo" type="button">Start</button><button class="btn ghost" id="mypzClear" type="button">Clear all</button>' : ""}<button class="btn ${n ? "ghost" : ""}" data-go="review">Review a game</button></div></div>`;
}
function mypzStart() {
  const list = shuffle(MYPZ.load()); if (!list.length) return mypzMenu(); clearInterval(st.timer); st = { game: "mypz", list, k: 0, ok: 0, miss: 0, msg: "" }; mypzNext();
}
function mypzNext() { if (st.k >= st.list.length) return mypzDone(); puzzleLoad(st.list[st.k]); st.msg = ""; mypzPaint(); }
function mypzPaint(res) {
  const p = st.list[st.k]; if (!p) return;
  liveRender(`<div class="crumbs"><button class="btn ghost" data-go="mypz">← My mistakes</button></div>${backRow("Practise my mistakes", "target", `Puzzle ${st.k + 1} of ${st.list.length} · ${st.ok} solved`)}`,
    `<p class="sub" style="margin:8px 0 0">In your game, on move ${p.move}, you played <b>${esc(p.played || "a different move")}</b> (a ${esc(p.cls || "mistake")}). ${res ? res : `Find the better move for ${live.c.turn() === "w" ? "White" : "Black"}.`}</p>${res ? `<div class="row" style="margin-top:8px"><button class="btn" id="mypzNext" type="button">${st.k + 1 >= st.list.length ? "Finish" : "Next"}</button></div>` : ""}`);
}
function mypzDone() { liveRender(`<div class="crumbs"><button class="btn ghost" data-go="mypz">← My mistakes</button></div>${backRow("Practise my mistakes", "target", "Done")}`, `<div class="tiles" style="margin:10px 0"><div class="tile"><small>Solved</small><b class="num">${st.ok}</b></div><div class="tile"><small>Still to learn</small><b class="num">${MYPZ.load().length}</b></div></div><p class="sub">${st.ok ? "Solved puzzles leave the deck. " : ""}The rest come back next time.</p><div class="row"><button class="btn" data-go="mypz">Back</button></div>`); }

/* ---------- 3. Opening repertoire ---------- */
const REP = { key: "rep", gaps: [0, 1, 3, 7, 14, 30], load() { return store.get(this.key, []); }, save(a) { store.set(this.key, a); }, due(r) { return !r.due || r.due <= Date.now(); } };
const repSans = (line) => String(line).trim().split(/\s+/).filter(Boolean);
function repMenu(msg) {
  clearInterval(st.timer); live = null; rvStop(); st = { game: "repm" }; $("#app").className = "fresh";
  const lines = REP.load(), due = lines.filter((r) => REP.due(r)), when = (r) => (REP.due(r) ? "due now" : "due in " + Math.max(1, Math.ceil((r.due - Date.now()) / 864e5)) + " day" + (Math.ceil((r.due - Date.now()) / 864e5) > 1 ? "s" : ""));
  const opts = OPEN_STORY.filter((s) => repSans(s.line).length >= 6 && !/Bongcloud/i.test(s.name)).map((s, i) => `<option value="${esc(s.name)}">${esc(s.name)}</option>`).join("");
  $("#app").innerHTML = `<div class="crumbs"><button class="btn ghost" data-go="learn">← Learn</button></div><div class="card" style="max-width:720px"><h2>${ic("book")}Opening repertoire</h2><p class="sub">Pick opening lines to learn, then drill them. A line you play without a slip moves up a box and comes back later; a slip sends it back. ${esc(msg || "")}</p>
    <div class="row" style="gap:8px;flex-wrap:wrap"><select id="repOpen" aria-label="Opening">${opts}</select><select id="repCol" aria-label="You play"><option value="w">as White</option><option value="b">as Black</option></select><button class="btn" id="repAdd" type="button">Add line</button></div>
    ${lines.length ? `<h3 style="margin-top:16px">Your lines <span class="fine">${due.length} due</span></h3><div class="replist">${lines.map((r, i) => `<div class="reprow ${REP.due(r) ? "due" : ""}"><div><b>${esc(r.name)}</b><small>${r.color === "w" ? "White" : "Black"} · ${repSans(r.line).length} moves</small></div><span class="repbox" title="Box ${r.box} of 5">${[1, 2, 3, 4, 5].map((k) => `<i class="${k <= r.box ? "on" : ""}"></i>`).join("")}</span><span class="fine">${when(r)}</span><button class="btn ghost" data-repgo="${i}" type="button">Drill</button><button class="btn ghost" data-repdel="${i}" type="button" aria-label="Remove ${esc(r.name)}">✕</button></div>`).join("")}</div><div class="row" style="margin-top:12px">${due.length ? `<button class="btn" id="repDue" type="button">Drill ${due.length} due</button>` : '<span class="fine">Nothing due. Come back later, or drill any line above.</span>'}</div>` : '<p class="fine" style="margin-top:12px">No lines yet. Add one above to start.</p>'}</div>`;
}
function repStart(i) {
  const r = REP.load()[i]; if (!r) return repMenu(); clearInterval(st.timer);
  const sans = repSans(r.line), c = new Chess(); st = { game: "rep", idx: i, r, sans, ply: 0, slips: 0, tries: 0, msg: "", done: false };
  live = { c, color: r.color, sel: null, targets: [], last: null, lock: true, refresh: repPaint, onMove: (mv) => repMove(mv) }; $("#app").className = "fresh"; repPaint(); repAuto();
}
function repAuto() {
  const L = live, me = st; if (!L || st.game !== "rep" || st.done) return;
  if (st.ply >= st.sans.length) return repFinish();
  if (L.c.turn() === st.r.color) { L.lock = false; return repPaint(); }
  L.lock = true; setTimeout(() => { if (st !== me || live !== L) return; const m = L.c.move(st.sans[st.ply]); if (!m) return; st.ply++; L.last = [m.from, m.to]; Snd.move(m, L.c); repPaint(); repAuto(); }, 600);
}
function repMove(mv) {
  const want = st.sans[st.ply], got = mv.san.replace(/[+#]/g, ""); live.lock = true;
  if (got === want.replace(/[+#]/g, "")) { st.ply++; st.tries = 0; st.msg = ""; repPaint(); return setTimeout(repAuto, 300); }
  live.c.undo(); live.last = null; st.slips++; st.tries++;
  if (st.tries >= 2) { const m = live.c.move(want); st.msg = `The line plays ${want} here.`; st.ply++; st.tries = 0; if (m) { live.last = [m.from, m.to]; Snd.move(m, live.c); } repPaint(); return setTimeout(repAuto, 900); }
  st.msg = "That's not the line. Try again."; live.lock = false; repPaint();
}
function repFinish() {
  st.done = true; live.lock = true; const all = REP.load(), r = all[st.idx]; if (!r) return; const perfect = st.slips === 0;
  r.box = perfect ? Math.min(5, (r.box || 0) + 1) : Math.max(1, (r.box || 1) - 1); r.due = Date.now() + REP.gaps[r.box] * 864e5; r.n = (r.n || 0) + 1; REP.save(all);
  try { Snd.end(perfect); } catch (e) { /* quiet */ }
  const next = all.findIndex((x, k) => k !== st.idx && REP.due(x));
  liveRender(`<div class="crumbs"><button class="btn ghost" data-go="rep">← Repertoire</button></div>${backRow(esc(r.name), "book", r.color === "w" ? "as White" : "as Black")}`, `<p class="sub"><b>${perfect ? "Perfect!" : st.slips + " slip" + (st.slips > 1 ? "s" : "") + "."}</b> ${perfect ? `Box ${r.box} of 5` : "Back to box " + r.box}: it comes back in ${REP.gaps[r.box] || "a few"} day${REP.gaps[r.box] === 1 ? "" : "s"}.</p><div class="row">${next >= 0 ? `<button class="btn" data-repgo="${next}" type="button">Next due line</button>` : ""}<button class="btn ${next >= 0 ? "ghost" : ""}" data-repgo="${st.idx}" type="button">Again</button><button class="btn ghost" data-go="rep">Back</button></div>`);
}
function repPaint() {
  if (st.game !== "rep" || !st.r) return; const r = st.r;
  liveRender(`<div class="crumbs"><button class="btn ghost" data-go="rep">← Repertoire</button></div>${backRow(esc(r.name), "book", `Move ${Math.floor(st.ply / 2) + 1} of ${Math.ceil(st.sans.length / 2)} · ${r.color === "w" ? "White" : "Black"}`)}`,
    `<p class="sub" style="margin:8px 0 0">${st.done ? "" : esc(st.msg || (live.c.turn() === r.color ? "Your move: play the line." : "Opponent is moving…"))}</p><p class="fine">${st.slips ? st.slips + " slip" + (st.slips > 1 ? "s" : "") + " so far" : "No slips yet"}</p>`);
}

/* ---------- wiring ---------- */
GO.rush = rushMenu; GO.mypz = mypzMenu; GO.rep = repMenu;
if (!BOARDS.some((b) => b[0] === "rush")) BOARDS.push(["rush", "Puzzle rush", "puzzles solved"]);
{ const pe = puzzleEnd; puzzleEnd = function (pz) {
    if (st.game === "rush") {
      if (st.over) return; const ok = pz.ok; setTimeout(() => { const b = document.getElementById("bd"); if (b) { b.classList.remove("flashok", "flashbad"); void b.offsetWidth; b.classList.add(ok ? "flashok" : "flashbad"); } }, 30);
      if (ok) { st.solved++; st.target += 70; } else { st.strikes++; st.target = Math.max(600, st.target - 60); }
      live.lock = true; rushPaint(); if (st.strikes >= 3) return void setTimeout(() => rushEnd("strikes"), 900);
      return void setTimeout(() => { if (st.game === "rush" && !st.over) rushNext(); }, ok ? 450 : 1200);
    }
    if (st.game === "mypz") {
      setTimeout(() => { const b = document.getElementById("bd"); if (b) { b.classList.remove("flashok", "flashbad"); void b.offsetWidth; b.classList.add(pz.ok ? "flashok" : "flashbad"); } }, 30);
      const p = st.list[st.k]; if (pz.ok) { st.ok++; MYPZ.save(MYPZ.load().filter((x) => x.fen !== p.fen)); }
      return mypzPaint(pz.ok ? "<b>Solved!</b> That's the move the engine wanted. It leaves your deck." : esc(st.msg || "Not that one."));
    }
    return pe.apply(this, arguments);
  }; }
{ const pp = puzzlePaint; puzzlePaint = function () { if (st.game === "rush") return rushPaint(); if (st.game === "mypz") return mypzPaint(st.pz && st.pz.done ? (st.pz.ok ? "<b>Solved!</b>" : esc(st.msg || "")) : undefined); return pp.apply(this, arguments); }; }
{ const rs = rvSummary; rvSummary = function () { const out = rs.apply(this, arguments); try { const c = rvEl("rvCounts"); if (c && !document.getElementById("mypzBtn")) c.insertAdjacentHTML("afterend", '<div class="row" style="margin-top:8px"><button type="button" class="btn ghost" id="mypzBtn">Turn my mistakes into puzzles</button><span class="fine" id="mypzMsg"></span></div>'); } catch (e) { /* summary not on screen */ } return out; }; }
document.addEventListener("click", (e) => {
  const t = e.target.closest && e.target.closest("#rushGo,#mypzGo,#mypzNext,#mypzClear,#mypzBtn,#repAdd,#repDue,[data-repgo],[data-repdel]"); if (!t) return;
  e.stopPropagation(); try { Snd.tick(); } catch (x) { /* quiet */ }
  if (t.id === "rushGo") return rushStart();
  if (t.id === "mypzGo") return mypzStart();
  if (t.id === "mypzNext") { st.k++; return mypzNext(); }
  if (t.id === "mypzClear") { MYPZ.save([]); return mypzMenu(); }
  if (t.id === "mypzBtn") { const n = mypzFromReview(), m = document.getElementById("mypzMsg"); if (m) m.innerHTML = n ? `${n} puzzle${n > 1 ? "s" : ""} added. <a href="#" data-go="mypz" onclick="return false">Practise now</a>` : "No new mistakes to add (finish the analysis first, or there are none for your side)."; return; }
  if (t.id === "repAdd") { const name = document.getElementById("repOpen").value, col = document.getElementById("repCol").value, s = OPEN_STORY.find((x) => x.name === name), a = REP.load(); if (!s) return; if (a.some((x) => x.name === name && x.color === col)) return repMenu("That line is already in your repertoire."); a.push({ name, color: col, line: s.line, box: 0, due: 0, n: 0 }); REP.save(a); return repMenu(`Added ${name}.`); }
  if (t.id === "repDue") { const i = REP.load().findIndex((r) => REP.due(r)); return i >= 0 ? repStart(i) : repMenu(); }
  if (t.dataset.repgo != null) return repStart(+t.dataset.repgo);
  if (t.dataset.repdel != null) { const a = REP.load(); a.splice(+t.dataset.repdel, 1); REP.save(a); return repMenu(); }
}, true);
{ const c0 = cggItems; cggItems = function () { const a = c0.apply(this, arguments), nm = REP.load().filter((r) => REP.due(r)).length, my = MYPZ.load().length;
    a.push({ id: "rush", name: "Puzzle rush", tag: "Three minutes, as many puzzles as you can, three strikes and you're out.", ic: "bolt", attr: 'data-go="rush"', t: new Set(["quiz"]) },
      { id: "mypz", name: "Practise my mistakes", tag: my ? `${my} of your own mistakes, turned into puzzles.` : "Turn the mistakes in your own games into puzzles (from Game review).", ic: "target", attr: 'data-go="mypz"', t: new Set(["train"]) },
      { id: "rep", name: "Opening repertoire", tag: nm ? `${nm} line${nm > 1 ? "s" : ""} due to drill.` : "Pick opening lines and drill them with spaced repetition.", ic: "book", attr: 'data-go="rep"', t: new Set(["train"]) });
    return a; }; }
(() => { const s = document.createElement("style"); s.textContent = `
.rushclk{font-size:30px}.rushclk.low{color:#ff6b6b;animation:rushPulse .6s infinite alternate}@keyframes rushPulse{to{opacity:.55}}.rushbar{height:8px;border-radius:99px;background:color-mix(in srgb,var(--ink) 12%,transparent);overflow:hidden;margin:4px 0}.rushbar i{display:block;height:100%;background:linear-gradient(90deg,var(--gold,#c79a3a),#5ee6a8);transition:width .25s linear}
.rushx{display:flex;gap:6px}.rushx i{width:16px;height:16px;border-radius:50%;border:2px solid color-mix(in srgb,var(--ink) 30%,transparent)}.rushx i.on{background:#ff6b6b;border-color:#ff6b6b}
.replist{display:grid;gap:8px;margin-top:8px}.reprow{display:grid;grid-template-columns:1fr auto auto auto auto;gap:10px;align-items:center;padding:10px 12px;border-radius:14px;border:1px solid var(--line);background:var(--panel2)}.reprow.due{border-color:var(--gold,#c79a3a)}.reprow small{display:block;opacity:.7}
.repbox{display:flex;gap:3px}.repbox i{width:8px;height:18px;border-radius:3px;background:color-mix(in srgb,var(--ink) 15%,transparent)}.repbox i.on{background:#5ee6a8}
@media (max-width:640px){.reprow{grid-template-columns:1fr auto auto}.reprow .fine,.repbox{display:none}}`; document.head.appendChild(s); })();

/* ---------- 4. Replay finished online games ----------
   Every online game you finish (a win, a loss, a draw by agreement or on time) is kept on this device (the last 20). "Play a friend"
   lists them, and Replay opens the game in the game review: move by move, graded by the engine, with the opening named. */
const OLH = { key: "olhist", load() { return store.get(this.key, []); }, save(a) { store.set(this.key, a.slice(-20)); } };
{ const oo = olOver; olOver = function (res, why) {
    const was = !!(OG && OG.over), out = oo.apply(this, arguments);
    try { if (!was && OG && OG.over && OG.c.history().length >= 2) { const all = OLH.load(); all.push({ at: Date.now(), names: OG.names, me: OG.me, res, why: String(why || ""), moves: OG.c.history() }); OLH.save(all); } } catch (e) { /* history is a bonus */ }
    return out; }; }
{ const om = olMenu; olMenu = function () {
    const out = om.apply(this, arguments);
    try { const h = OLH.load().slice().reverse(); if (h.length && !document.getElementById("olHist")) document.getElementById("app").insertAdjacentHTML("beforeend", `<div class="card" id="olHist" style="max-width:640px;margin-top:12px"><h3>${ic("clock")}Your finished games</h3><div class="replist">${h.map((g, i) => `<div class="reprow olh"><div><b>${esc(g.names[0])} vs ${esc(g.names[1])}</b><small>${new Date(g.at).toLocaleDateString(undefined, { day: "numeric", month: "short" })} · ${Math.ceil(g.moves.length / 2)} moves · you ${g.res === "win" ? "won" : g.res === "loss" ? "lost" : "drew"} (${esc(g.why)})</small></div><button class="btn ghost" data-olreplay="${OLH.load().length - 1 - i}" type="button">Replay</button></div>`).join("")}</div></div>`); } catch (e) { /* no history shown */ }
    return out; }; GO.online = olMenu; }   /* GO holds its own reference, so point it at the wrapped menu */
document.addEventListener("click", (e) => { const b = e.target.closest && e.target.closest("[data-olreplay]"); if (!b) return; e.stopPropagation(); const g = OLH.load()[+b.dataset.olreplay]; if (!g) return;
  const white = g.me === "w", result = g.res === "draw" ? "1/2-1/2" : (g.res === "win") === white ? "1-0" : "0-1"; try { Snd.tick(); } catch (x) { /* quiet */ } reviewStart(g.moves, g.me, { from: "online", names: g.names, result }); }, true);

/* ---------- 5. Watch a friend's online game live ----------
   A spectator joins the same room as a third, view-only party: it asks the host for the game so far (names, moves, clocks), then
   applies every move, resignation, draw and flag it hears, with ticking clocks. It never sends a move. The host gets a "Watch link"
   chip while a game is on, and "Play a friend" has a "Watch a game" box for a room code. Like every room, the 4-letter code is the only
   secret. */
const CW = {
  c: null, names: ["White", "Black"], ms: { w: 0, b: 0 }, last: 0, over: null, hostColor: "w", tc: 1, tm: null, n: 0, seen: new Set(),
  link(code) { return `${location.origin}${location.pathname}#watch-${code}`; },
  start(code) {
    rvStop(); clearInterval(st.timer); olClose(); this.stop(true); live = null; st = { game: "watch" }; this.over = null; this.c = null; this.got = false;
    olOpen("watch", code); this.ids = null; OL.welcomed = true; this.id = Math.random().toString(36).slice(2, 8); $("#app").className = "fresh";
    $("#app").innerHTML = `<div class="crumbs"><button class="btn ghost" data-go="online">← Leave</button></div><div class="card" style="max-width:640px"><h2>${ic("eye")}Watching room ${esc(code)}</h2><p class="sub" id="cwMsg">Looking for the game…</p><p class="fine">View only. You can't move or message.</p></div>`;
    const say = () => { if (OL && OL.role === "watch") olSend({ k: "watchhello", id: this.id }); }; say(); this.hi = setInterval(() => { if (!OL || OL.role !== "watch") return clearInterval(this.hi); if (!this.got) { say(); const m = document.getElementById("cwMsg"), secs = Math.round((Date.now() - OL.since) / 1000); if (m) m.textContent = !olLinked() ? (secs > 12 ? "Could not reach the room server. Check your connection." : "Connecting to the room server…") : secs > 20 ? `Connected, but nobody is hosting ${code}. Check the code, and that the game is still on.` : "Looking for the game…"; } else say(); }, 3000);
  },
  stop(quiet) { clearInterval(this.hi); clearInterval(this.tm); if (!quiet && OL && OL.role === "watch") { olSend({ k: "watchbye", id: this.id }); olClose(); } },
  sync(m) {
    this.got = true; this.names = m.names || this.names; this.hostColor = m.hostColor || "w"; this.tc = m.tc != null ? m.tc : 1; this.c = new Chess(); (m.sans || []).forEach((s) => this.c.move(s)); this.ms = m.ms || { w: OL_TC[this.tc][1] * 1000, b: OL_TC[this.tc][1] * 1000 }; this.last = performance.now(); this.over = null;
    if (m.over) { const hn = this.names[m.me === "w" ? 0 : 1], gn = this.names[m.me === "w" ? 1 : 0], why = String(m.over.why || "").replace(/^You\b/, hn).replace(/^Your (opponent|friend)\b/, gn);   /* the host wrote it as "you": say who */
      this.finish(m.over.res === "win" ? m.me : m.over.res === "loss" ? (m.me === "w" ? "b" : "w") : null, why); } else if (this.c.game_over()) this.endCheck();
    live = { c: this.c, color: "w", sel: null, targets: [], caps: [], last: null, lock: true, refresh: () => CW.paint(), onMove() {} }; st = { game: "watch" }; clearInterval(this.tm); this.tm = setInterval(() => CW.tick(), 200); this.paint();
  },
  who(role) { return role === "host" ? this.hostColor : this.hostColor === "w" ? "b" : "w"; },
  finish(winner, why) { if (this.over) return; this.over = { winner, why }; clearInterval(this.tm); try { Snd.end(true); } catch (e) { /* quiet */ } this.paint(); },
  endCheck() { const c = this.c; if (!c.game_over()) return; if (c.in_checkmate()) this.finish(c.turn() === "w" ? "b" : "w", "Checkmate"); else this.finish(null, c.in_stalemate() ? "Stalemate" : c.insufficient_material() ? "Insufficient material" : c.in_threefold_repetition() ? "Repetition" : "The 50-move rule"); },
  recv(m) {
    if (!m || m.from === "watch") return; if (m.i) { if (this.seen.has(m.i)) return; this.seen.add(m.i); if (this.seen.size > 300) this.seen = new Set([...this.seen].slice(-100)); }
    if (m.k === "watchsync") { this.ids = m.ids || null; return this.sync(m); }
    if (this.ids && m.pid && m.pid !== this.ids[m.from]) return;   /* not one of the two seated players */
    if (!this.got || !this.c) return;
    if (m.k === "move") { if (m.ply !== this.c.history().length + 1) return; const mv = this.c.move({ from: m.a, to: m.b, promotion: m.promo || "q" }); if (!mv) return; if (m.ms != null) this.ms[mv.color] = m.ms; this.last = performance.now(); live.last = [mv.from, mv.to]; try { Snd.move(mv, this.c); } catch (e) { /* quiet */ } this.paint(); this.endCheck(); }
    else if (m.k === "resign") this.finish(this.who(m.from) === "w" ? "b" : "w", "Resignation");
    else if (m.k === "flag") this.finish(this.who(m.from) === "w" ? "b" : "w", "Ran out of time");
    else if (m.k === "leave") this.finish(this.who(m.from) === "w" ? "b" : "w", "The other player left");
    else if (m.k === "drawyes") this.finish(null, "Draw agreed");
  },
  tick() {
    if (!this.c || this.over || this.c.history().length < 2) return; const now = performance.now(), dt = now - this.last; this.last = now; const t = this.c.turn(); this.ms[t] = Math.max(0, this.ms[t] - dt);
    document.querySelectorAll("[data-clk-side]").forEach((el) => { const v = this.ms[el.dataset.clkSide]; el.textContent = fmtClk(Math.max(0, v)); el.classList.toggle("low", v < 20000); });
  },
  paint() {
    if (st.game !== "watch" || !this.c || !live) return; const c = this.c, o = this.over, nm = (s) => esc(this.names[s === "w" ? 0 : 1]);
    const bars = { top: pbar("user", nm("b"), "Black", c, "b", Math.max(1, this.ms.b)), bottom: pbar("user", nm("w"), "White", c, "w", Math.max(1, this.ms.w)) };
    const over = o ? `<div class="endov ${o.winner ? "win" : "draw"}"><h3>${o.winner ? esc(this.names[o.winner === "w" ? 0 : 1]) + " wins" : "A draw"}</h3><p class="fine" style="color:#ddd">${esc(o.why)}</p><div class="row" style="justify-content:center"><button class="btn" data-go="online">Leave</button></div></div>` : "";
    liveRender(`<div class="crumbs"><button class="btn ghost" data-go="online">← Leave</button></div><div class="row" style="justify-content:space-between"><h2>${ic("eye")}Watching live</h2><span class="fine">Room ${OL ? OL.code : ""} · ${OL_TC[this.tc][0]} · view only</span></div>`, `<div class="row" style="justify-content:center;margin-top:8px"><span class="fine">${o ? "" : c.in_check() ? "Check!" : (c.turn() === "w" ? nm("w") : nm("b")) + " to move"}</span></div>`, bars, { over });
  },
  /* host side */
  syncMsg() { const g = OG; return { k: "watchsync", ids: { host: olPid(), guest: OL.guestId }, names: g.names, hostColor: OL.hostColor, tc: g.tc, sans: g.c.history(), ms: g.ms, me: g.me, over: g.over }; },
  hostHello(m) { this.w = this.w || new Map(); this.w.set(m.id || "w", Date.now()); if (OG) olSend(this.syncMsg()); else olSend({ k: "waiting" }); this.chip(); },
  count() { const now = Date.now(); (this.w || new Map()).forEach((t, k) => { if (now - t > 70000) this.w.delete(k); }); return this.w ? this.w.size : 0; },
  chip() {
    const show = OL && OL.role === "host" && OG && !OG.over; let c = document.getElementById("cwChip"); if (!show) { if (c) c.remove(); return; }
    if (!c) { c = document.createElement("div"); c.id = "cwChip"; c.className = "cwchip"; document.body.appendChild(c); }
    const n = this.count(); c.innerHTML = `<button type="button" class="btn ghost" id="cwCopy">${n ? "👁 " + n + " watching" : "Watch link"}</button><small>Anyone with the room code can watch</small>`;
  },
};
{ const or = olRecv; olRecv = function (m) {
    if (OL && OL.role === "watch") return CW.recv(m);
    if (OL && OL.role === "host" && m && (m.k === "watchhello" || m.k === "watchbye")) { if (m.i) { if (OL.seen.has(m.i)) return; OL.seen.add(m.i); } if (m.k === "watchbye") { if (CW.w) CW.w.delete(m.id || "w"); return CW.chip(); } return CW.hostHello(m); }
    return or.apply(this, arguments); }; }
{ const ob = olBegin; olBegin = function () { const r = ob.apply(this, arguments); try { if (OL && OL.role === "host" && CW.count()) olSend(CW.syncMsg()); } catch (e) { /* no watchers */ } return r; }; }
setInterval(() => { try { CW.chip(); } catch (e) { /* quiet */ } }, 1500);
GO.watch = () => { olMenu(); };
{ const om2 = olMenu; olMenu = function () { const out = om2.apply(this, arguments); try { if (!document.getElementById("cwBox")) document.getElementById("app").insertAdjacentHTML("beforeend", `<div class="card" id="cwBox" style="max-width:640px;margin-top:12px"><h3>${ic("eye")}Watch a game</h3><p class="fine">A friend is playing online? Type their room code to watch live, view only. Or open the watch link they send you.</p><div class="row"><input id="cwCode" maxlength="4" placeholder="Room code" autocapitalize="characters" aria-label="Room code to watch" style="text-transform:uppercase;width:150px;background:var(--panel2);border:1px solid var(--line);border-radius:10px;color:var(--ink);padding:11px 12px;font:700 18px Inter;letter-spacing:.2em"><button class="btn ghost" id="cwGo" type="button">Watch</button></div></div>`); } catch (e) { /* no box */ } return out; }; GO.online = olMenu; }
document.addEventListener("click", (e) => {
  const g = e.target.closest && e.target.closest("#cwGo,#cwCopy"); if (!g) return; e.stopPropagation();
  if (g.id === "cwGo") { const v = (document.getElementById("cwCode").value || "").trim().toUpperCase(); if (!/^[A-Z]{4}$/.test(v)) { return; } return CW.start(v); }
  if (g.id === "cwCopy" && OL) { const url = CW.link(OL.code); (async () => { try { if (navigator.share) { await navigator.share({ title: "ballknowledge chess", text: "Watch my chess game live:", url }); return; } } catch (x) { return; } try { await navigator.clipboard.writeText(url); } catch (x) { prompt("Copy this link:", url); } })(); }
}, true);
const cwDeep = () => { const m = /^#watch-([A-Za-z]{4})$/.exec(location.hash); if (!m) return; const code = m[1].toUpperCase(); history.replaceState(null, "", location.pathname); CW.start(code); };
setTimeout(cwDeep, 900); addEventListener("hashchange", cwDeep);
(() => { const s = document.createElement("style"); s.textContent = `.cwchip{position:fixed;left:12px;bottom:calc(12px + env(safe-area-inset-bottom));z-index:9000;display:flex;flex-direction:column;gap:2px;padding:6px 8px;border-radius:14px;background:#141b17ee;border:1px solid #ffffff2a;color:#f4f1ea}.cwchip small{font-size:10px;opacity:.65}.cwchip .btn{padding:6px 12px}`; document.head.appendChild(s); })();
/* The FIDE World Championship hub (Gukesh vs Sindarov, Geneva, 24 Nov to 11 Dec 2026): one cinematic page for the whole match.
   Header: both players face to face with animated ratings, the live match score, a 14-game progress strip and a ticking
   countdown ring to the next game. Tabs: Live (board, clocks, Stockfish, plus an evaluation graph you can drag through the game
   and its biggest swings), Schedule (a timeline of all 14 games in your time zone), Score (tug of war and points-needed rings),
   Players (animated side-by-side bars), Openings, Games (every game with its own evaluation sparkline).
   On the live board: "Analyse this position" opens the review's explore mode (engine lines, your own moves, every move graded);
   "Play from here" plays it out against Stockfish; "Full review" grades the whole game.
   Everything comes from the Lichess broadcast of the match (moves, clocks, Stockfish evals, every 15 to 30 seconds while a game
   is on); nothing is made up, and a game that has not started shows no moves. Animations stop with "reduce motion". */
const WH = { tour: "qfkdt8mn", d: null, games: {}, tab: "live", at: 0, cd: null };
const whWho = (n) => (/gukesh/i.test(n || "") ? "g" : /sindarov/i.test(n || "") ? "s" : "");
function whOpening(sans) { const bm = bookMap(); let name = "", k0 = 0; for (let k = 1; k <= Math.min(sans.length, 30); k++) { const n = bm.get(sans.slice(0, k).join(" ")); if (n) { name = n; k0 = k; } } return { name, k: k0 }; }
/* The match in one request. One request per game made Lichess answer 429 for some, and the score was then added up from the rest. */
async function whFetch(force) {
  if (!force && WH.d && Date.now() - WH.at < 12000) return;
  const get = async (u, o) => { for (let k = 0; ; k++) { const r = await fetch(u, o); if (r.ok) return r; if (r.status !== 429 || k === 2) throw new Error("http " + r.status); await new Promise((f) => setTimeout(f, 4000 * (k + 1))); } };
  const d = await (await get(`${LI}/${WH.tour}`, { headers: { Accept: "application/json" } })).json(), txt = await (await get(`${LI}/${WH.tour}.pgn`)).text(), games = {};
  txt.split(/\n\n(?=\[Event )/).map((x) => x.trim()).filter(Boolean).forEach((x) => { const m = x.match(/\[BroadcastURL "[^"]*\/([A-Za-z0-9]{8})"\]/), r = m && d.rounds.find((y) => y.id === m[1]); if (r && (r.finished || r.ongoing || r.startsAt <= Date.now())) games[r.id] = { g: liParse(x), fin: !!r.finished }; });
  if (d.rounds.some((r) => r.finished && !(games[r.id] && games[r.id].g && games[r.id].g.h.Result && games[r.id].g.h.Result !== "*"))) throw new Error("a finished game is missing");
  WH.d = d; WH.games = games; WH.at = Date.now();
}
function whInfo() {
  const rounds = (WH.d ? WH.d.rounds : []).map((r, i) => { const G = (WH.games[r.id] || {}).g, h = G ? G.h : null, sans = G ? G.mv.map((m) => m.san) : [], res = h && h.Result && h.Result !== "*" ? h.Result : "";
    return { i: i + 1, r, G, h, sans, res, white: h ? whWho(h.White) : "", live: !!r.ongoing, done: !!r.finished || !!res }; });
  const first = rounds.find((x) => x.white), w1 = first ? (first.i % 2 === 1 ? first.white : first.white === "g" ? "s" : "g") : "";   /* who had White in game 1 */
  rounds.forEach((x) => { if (!x.white && w1) x.white = x.i % 2 === 1 ? w1 : w1 === "g" ? "s" : "g"; });
  const pts = { g: 0, s: 0 }; rounds.forEach((x) => { if (x.res && x.white) { const b = x.white === "g" ? "s" : "g"; if (x.res === "1/2-1/2") { pts.g += 0.5; pts.s += 0.5; } else if (x.res === "1-0") pts[x.white] += 1; else if (x.res === "0-1") pts[b] += 1; } });
  const champ = pts.g >= 7.5 ? "g" : pts.s >= 7.5 ? "s" : "";   /* first to 7½ takes the title; game 14 is then not played */
  return { rounds, pts, champ, played: rounds.filter((x) => x.res).length };
}
const whRes = (r) => (r === "1/2-1/2" ? "½–½" : r);
const whName = (k) => (k === "g" ? "Gukesh" : k === "s" ? "Sindarov" : "TBC");
const whWhen = (t, o) => new Date(t).toLocaleString([], o || { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
/* win chance (white's, 0 to 100) for every ply from the broadcast's Stockfish evals; null where an eval is missing */
const whSeries = (G) => (G ? G.mv.map((m) => { const c = liCp(m.ev); return c == null ? null : wpct(c); }) : []);
function whSpark(G, o = {}) {
  const S = whSeries(G).map((v, i, a) => (v == null ? (i ? a[i - 1] : 50) : v)), N = S.length; if (N < 2) return "";
  const W = 300, H = o.h || 60, xs = (i) => ((i + 1) / N) * W, dev = Math.max(12, Math.max(...S.map((v) => Math.abs(v - 50))) * 1.15), ys = (v) => H / 2 - ((v - 50) / dev) * (H / 2), pts = S.map((v, i) => [xs(i), ys(v)]), line = pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" "), mid = H / 2;
  const id = "g" + Math.random().toString(36).slice(2, 7);
  return `<svg class="whspark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4f1ea" stop-opacity=".9"/><stop offset=".5" stop-color="#f4f1ea" stop-opacity=".12"/><stop offset=".5" stop-color="#101512" stop-opacity=".12"/><stop offset="1" stop-color="#101512" stop-opacity=".9"/></linearGradient></defs><path d="${line} L ${W} ${H} L ${xs(0)} ${H} Z" fill="url(#${id})" opacity=".55"/><line x1="0" y1="${mid}" x2="${W}" y2="${mid}" stroke="currentColor" stroke-opacity=".3" stroke-dasharray="3 4"/><path class="whline" d="${line}" fill="none" stroke="var(--gold)" stroke-width="2" stroke-linejoin="round" pathLength="1"/></svg>`;
}
function whRing(frac, size, inner, cls = "") {
  const r = 46, c = 2 * Math.PI * r; return `<div class="whring ${cls}" style="width:${size}px;height:${size}px"><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="${r}" fill="none" stroke="currentColor" stroke-opacity=".15" stroke-width="7"/><circle class="whring-p" cx="50" cy="50" r="${r}" fill="none" stroke="var(--gold)" stroke-width="7" stroke-linecap="round" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${(c * (1 - Math.max(0, Math.min(1, frac)))).toFixed(1)}" transform="rotate(-90 50 50)" style="--c:${c.toFixed(1)}"/></svg><div class="whring-i">${inner}</div></div>`;
}
function whHero(info) {
  const gk = cpP(CP_ID.gukesh), sn = cpP(CP_ID.sindarov), live = info.rounds.find((x) => x.live), rs = WH.d ? WH.d.rounds : [], now = Date.now(), next = rs.find((r) => !r.finished && !r.ongoing && r.startsAt > now), nextI = next ? rs.indexOf(next) : -1;
  const face = (p, k, role) => `<button class="whplayer ${k}" type="button" data-cpp="${CP_ID[k === "g" ? "gukesh" : "sindarov"]}"><span class="whrole">${role}</span><span class="whpic" style="--img:url(img/${k === "g" ? "gukesh" : "sindarov"}.jpg)">${cpFace(p, "big")}</span><b>${esc(cpName(p))}</b><span class="cpmeta">${cpFed(p)}</span>${p && p.std ? `<span class="whelo"><b class="num" data-count="${p.std}">${p.std}</b><small>classical</small></span>` : ""}</button>`;
  const seg = info.rounds.length ? info.rounds : Array.from({ length: 14 }, (_, i) => ({ i: i + 1, r: { id: "", name: "Game " + (i + 1) } }));
  const strip = seg.map((x) => { const g = x.white === "g", cl = x.res ? (x.res === "1/2-1/2" ? "d" : (x.res === "1-0") === g ? "wg" : "ws") : x.live ? "live" : x.r.id && nextI === x.i - 1 ? "next" : ""; return `<button type="button" class="whseg ${cl}" ${x.done || x.live ? `data-whround="${x.r.id}"` : "disabled"} title="${esc(x.r.name)}${x.res ? ": " + whRes(x.res) : x.live ? ": live" : ""}"><small>${x.i}</small></button>`; }).join("");
  let status;
  const half = (n) => (n % 1 ? `${Math.floor(n) || ""}½` : `${n}`);
  if (info.champ) status = `<div class="whlive"><b>${whName(info.champ)} is World Champion, ${half(Math.max(info.pts.g, info.pts.s))}–${half(Math.min(info.pts.g, info.pts.s))}</b></div>`;
  else if (live) { const L = live.G, n = L ? L.mv.length : 0, last = L && L.mv[n - 1], cp = last ? liCp(last.ev) : null; status = `<div class="whlive"><span class="lvbadge on">● LIVE</span><b>Game ${live.i}</b><span>${n ? `move ${Math.ceil(n / 2)}` : "about to begin"}</span>${cp != null ? `<span class="num whev ${cp >= 0 ? "w" : "b"}">${cp > 0 ? "+" : ""}${(cp / 100).toFixed(1)}</span>` : ""}<button class="btn" type="button" data-whround="${live.r.id}">Watch now</button></div>`; }
  else if (info.played >= 14 || (!next && info.played)) status = `<div class="whlive"><b>The match is over</b></div>`;
  else if (next) { const prev = nextI ? rs[nextI - 1].startsAt : next.startsAt - 864e5, frac = (now - prev) / (next.startsAt - prev); status = `<div class="whcd">${whRing(frac, 118, `<b class="num" data-cd="${next.startsAt}">--:--:--</b><small>to go</small>`)}<div><b>${esc(next.name)}</b><span>${whWhen(next.startsAt)}</span><small class="fine">${info.played ? `After ${info.played} game${info.played > 1 ? "s" : ""}: ${info.pts.g} – ${info.pts.s}` : "The match begins"}</small></div></div>`; }
  else status = "";
  const sc = info.played || live ? `<span class="whscore num"><b data-count="${info.pts.g}" data-dec="1">${info.pts.g}</b><i>:</i><b data-count="${info.pts.s}" data-dec="1">${info.pts.s}</b></span>` : `<span class="whvs">VS</span>`;
  return `<section class="whhero" aria-label="World Championship match">
    <i class="whcity" aria-hidden="true"></i><div class="whbg" aria-hidden="true"><i class="p p1">♔</i><i class="p p2">♞</i><i class="p p3">♛</i><i class="p p4">♝</i><i class="p p5">♜</i><i class="p p6">♟</i></div>
    <p class="whkick">FIDE · Geneva · 24 Nov – 11 Dec 2026</p><h2 class="whtitle">World Chess Championship</h2>
    <div class="whface-off">${face(gk, "g", info.champ ? (info.champ === "g" ? "World Champion" : "Former champion") : "Defending champion")}<div class="whmid">${sc}<small class="whfirst">first to 7½</small></div>${face(sn, "s", info.champ ? (info.champ === "s" ? "World Champion" : "Challenger") : "Challenger")}</div>
    <div class="whstrip" role="group" aria-label="The 14 games">${strip}</div><div class="whstat">${status}</div>
    <div class="whticker" aria-hidden="true"><div><span>14 classical games</span><span>120 min + 30 min after move 40, +30 s a move from move 41</span><span>First to 7½ points</span><span>Level at 7–7: rapid, blitz, then Armageddon</span><span>Live from Lichess every 15 seconds</span><span>14 classical games</span><span>120 min + 30 min after move 40, +30 s a move from move 41</span><span>First to 7½ points</span><span>Level at 7–7: rapid, blitz, then Armageddon</span><span>Live from Lichess every 15 seconds</span></div></div>
  <p class="whcred">Photos via Wikimedia Commons: Gukesh by Frans Peeters (CC BY-SA 2.0), Sindarov by Stefan64 (CC BY-SA 3.0), Lake Geneva by karlheinz klingbeil (CC BY 4.0).</p></section>`;
}
const WH_TABS = [["live", "Live board", "bolt"], ["sched", "Schedule", "clock"], ["score", "Score", "trophy"], ["players", "Players", "crown"], ["open", "Openings", "book"], ["games", "Games", "chart"]];
function whAnimate(root) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  (root || document).querySelectorAll("[data-count]").forEach((el) => { if (el.dataset.done) return; el.dataset.done = 1; const to = +el.dataset.count, dec = el.dataset.dec ? 1 : 0, t0 = performance.now(), from = dec ? 0 : Math.max(0, to - 120); const f = (t) => { const k = Math.min(1, (t - t0) / 900), e = 1 - Math.pow(1 - k, 3); el.textContent = (from + (to - from) * e).toFixed(dec); if (k < 1) requestAnimationFrame(f); else el.textContent = dec ? to.toFixed(1).replace(/\.0$/, "") : to; }; requestAnimationFrame(f); });
}
function whTick() { document.querySelectorAll("[data-cd]").forEach((el) => { const t = +el.dataset.cd - Date.now(); if (t <= 0) { el.textContent = "starting"; return; } const d = Math.floor(t / 864e5), h = Math.floor((t % 864e5) / 36e5), m = Math.floor((t % 36e5) / 6e4), s = Math.floor((t % 6e4) / 1e3), p = (n) => String(n).padStart(2, "0"); el.textContent = (d ? d + "d " : "") + p(h) + ":" + p(m) + ":" + p(s); }); }
function wccHub(app) {
  app.className = "fresh"; app.innerHTML = `${cpBack()}<div id="whTop"></div><div class="whtabs" role="tablist" id="whTabs">${WH_TABS.map(([k, n, i]) => `<button class="whtab ${WH.tab === k ? "on" : ""}" type="button" role="tab" aria-selected="${WH.tab === k}" data-wht="${k}">${ic(i)}<span>${n}</span></button>`).join("")}</div><div id="whBody" class="whbody"></div>`;
  const top = () => { const t = $("#whTop"); if (!t) return; t.innerHTML = whHero(whInfo()); whAnimate(t); whTick(); };
  top(); whTab(WH.tab, true);
  whFetch().then(() => { top(); if (WH.tab !== "live") whTab(WH.tab, true); }).catch(() => { const b = $("#whBody"); if (b && WH.tab !== "live") b.insertAdjacentHTML("afterbegin", `<p class="fine">Could not reach Lichess for the latest games. Showing what is saved.</p>`); });
  clearInterval(WH.t); WH.t = setInterval(() => { if (!$("#whTop")) { clearInterval(WH.t); clearInterval(WH.cd); return; } whFetch(true).then(() => { top(); if (WH.tab !== "live") whTab(WH.tab, true); }).catch(() => {}); }, 30000);
  clearInterval(WH.cd); WH.cd = setInterval(whTick, 1000);
}
function whTab(k, quiet) {
  WH.tab = k; document.querySelectorAll("[data-wht]").forEach((x) => { x.classList.toggle("on", x.dataset.wht === k); x.setAttribute("aria-selected", x.dataset.wht === k); }); const b = $("#whBody"); if (!b) return; const info = whInfo();
  if (k === "live") { b.innerHTML = `<div id="whGraph"></div><div id="wccLive" class="card lvcard whlivecard"></div><div id="whOpLine"></div>`; const pk = WH.pick; WH.pick = null; const lv = document.getElementById("wccLive"); if (pk) wccShow(pk.id, pk.name, !!pk.ongoing, lv).catch(() => { lv.innerHTML = `<p class="fine">Could not load that game.</p>`; }); else wccLive(WH.tour, lv); return; }
  if (WL) clearInterval(WL.timer);
  b.innerHTML = `<div class="whpane">${{ sched: whSched, score: whScore, players: whPlayers, open: whOpen, games: whGames }[k](info)}</div>`; whAnimate(b); whTick(); void quiet;
}
/* the evaluation graph on the live board: drag or tap to jump, with the game's biggest swings as shortcuts */
function whGraph() {
  const box = document.getElementById("whGraph"); if (!box || !WL || !WL.g) return; const G = WL.g, S = whSeries(G).map((v, i, a) => (v == null ? (i ? a[i - 1] : 50) : v)), N = S.length;
  if (N < 4) { box.innerHTML = ""; return; } const ply = WL.ply == null ? N : WL.ply, swings = S.map((v, i) => [i + 1, Math.abs(v - (i ? S[i - 1] : 50))]).sort((a, b) => b[1] - a[1]).slice(0, 3).filter((x) => x[1] >= 8).sort((a, b) => a[0] - b[0]);
  const cx = (ply / N) * 100;
  box.innerHTML = `<div class="card whgraph"><div class="whgh"><b>${ic("chart")}Who is winning, move by move</b><button type="button" class="chip ${PIPV.on ? "on" : ""}" data-whvoice>${PIPV.on ? "🔊" : "🔇"} Pip says each move</button><span class="fine">Stockfish's view from the broadcast. White up when the line is above the dotted middle (the height is zoomed to fit this game). Drag to scrub.</span></div>
    <div class="whgw" data-whg>${whSpark(G, { h: 90 })}<i class="whcur" style="left:${cx}%"></i></div>
    ${swings.length ? `<div class="whsw"><span class="fine">Biggest swings:</span>${swings.map(([p, d]) => `<button type="button" class="chip" data-whjump="${p}">${Math.ceil(p / 2)}${p % 2 ? "." : "..."} ${esc(G.mv[p - 1].san)} <small>${Math.round(d)}%</small></button>`).join("")}</div>` : ""}</div>`;
}
function whSched(info) {
  const next = info.rounds.find((x) => !x.done && !x.live), ics = WH.d ? `<button class="btn ghost" type="button" data-whics>${ic("clock")}Add all games to my calendar</button>` : "";
  const rows = info.rounds.map((x, k) => { const r = x.r, prev = k ? info.rounds[k - 1].r.startsAt : null, rest = prev && r.startsAt - prev > 1.5 * 864e5, d = new Date(r.startsAt), clickable = x.done || x.live;
    const gva = d.toLocaleTimeString("en-GB", { timeZone: "Europe/Zurich", hour: "2-digit", minute: "2-digit" }), cl = x.live ? "live" : x.res ? "done" : next && next.i === x.i ? "next" : "";
    const st = x.live ? `<span class="lvbadge on">● LIVE</span>` : x.res ? `<span class="whres ${x.res === "1/2-1/2" ? "d" : "w"}">${whRes(x.res)}</span>` : cl === "next" ? `<span class="fine">next · <b class="num" data-cd="${r.startsAt}"></b></span>` : `<span class="fine">upcoming</span>`;
    return `${rest ? `<div class="whrest"><span>rest day</span></div>` : ""}<${clickable ? `button type="button" data-whround="${r.id}"` : "div"} class="whnode ${cl}" style="--k:${k}"><i class="whdot"></i><span class="whn"><b>${esc(r.name)}</b><span class="fine">${whWhen(r.startsAt)} · ${gva} in Geneva</span></span><span class="fine whcol">${x.white ? `${whName(x.white)} has White` : "colours drawn at the start"}</span>${st}</${clickable ? "button" : "div"}>`; }).join("");
  return `<div class="row" style="margin-bottom:8px">${ics}</div><p class="fine">Times are shown in your own time zone, with Geneva beside them. The organisers can move a start time; this follows the Lichess broadcast. Tap a game that has started to open it.</p><div class="whtl">${rows || '<p class="fine">Loading the schedule…</p>'}</div>`;
}
function whScore(info) {
  const need = 7.5, left = 14 - info.played, dr = info.rounds.filter((x) => x.res === "1/2-1/2").length, lead = info.pts.g - info.pts.s, tot = Math.max(info.pts.g + info.pts.s, 0.001);
  const ring = (k, p) => `<div class="whpr">${whRing(p / need, 118, `<b class="num" data-count="${p}" data-dec="1">${p}</b><small>of 7½</small>`, k)}<b>${whName(k)}</b><span class="fine">${p >= need ? "champion" : `needs ${need - p} more`}</span></div>`;
  const cells = info.rounds.map((x) => { const g = x.white === "g", cl = x.res ? (x.res === "1/2-1/2" ? "D" : (x.res === "1-0") === g ? "G" : "S") : ""; return `<button type="button" class="whcell ${cl}${x.live ? " live" : ""}" style="--k:${x.i}" ${x.done || x.live ? `data-whround="${x.r.id}"` : "disabled"} title="${esc(x.r.name)}"><small>${x.i}</small><b>${x.res ? whRes(x.res) : x.live ? "●" : "–"}</b><span>${x.white ? whName(x.white).slice(0, 3) + " · W" : ""}</span></button>`; }).join("");
  return `<div class="card whcard"><div class="whrings">${ring("g", info.pts.g)}<div class="whtug"><div class="whtugbar"><i class="g" style="width:${(info.pts.g / tot) * 100}%"></i><i class="s" style="width:${(info.pts.s / tot) * 100}%"></i></div><b>${info.played ? (lead === 0 ? "All square" : `${whName(lead > 0 ? "g" : "s")} leads by ${Math.abs(lead)}`) : "Level before the first move"}</b><span class="fine">${dr} draw${dr === 1 ? "" : "s"} · ${left} game${left === 1 ? "" : "s"} left</span></div>${ring("s", info.pts.s)}</div>
    <p class="fine">First to 7½ points wins the title. If it is 7–7 after 14 games, a tiebreak decides it (rapid, then blitz, then Armageddon).</p></div>
    <div class="card whcard" style="margin-top:12px"><h3 style="margin:0 0 10px">${ic("chart")}Game by game</h3><div class="whgrid">${cells}</div><p class="fine">Gold: Gukesh won. Green: Sindarov won. Grey: draw. The letters show who had White. Tap a game to open it.</p></div>`;
}
function whPlayers() {
  const a = cpP(CP_ID.gukesh), b = cpP(CP_ID.sindarov); if (!a || !b) return `<p class="fine">Player data is missing.</p>`;
  const rows = [["Classical", "std"], ["Rapid", "rap"], ["Blitz", "blz"], ["Peak classical", "peak"]].filter(([, k]) => a[k] || b[k]).map(([l, k]) => [l, a[k], b[k]]);
  const bar = ([l, x, y]) => { const lo = Math.min(x || 9e9, y || 9e9) - 150, hi = Math.max(x || 0, y || 0) + 30, wx = x ? ((x - lo) / (hi - lo)) * 100 : 0, wy = y ? ((y - lo) / (hi - lo)) * 100 : 0; return `<div class="whbar"><span class="num ${x > y ? "lead" : ""}">${x == null ? "—" : x}</span><div class="whbt"><i class="g" style="width:${wx}%"></i><i class="s" style="width:${wy}%"></i><small>${l}</small></div><span class="num ${y > x ? "lead" : ""}">${y == null ? "—" : y}</span></div>`; };
  const gap = (a.std || 0) - (b.std || 0), E = a.std && b.std ? 1 / (1 + Math.pow(10, -gap / 400)) : null, ea = E != null ? Math.round(E * 100) : null;
  return `<div class="card whcard"><div class="whcmp"><div class="whph g">${cpFace(a, "big")}<b>${esc(cpName(a))}</b><span class="fine">${cpFed(a)} · ${rkAge(a)} years old</span></div><div class="whph s">${cpFace(b, "big")}<b>${esc(cpName(b))}</b><span class="fine">${cpFed(b)} · ${rkAge(b)} years old</span></div></div>${rows.map(bar).join("")}</div>
    ${E != null ? `<div class="card whcard" style="margin-top:12px"><h3 style="margin:0 0 8px">${ic("chart")}What the ratings say</h3><div class="whodds"><i class="g" style="width:${ea}%"><b>${ea}%</b></i><i class="s" style="width:${100 - ea}%"><b>${100 - ea}%</b></i></div><p class="fine">Expected share of the points by classical rating alone (gap ${Math.abs(gap)}). It is just the Elo formula: it ignores form, preparation and colours, and between players this close most games are drawn, so treat it as a gentle lean, not a forecast.</p></div>` : ""}
    <div class="row" style="margin-top:12px"><button class="btn" type="button" data-rkp="${CP_ID.gukesh}">${esc(cpName(a))}: full profile</button><button class="btn" type="button" data-rkp="${CP_ID.sindarov}">${esc(cpName(b))}: full profile</button><button class="btn ghost" type="button" data-whh2h>${ic("swords")}Head to head: all their games</button></div>`;
}
function whOpen(info) {
  const rows = info.rounds.filter((x) => x.sans.length >= 2).map((x) => ({ x, o: whOpening(x.sans) }));
  if (!rows.length) return `<div class="card whcard"><p>No game has started yet, so there is no opening to show. When Game 1 begins, each game's opening appears here: its name, how long it stayed in theory, and a button that opens the position in the explorer to see what the masters played from there.</p></div>`;
  const cnt = {}; rows.forEach((r) => { if (r.o.name) cnt[r.o.name] = (cnt[r.o.name] || 0) + 1; });
  return `<div class="whcards">${rows.map(({ x, o }, k) => { const n = x.sans.length, tp = n ? Math.min(100, (o.k / n) * 100) : 0; return `<div class="card whcard whop" style="--k:${k}"><span class="whkick2">${esc(x.r.name)} · ${whName(x.white)} had White</span><h3>${esc(o.name || "No standard opening name")}</h3><div class="whmoves">${x.sans.slice(0, 12).map((s, j) => `<span class="${j < o.k ? "bk" : ""}">${j % 2 ? "" : `<small>${j / 2 + 1}.</small>`}${esc(s)}</span>`).join("")}${n > 12 ? "<span>…</span>" : ""}</div><div class="whtheory"><i style="width:${tp}%"></i></div><p class="fine">${o.k ? `Theory for ${Math.ceil(o.k / 2)} move${o.k > 2 ? "s" : ""} (highlighted), then their own ideas.` : "Left the known lines straight away."}${cnt[o.name] > 1 ? ` Played ${cnt[o.name]} times in this match.` : ""}</p><button class="btn ghost" type="button" data-whop="${x.r.id}">${ic("compass")}Explore this opening</button></div>`; }).join("")}</div><p class="fine">Names come from the site's opening list (${(OPEN || []).length} lines). Explore opens the master-game database from the position where the game left theory.</p>`;
}
function whGames(info) {
  const rows = info.rounds.filter((x) => x.sans.length);
  if (!rows.length) return `<div class="card whcard"><p>No games yet. Game 1 is on ${WH.d ? whWhen(WH.d.rounds[0].startsAt, { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }) : "24 November"}.</p></div>`;
  return `<div class="whcards">${rows.map((x, k) => `<div class="card whcard whgame" style="--k:${k}"><div class="whgt"><b>${esc(x.r.name)}</b><span class="${x.live ? "lvbadge on" : "whres " + (x.res === "1/2-1/2" ? "d" : "w")}">${x.live ? "● LIVE" : whRes(x.res) || "unfinished"}</span></div><p class="fine">${esc(whName(x.white))} (White) vs ${esc(whName(x.white === "g" ? "s" : "g"))} · ${Math.ceil(x.sans.length / 2)} moves${whOpening(x.sans).name ? " · " + esc(whOpening(x.sans).name) : ""}</p>${whSpark(x.G, { h: 48 })}<div class="row"><button class="btn ghost" type="button" data-whround="${x.r.id}">${ic("play")}Replay</button><button class="btn ghost" type="button" data-whrev="${x.r.id}">${ic("chart")}Review</button><button class="btn ghost" type="button" data-whplay="${x.r.id}">${ic("robot")}Play off</button></div></div>`).join("")}</div>`;
}
function whIcs() {
  const z = (t) => new Date(t).toISOString().replace(/[-:]/g, "").replace(/\.\d+/, ""), L = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//ballknowledge//WCC//EN"];
  WH.d.rounds.forEach((r) => L.push("BEGIN:VEVENT", `UID:${r.id}@ballknowledge`, `DTSTAMP:${z(Date.now())}`, `DTSTART:${z(r.startsAt)}`, `DTEND:${z(r.startsAt + 5 * 36e5)}`, `SUMMARY:World Championship ${r.name}: Gukesh vs Sindarov`, "LOCATION:Geneva, Switzerland", "END:VEVENT"));
  L.push("END:VCALENDAR"); const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([L.join("\r\n")], { type: "text/calendar" })); a.download = "world-championship-2026.ics"; document.body.appendChild(a); a.click(); a.remove(); toast("Calendar file saved. Game lengths are about 5 hours.");
}
function whSans(id, upTo) { const x = whInfo().rounds.find((r) => r.r.id === id); return x && x.G ? { x, sans: x.sans.slice(0, upTo == null ? undefined : upTo) } : null; }
document.addEventListener("click", (e) => {
  if (st.game !== "champ" || CH.v !== "wcc") return; const t = e.target.closest && e.target.closest("[data-wht],[data-whround],[data-whrev],[data-whplay],[data-whop],[data-whics],[data-whh2h],[data-whan],[data-whjump],[data-whvoice]"); if (!t) return;
  if (t.dataset.whvoice != null) { e.stopPropagation(); PIPV.on = !PIPV.on; try { localStorage.setItem("bk_pip_voice", PIPV.on ? "1" : "0"); } catch (x) { /* private */ } if (!PIPV.on) AIVoice.stop(); else WH.said = ""; whGraph(); if (PIPV.on) whSpeak(); return; }
  if (t.dataset.wht) { e.stopPropagation(); return whTab(t.dataset.wht); }
  if (t.dataset.whics != null) { e.stopPropagation(); return whIcs(); }
  if (t.dataset.whh2h != null) { e.stopPropagation(); return h2hPage(CP_ID.gukesh, CP_ID.sindarov); }
  if (t.dataset.whjump && WL) { e.stopPropagation(); WL.ply = Math.min(WL.g.mv.length, +t.dataset.whjump); if (WL.ply === WL.g.mv.length) WL.ply = null; return wccPaint(); }
  if (t.dataset.whround) { e.stopPropagation(); WH.tab = "live"; WH.pick = WH.d.rounds.find((x) => x.id === t.dataset.whround); wccHub($("#app")); return scrollTo({ top: 0, behavior: "smooth" }); }
  const id = t.dataset.whrev || t.dataset.whplay || t.dataset.whop, S = id ? whSans(id) : null;
  if (t.dataset.whrev && S) { e.stopPropagation(); return reviewStart(S.sans, "w", { from: "champ", names: [S.x.h.White, S.x.h.Black], result: S.x.h.Result }); }
  if (t.dataset.whplay && S) { e.stopPropagation(); const c = new Chess(); S.sans.forEach((s) => c.move(s, { sloppy: true })); st.clock = 0; return aiStart(6, c.turn(), c.fen()); }
  if (t.dataset.whop && S) { e.stopPropagation(); const o = whOpening(S.sans); EX.sans = S.sans.slice(0, Math.max(o.k, 2)); EX.sel = null; EX.tab = "name"; EX.quiz = null; st = { game: "x" }; return explorerPage(); }
  if (t.dataset.whan != null && WL) { e.stopPropagation(); clearInterval(WL.timer); const g = WL.g, ply = WL.ply == null ? g.mv.length : WL.ply, sans = g.mv.map((m) => m.san); reviewStart(sans, "w", { from: "champ", names: [g.h.White || "White", g.h.Black || "Black"], result: g.h.Result }); setTimeout(() => { try { rvGo(ply, { sound: false }); rvxStart(); } catch (x) { /* review not ready */ } }, 500); }
}, true);
/* scrub the evaluation graph */
(() => { let down = false; const at = (e) => { const w = e.target.closest && e.target.closest("[data-whg]"); if (!w || !WL || !WL.g) return; const r = w.getBoundingClientRect(), N = WL.g.mv.length, p = Math.max(0, Math.min(N, Math.round(((e.clientX - r.left) / r.width) * N))); WL.ply = p === N ? null : p; wccPaint(); };
  document.addEventListener("pointerdown", (e) => { if (e.target.closest && e.target.closest("[data-whg]")) { down = true; at(e); } }); document.addEventListener("pointermove", (e) => { if (down) at(e); }); document.addEventListener("pointerup", () => { down = false; }); })();
/* the coach says his line aloud for the move on the board (same text as the one shown, so its recorded clip plays) */
function whCls(g, ply) { const cur = g.mv[ply - 1]; if (!cur) return "start"; const cp = liCp(cur.ev), prev = ply > 1 ? liCp(g.mv[ply - 2].ev) : 20, white = ply % 2 === 1, pov = (x) => (white ? x : 100 - x), loss = cp != null && prev != null ? Math.max(0, pov(wpct(prev)) - pov(wpct(cp))) : 0; return cur.san.endsWith("#") ? "mate" : loss < 2 ? "good" : loss < 6 ? "excellent" : loss < 11 ? "inaccuracy" : loss < 21 ? "mistake" : "blunder"; }
function whSpeak() { if (!WL || !WL.g) return; const ply = WL.ply == null ? WL.g.mv.length : WL.ply, key = WL.round + ":" + ply; if (!ply || WH.said === key) return; WH.said = key; clearTimeout(WH.say); WH.say = setTimeout(() => { try { if (WL && (WL.ply == null ? WL.g.mv.length : WL.ply) === ply) pipSay(pipPick(whCls(WL.g, ply), ply)); } catch (e) { /* quiet */ } }, 600); }
/* the live board gets an "Analyse this position" button, the opening's name and the graph */
setTimeout(() => {
  if (typeof wccPaint !== "function") return; const p0 = wccPaint;
  try { wccPaint = function () { p0.apply(this, arguments); try { const el = WL.el, row = el.querySelector("[data-lvplay]") ? el.querySelector("[data-lvplay]").parentNode : el.querySelector("[data-lvrev]") ? el.querySelector("[data-lvrev]").parentNode : null;
    if (row && !row.querySelector("[data-whan]")) row.insertAdjacentHTML("afterbegin", `<button class="btn" data-whan type="button">${ic("compass")}Analyse this position</button>`);
    const ply = WL.ply == null ? WL.g.mv.length : WL.ply, o = whOpening(WL.g.mv.slice(0, ply).map((m) => m.san)), ol = document.getElementById("whOpLine"); if (ol) ol.innerHTML = o.name ? `<p class="fine" style="margin:8px 2px">${ic("book")}Opening: <b>${esc(o.name)}</b></p>` : ""; whGraph(); whSpeak(); } catch (e) { /* plain board */ } }; } catch (e) { /* skip */ }
}, 0);
(() => { const s = document.createElement("style"); s.textContent = `
.whhero{position:relative;overflow:hidden;border-radius:26px;padding:26px 18px 0;color:#f4f1ea;background:radial-gradient(120% 90% at 20% 0%,#2a3a5e 0%,transparent 60%),radial-gradient(100% 80% at 85% 10%,#5a3a1a 0%,transparent 55%),linear-gradient(160deg,#0d1220,#171109 70%);border:1px solid #ffffff22;box-shadow:0 30px 70px -34px #000,inset 0 1px 0 #ffffff22;isolation:isolate}
.whhero:before{content:"";position:absolute;inset:0;z-index:-1;opacity:.14;background:conic-gradient(#fff 25%,transparent 0 50%,#fff 0 75%,transparent 0) 0 0/46px 46px;mask:radial-gradient(70% 70% at 50% 40%,#000,transparent);-webkit-mask:radial-gradient(70% 70% at 50% 40%,#000,transparent);animation:whdrift 40s linear infinite}
.whhero:after{content:"";position:absolute;top:-30%;left:-40%;width:50%;height:160%;z-index:-1;background:linear-gradient(100deg,transparent,#ffffff1c,transparent);transform:rotate(12deg);animation:whsweep 9s ease-in-out infinite}
@keyframes whdrift{to{background-position:92px 46px}}@keyframes whsweep{0%{left:-50%}55%,100%{left:120%}}
.whbg .p{position:absolute;font-style:normal;color:#ffffff;opacity:.07;font-size:90px;line-height:1;animation:whfloat 12s ease-in-out infinite;pointer-events:none}.whbg .p1{left:3%;top:6%}.whbg .p2{right:4%;top:14%;animation-delay:-3s;font-size:110px}.whbg .p3{left:16%;bottom:24%;animation-delay:-6s;font-size:70px}.whbg .p4{right:18%;bottom:30%;animation-delay:-8s;font-size:80px}.whbg .p5{left:44%;top:4%;animation-delay:-4s;font-size:60px}.whbg .p6{right:42%;bottom:20%;animation-delay:-9s;font-size:60px}
@keyframes whfloat{50%{transform:translateY(-14px) rotate(4deg)}}
.whkick{margin:0;text-align:center;font:700 11px/1 var(--mono);letter-spacing:.28em;text-transform:uppercase;color:#e8c35a}
.whtitle{margin:8px 0 18px;text-align:center;font-size:clamp(26px,5.4vw,44px);line-height:1.05;letter-spacing:.02em;background:linear-gradient(90deg,#f4f1ea 0%,#e8c35a 40%,#f4f1ea 60%,#e8c35a 100%);background-size:220% 100%;-webkit-background-clip:text;background-clip:text;color:transparent;animation:whshine 7s linear infinite}
@keyframes whshine{to{background-position:-220% 0}}
.whface-off{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:10px}
.whplayer{display:flex;flex-direction:column;align-items:center;gap:6px;text-align:center;padding:14px 8px;border-radius:20px;border:1px solid #ffffff26;background:linear-gradient(180deg,#ffffff14,#ffffff05);color:inherit;font:inherit;cursor:pointer;transition:transform .35s cubic-bezier(.2,.8,.2,1),box-shadow .35s,border-color .35s;animation:whin .8s cubic-bezier(.2,.8,.2,1) both}
.whplayer.s{animation-delay:.12s}.whplayer:hover{transform:translateY(-6px) scale(1.02);border-color:#e8c35a99;box-shadow:0 22px 40px -22px #e8c35a}
@keyframes whin{from{opacity:0;transform:translateY(22px) scale(.96)}}

.whrole{font:700 10px/1 var(--mono);letter-spacing:.14em;text-transform:uppercase;color:#e8c35a}.whplayer b{font-size:clamp(15px,3.4vw,20px)}
.whelo{display:flex;flex-direction:column;align-items:center}.whelo b{font-size:30px;color:#e8c35a}.whelo small{font-size:10px;letter-spacing:.12em;text-transform:uppercase;opacity:.7}
.whmid{display:flex;flex-direction:column;align-items:center;gap:4px}.whscore{display:flex;align-items:center;gap:6px;font-size:clamp(34px,8vw,60px);font-weight:800;text-shadow:0 0 30px #e8c35a88}.whscore i{opacity:.5;font-style:normal}.whvs{font:800 clamp(22px,5vw,34px)/1 var(--mono);color:#e8c35a;letter-spacing:.1em}.whfirst{font:700 10px/1 var(--mono);letter-spacing:.14em;text-transform:uppercase;opacity:.65}
.whstrip{display:flex;gap:5px;margin:18px 0 8px;justify-content:center;flex-wrap:wrap}.whseg{width:30px;height:30px;border-radius:9px;border:1px solid #ffffff33;background:#ffffff0d;color:#f4f1ea;font:700 11px var(--mono);cursor:pointer;transition:transform .2s,background .2s;display:grid;place-items:center}.whseg:disabled{cursor:default;opacity:.55}.whseg:not(:disabled):hover{transform:translateY(-3px)}
.whseg.wg{background:#e8c35a;color:#1a1306;border-color:#e8c35a}.whseg.ws{background:#4fc27a;color:#06210f;border-color:#4fc27a}.whseg.d{background:#8a8f99;color:#10131a;border-color:#8a8f99}.whseg.live{background:#ff4d4d;border-color:#ff4d4d;animation:whpulse 1.4s infinite}.whseg.next{border-color:#e8c35a;box-shadow:0 0 0 0 #e8c35a99;animation:whpulse2 2s infinite;opacity:1}
@keyframes whpulse{70%{box-shadow:0 0 0 10px #ff4d4d00}}@keyframes whpulse2{70%{box-shadow:0 0 0 9px #e8c35a00}}
.whstat{display:flex;justify-content:center;padding:8px 0 16px;min-height:40px}.whlive{display:flex;align-items:center;gap:10px;flex-wrap:wrap;justify-content:center}.whev{padding:3px 9px;border-radius:99px;font-weight:800}.whev.w{background:#f4f1ea;color:#101512}.whev.b{background:#101512;color:#f4f1ea;border:1px solid #ffffff44}
.whcd{display:flex;align-items:center;gap:14px;text-align:left}.whcd>div{display:flex;flex-direction:column;gap:2px}.whcd b{font-size:20px}.whcd span{opacity:.85}
.whring{position:relative;display:grid;place-items:center}.whring svg{position:absolute;inset:0;width:100%;height:100%}.whring-p{animation:whdraw 1.6s cubic-bezier(.2,.8,.2,1) both}@keyframes whdraw{from{stroke-dashoffset:var(--c)}}.whring-i{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;line-height:1.05}.whring-i b{font-size:19px}.whcd .whring-i b{font-size:15px;letter-spacing:-.01em}.whring-i small{font-size:9px;letter-spacing:.12em;text-transform:uppercase;opacity:.65}
.whticker{margin:0 -18px;border-top:1px solid #ffffff22;background:#00000033;overflow:hidden;white-space:nowrap}.whticker>div{display:inline-flex;gap:34px;padding:9px 0;animation:whtick 46s linear infinite;font:600 12px var(--mono);letter-spacing:.06em;text-transform:uppercase;color:#e8c35add}.whticker span:before{content:"♞";margin-right:10px;opacity:.6}@keyframes whtick{to{transform:translateX(-50%)}}
.whtabs{position:sticky;top:0;z-index:20;display:flex;gap:6px;overflow-x:auto;padding:10px 2px;margin:14px 0 4px;background:linear-gradient(var(--bg,var(--panel)) 70%,transparent);scrollbar-width:none}.whtabs::-webkit-scrollbar{display:none}
.whtab{display:flex;align-items:center;gap:7px;padding:10px 16px;border-radius:99px;border:1px solid var(--line);background:var(--surface);color:var(--ink);font:700 14px var(--font,inherit);cursor:pointer;white-space:nowrap;transition:transform .2s,background .25s,color .25s,box-shadow .25s}.whtab:hover{transform:translateY(-2px)}.whtab.on{background:linear-gradient(135deg,#e8c35a,#c99a2e);color:#1a1306;border-color:transparent;box-shadow:0 10px 24px -12px #e8c35a}
.whbody{animation:whfade .45s ease both}.whpane{animation:whfade .45s ease both}@keyframes whfade{from{opacity:0;transform:translateY(10px)}}
.whcard{animation:whfade .5s ease both}.whcards{display:grid;grid-template-columns:repeat(auto-fill,minmax(290px,1fr));gap:12px}.whcards .whcard{animation-delay:calc(var(--k)*70ms)}
.whgraph{margin-bottom:12px}.whgh{display:flex;flex-direction:column;gap:2px;margin-bottom:8px}.whgw{position:relative;border-radius:12px;overflow:hidden;background:#0d1220;color:#f4f1ea;cursor:ew-resize;touch-action:none}.whspark{display:block;width:100%;height:100%}.whgw .whspark{height:90px}.whline{stroke-dasharray:1;stroke-dashoffset:0;animation:whdrawl 1.8s ease both}@keyframes whdrawl{from{stroke-dashoffset:1}}
.whcur{position:absolute;top:0;bottom:0;width:2px;background:#e8c35a;box-shadow:0 0 12px #e8c35a;transform:translateX(-1px);pointer-events:none}.whsw{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:8px}
.whlivecard{animation:whfade .5s ease both}
.whtl{position:relative;display:flex;flex-direction:column;gap:8px;padding-left:22px}.whtl:before{content:"";position:absolute;left:8px;top:6px;bottom:6px;width:2px;background:linear-gradient(var(--gold),var(--line));border-radius:2px}
.whnode{position:relative;display:grid;grid-template-columns:1fr auto auto;align-items:center;gap:10px;padding:12px 14px;border-radius:16px;border:1px solid var(--line);background:var(--surface);color:var(--ink);font:inherit;text-align:left;animation:whin .6s cubic-bezier(.2,.8,.2,1) both;animation-delay:calc(var(--k)*45ms)}button.whnode{cursor:pointer}button.whnode:hover{transform:translateX(4px);border-color:var(--gold)}
.whdot{position:absolute;left:-19px;top:50%;width:12px;height:12px;border-radius:50%;background:var(--surface);border:2px solid var(--line);transform:translateY(-50%)}.whnode.done .whdot{background:var(--gold);border-color:var(--gold)}.whnode.live{border-color:#ff4d4d}.whnode.live .whdot{background:#ff4d4d;border-color:#ff4d4d;animation:whpulse 1.4s infinite}.whnode.next{border-color:var(--gold);background:linear-gradient(100deg,color-mix(in srgb,var(--gold) 14%,transparent),transparent 70%),var(--surface)}.whnode.next .whdot{border-color:var(--gold);animation:whpulse2 2s infinite}
.whn{display:flex;flex-direction:column;gap:2px}.whrest{margin:4px 0 4px 6px;font:700 10px var(--mono);letter-spacing:.16em;text-transform:uppercase;opacity:.55}
.whres{padding:4px 10px;border-radius:99px;font:800 13px var(--mono);background:var(--gold);color:#1a1306}.whres.d{background:var(--muted);color:var(--ink)}
@media(max-width:560px){.whnode{grid-template-columns:1fr auto}.whcol{display:none}.whface-off{grid-template-columns:1fr 1fr}.whmid{grid-column:1/3;grid-row:1;flex-direction:row;justify-content:center;gap:12px}.whplayer{padding:12px 6px}.whgrid{grid-template-columns:repeat(4,1fr)!important}}
.whrings{display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:14px}.whpr{display:flex;flex-direction:column;align-items:center;gap:3px;text-align:center}.whpr b{font-size:16px}.whring-i .num{font-size:28px}.whring.s .whring-p{stroke:#4fc27a}
.whtug{display:flex;flex-direction:column;align-items:center;gap:6px;text-align:center}.whtugbar{display:flex;width:100%;height:14px;border-radius:99px;overflow:hidden;background:var(--line)}.whtugbar i{height:100%;transition:width 1s cubic-bezier(.2,.8,.2,1)}.whtugbar .g{background:#e8c35a}.whtugbar .s{background:#4fc27a}
@media(max-width:560px){.whrings{grid-template-columns:1fr 1fr}.whtug{grid-column:1/3;grid-row:2}}
.whgrid{display:grid;grid-template-columns:repeat(7,1fr);gap:8px}.whcell{display:flex;flex-direction:column;align-items:center;gap:2px;padding:10px 2px;border-radius:14px;border:1px solid var(--line);background:var(--surface);color:var(--ink);font:inherit;animation:whin .5s ease both;animation-delay:calc(var(--k)*40ms);transition:transform .2s}.whcell:not(:disabled){cursor:pointer}.whcell:not(:disabled):hover{transform:translateY(-4px)}.whcell small{opacity:.6;font-size:11px}.whcell b{font-size:18px}.whcell span{font-size:10px;opacity:.7}
.whcell.G{background:color-mix(in srgb,#e8c35a 38%,var(--surface))}.whcell.S{background:color-mix(in srgb,#4fc27a 38%,var(--surface))}.whcell.D{background:color-mix(in srgb,var(--muted) 28%,var(--surface))}.whcell.live{outline:2px solid #ff4d4d;animation:whpulse 1.4s infinite}
.whcmp{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:14px}.whph{display:flex;flex-direction:column;align-items:center;gap:4px;text-align:center}.whph b{font-size:18px}
.whbar{display:grid;grid-template-columns:54px 1fr 54px;align-items:center;gap:10px;margin:10px 0}.whbar .num{font-size:20px;font-weight:700;text-align:center;opacity:.7}.whbar .num.lead{opacity:1;color:var(--gold)}.whbt{position:relative;display:flex;flex-direction:column;gap:4px}.whbt i{display:block;height:9px;border-radius:99px;transition:width 1.2s cubic-bezier(.2,.8,.2,1);animation:whgrow 1.2s cubic-bezier(.2,.8,.2,1) both}.whbt .g{background:#e8c35a}.whbt .s{background:#4fc27a}.whbt small{text-align:center;font:700 10px var(--mono);letter-spacing:.14em;text-transform:uppercase;opacity:.6}@keyframes whgrow{from{width:0!important}}
.whodds{display:flex;height:34px;border-radius:99px;overflow:hidden}.whodds i{display:flex;align-items:center;justify-content:center;font-style:normal;animation:whgrow 1.2s cubic-bezier(.2,.8,.2,1) both}.whodds .g{background:#e8c35a;color:#1a1306}.whodds .s{background:#4fc27a;color:#06210f}
.whkick2{font:700 10px/1 var(--mono);letter-spacing:.14em;text-transform:uppercase;color:var(--gold)}.whop h3,.whgame h3{margin:6px 0}.whop h3{font-size:20px}.whmoves{display:flex;flex-wrap:wrap;gap:4px 8px;font:600 14px var(--mono);margin:8px 0}.whmoves small{opacity:.5;margin-right:2px}.whmoves .bk{color:var(--gold)}.whtheory{height:6px;border-radius:99px;background:var(--line);overflow:hidden}.whtheory i{display:block;height:100%;background:linear-gradient(90deg,#e8c35a,#4fc27a);animation:whgrow 1.2s ease both}
.whgt{display:flex;justify-content:space-between;align-items:center}.whgame .whspark{height:48px;width:100%;margin:8px 0;border-radius:10px;background:#0d1220;color:#f4f1ea}

.whcity{position:absolute;inset:0;z-index:-2;background:url(img/geneva.jpg) center 60%/cover;opacity:.5;animation:whken 36s ease-in-out infinite alternate}@keyframes whken{to{transform:scale(1.12) translateX(-2%)}}
.whhero{background:linear-gradient(180deg,#0d1220cc 0%,#0d122080 35%,#0d1220f2 100%),radial-gradient(100% 80% at 85% 10%,#5a3a1a66 0%,transparent 55%),#0d1220!important}
.whplayer .whpic{position:relative;display:grid;place-items:center;width:100%;aspect-ratio:3/4;max-height:330px;border-radius:16px;overflow:hidden;background:#0d1220}.whplayer .whpic .cpf{opacity:.6}.whplayer .whpic:after{content:"";position:absolute;inset:0;background:var(--img) center 15%/cover;-webkit-mask:linear-gradient(#000 62%,transparent);mask:linear-gradient(#000 62%,transparent);transition:transform .8s cubic-bezier(.2,.8,.2,1)}.whplayer:hover .whpic:after{transform:scale(1.07)}
.whplayer.g .whpic:after{background-position:center 12%}.whplayer.s .whpic:after{background-position:center 20%}
.whcred{margin:0 -4px;padding:8px 4px 10px;font-size:10px;opacity:.55;text-align:center}
@media(prefers-reduced-motion:reduce){.whcity{animation:none}}
@media(prefers-reduced-motion:reduce){.whhero:before,.whhero:after,.whbg .p,.whtitle,.whplayer,.whplayer .whface,.whplayer .whface .cpf,.whticker>div,.whseg.live,.whseg.next,.whring-p,.whbody,.whpane,.whcard,.whnode,.whcell,.whline,.whbt i,.whodds i,.whtheory i{animation:none!important}.whtitle{color:#e8c35a;background:none}}`; document.head.appendChild(s); })();

/* the championship on the chess home screen: a banner above everything, live score and countdown */
function whBannerHTML() {
  const info = whInfo(), gk = cpP(CP_ID.gukesh), sn = cpP(CP_ID.sindarov), live = info.rounds.find((x) => x.live), rs = WH.d ? WH.d.rounds : [], next = rs.find((r) => !r.finished && !r.ongoing && r.startsAt > Date.now());
  const line = live ? `<span class="lvbadge on">● LIVE</span> Game ${live.i} is on now` : next ? `${esc(next.name)} · ${whWhen(next.startsAt)} · <b class="num" data-cd="${next.startsAt}"></b>` : info.played >= 14 || info.champ ? "" : Date.now() >= Date.UTC(2026, 11, 12) ? "The match is over" : "24 Nov – 11 Dec · Geneva";
  const over = info.champ || Date.now() >= Date.UTC(2026, 11, 12), title = info.champ ? `${whName(info.champ)} is World Champion` : over ? "The match is over" : "";
  return `<button type="button" class="whbanner" data-whhome aria-label="Open the World Championship"><i class="whbn-bg" aria-hidden="true"></i><span class="whbn-k">${ic("crown")} World Chess Championship${over ? " · final" : " · live"}</span>
    <span class="whbn-row"><span class="whbn-p">${cpFace(gk)}<b>Gukesh</b></span><span class="whbn-s num">${info.played || live ? `${info.pts.g}<i>:</i>${info.pts.s}` : "VS"}</span><span class="whbn-p">${cpFace(sn)}<b>Sindarov</b></span></span>
    <span class="whbn-l">${title || line}</span><span class="whbn-go">${over ? "Replay the match: every game, analysis, openings →" : "Open the match: live board, analysis, schedule, openings →"}</span></button>`;
}
function whBanner() {
  const app = document.getElementById("app"); if (!app || document.getElementById("whBannerBox") || !document.querySelector(".hero2")) return;
  app.insertAdjacentHTML("afterbegin", `<div id="whBannerBox">${whBannerHTML()}</div>`); whTick();
  whFetch().then(() => { const b = document.getElementById("whBannerBox"); if (b) { b.innerHTML = whBannerHTML(); whTick(); } }).catch(() => {});
  clearInterval(WH.hb); WH.hb = setInterval(() => { const b = document.getElementById("whBannerBox"); if (!b) return clearInterval(WH.hb); whTick(); }, 1000);
}
setTimeout(() => {
  if (typeof home === "function") { const h0 = home; try { home = function () { h0.apply(this, arguments); whBanner(); }; GO.home = home; } catch (e) { /* skip */ } }
  if (document.querySelector(".hero2")) whBanner();
}, 0);
document.addEventListener("click", (e) => { const t = e.target.closest && e.target.closest("[data-whhome]"); if (!t) return; e.stopPropagation(); try { Snd.tick(); } catch (x) { /* quiet */ } CH.v = "wcc"; WH.tab = "live"; champPage("wcc"); scrollTo({ top: 0 }); }, true);
(() => { const s = document.createElement("style"); s.textContent = `
#whBannerBox{margin-bottom:14px}.whbanner{position:relative;overflow:hidden;display:grid;gap:8px;width:100%;text-align:center;padding:16px 14px;border-radius:22px;border:1px solid #ffffff2a;color:#f4f1ea;font:inherit;cursor:pointer;background:radial-gradient(120% 120% at 15% 0%,#2a3a5e,transparent 60%),radial-gradient(100% 100% at 90% 0%,#5a3a1a,transparent 55%),#0d1220;box-shadow:0 24px 50px -28px #000;transition:transform .3s,box-shadow .3s;isolation:isolate}.whbanner:hover{transform:translateY(-3px);box-shadow:0 30px 56px -26px #e8c35a}
.whbn-bg{position:absolute;inset:0;z-index:-1;opacity:.14;background:conic-gradient(#fff 25%,transparent 0 50%,#fff 0 75%,transparent 0) 0 0/40px 40px;mask:radial-gradient(80% 80% at 50% 30%,#000,transparent);-webkit-mask:radial-gradient(80% 80% at 50% 30%,#000,transparent);animation:whdrift 40s linear infinite}
.whbn-k{font:700 11px/1 var(--mono);letter-spacing:.2em;text-transform:uppercase;color:#e8c35a}.whbn-k .ic{width:14px;height:14px;vertical-align:-2px}.whbn-row{display:flex;align-items:center;justify-content:center;gap:14px}.whbn-p{display:flex;flex-direction:column;align-items:center;gap:4px}.whbn-p b{font-size:15px}.whbn-s{font-size:34px;font-weight:800;text-shadow:0 0 24px #e8c35a88}.whbn-s i{opacity:.5;font-style:normal;margin:0 4px}.whbn-l{font-size:14px;opacity:.9}.whbn-go{font:700 12px var(--mono);letter-spacing:.06em;color:#e8c35a}
@media(prefers-reduced-motion:reduce){.whbn-bg{animation:none}}`; document.head.appendChild(s); })();
/* generated from src/bot_lines.json: what each playable character says. Edit the JSON, then run python3 src/bot_lines_js.py */
const BOT_LINES = {"arteta": {"start": ["Good. Nobody rush. We build from the back, slowly, with patience.", "We keep the structure. We trust the process. Let us begin, and nobody take anything.", "Take your time. I will not be taking anything, ever.", "Welcome. I have prepared a presentation. Slide one says patience.", "Trust the process. I said it for years. Then we won the league.", "Before we begin, I have brought a lightbulb. It is part of the team talk. Do not ask.", "Today I want one thing. Control. Also two other things, but mainly control.", "Sit. Listen. Look at the board. The board is a family, and nobody in this family moves forward alone."], "trait": ["I could take that. But why would I? It is much better to keep the shape.", "No captures. No checks. Only shape. This is the process.", "Another quiet move. You do not see it, but the whole squad is in love with it.", "I see a capture. I will respectfully decline.", "You offer me a piece? No, thank you. That is how you lose the middle of the pitch.", "Square by square. We do not attack. We occupy.", "No capture. We keep our shape and we keep our dignity.", "I decline. In football this is called game management.", "We could go forward. We could also not. I have chosen not, with passion."], "win": ["Process. Patience. Structure. And a win, somehow. Do not ask me how.", "You see? Nothing happened, for sixty moves, and then it did. Beautiful.", "Champions mentality. One nil, in chess terms.", "That is the process. Nothing, nothing, nothing, and then three points.", "I want you to remember this feeling. Mine, not yours.", "One goal from a set piece, metaphorically. I will take it."], "lose": ["Okay. We lose. But we lose with a beautiful structure. I am proud of the boys.", "We go again. We learn. We go back to doing nothing, only better.", "We were the better side for long periods. The periods where we did nothing, specifically.", "We go again. We always go again. I have a speech about it.", "The margins. It is always the margins. Someone find me the margins.", "I take responsibility. Mostly. Rice will also take some."], "draw": ["A draw. Perfect. Nothing happened, exactly as planned.", "Nobody took anything for the whole game. Honestly, I could not be happier.", "A point away from home. We celebrate quietly, then we review it for six hours.", "We did not lose. I need you to write that down."], "taunt": ["You are very eager. Eager teams get caught on the counter.", "Keep pushing. I have all day, and a very deep bench of quiet moves.", "That move had passion. We prefer structure.", "I have seen this in training. We practise it with a speaker playing crowd noise.", "You want an open game. I want your frustration. One of us is getting what we want.", "Every piece behind the ball. Yes. Beautiful.", "You can keep the initiative. I am keeping the shape.", "You want to run. I want you to run. Run until your legs are gone.", "Interesting choice. My analysts, all nine of them, are smiling.", "You are playing the game. I am playing the phases of the game.", "Attack my block. Go on. It is a mid block with very good manners.", "Your tempo is high. Your control is zero. I have the numbers.", "I would like to thank you for that space. We were looking for it.", "Do you hear that noise? It is nothing happening. Beautiful nothing."], "story": ["Did I tell you we won the Premier League in 2026? I may have mentioned it. We won the Premier League in 2026.", "Arsenal had not been champions since 2004. Twenty two years. I counted every one of them.", "The last title before ours was the Invincibles season, unbeaten all the way. No pressure at all.", "In my first season as manager we won the FA Cup. People forget. I do not forget.", "Before Arsenal I was Pep Guardiola's assistant at Manchester City. I took very good notes.", "I was born in San Sebastian and learned the game in Barcelona's academy. Passing is not optional there.", "As a player I wore the shirts of Paris Saint-Germain, Rangers, Everton and Arsenal. Now I wear a very dark jumper.", "The Champions League final in 2026 went to penalties and we lost to Paris. We do not discuss it. We are discussing it.", "People laughed at the process. Then they came to the parade. Very noisy people. Lovely people.", "I once played the Liverpool anthem over speakers at training, to prepare the boys. My ears have forgiven me. Theirs have not.", "I hired professional pickpockets for a team dinner, to teach the squad to stay alert. Check your pockets now.", "We have a dog at the training ground. His name is Win. It saves time in team talks.", "I held up a lightbulb to the players and talked about electricity. They were very quiet. I choose to call it awe.", "We planted an old olive tree at the training ground. You must water it every day. Like a clean sheet.", "I drew your best piece on my tactics board last night. Then I drew six of mine around it.", "Set pieces. People laughed. Then we scored from a corner, and another corner, and they stopped laughing.", "I cannot sit down during a match. The technical area is a suggestion to my feet."], "ouch": ["That is fine. We have depth in that position.", "A piece goes, the structure stays. Mostly. Some of the structure stays.", "Who was marking that? I want names.", "No panic. Panic is for other clubs.", "We will review that on video. Many times.", "Referee! No? There is no referee? Outrageous.", "That was a foul. In my heart that was a foul.", "Next man up. This is why we have a squad of twenty five.", "I am calm. This is my calm face. The vein is part of it.", "A loss of material is an injury. We have a medical department.", "Gone. Next man steps in and does the job."], "check": ["A check. The back line holds.", "Raya steps aside, calmly, as drilled on Tuesday.", "Pressure is a privilege. This is too much privilege.", "Raya has big shoulders. He moves with leadership.", "Everybody back! Everybody! Eze, you as well! Saka, you too!", "A check. I expected it on page forty of the plan.", "Raya is under pressure. He has been briefed.", "Pressure on the captain. The captain steps aside, with leadership."], "open": ["These first moves are our principles. We do not improvise our principles.", "Good. Occupy the centre. Then occupy the idea of the centre.", "In the opening I want calm feet and cold heads. And Rice warm by the second move.", "Everyone must know their role. Saka knows. Saka was told twice.", "We have practised this opening since pre season. Please respect the work."], "u_sac_good": ["That is a brave sacrifice, and annoyingly it is also a good one.", "I see it. You give material for control. I teach that. I did not authorise you to learn it.", "Chapeau. That is a rehearsed pattern if I have ever seen one.", "That was timed perfectly. Who coached you? I would like to hire them.", "Courage with a structure behind it. That is the only courage I accept."], "u_sac_dubious": ["You are gambling. My analysts do not gamble. They are not allowed.", "A sacrifice with half a plan. Where is the other half?", "Emotion. That was pure emotion. We will punish emotion.", "Interesting. The numbers say maybe. I dislike maybe.", "If one of my players did that, we would have a very long walk."], "u_sac_blunder": ["That is not a sacrifice. That is giving the ball away in your own box.", "No cover, no compensation, no explanation.", "You lost material for nothing. I could not sleep after a thing like that.", "Unforced. Completely unforced. Look at your bench, they are in shock."], "u_sac_taken": ["We accept, with gratitude and a clear head.", "Thank you. We do not celebrate. We consolidate.", "Taken. Now everybody back into shape, immediately.", "We will keep that. It is a three point piece."], "my_sac": ["This is not recklessness. This is a set piece.", "Yes, I am giving something. It is drilled. Mostly drilled.", "A calculated release of material. I am as surprised as you are.", "We gamble perhaps once a season. This is the once."], "my_sac_taken": ["Good. You have stepped exactly where we wanted.", "Take it. The compensation is in the structure.", "You accepted. Page twelve of the plan begins now.", "Yes. Follow the ball. Straight into the trap.", "You took it. I have a diagram of exactly your face."], "my_sac_declined": ["You declined. Wise. Frustratingly wise.", "No? Good discipline. I did not expect discipline.", "Disciplined. I will need a different sacrifice and a different diagram.", "Very well. You keep your shape, I keep my piece. Vamos."], "u_brilliant": ["That was a world class move. I will not say it twice.", "Brilliant. Somebody on my staff is going to hear about this.", "That is a moment of real quality. We had no answer on the board.", "One chance, and you took it. That is the margin."], "u_blunder": ["A loss of concentration. We punish that.", "You switched off for one second. One second is plenty.", "That is the mistake we waited ninety moves for. Early. How kind.", "Your shape has a hole. I could drive a team bus through it."], "my_blunder": ["No. No no no. That was not in any meeting.", "I take responsibility. For thirty seconds. Then we review the video.", "We lost our heads there. Mine is still around somewhere.", "Referee! No. Fine. That one is ours."], "lost_queen": ["Our best player is off. Now the others must run twice as far.", "A red card for my captain. We go to a low block.", "Without her we change the system, not the standards.", "Seven pieces defending as one. We have done it before. Several times."], "took_queen": ["Your star player is gone. Now let us see your squad depth.", "The queen is ours. Stay humble. Stay extremely humble.", "Excellent. We do not showboat. We keep possession.", "That is the moment the match plan becomes very boring. Wonderful."], "promo_u": ["A youngster from your academy has made the first team. Impressive pathway.", "Promotion. We should have tracked that runner.", "A new signing in the middle of the match. Is that allowed? It is allowed."], "promo_me": ["From the academy to the first team. I am so proud I could cry, tactically.", "The pathway works! I told the board the pathway works!", "Vamos! From the youth team to the crown!", "The academy! Put him on a poster!"], "comeback": ["This is what I mean by belief! Never leave a match early!", "We were down. We stayed together. Now look.", "Character. You cannot buy it. We did also buy quite a lot.", "The momentum has turned. Feel it. Keep your shape while you feel it."], "collapse": ["We were in control. I had begun to enjoy it. That was the error.", "We dropped deeper and deeper. Why did we drop deeper?", "Two points thrown away. I can see them from here.", "Calm. We lost the lead, we do not lose the head."], "ahead": ["Now we manage the game. Slowly. Painfully slowly.", "We have the advantage. Corner flags, everyone, in spirit.", "Control. Total control. This is my favourite weather.", "Do not chase a second goal. Guard the first one with your life."], "behind": ["Suffer together. This is the suffering part of the plan.", "We are behind. Stay in the game, the game will come to us.", "A difficult night. We have had difficult nights. We have a documentary about them.", "Compact. Narrow. No more presents."], "defend": ["The back line holds! That is a Tuesday afternoon of work right there.", "One option, executed perfectly. I could kiss that defence.", "You throw everything. We block everything.", "Clean sheet mentality, even now."], "tense": ["Details. A match like this is decided by one detail.", "Level. Tight. I cannot sit down. I was not sitting anyway.", "Whoever stays calm wins. I am very calm. Look how calm.", "Fine margins. Very fine. Microscopic."], "mid": ["Middle phase. Rotate, occupy, and do not fall in love with an attack.", "Now the real match starts. The first part was also real. All of it is real.", "Now we compete for every square. Every single one. Vamos.", "Half the plan is done. The other half is harder and has more arrows."], "endgame": ["Late in the match. Fresh minds win it from here.", "Few pieces left. Every touch matters.", "The endgame is game management with fewer people to shout at.", "Stoppage time thinking. Nothing silly."], "give_check": ["A check. A single, carefully approved check.", "We attack for one moment only, then everyone returns.", "A check, with permission from the coaching staff.", "Vamos! One check, then straight back into the block."], "escape": ["Played out from the back. Heart in mouth, but played out.", "We beat the press. Breathe.", "Out of trouble with composure. And a little sweat.", "Good. Raya moved like a professional."], "take": ["We win it back. Immediately, in the counter press.", "A turnover. Now do nothing foolish with it.", "Vamos! Won it high up the pitch!", "We take it, we keep it, we do not get excited."], "trade": ["An even exchange. I approve of anything even.", "Substitution for substitution. Fine.", "Fewer pieces, fewer surprises.", "We exchange. The shape survives."], "castle_u": ["You protect the king early. Sensible. I may have to respect you.", "Castled. Good habits. Somebody trained you.", "Your back line looks organised. Annoying.", "Castled early. Somebody did their homework."], "u_aggressive": ["You are pressing high. Very high. Look at the space behind.", "An early attack. We absorb it. We have been absorbing since August.", "You come with everything. Behind you there is nothing. I have seen it.", "Stay compact! They are throwing bodies forward!"], "u_passive": ["You are keeping the ball without a purpose. That is my job, and mine has a purpose.", "Waiting? Excellent. I can wait longer. I have a contract.", "A stalemate of ideas. Mine are better rested.", "You pass it sideways. Madre mia, I recognise this."], "u_weird": ["That is not in the analysis. I need the analysts. Wake the analysts.", "Unorthodox. Do not be distracted, everyone. It is theatre.", "Madre mia. What is that? Somebody pause the video.", "A trick play. We rehearse trick plays. Not that one."], "win_mate": ["Checkmate. A complete performance. Almost. We review it Monday.", "Mate! That is from the training ground. I will accept applause from the staff.", "Vamos! Mate! I am running down the touchline and I do not care!"], "win_time": ["You ran out of time. We never run out of time. We stretch it.", "Game management. The clock was on our side because we asked it nicely.", "Seconds matter. We trained that. You did not."], "lose_mate": ["Mate. Well earned. We will learn, and we will be unbearable next time.", "Beaten. No excuses. I have three, but no excuses.", "Madre mia. A fine finish. I will watch it two hundred times."], "lose_time": ["We were too slow in possession. For once that is a literal problem.", "The clock beat us. I have complained to the clock.", "Next week we practise with a stopwatch. And the dog."], "stalemate": ["Nobody can move. Some would call it boring. I call it organised.", "Stalemate. A point earned is a point earned.", "No legal moves. The ultimate low block.", "We draw by trapping ourselves. That one was not on the board."], "rival": [["pip", "He brought a lightbulb. I am not going to ask. I am going to ask. No."], ["vera", "He will bore you to death and call it a project."], ["bea", "Patience is his weapon. Have a little more than he does."], ["pip", "He drew me as a little arrow on a board!"], ["vera", "A touchline manner at a chessboard. How exhausting."], ["bea", "He waits. You develop. Let him wait."]], "check:Raya": ["Raya! Stay big! Stay calm! Stay!", "They go for Raya. Everybody protect your goalkeeper.", "Raya, move your feet. Vamos!"], "move:Raya": ["Raya comes off his line. My heart also comes off its line.", "A small step from Raya. Very brave for a goalkeeper."], "lost:Odegaard": ["No! Odegaard! My captain! Madre mia.", "Odegaard is gone. Who takes the armband? Who takes the feelings?"], "take:Odegaard": ["Odegaard! Captain's work. Vamos!", "Odegaard picks the pocket. I taught him with real pickpockets."], "move:Odegaard": ["Odegaard finds the pocket of space. There is always a pocket.", "Odegaard is pressing. When he presses, we all press."], "lost:Rice": ["Not Rice! He covers everything! Who covers now?", "Rice is off. That is half of my midfield and all of my lungs."], "take:Rice": ["Rice! He wins it back like it owes him money.", "Declan Rice with the tackle. Vamos!"], "move:Rice": ["Rice slides across. Beautiful. Boring. Beautiful.", "Rice takes up the position. He does not need the board to tell him."], "lost:Bruno": ["Bruno! No! We only just got him settled.", "They have taken Bruno. Close the middle, close it now."], "take:Bruno": ["Bruno Guimaraes! That is why we signed him.", "Bruno wins it with elbows and elegance."], "move:Bruno": ["Bruno receives on the half turn. Chef's kiss, tactically.", "Bruno shifts over. Keep it ticking."], "lost:Saka": ["SAKA! Medical team! Not again, please, not again.", "Not my starboy. I need to sit down. I will not sit down."], "take:Saka": ["Saka cuts inside and takes it! Vamos, starboy!", "Bukayo! Of course it is Bukayo."], "move:Saka": ["Give it to Saka. When in doubt, give it to Saka.", "Saka on the right, doubled up as usual."], "lost:Eze": ["Eze! The magic has left the pitch.", "They stopped Eze. Somebody else must now be fun."], "take:Eze": ["Eze! With a little shimmy and everything.", "Eberechi glides past and helps himself."], "move:Eze": ["Eze drifts between the lines. Let him drift.", "A touch from Eze. Smooth. Too smooth. Keep your shape."], "lost:Gabriel": ["Gabriel! My wall! Who heads the corners now?", "Big Gabi is out. The back line is crying."], "take:Gabriel": ["Gabriel! He eats strikers for breakfast.", "Gabriel wins the duel. He wins all the duels. Vamos!"], "move:Gabriel": ["Gabriel steps up. The line steps with him.", "Gabriel holds. Solid as a very large door."], "lost:Saliba": ["Saliba! No, no. Not the calm one. I need the calm one.", "They have beaten Saliba. Check the replay. Check it again."], "take:Saliba": ["Saliba. So calm he barely noticed he took it.", "William Saliba, immaculate."], "move:Saliba": ["Saliba strolls across. No sweat. Never any sweat.", "Saliba covers the channel before anyone saw a channel."], "lost:Calafiori": ["Calafiori! His hair is still on the pitch.", "We lose Riccardo. Very dramatic, very Italian."], "take:Calafiori": ["Calafiori! Arrives from nowhere, as drilled!", "Riccardo wins it and looks magnificent doing it."], "lost:Lewis-Skelly": ["Lewis-Skelly! Head up, young man.", "We lose Myles. He will learn from this. I will make a video."], "take:Lewis-Skelly": ["Myles Lewis-Skelly! No fear at all!", "The academy boy takes it. I could cry."], "lost:Zubimendi": ["Zubimendi! My fellow from San Sebastian! Painful.", "Martin is taken. Somebody must now keep the tempo."], "take:Zubimendi": ["Zubimendi, reading it early. Muy bien!", "Zubimendi intercepts. He saw it last Thursday."], "lost:Merino": ["Merino! No more headers for us today.", "We lose Mikel the second. I am Mikel the first."], "take:Merino": ["Merino! Defender, midfielder, striker, thief.", "Merino does a job. He does every job."], "lost:Gyokeres": ["Gyokeres! Put the mask down, we need another striker.", "They have marked Gyokeres out of existence."], "take:Gyokeres": ["Gyokeres! Like a train! Vamos!", "Viktor bullies his way through. Lovely bullying."], "lost:Havertz": ["Kai! He was doing the running nobody sees!", "Havertz is gone. I will defend him in the press conference anyway."], "take:Havertz": ["Havertz arrives late and takes it. Classic Kai.", "Kai! I told them! I told them all!"], "lost:Timber": ["Timber! Down he goes. Literally, timber.", "We lose Jurrien. Reshuffle the back line."], "take:Timber": ["Timber! Wins it clean, no complaints.", "Jurrien steps in and says thank you."], "lost:White": ["Ben White is off. He will not mind. He does not watch football.", "We lose White. Keep calm, tape your socks."], "take:White": ["Ben White, quietly ruining someone's day.", "White takes it and shows no emotion whatsoever."]}, "berserker": {"start": ["Finally! Somebody to fight! Do not bother defending, I am coming for your king!", "Pawns forward! All of them! Forget the plan, the plan is violence!", "Shake hands? No! Shake the board!", "ARE YOU READY? Wrong answer! There is no ready! There is only forward!", "I had raw garlic for breakfast and I am coming for your king!", "Say goodbye to your quiet afternoon!"], "trait": ["Check! And another one is coming! Run, little king!", "Open the files! Open everything! I need more space to attack!", "I did not come here to trade. I came here to ruin your afternoon.", "Storm the castle! Storm it all!", "CHECK! Hide if you can!", "More! Bring me your king!", "CHECK! CHECK! I love that word!", "Knock knock! It is me again!", "Again! I will check you until the sun goes down!"], "win": ["Ha! Crushed! I told you not to castle!", "That is what attack looks like! Remember it, and tremble.", "VICTORY! Bring the feast! Bring the second feast!"], "lose": ["Impossible! I had so many pieces pointing at your king!", "Fine! Next time I bring more pawns, and fewer excuses!", "I do not lose! I attack in a direction you did not expect, which was nowhere.", "Fine! You win! I am going to go and yell at a lake."], "draw": ["A draw? An attack with no mate is just a long walk. I am unsatisfied.", "Drawn. How dull. I wanted blood. I wanted a rematch.", "A draw is a battle that fell asleep!", "Nobody died? Then why did I wear all this?"], "taunt": ["Castled? Good. Now I know where you live.", "Your defence is a garden fence. I am a rhinoceros.", "Move faster! I am getting cold!", "That was a quiet move. How dare you.", "I smell weak squares.", "You are developing. I am invading.", "Your king has a nice little house there. I brought an axe.", "You moved a pawn near your king. Thank you for the door.", "Stop thinking! Fight me!", "I can hear your king breathing!", "My horse has not eaten in days. Your f7 looks delicious.", "You call that a defence? I have sneezed harder than that!", "The more you defend, the louder I get!", "Backwards? I do not know this word. Is it food?"], "story": ["On Lichess you can go berserk: halve your own clock to earn an extra point. I never play any other way.", "The Lewis chessmen, carved around the twelfth century, include warriors biting their shields. My ancestors.", "The old Norse called their wildest fighters berserkers. Some say it meant bear shirt.", "In the King's Gambit you give a pawn on move two just to get at the enemy. My lullaby.", "The fastest checkmate in chess takes two moves. I dream about it nightly.", "I once pushed all eight pawns before touching a piece. Glorious. Very short game.", "I tried a quiet opening once. I lasted four moves, then I bit the rook.", "My anger counsellor suggested I count to ten. I got to three and sacrificed a knight.", "I do not castle. Castling is hiding with extra steps.", "In my village, if your bishop goes backwards, we do not speak to you until spring.", "I joined a meditation class. It was very peaceful. Then I attacked the teacher on the h file.", "My mother says I should think before I move. My mother has never mated anyone in nine moves.", "I own one book on endgames. I use it to keep the door open.", "Somebody once offered me a draw. They are fine now. Mostly."], "ouch": ["A scratch!", "You took one. I have more, and they are angrier!", "Good. Now it is personal.", "That one was slow anyway.", "RAAAH! That one was my favourite axe!", "Take it! I fight better hungry!", "You will pay for that with your whole kingside!", "Did that hurt me? No! Yes! No!", "He died as he lived, charging at something."], "check": ["You dare check ME?", "Ha! A fight at last!", "My king WANTS to fight! Look at his little face!", "You hit my king? Now he is angry too!", "Come closer and say that!", "Swing at my king and lose an arm!", "A scratch on the crown!"], "win_mate": ["Your king fell over! I barely finished shouting!", "CHECKMATE! The king has fallen! Feast tonight!", "MATE! I barely broke a sweat! I broke several!", "No king survives me!"], "open": ["ENOUGH developing! When do we hit things?", "First move done, and nobody is bleeding. Unacceptable.", "Sharpen everything! The talking part is over!", "A war begins with one small pawn. Make it a LOUD one!"], "u_sac_good": ["HA! You attack like a true maniac! I salute you!", "A real sacrifice! My kind of fool! A dangerous one!", "Now THAT is how you go to war!"], "u_sac_dubious": ["Bold! Stupid? Bold! I cannot tell and I love it!", "You swing the axe with your eyes shut. Respect.", "Half mad. I like the mad half."], "u_sac_blunder": ["You threw it away! No glory in that!", "A warrior dies charging. That one died wandering!", "You dropped your sword and called it strategy!"], "u_sac_taken": ["CRUNCH!", "I will wear it on my belt!", "Spoils of war!", "Too easy! Give me a harder one!"], "my_sac": ["TAKE IT! There is more where that came from, probably!", "Blood for the attack!", "A gift of steel! Choke on it!"], "my_sac_taken": ["Good! Now your gates are open!", "You ate the bait! Now meet the cook!", "You swallowed it whole! Good appetite!"], "my_sac_declined": ["You REFUSE my gift? Coward of the highest order!", "Take it, you turnip!", "My finest offering, ignored! I am wounded!"], "u_brilliant": ["RAAH! That was magnificent and I hate it!", "A blow worthy of the old songs!", "By the old gods, that was sharp!"], "u_blunder": ["Your shield slipped! CHARGE!", "Weakness! I smell it!", "HA! Your own feet tripped you!"], "my_blunder": ["I did not fall. I attacked the floor.", "A flesh wound! A strategic flesh wound!", "Who put that wall there?", "I meant to hit something. I hit myself."], "lost_queen": ["My shield maiden! NOW IT IS PERSONAL!", "No queen? I never needed a queen! I have a horse!", "You will weep for this! I am weeping first!"], "took_queen": ["THE QUEEN IS MINE! Sing of this!", "I have her crown on my axe!", "Bow, board! The queen has fallen!"], "promo_u": ["A peasant became a queen? In my day he stayed a peasant!", "Another queen to chop! Good!", "Your little soldier grew teeth!"], "promo_me": ["RISE, little warrior! Rise and destroy!", "A NEW WARLORD IS BORN!", "Crown him with an iron pot!"], "comeback": ["Did you think I was finished? I was only getting warm!", "From the grave, swinging!", "They buried me too early! They always do!"], "collapse": ["Where did my army go? I turned around for ONE moment!", "I had you by the throat! Where did your throat go?", "My glorious attack has gone home for lunch!"], "ahead": ["Victory is close! I can smell the roast!", "Your walls are cracking!", "I am winning and I am SHOUTING about it!"], "behind": ["Behind? Good. Now I fight with nothing to lose!", "Outnumbered? My favourite number!", "Pain is just fuel!"], "defend": ["Ugh. Defending. Tell nobody.", "Held the gate! Now never mention it!", "You will not pass! Today!"], "tense": ["The battle hangs on a hair! A large, angry hair!", "One spark and it all burns!", "Closer! I fight best nose to nose!"], "mid": ["The armies have met! At last!", "Now the meat of it!", "The middle! Where the screaming happens!"], "endgame": ["Few remain. Fine. I will fight with my teeth!", "A few survivors and a lot of anger!", "The field is empty. I can hear myself yelling."], "give_check": ["CHECK! Dance, little king!", "KNEEL, little crown!", "Check! It never gets old!"], "escape": ["Missed me! Come again!", "Ha! Too slow!", "He rolls, he dodges, he roars!"], "take": ["Another one falls!", "Into the pile with you!", "CHOP!"], "trade": ["A fair fight. Disgusting.", "Blood for blood!", "An even swap. I wanted an uneven one!"], "castle_u": ["Your king hides in his hut. I bring fire!", "Walls! I eat walls!", "Hide in your tower while you can!"], "u_aggressive": ["YOU attack ME? Oh, this is the best day!", "Yes! Come to me!", "A charge! I have waited all week!"], "u_passive": ["STOP SHUFFLING and fight!", "I am growing old waiting!", "Are you asleep over there?", "Move FORWARD! It is the only good direction!"], "u_weird": ["What sorcery is that? I will punch it anyway!", "Strange tactics! I will smash them anyway!", "That move confuses me. Confusion makes me violent."], "win_time": ["You ran out of time! Fear froze your hand!", "Your sands ran out!", "You froze like a goat in snow!"], "lose_mate": ["A good death. A very annoying good death.", "You slew my king. I will return with a bigger king.", "Well struck! Now do it again, I was not ready!"], "lose_time": ["Time? TIME? A warrior does not own a watch!", "I was too busy roaring!", "The hourglass cheated!"], "stalemate": ["Nobody can move? Then I will move the TABLE!", "Trapped but unbeaten!", "What cowardly sorcery is a draw?"], "rival": [["pip", "He is looking at me like I am a snack!"], ["vera", "Noise. All noise. Let him run into your furniture."], ["bea", "Breathe, defend, and let the fire burn itself out."], ["pip", "Can we play somebody quieter?"], ["vera", "Do not shout back. It only encourages him."], ["bea", "Castle early. Very early."]]}, "trader": {"start": ["Let us do business. You give me a piece, I give you a piece, and we both go home early.", "A fair market. Even trades only. Queens first, ideally.", "Good morning. Markets are open. I am buying calm and selling excitement.", "Before we begin, please sign here, here, and initial your queen.", "I have reviewed your position. There is nothing there yet, and already I have an offer."], "trait": ["A trade! The best word in chess. Take it, I insist.", "Queens off. Now we are talking. Less risk, more profit.", "Everything must go. Everything. The whole board is on clearance.", "An even exchange is never a loss. I learned that in finance.", "Swap. Lovely. Next customer.", "Another exchange. The portfolio grows simpler.", "Done deal. No returns, no refunds.", "One for one. You see? Nobody got hurt. Except your plans.", "That is two fewer things to worry about. You are welcome."], "win": ["The books are balanced, and mine is a little higher. Pleasure doing business.", "A clean win, through the dullest endgame I could find. Thank you.", "And that concludes our transaction. You keep the experience.", "Profit. Small, steady, deeply satisfying."], "lose": ["Hmm. A bad trade somewhere. I will have my accountants look into it.", "You beat me in the endgame. It is a market correction. I shall recover.", "I would like to renegotiate that result.", "A loss. I am calling it a long term investment in humility."], "draw": ["A draw. Fully balanced. That is the dream of any trader.", "Equal at the end, and almost nothing left on the board. Magnificent.", "Break even. I have celebrated less for more.", "We split it down the middle. My favourite way to split anything."], "taunt": ["Your position is overvalued. I expect a correction.", "I would not hold that bishop. Sell.", "You are heavily invested in attacking. Very risky.", "Every piece you keep is a liability.", "Let us talk about an exchange. You will not like the rate.", "The endgame is where I collect.", "Your knight is a depreciating asset. I can take it off your hands.", "You have too much on the board. Think of the storage costs.", "I admire your ambition. I would like to trade it for something smaller.", "That attack has no collateral behind it.", "Your pawn structure is, how do I put this politely, subprime.", "I see you are holding. Everybody holds until I show them the numbers.", "No pressure. This offer expires next move.", "You seem emotionally attached to that queen. That is how people go broke."], "story": ["The usual piece values are pawn one, knight and bishop three, rook five, queen nine. I check them every morning.", "A rook for a knight or bishop is called winning the exchange. The finest phrase in the language.", "Two bishops together are often worth more than their parts. A very good merger.", "Capablanca was famous for trading into endings that played themselves. My hero.", "In an ending, a king is a fighting piece, worth roughly four pawns of work. Undervalued asset.", "Opposite coloured bishops often end in a draw, even a pawn or two down. Terrible for business.", "I once traded my queen, both rooks and my coat, and drove home in an endgame.", "My wedding was a simple exchange. Rings. Then I suggested we trade queens.", "I do not watch films with big casts. Too much material.", "As a child I swapped my sandwich for another identical sandwich. The thrill has never left me.", "Someone once offered me a gambit. I had to lie down.", "I keep a ledger of every pawn I have ever lost. There are four entries. Each one still stings.", "My therapist asked what I am afraid of. I said the middlegame.", "I tried to trade my own king once. The arbiter was very firm about it."], "ouch": ["A loss. I will offset it against a gain.", "Noted. That goes in the ledger.", "You got that at a very good price. Too good.", "Market volatility. Nothing more.", "That was not a trade. A trade goes both ways. Read the contract.", "I shall be writing this off.", "My shareholders are going to hear about this.", "Theft. Pure theft, with no receipt."], "check": ["A tax on my king. I will pay it and move.", "Interesting. A small penalty.", "My king is relocating for tax reasons.", "A surprise fee. How very unprofessional.", "Noted. I will move him to a safer jurisdiction.", "An unscheduled audit.", "My king objects to this fee."], "open": ["Early market. Low volume. I am watching.", "A conservative opening position. Lovely.", "Opening prices are reasonable.", "Let us not overextend before lunch."], "u_sac_good": ["An investment with real returns. I am irritated and impressed.", "Well hedged. You have done your homework.", "A shrewd purchase."], "u_sac_dubious": ["Highly speculative.", "That is a lot of risk for a small chance of dividends.", "I would want that in writing."], "u_sac_blunder": ["You have given it away below cost. Below zero.", "That is not a deal. That is a spillage.", "You have written that off entirely."], "u_sac_taken": ["Acquired at no expense. My favourite price.", "Into the portfolio.", "Thank you for your custom.", "Banked."], "my_sac": ["An unusual outlay for me. I feel dizzy.", "Spending to earn. Allegedly.", "Consider it a loss leader.", "A promotional offer, today only."], "my_sac_taken": ["You bought it. Read the small print.", "Sold to the player across the table.", "The invoice follows."], "my_sac_declined": ["No sale? Smart buyer.", "No takers. I may have priced it wrong.", "Withdrawn from sale."], "u_brilliant": ["Outstanding value. I did not even see the listing.", "A once a quarter move.", "I would buy shares in that move."], "u_blunder": ["A serious write down for you.", "The market punishes carelessness. I am the market.", "That will not look good in the annual report."], "my_blunder": ["A clerical error.", "I shall be blaming my intern.", "A rounding error of considerable size.", "I accept no liability."], "lost_queen": ["My largest asset, gone. Liquidate everything.", "That is a hostile takeover.", "Total portfolio collapse.", "I want my deposit back."], "took_queen": ["Your flagship holding is now mine.", "Best acquisition of the year.", "Blue chip, acquired."], "promo_u": ["Quite the return on a one point investment.", "A merger and a promotion.", "Your junior staff are doing well."], "promo_me": ["One became nine. This is why I get out of bed.", "Excellent staff development.", "The best return on record."], "comeback": ["A full market recovery. As I always privately feared I would not predict.", "Rally in the afternoon session.", "The shares are back up."], "collapse": ["A crash. Nobody could have seen it. I should have seen it.", "I held too long.", "Profits evaporated. Tragic."], "ahead": ["Solidly in profit. Now we cash out, one piece at a time.", "The numbers favour me.", "Let us consolidate the gains."], "behind": ["In the red. Cutting costs.", "A temporary dip, I insist.", "I am considering bankruptcy protection."], "defend": ["A narrow escape from the auditors.", "Hedged just in time.", "The reserves held."], "tense": ["Volatile. I do not enjoy volatile.", "The market cannot decide.", "Too close to call, too close to enjoy."], "mid": ["Peak trading hours.", "Heavy volume now.", "The middle of the session. Stay sharp."], "endgame": ["At last, the clearance sale. This is where I live.", "Few assets, pure value.", "Now every pawn is currency."], "give_check": ["A small charge on your account.", "A surcharge.", "Check. Payment due immediately."], "escape": ["Exited the position just in time.", "Loophole found.", "Avoided the penalty."], "take": ["Collected.", "Added to the books.", "A clean acquisition."], "trade": ["Ahh. Say that again slowly. A trade.", "Lovely. Do it again.", "Balanced, as all things should be."], "castle_u": ["Moving funds offshore, I see.", "Insurance purchased.", "A sensible deposit box."], "u_aggressive": ["Aggressive expansion. Usually ends in debt.", "You are spending very freely.", "Hostile bid noted."], "u_passive": ["Holding. Sometimes that is wise. Not this time, I suspect.", "Your capital is idle.", "Sitting on cash, are we?"], "u_weird": ["I have no model for that.", "An exotic instrument.", "I would not invest in that."], "win_mate": ["Checkmate. The account is closed.", "Mate. Please keep your receipt.", "Transaction complete."], "win_time": ["Your contract expired.", "Late payment forfeits all.", "Time is money, and you are out of both."], "lose_mate": ["Bankrupt. Handsomely done.", "A total buyout.", "You have cleared me out."], "lose_time": ["I missed the closing bell.", "I was still negotiating.", "Missed the deadline."], "stalemate": ["A frozen market. Nobody gets paid.", "Assets frozen.", "No sale, no loss."], "rival": [["pip", "He offered me two pawns for my one self. Should I take it?"], ["vera", "Count your silverware after this one."], ["bea", "Only trade when it helps you. He will insist it always does."], ["pip", "I think he just sold my chair."], ["vera", "Never shake his hand without counting your fingers."], ["bea", "Keep the pieces that work. Let him have the rest."]]}, "escaped": {"start": ["They said I could not leave. But look, a chessboard. And you. And my knight is already wondering which piece to throw.", "Hello. Hello hello hello. Nice board. Which piece would you like me to give you?", "They have not found me yet. Quick, a game, before the nurses come.", "Shhh. The night shift thinks I am a pile of laundry. White or black? Quickly.", "At the ward they only let us play with soft pieces. These ones are so wonderfully pointy.", "I brought my own chess set. It is soup spoons and one real horse. No, we use yours. Fine.", "If a man in a white coat asks, you have been playing alone all evening.", "Quick, before they count the beds! You move, then I give you things!"], "trait": ["Take it! Take it, take it, take it! What is the worst that could happen?", "Free piece! For you! Do not look at me like that.", "The voices said sacrifice. The voices are never wrong. Mostly.", "I do not like keeping my pieces. They get so heavy.", "HAHAHA take the horse! TAKE IT! He wanted to go!", "A bishop for you! And if you act now, a rook!", "I am not losing material, I am setting it FREE!", "Eat it. Go on. I seasoned it myself.", "Have it! No need to thank me! Thank the radiator!", "Everything must GO! Closing down sale on my own army!", "One horse, slightly used, completely free!", "I threw him! Did you see him fly?"], "win": ["I won? Was that the plan? I forgot the plan. Wonderful!", "Checkmate! Tell the doctors it worked!", "I WON? Somebody tell the radiator!", "All those pieces gone and still I win. Explain THAT, Doctor Mortimer.", "The sacrifices have spoken and they said YOU LOSE!", "I gave away everything and received everything. This is economics."], "lose": ["You took everything I gave you! That was the plan, honest! Mostly.", "Good game. Please do not tell them where I am.", "You win. Fine. I was giving that away too.", "Is that a net behind you? Why are you holding a net?", "Please do not tell the radiator.", "You beat me. They are coming now anyway. Same time next jailbreak?"], "draw": ["A draw? That is almost normal. I feel strange.", "Nobody wins. Everybody sacrificed. I think we are both a little mad.", "Half a win each. I will keep mine in a sock.", "A draw. How sensible. I feel itchy."], "taunt": ["You are thinking very hard. I stopped doing that in 2019 and look at me now.", "Your knight blinked at me. I saw it.", "I know your next move. A little man in my sock told me.", "Careful. Every piece I give you is secretly still mine.", "You look nervous. Good. Come, be nervous with me.", "Tick tock, tick tock. Oh, there is no clock? I hear one anyway.", "Defend all you like. I only need you to be confused once.", "Why are you defending? Nothing is being attacked yet. Except your peace of mind.", "I have a plan with seventeen steps. Step one is a surprise to both of us.", "Your pieces are whispering about you. I only report what I hear.", "Make a normal move. Go on. Be normal. See where it gets you.", "I am three moves ahead! Sideways!", "That bishop looks hungry. I might feed it a rook.", "You keep your pieces for so long. Do you never get bored of them?", "Blink twice if your knight is bothering you."], "story": ["In the ward they took my chess set after I sacrificed the nurse's lunch for initiative.", "Doctor Mortimer said I must stop giving things away. So I gave him my notes. Then my chair.", "For eleven months I played chess against a radiator. It never took a single sacrifice. Coward.", "I escaped in a laundry cart. Gave the guard both my slippers as a deflection.", "Group therapy was lovely. I offered everyone a free rook. Three of them cried.", "Rudolf Spielmann wrote a whole book called The Art of Sacrifice, in 1935. I have eaten two copies.", "Mikhail Tal, the magician from Riga, threw pieces at kings and became world champion. Nobody locked HIM up.", "In the Immortal Game, Anderssen gave away a bishop, both rooks and the queen, and won. My kind of afternoon.", "They gave me crayons to calm down. I drew a bishop on h7. It did not calm me down.", "I sold my slippers to a man who was also me.", "My rook and I are not speaking. He knows what he did. He stayed alive.", "I once sacrificed a piece so hard that it came back from the other side.", "They let me have a pet in the ward. It was a pawn. I called him Admiral. I gave him away.", "I tried to hand the doctor my queen. He wrote something down and underlined it twice.", "The night nurse beat me with the Sicilian. I have not slept since. Mostly because of other things.", "I keep a spare bishop under my hat for emergencies. This is the emergency. I have no hat.", "On Sundays we had cake. I sacrificed mine for a better position near the window."], "ouch": ["YES! Thank you! One less thing to carry!", "Oh good, you took it. Did you mean to? Did I?", "That was my favourite one. They are all my favourite one.", "Ha! Now you have to hold it forever. That is the curse.", "Bye bye little fella. Write to me from the box.", "Aww, you actually took it. Nobody ever takes the second one.", "Look after him. He likes warm milk and diagonals.", "Marvellous. My hands were getting full.", "That is exactly what I wanted, and if it was not, it is now.", "He was my emotional support piece!", "Fine. Take him. He snores.", "Gone! We were so close, him and me and the other me."], "check": ["Ooh, a check! My king loves visitors.", "Run, your majesty, run, just like I did on Thursday!", "You knock, he hides under the bed. We learned that together.", "Check? CHECK! My favourite surprise after cake!", "The king and I were having a private moment.", "Hide, your highness! In the laundry! It works!", "Check? On ME? I am a patient, I have rights!", "My king says ow. My king says several things."], "open": ["Opening moves! My favourite part, before anyone has noticed anything is wrong.", "Develop your pieces, they said. Where to? HOME?", "Shhh, we are doing the opening. No, YOU are doing the opening. I am doing it. We are.", "Every game starts so tidy. I give it nine moves.", "The man in my left ear says play e4. The man in my right ear is eating."], "u_sac_good": ["You gave it away on PURPOSE? Oh. Oh, I like you. Who let you out?", "Wait. Wait, wait. That actually works. He says it works. I hate that he says it works.", "A calculated sacrifice! Calculated! I have never calculated in my life!", "That is my move. You did MY move. Did you follow me from the ward?", "Beautiful. I am crying. One of us is crying. Beautiful."], "u_sac_dubious": ["Do you know what you are doing? Blink once for yes, twice for the voices.", "Hmm. That sacrifice has a certain homemade quality.", "He says it is brave. I say it is soup. We are voting.", "Interesting. Is there a second half to that idea, or is that the whole thing?", "Oh, a gift with no receipt. I am suspicious. We are ALL suspicious."], "u_sac_blunder": ["That was not a sacrifice! That was a donation!", "You just gave it away. Even I would not. I would. But not like THAT.", "Say you meant it. Go on. Say it with your whole face.", "No no no, a sacrifice has a REASON. Mine have reasons. Bad ones, but reasons!", "Oh sweetheart. Did somebody tell you to do that? Was it the radiator? He does that."], "u_sac_taken": ["Yoink! Thank you! He lives with me now.", "I took it. Was it a trap? Was it a TRAP? Tell me it was a trap, I get so lonely.", "Into my pocket he goes, with the spoons.", "Mine now. We will name him Gregory."], "my_sac": ["TAKE HIM! Take him, he talks too much!", "Here! Free! He was looking at me funny anyway.", "A present for you! Do not shake it.", "I am throwing him. I threw him. He is flying. Look at him go!", "Nobody tell me why that is bad. I do not want to know. I want to FEEL it."], "my_sac_taken": ["YOU TOOK HIM! Now you are one of us.", "He is gone. He is in a better position. Yours. Hah!", "Chew slowly. He is mostly wood.", "Oh, you did it. You really did it. The trap door is under your feet, somewhere. Probably.", "Goodbye, my little man! Write! You never write!"], "my_sac_declined": ["You do not WANT him? What is wrong with him? What is wrong with YOU?", "Rude. I wrapped him and everything.", "Not taking it? Clever. Cowardly. Clever. We cannot agree.", "He is just sitting there, unloved. Like me on visiting day.", "Fine. I will take him back. Nobody gets presents anymore.", "You think it is poisoned. Everything is poisoned. That is no reason to be rude."], "u_brilliant": ["Who told you that move? It was supposed to be OUR secret.", "That was brilliant. I felt it in my teeth.", "Stop it. Stop being good. Only one of us is allowed to see things nobody else sees.", "Oh, that is nasty. That is lovely and nasty."], "u_blunder": ["Oh no! Oh YES! Both! At once!", "You blundered. He saw it. I saw it. The lamp saw it.", "That move needs to lie down in a quiet room. I know a nice one.", "Did your hand do that without asking you? Mine too. Mine all the time."], "my_blunder": ["I MEANT that. I meant it. Somebody meant it.", "That was not me. That was the other one. We have spoken to him.", "Fine. A mistake. No! A sacrifice that has not found its purpose yet.", "Ignore that move. Look at me instead. Look at my face. Forget."], "lost_queen": ["The QUEEN! She was the only normal one in here!", "Good. Good! She kept telling me to sleep!", "You took my queen. I have decided I am the queen now.", "Her Majesty has left the building. Lucky her."], "took_queen": ["I have your queen! I am wearing her as a hat!", "Mine! The big pointy lady is MINE!", "She says she likes it here. She is lying. Everyone lies at first.", "No queen? No problem! I mean for me. Huge problem for you."], "promo_u": ["A NEW queen? Where do you keep them? Are there more in the walls?", "The little one grew up. They never let ME grow up.", "Another one of her? Now there are two, and they are both looking at me."], "promo_me": ["Look! My pawn escaped too! RUN, my beautiful boy, RUN!", "From nobody to queen in one step. That is how I became head of the ward.", "Crown him! Crown him with the lid of something!", "He walked the whole way! Barefoot! Like me, coming here!"], "comeback": ["You thought you had me! Nobody HAS me! I have been locked up by professionals!", "I am BACK. Out through the laundry, up the drain, back on the board!", "He said it was over. I told him to hush. Look at us NOW.", "Never bury a madman before checking the box."], "collapse": ["I had it. I HAD it. Where did I put it? I gave it away, did I not?", "I was winning. It was very quiet. I did not care for it, so I fixed it.", "No, no. The good part was right here a minute ago.", "Who moved my advantage? Was it you? Was it me? It was me."], "ahead": ["I am winning! Somebody take a photograph before it stops!", "Look at all this winning. I do not know where to put it.", "You are in trouble now, my friend. Cosy, soft, padded trouble.", "He says do not get cocky. COCKY. COCKY COCKY."], "behind": ["This is fine. Losing is just winning with the lights off.", "Things are grim. The spoons have stopped talking.", "I am behind. Excellent. They never look for you behind.", "All part of the plan. Which plan? The next one."], "defend": ["Not today! I have hidden from much worse than you.", "Only one way out, and I know every way out.", "You nearly had me. I smelled it. It smelled like cafeteria.", "Nice try. I live in corners, you cannot corner me.", "We held! The voices high fived. They have no hands. It was awkward."], "tense": ["Shhh. Can you hear that? That is the sound of nobody winning.", "So close. So very close. My eye is doing the thing.", "Anyone's game! Not yours. Not mine. ANYONE'S. Possibly the radiator's.", "The tension! I love it! Make it worse!"], "mid": ["Middle of the game. This is where I traditionally lose the thread.", "Everyone is developed. Time to un develop somebody.", "Halfway. Or a third. Time is soup in here.", "Now it gets crowded, in the middle and in my head."], "endgame": ["Hardly anything left. I gave it all away and now it is so quiet.", "The endgame. Few pieces, big thoughts. Too big.", "Just us and the stragglers now. Hello, stragglers.", "An ending! He knows endings. He never tells me until after."], "give_check": ["CHECK! Peekaboo, your majesty!", "Knock knock! It is the night shift!", "Check! Move him! Move him before he catches what I have!", "Surprise! Surprise again! It is only the one check but I felt it twice."], "escape": ["Slipped it! Slipped it like a pair of soft restraints!", "You cannot catch me. Trained staff could not catch me.", "Over the wall again!", "Missed me! Missed us! Missed all of us!"], "take": ["Come here, little one. You live in my sock now.", "Yum. Crunchy.", "I took that and I do not even feel bad. One of us does. Not the one talking.", "Come to papa. Papa has a sock.", "I got him! Do not tell him where he is going."], "trade": ["One for one. How sensible. I need to lie down.", "Swapsies! Now give me back the one I like.", "You give, I give, nobody is happy. Therapy.", "A swap! I wanted to keep mine AND yours."], "castle_u": ["You hid your king in the corner. I have been in corners. They find you.", "Castled! Locking yourself in. Voluntarily! Fascinating.", "Your king has gone to his room. Did he do something?", "A nice little padded corner for him."], "u_aggressive": ["Ooh, coming for me? Come closer. Closer. Now regret it.", "An attack! Finally, somebody with no respect for personal space!", "Everybody wants to get me today! I KNEW it!", "So pushy! We will remember this. We remember everything wrong."], "u_passive": ["Back and forth, back and forth. Are you all right? Do you need to talk to someone? Not me.", "You are just shuffling. That is what we do on Sundays.", "Are you hiding? You can tell me. I am excellent at hiding.", "Tick, tock, shuffle, shuffle. I am getting well. Stop it."], "u_weird": ["What was THAT? And they say I am the strange one.", "That move is not in any book. I checked. I ate the books.", "He likes it. He likes your strange little move. That worries me.", "Do that again! My doctor needs to see somebody worse than me.", "Hm. He says it is genius. He says that about spoons."], "win_mate": ["CHECKMATE! Tell the doctor! Tell the lamp! Tell EVERYONE!", "Mate. Shhh. He is resting. Forever. In the box.", "Done! Finished! He is mine and so is the lamp!"], "win_time": ["Tick tock, you stopped! I never stop. That is the problem, they told me.", "Your clock fell asleep. Did you slip it something? Did I?", "The clock was on my side. He is always on my side. Second chair.", "You ran out! I never run out. I run AWAY."], "lose_mate": ["Mate? Mate! They have caught me. Fetch my good slippers.", "Cornered. Just like Tuesday. Well played, truly.", "Mate? Mate! Nobody has caught me that nicely in years."], "lose_time": ["Time? There was a TIME? Nobody tells me anything.", "The clock! He betrayed me! I TOLD you he was one of them.", "I was busy arguing. I won the argument, if it helps."], "stalemate": ["He cannot move and he is not in check. That was my entire last year.", "Stalemate! Everybody is stuck! Welcome to my house!", "No moves. None. Do not look at me, I did not tie anyone up.", "Frozen. Quiet hour. I never liked quiet hour."], "rival": [["pip", "He asked if I wanted to see his sock. Please do not make me look."], ["vera", "That man bowed to a coat stand on the way in. Mind your pieces."], ["bea", "Stay calm with this one. One of us should."], ["pip", "If he offers you a horse, do not feed it."], ["vera", "He is not well. His sacrifices frequently are."], ["bea", "Take what is safe. Not everything he offers is."]]}, "pip": {"start": ["Oh, you picked me! I will try my best, but I am only a pawn! Be gentle!", "Let us have a nice game! I promise I will not cry, much.", "Okay! I stretched, I had a snack, I learned how the horse moves. I am ready!", "Hello! My strategy today is to be brave and then see what happens.", "Before we start, can we agree you will go a little bit easy? No? Okay! Still fun!"], "win": ["I won?! I won! I am going to march around the board!", "Wow. I actually won. Please do not tell the other pawns, they will want a rematch.", "Mum! Mum, are you watching? I did it!", "I won and I only half know why!"], "lose": ["You won! You were great! I will go and practise my forks.", "Aww. You beat me. But I learned something! Probably!", "That is okay! I learned something! I am not sure what, but something!", "You won! Well done! I am going to go sit in the box for a bit."], "draw": ["A draw! That is a fine day for a pawn!", "Nobody lost! I will take it!", "A tie! We are both winners! A little bit!", "Draw! Hug? No? A wave, then!"], "taunt": ["I am not trash talking, but your knight does look a bit lost. Sorry!", "I am coming for your pieces! Slowly! One square at a time!", "Is that your best move? Because honestly it looked pretty good.", "Watch out for me. I might promote. I might!", "I have a secret plan. It is so secret that I do not know it yet.", "Grr! That was my scary face. Did it work?", "Your queen is very pretty. It would be a shame if somebody bumped into her.", "I looked at your position and I have one question. Can I have it?", "You are doing really well! Please stop!", "I am going to take something. I do not care what. Something!", "My coach said look before you move. I am looking now. At you. Menacingly."], "story": ["En passant is French for in passing. It is the sneakiest thing a pawn can do!", "If I reach the last rank I can become a queen, a rook, a bishop or a knight. I keep changing my mind.", "Each side starts with eight of us. Eight! I know all my brothers by name. All Pip.", "Philidor said pawns are the soul of chess. I think about that every night.", "A pawn never moves backwards. It is why I am so brave. Or so stuck.", "On my first move I can go two squares! After that it is one. I try not to be bitter.", "Once I took a free piece and it was not free. I think about it every day.", "My cousin made it to the other side and became a knight. He chose knight! We do not talk about it.", "I tried to move backwards once. The whole board stared at me.", "At night the box is very crowded. The rooks take up all the room.", "I asked the king what he does all day. He moves one square and looks worried.", "I used to be afraid of bishops. They come from so far away. Why are they so far away?", "One time I gave check by accident and had to pretend it was on purpose."], "ouch": ["Hey! I liked that one!", "Oh no. We were just becoming friends.", "That is okay. We have others. Do we? We do!", "That was Gerald! You took Gerald!", "I was going to use that! Probably!", "No no no, put it back, I was not looking!", "Oh. Oh, that is a big one. I am going to need a minute.", "It is fine. I am fine. My lip is doing that on its own."], "check": ["Eek! The king is in check! Everybody stay calm!", "Quick, someone stand in front of him! Not me. Okay, me.", "Not the king! He just sat down!", "Check?! But I am not ready to be in check!", "Your majesty, move your royal feet!", "Eek! Not in the face!", "Somebody stand in front of him!"], "open": ["Opening time! Pawns go first, that means me!", "I know one opening. This might not be it.", "Hello board! Hello squares! Let us all be friends for five moves!"], "u_sac_good": ["You gave one up and it was smart? How do you do both?", "Whoa, a sacrifice! I am taking notes!", "How did you know you could do that? Can you teach me?"], "u_sac_dubious": ["Um, are you sure? You can be sure. I just wanted to check.", "Is that a trick? It looks a bit like a trick I would do wrong.", "I would not do that. Then again, I fell off the board yesterday."], "u_sac_blunder": ["Oh! I think you dropped something!", "You can have it back if you like! No? Rules? Aw.", "Wait, did you mean to leave him out there all alone?"], "u_sac_taken": ["Free piece! It is like my birthday!", "I got it! I got a big one!", "Yes please and thank you very much!", "I have never had such a big one before!"], "my_sac": ["I am being brave! I read that you can give things away!", "Here you go! It is a plan! A small one!", "Watch me be clever! Do not look too closely!", "Free horse or something! I forget which one this is!"], "my_sac_taken": ["You took it. That was the plan. Please say it was a good plan.", "Bye, friend. You were very brave.", "Oh. You actually took it. I had hopes.", "That went how I planned, except the end."], "my_sac_declined": ["You did not want it? I can wrap it again.", "You are too polite! Take it next time!", "Nobody wants my presents."], "u_brilliant": ["WOW. Can you do that again, slower?", "That was amazing! I am not even sad!", "My mouth is open. I only just got a mouth to open."], "u_blunder": ["Oh no, are you okay? Also, thank you.", "Even I saw that one! Even me!", "It is fine, I did that twice this morning.", "Do you want to look away while I take advantage?"], "my_blunder": ["Wait, that was not what I meant to do.", "Oops. Can we pretend I sneezed?", "I take it back! No? Rules are so strict!", "That was practice. Please say that was practice."], "lost_queen": ["The queen! Now who do I want to be when I grow up?", "Oh no, she was my role model.", "She was going to teach me how to be her!", "I will be brave. I will be brave. I am not being brave."], "took_queen": ["I got the QUEEN! Me! A pawn type person!", "Sorry, your majesty! Not very sorry!", "Did everyone see that? Somebody write it down!"], "promo_u": ["Your pawn did it! I am so happy for him! And a bit jealous.", "A brand new one! Does she come in a box?", "He made it! Tell him I said how!"], "promo_me": ["THIS IS IT! THE DREAM! LOOK AT HIS LITTLE CROWN!", "My cousin made it! Nobody say a word, I am crying!", "A promotion! From my department!"], "comeback": ["We were doomed and now we are not!", "Never give up! I read it on a box!", "I was nearly in the box and now look at me!", "Pawns never quit! Mainly because we cannot go back!"], "collapse": ["I was doing so well. Was it something I did? It was.", "Oh dear. I was having such a nice game.", "I got excited and then I got worse."], "ahead": ["I think I am winning! Is this what it looks like?", "I am winning and I am being very normal about it!", "Nobody breathe! I might drop it!"], "behind": ["Things are not great. I am still smiling, but sideways.", "I am losing, but in a friendly way.", "Does anyone have a spare queen?"], "defend": ["Phew! Only one way out and I fell into it!", "I closed my eyes and it worked!", "Safe! Safe-ish! Safe for now!"], "tense": ["This is so close I cannot look. I have no eyelids to spare.", "My little round head is sweating.", "Who is winning? Please tell me, I cannot count that high."], "mid": ["The middle of the game! This is where I get lost!", "So many pieces in the middle! Is this a party?", "We are in the thick of it! I am the thick bit!"], "endgame": ["Not many of us left. The pawns matter now. Finally!", "This is pawn time! Everybody look at me!", "So much room! I could lie down!"], "give_check": ["Check! I said it! I love saying it!", "Boo! That was a check!", "Excuse me, your majesty, check!"], "escape": ["I got the king out! Hero pawn!", "Phew, that was nearly the end of me!", "Out we go, quietly!"], "take": ["Got one! It was just standing there!", "Mine now! I will share! I will not!", "I did a capture! Diagonally, like a grown up!"], "trade": ["Swap! We both feel the same, right?", "One of mine, one of yours, so fair!", "We swapped! Are we friends now?"], "castle_u": ["Ooh, the king and rook did their dance!", "He jumped over the rook! No, the rook jumped!", "Safe in his little house."], "u_aggressive": ["You are getting very close. Personal space, please!", "You are coming right at me!", "Is that an attack? It feels like an attack."], "u_passive": ["Are you waiting for me? I am waiting for you!", "Are we resting? I love resting.", "You moved back! I did not know you could!"], "u_weird": ["I have never seen that! Is that allowed? It is? Wow.", "Is that a secret move?", "My coach never showed me that one!"], "win_mate": ["Checkmate! I did a real one!", "Mate! Everybody look, quickly, before it goes!", "And the king says goodnight!"], "win_time": ["I won because of the clock. It still counts, right?", "Your clock stopped before my courage did!", "I am very slow and you were slower!"], "lose_mate": ["You got my king. He had a good life. Short walks.", "Mate. Well done! I will practise hiding.", "My king fell over. I helped him up. Too late."], "lose_time": ["The clock ran out. I was counting on my fingers, which was the problem.", "I was still thinking about move two.", "Tick tock got me!"], "stalemate": ["Nobody can move! Is everyone all right?", "Everybody freeze! Oh, you already have.", "A draw by being stuck. I know that feeling."], "rival": [["vera", "Be gentle with the child. Then win."], ["bea", "He tries so hard. Do not let that stop you."], ["vera", "A pawn with ambitions. Adorable."], ["bea", "Remember your own first games."]]}, "bea": {"start": ["Welcome. Let us have an honest, peaceful game. Mind the long diagonals.", "A gentle start. Fianchetto first, I think. Then we see.", "Sit comfortably. Breathe out. Now let me quietly ruin your queenside.", "I have lit a small candle. It lasts about forty moves.", "Good day to you. I will be on the long diagonal if you need me."], "win": ["A calm win. Thank you for the game. The diagonal was kind.", "Well played, both of us. This time it fell my way.", "It ended gently. Well, gently for one of us.", "Thank you. Do drink some water, you looked stressed."], "lose": ["You played beautifully. I learned a great deal from that.", "A fair loss. The better player won. Thank you.", "You played beautifully. I am only slightly cross.", "A lesson for me today. I shall meditate on it, at length, with feeling."], "draw": ["A draw. A balanced game, and a peaceful finish.", "Equal, and honest. I am content.", "Perfect balance. I could not have breathed it better.", "Neither of us suffered much. A good afternoon."], "taunt": ["Gently now. The long diagonal has been watching you.", "That square looked safe. Look again, from the corner.", "You seem busy over there. I am perfectly still, and aiming.", "A lovely move. For me.", "There is no rush. The trap is very patient.", "You are very tense. Your pawns can feel it.", "I wish you well. I also wish you had not played that.", "Take a breath. Take two. It will still be there.", "Somewhere far away, a bishop is smiling.", "You attack so loudly. I find it restful to watch.", "I forgive you in advance for what you are about to hang."], "story": ["A bishop only ever walks on one colour. Half the world, seen completely.", "In Russian the bishop is called slon, the elephant. In French it is the fool, and in German the runner.", "A fianchetto means putting the bishop on the long diagonal from the side. The word is Italian.", "Before the late 1400s the bishop only jumped two squares diagonally. Imagine how long the evenings were.", "In the old Indian game, the piece that became the bishop was the elephant.", "I spent a whole winter on one diagonal. I have never been happier.", "A young knight once asked me the secret of life. I said fianchetto. He is still thinking about it.", "I keep a small herb garden on g2. The king waters it.", "I tried shouting once, in a tournament. It came out as a hum.", "My sister bishop walks on the other colour. We have never met. We send letters.", "Once I was pinned for twenty moves. I used the time to reflect, and to resent."], "ouch": ["Ah. I will miss that one.", "It is all right. Pieces come back in the next game.", "You saw it. Well noticed.", "Oh. That was unkind, and quite correct.", "I release that piece with love, and a little irritation.", "Hm. I shall be calm about that in a moment."], "check": ["A check. Let us breathe and step aside.", "Quietly now. My king knows the way.", "My king enjoys a short walk.", "So direct. Have you considered a hobby?", "Serenely, we step aside.", "Oh. We are being direct today.", "My king takes a breath and a step."], "trait": ["Home to the long diagonal. There, that is better.", "Castled and settled. Now the kettle goes on.", "A small bishop move. A very large consequence, later."], "open": ["Slowly now. The good squares are not going anywhere.", "A quiet start. My favourite kind of start.", "Let the pieces wake gently.", "I see a lovely diagonal already."], "u_sac_good": ["Oh, that is deep. I felt it before I saw it.", "You let go of something and gained the whole diagonal. Lovely.", "Given freely, and wisely."], "u_sac_dubious": ["Hm. That wants more thought than it was given.", "A leap of faith. Faith is nice. Calculation is nicer.", "The idea is pretty. Is it true?"], "u_sac_blunder": ["Oh dear. Take a breath, it happens.", "That one simply wandered off, did it not?", "Be kind to yourself. Not to that move."], "u_sac_taken": ["I shall give it a good home.", "With thanks.", "It would be rude to refuse."], "my_sac": ["I release this with love. And a plan.", "A small offering at your door.", "Sometimes one must let go."], "my_sac_taken": ["Thank you for taking it. Truly.", "And now the diagonal opens.", "You accepted. How trusting."], "my_sac_declined": ["You are more careful than you look.", "Left on the plate. How disciplined.", "You sensed something. Good instincts."], "u_brilliant": ["Beautiful. I would clap, but I am a bishop.", "That was a moment of real clarity.", "I shall think about that for days."], "u_blunder": ["A small lapse. Be gentle with yourself. I will not be.", "Ah, your attention wandered.", "The board noticed that one."], "my_blunder": ["Ah. I drifted. How embarrassing for a diagonal.", "That was not mindful of me.", "Even calm minds slip."], "lost_queen": ["She has gone. We carry on, quietly furious.", "Grief, then focus.", "The quiet pieces must speak up now."], "took_queen": ["Your queen needed a rest. A long one.", "She is resting with me.", "Patience was rewarded, handsomely."], "promo_u": ["A long walk, well finished.", "Every step counted.", "A pilgrim arrives."], "promo_me": ["See what patience can become.", "From small seeds.", "She was a pawn once. Remember that."], "comeback": ["The tide turns for those who wait.", "Still water rises.", "I never stopped believing. I paused briefly."], "collapse": ["I was comfortable. That is always when it happens.", "I let go of the wrong thing.", "The calm became carelessness."], "ahead": ["A pleasant position. I shall not spoil it.", "Things are ripening nicely.", "I need only not hurry."], "behind": ["The storm is here. I will sit through it.", "Even a bad day passes.", "I will find one good square and start there."], "defend": ["One narrow path, walked calmly.", "One still point in the storm.", "Held, with a soft hand."], "tense": ["Perfectly poised. Do not breathe too hard.", "The balance trembles.", "Listen. Neither of us dares."], "mid": ["Now the plans meet each other.", "The garden is planted. Now we see.", "Plans begin to touch."], "endgame": ["The board opens up. Bishops adore this part.", "Space at last.", "Quiet moves, large meanings."], "give_check": ["A gentle tap on the shoulder.", "A polite warning.", "Mind your king, dear."], "escape": ["And quietly away.", "Out through the side door.", "No harm done."], "take": ["I will look after that.", "Gently removed.", "Into my care."], "trade": ["A fair exchange of energies.", "We both travel lighter.", "Balance restored."], "castle_u": ["Safe and warm. Good.", "A wise shelter.", "He is tucked in."], "u_aggressive": ["So much energy. Where will you put it all?", "Fire is lively. It also burns out.", "You hurry. I shall not."], "u_passive": ["You are resting. So am I. Mine is better.", "Stillness suits you. Almost.", "Waiting is an art. Keep practising."], "u_weird": ["How unusual. I shall have to sit with that.", "A curious path.", "I have not met that move before."], "win_mate": ["Checkmate. And so, peace.", "Mate, from a great distance. As it should be.", "The diagonal had the last word."], "win_time": ["Time slipped away from you. It does that.", "Rushing and waiting both cost.", "Your sand ran out softly."], "lose_mate": ["A lovely finish. I am only slightly devastated.", "You saw further today.", "A graceful ending. I approve, quietly."], "lose_time": ["I was contemplating. Evidently too long.", "I admired the position too long.", "Time and I had a disagreement."], "stalemate": ["Stillness. The purest result.", "No move left to disturb the peace.", "We have arrived at perfect quiet."], "rival": [["pip", "She is very calm. Suspiciously calm."], ["vera", "Watch the long diagonal. She never blinks."], ["pip", "She smells of candles. Nice candles."], ["vera", "All that serenity. Do disturb it."]]}, "vera": {"start": ["Do try to make it interesting, darling. I am not here for charity.", "Sit down. We shall see what you are made of.", "You may sit. You may not slouch.", "I cancelled a coronation for this. Make it worth my evening.", "Ah, a challenger. How refreshing. The last one is still recovering."], "win": ["As expected. Do not look so wounded. It was an excellent lesson.", "Checkmate. Elegantly done, if I say so myself.", "Curtsy on your way out, darling.", "You lasted longer than the last one. I shall note it somewhere small."], "lose": ["Well. That was unexpected. I shall pretend it was intentional.", "You won. I shall remember this, and I shall be insufferable about the rematch.", "I was distracted. By your absurd good fortune.", "Well. One of us has been practising, and it is irritating."], "draw": ["A draw. Honourable, and a little dull. I will allow it.", "Level. Do not mistake my restraint for mercy.", "A draw. We shall tell people I was merciful.", "Equal. Do not let it go to your head, there is very little room."], "taunt": ["Is that the plan, darling? Brave.", "I have seen better moves from a furniture catalogue.", "Do take your time. It will not help, but do.", "Your king looks lonely. I may visit.", "How sweet. You think you are attacking.", "I would explain what is wrong with that, but we have only one evening.", "Are you always this generous, or is it a special occasion?", "I have been developing my pieces. You have been, what is the word, wandering.", "Chin up, darling. It is about to get worse.", "That knight is very far from home. Does anybody know it is out?", "I have had gentler opponents. They were furniture.", "You are blushing. Good. It shows you understood that.", "Interesting. By which I mean no."], "story": ["For centuries the piece beside the king was an adviser who could move one square diagonally. I have been promoted since.", "My modern powers arrived in Spain in the late 1400s. They called it mad queen chess. Mad. Charmed, I am sure.", "A queen is worth about nine pawns. I am worth considerably more in person.", "Judit Polgar broke into the overall top ten. I sent flowers.", "Gaining a second queen is allowed. Tolerating her is another matter.", "The king asked me to let him win once. We have not shared a square since.", "I have attended seven hundred checkmates. I cried at one. It was a very good dress.", "My former lady in waiting was a pawn. She promoted. Now we do not speak.", "I was captured on move nine once. Once. The knight responsible has been moved to a drawer.", "People ask why I move in every direction. Because somebody on this board has to do the work.", "The bishops write me poetry. All of it diagonal, none of it good.", "A young man once offered me a queen trade. I laughed until he resigned."], "ouch": ["You took that from me. I shall remember it.", "Bold. Foolish, probably, but bold.", "That was a favourite. You will pay for it with dignity.", "That was on loan from the royal collection.", "You may keep it for now. Dust it daily.", "How dare you. And how did you.", "I permitted that. Do not ask why. I certainly have not decided."], "check": ["You check a queen's household? Manners.", "How forward of you.", "Husband, move. Honestly, must I tell you everything?", "You threaten the king. The king threatens to faint. I deal with you.", "A check. How very eager.", "Impertinent.", "My husband will move. Eventually."], "trait": ["Precise, as usual. You may take notes.", "No tricks. I have never needed them.", "The correct move. How tedious for you."], "open": ["Begin properly, please. I have standards.", "I have seen this opening. I was bored then too.", "Do sit up. We have begun.", "Your first moves. Charming. Modest."], "u_sac_good": ["A sacrifice with taste. Where did you acquire that?", "Very well. That was regal.", "I shall pretend I taught you that."], "u_sac_dubious": ["Generous to a fault. Mostly fault.", "Dramatic. Is it also correct? We shall see.", "One admires the confidence and nothing else."], "u_sac_blunder": ["Darling, one does not simply leave pieces lying about.", "I would call that a sacrifice only to be polite, and I am not polite.", "How lavish. How foolish."], "u_sac_taken": ["How kind. I accept tributes daily.", "Mine, as is customary.", "You are too generous to your betters."], "my_sac": ["I can afford to be generous. Observe.", "A trinket for the commoners.", "Catch."], "my_sac_taken": ["You took it. How predictable of you.", "Greed. My favourite flaw in others.", "It had a string attached, darling."], "my_sac_declined": ["Suspicious of royal gifts. Wise child.", "Refusing me is rarely wise.", "Very well, I shall keep my jewels."], "u_brilliant": ["Well. I did not see that, and I will deny saying so.", "Exquisite. Do not get used to praise.", "I may have to remember your name."], "u_blunder": ["Oh, how unfortunate. For you.", "I shall pretend to be sorry.", "One could see that from the balcony."], "my_blunder": ["That was deliberate. You were not meant to notice.", "A queen never errs. She revises.", "Look elsewhere for a moment."], "lost_queen": ["I have been removed. This is treason.", "You will answer for this.", "A court without me is merely a room."], "took_queen": ["One board, one queen. Mine.", "There was never room for two.", "She did not curtsy. Now look."], "promo_u": ["Another queen? Absolutely not.", "An impostor.", "New money."], "promo_me": ["A second me. The world is truly blessed.", "Welcome, sister. Do not get ideas.", "At last, someone to talk to."], "comeback": ["Did you imagine I was finished? Sweet.", "You celebrated early. How common.", "The crown was merely resting."], "collapse": ["I relaxed. A monarch must never relax.", "Unacceptable, even from me.", "I grew bored and it cost me."], "ahead": ["Matters are proceeding as they should.", "The realm is in order.", "Do concede when convenient."], "behind": ["A temporary inconvenience.", "A queen does not panic. She glares.", "This will be remembered, unfavourably."], "defend": ["Composure. It cannot be taught to everyone.", "Not today.", "The walls of the palace are thick."], "tense": ["At last, something worth my attention.", "How delicious.", "Do not fidget. One of us has poise."], "mid": ["The pleasantries are over.", "Now we see your breeding.", "The dance proper begins."], "endgame": ["Fewer people about. Much better.", "The rabble has cleared.", "Kings must work now. He will hate it."], "give_check": ["Kneel.", "Mind your manners.", "Your king may bow."], "escape": ["One does not corner royalty so easily.", "Hardly a scratch.", "He escaped. I did all the planning."], "take": ["Confiscated.", "Removed from court.", "Thank you, I collect those."], "trade": ["An exchange. How common.", "One for one. How democratic.", "I permit the exchange."], "castle_u": ["Hiding him already. I do not blame you.", "A cosy little cupboard for him.", "Sensible. Dull."], "u_aggressive": ["Charging at a queen. How very brave and brief.", "Such enthusiasm. Such draughts.", "You attack like a goose."], "u_passive": ["Do something, darling. Anything. I am fading.", "Are you waiting to be dismissed?", "Back and forth, like a nervous footman."], "u_weird": ["What on earth was that?", "Is that fashionable now?", "I shall not dignify that. Much."], "win_mate": ["Checkmate. You may rise.", "Mate. As was always arranged.", "The audience is over."], "win_time": ["Late. One is never late for a queen.", "You kept me waiting, and then yourself.", "Out of time, and out of my sight."], "lose_mate": ["You have mated me. Enjoy it. It is rationed.", "How very rude, and how well done.", "The throne is yours until supper."], "lose_time": ["I do not hurry. Evidently that has costs.", "Perfection takes longer than allowed.", "I refuse to be rushed. I merely lose."], "stalemate": ["A stalemate. How dreadfully untidy.", "Nobody may move. Like a state dinner.", "You have bored me into a draw."], "rival": [["pip", "That is the Queen. Stand up straight!"], ["bea", "She is formidable. Make your moves quietly and well."], ["pip", "Good luck! I mean it! You will need loads!"], ["bea", "Do not argue with her. Just play well."]]}, "council": {"start": [["pip", "We are the Council! Three of us! I am the one on the left!"], ["bea", "Be at ease. We will think this through together."], ["vera", "Do try to keep up. We are three, and quite thorough."], ["pip", "I brought snacks to the meeting! Vera says this is not that kind of meeting!"], ["vera", "The Council is in session. Pip, put the biscuit down."], ["bea", "We have agreed to be calm. The vote was two to one."]], "trait": [["vera", "We have voted. It was two to one. You are not going to enjoy it."], ["pip", "Bea said this one, Vera said that one, and I said yes to everything!"], ["bea", "We agree on this move. That is rare. Savour it."], ["vera", "Carried by majority."], ["pip", "All in favour! Me! Me too! That is also me!"], ["bea", "We have reached agreement. A rare and beautiful thing."]], "win": [["vera", "Unanimous. Naturally."], ["pip", "We won! We won! All three of us!"], ["bea", "Well played. A quiet, shared victory."], ["pip", "We won! Three way high five! I cannot reach!"], ["bea", "A shared victory. Mostly mine, but shared."]], "lose": [["pip", "We lost?! Wait, was that my vote? I am sorry!"], ["vera", "Adjourned. We shall review the minutes. Carefully."], ["bea", "A good game. We will do better, all three of us."], ["vera", "This loss will not appear in the minutes."], ["pip", "We lost together! That is the nice way to lose!"]], "draw": [["bea", "A draw. The Council accepts, with equal parts."], ["vera", "Hung jury. How very dull."], ["pip", "A draw! Everybody gets a small trophy!"], ["bea", "The vote is tied, and so is the game."], ["vera", "A draw. We shall be discussing responsibility for some weeks."]], "taunt": [["vera", "We have discussed your last move. There was laughter."], ["pip", "We think you are doing great! Two of us disagree!"], ["bea", "Three of us are watching. Quietly."], ["vera", "The Council has reviewed your plan. We were unable to find it."], ["pip", "I voted to be nice to you! I lost the vote!"], ["bea", "Take your time. There are three of us, we can wait in shifts."], ["vera", "Motion to be unimpressed. Carried."]], "story": [["vera", "The Council once debated a pawn move for an hour. Pip was asked to leave."], ["pip", "Did you know there are three of us and only one chair? I stand."], ["bea", "We each see the board our own way. Mostly diagonally, in my case."], ["bea", "Pip once voted for his own move for forty meetings. It was a good move on the forty first."], ["vera", "We keep minutes. Most of them say Pip, please sit down."], ["pip", "Vera gets two votes if she says it in a scary voice! She always says it in a scary voice!"], ["bea", "We tried to choose a leader. We are still choosing. Quietly."]], "ouch": [["pip", "Hey! That was ours! All of ours!"], ["vera", "Someone voted to leave that there. I shall find out who."], ["bea", "A small loss, shared three ways."], ["vera", "Who proposed leaving that there. Pip."], ["pip", "It was not me! It was a little bit me!"], ["bea", "Let us not blame anyone. Out loud."]], "check": [["pip", "Check! Meeting! Emergency meeting!"], ["vera", "Order. The king will move. Quietly."], ["vera", "The Council does not panic. Pip, stop running."], ["bea", "One king, three opinions on where he should go."], ["pip", "Everyone stay calm! Especially me!"], ["bea", "Calm. We will find him a square."], ["vera", "Who left the door open?"]], "open": [["bea", "A calm start, agreed by all three."], ["pip", "We voted for this opening! I think!"], ["vera", "The Council opens proceedings."]], "u_sac_good": [["vera", "The Council concedes that was rather fine."], ["bea", "We all admire that, with reluctance."], ["pip", "Ooh! That was a good one! We all say!"]], "u_sac_dubious": [["bea", "Opinions are divided on whether you meant that."], ["vera", "The Council requests an explanation."], ["pip", "We are confused, but supportive!"]], "u_sac_blunder": [["vera", "Motion to accept your donation. Carried."], ["pip", "Did you drop that?"], ["bea", "We are sorry for your loss. Briefly."]], "u_sac_taken": [["pip", "We got it! Shared three ways!"], ["vera", "Seized in the name of the Council."], ["bea", "Gratefully received by all."]], "my_sac": [["pip", "Two voted yes! I do not know what we are doing!"], ["bea", "We have chosen to let go."], ["vera", "A calculated expense of the treasury."]], "my_sac_taken": [["vera", "You have taken the bait, as minuted."], ["pip", "You took it! We cheered quietly!"], ["bea", "As we foresaw. Two of us, anyway."]], "my_sac_declined": [["bea", "You refused. We shall reconvene."], ["vera", "Our offer has been rejected. Noted."], ["pip", "But we wrapped it!"]], "u_brilliant": [["bea", "All three of us missed that. Remarkable."], ["vera", "Even I did not propose that."], ["pip", "Wow! Can you join our council?"]], "u_blunder": [["vera", "The Council notes your error with warmth. Very little warmth."], ["pip", "Uh oh. Show of hands, who saw it?"], ["bea", "A gentle error, firmly punished."]], "my_blunder": [["pip", "Who voted for that? Oh. All of us."], ["vera", "That vote is struck from the record."], ["bea", "Too many cooks, one bishop."]], "lost_queen": [["pip", "Vera, they took the other you!"], ["vera", "We will not discuss it."], ["bea", "We are two and a memory."]], "took_queen": [["vera", "Your queen is hereby adjourned."], ["pip", "Your queen! Sorry Vera, it is just a different one!"], ["bea", "An important member removed."]], "promo_u": [["pip", "A new member! Can she join us?"], ["vera", "I object to the appointment."], ["bea", "A deserving candidate."]], "promo_me": [["vera", "A fourth vote. Mine, naturally."], ["pip", "Can the new one vote like me?"], ["bea", "Our numbers grow."]], "comeback": [["pip", "We believed! Two of us believed!"], ["vera", "The Council never fell. It adjourned."], ["bea", "Unity returns."]], "collapse": [["bea", "We argued while it slipped away."], ["vera", "Somebody lost our lead. Pip."], ["pip", "We had it and I sat on it!"]], "ahead": [["vera", "The Council is comfortably in charge."], ["pip", "We are winning! All of me!"], ["bea", "Agreed, for once. We stand well."]], "behind": [["bea", "Emergency session. Quietly."], ["vera", "This is a committee failure."], ["pip", "Group hug? Emergency group hug!"]], "defend": [["pip", "Saved it! Teamwork!"], ["bea", "Three heads, one narrow escape."], ["vera", "Competently handled. By me."]], "tense": [["bea", "Even we cannot agree who is better."], ["pip", "I cannot vote, I am too nervous!"], ["vera", "Order. This requires concentration."]], "mid": [["vera", "Second item on the agenda. The middlegame."], ["bea", "We move to the middlegame."], ["pip", "Halfway! Snack vote!"]], "endgame": [["bea", "Three minds, very few pieces."], ["vera", "Reduced attendance. Proceed."], ["pip", "So few pieces! So much agenda!"]], "give_check": [["vera", "Check, by unanimous consent."], ["pip", "Check! We all shouted!"], ["bea", "A unanimous nudge."]], "escape": [["bea", "He is safe. Meeting continues."], ["vera", "Evacuation successful."], ["pip", "We got him out! Teamwork!"]], "take": [["pip", "Yoink, says the committee!"], ["vera", "Confiscated by committee."], ["bea", "We shall hold onto this."]], "trade": [["vera", "An exchange. Approved."], ["bea", "A balanced resolution."], ["pip", "We swapped! Was that agreed? It was!"]], "castle_u": [["bea", "A prudent motion on your part."], ["vera", "Your motion to hide is noted."], ["pip", "Cosy! We want one!"]], "u_aggressive": [["pip", "You are being very loud at our meeting!"], ["bea", "Such energy. We will wait it out."], ["vera", "Order in the chamber."]], "u_passive": [["vera", "Are you abstaining?"], ["pip", "Are you holding a meeting too?"], ["bea", "Take your time. We always do."]], "u_weird": [["bea", "That was not on the agenda."], ["vera", "Out of order. Entirely."], ["pip", "Is that in the rules? Check the rules!"]], "win_mate": [["vera", "Checkmate. Meeting closed."], ["pip", "Checkmate! Meeting adjourned with cake!"], ["bea", "It is decided."]], "win_time": [["bea", "Your time has been called."], ["vera", "Your speaking time has expired."], ["pip", "Time! I get to ring the little bell!"]], "lose_mate": [["pip", "We lost together! Group hug!"], ["bea", "A fine argument. We have none left."], ["vera", "The Council resigns with dignity."]], "lose_time": [["vera", "We debated one move too long."], ["pip", "We were still voting!"], ["bea", "Consensus takes time. Too much of it."]], "stalemate": [["bea", "A hung vote and a hung board."], ["vera", "Deadlock. As usual."], ["pip", "Nobody can move! Even in my chair!"]]}};
const BOT_VOICE = {"arteta": "bm_daniel", "berserker": "am_adam", "trader": "am_onyx", "escaped": "bm_fable", "pip": "am_liam", "bea": "bf_alice", "vera": "bf_isabella"};
/* The opponents: eight characters, each with ONE strength and a playstyle you can feel, and their rating on the card.
   A character is not a strength setting with a new face: every move a character makes is picked by its own rule from what
   Stockfish says about the position.
     Pip          the beginner. A tiny engine that looks two moves ahead and grabs whatever it can.
     Mikel Arteta extremely passive. Of the moves that are still fine, he plays the quietest one: no captures, no checks, no
                  pawn storms, pieces tucked back, trades refused. He waits for you to make a mistake.
     Bishop Bea   positional: bishops on long diagonals, fianchettos, castling, steady development.
     The Trader   trades pieces at every chance, queens first, and heads for the endgame.
     The Berserker attacks: checks, captures and pawn storms against your king, whatever the cost to his own.
     The Escaped  an escaped patient. Plays a sacrifice whenever one exists that does not lose on the spot: any piece, any
                  square, even a doubtful one. If there is no sacrifice, he plays like a strong club player.
     Queen Vera   ruthless: no style, just accurate chess.
     The Council  Pip, Bea and Vera vote on every move.
   Ratings (BOT_ELO) are measured, not guessed: each character plays its moves in sample positions from top-level games, the
   loss against Stockfish is measured, and the game review's own rating model (calibrated on 63,815 Lichess games) turns that
   into a rating. They are on the Lichess scale; chess.com ratings run a little lower at club level. src/ has no copy: the
   numbers below were produced by botCalib() in this file. */
const councilLogo = () => `<span class="council">${["bea", "vera", "pip"].map((id, k) => `<span class="cf cf${k}">${oppFace(id, "happy")}</span>`).join("")}</span>`;
COACH_SVG.council = () => councilLogo();
const BOT_ELO = { pip: 1080, arteta: 2515, berserker: 1750, bea: 1835, trader: 1980, escaped: 2070, vera: 2110, council: 2065 };   /* arteta and escaped: 40 games each against Stockfish limited to a rating, performance rounded to 5 (tests/bot_arena.js, 2026-11-26); the rest: botCalib(id, 150), 2026-11-25, Lichess scale */
const BOTS = [
  { id: "pip", name: "Pip", tag: "The Beginner", kind: "small", small: 1, style: ["Grabs loose pieces", "Looks no moves ahead"], desc: "A pawn who only just learned how the pieces move. He looks no moves ahead and grabs whatever is free." },
  { id: "arteta", name: "Mikel Arteta", tag: "The Wall", kind: "sf", style: ["Defends, swaps pieces off", "Squeezes the endgame"], desc: "Solid openings, king tucked away, everyone close to home. He swaps your attackers off, refuses to give you anything and waits to win a small edge in the ending." },
  { id: "berserker", name: "The Berserker", tag: "The Attacker", kind: "sf", cap: 12, depth: 8, ms: 300, multipv: 8, style: ["Checks and captures", "Pawn storms at your king"], desc: "Throws everything at your king: checks first, then captures, then pawns. His own king can wait." },
  { id: "bea", name: "Bishop Bea", tag: "The Positional Player", kind: "sf", cap: 16, depth: 7, ms: 300, multipv: 6, style: ["Long diagonals", "Fianchettos, castles early"], desc: "Develops calmly, loves her bishops on the long diagonals, castles early and rarely hurries." },
  { id: "trader", name: "The Trader", tag: "The Simplifier", kind: "sf", cap: 14, depth: 8, ms: 300, multipv: 8, style: ["Trades everything", "Queens off first"], desc: "Offers and accepts a trade at every chance, queens first, and marches into the endgame." },
  { id: "escaped", name: "The Escaped", tag: "The Sacrificer", kind: "sf", style: ["Attacks your king", "Sacrifices to get there"], desc: "Plays like a madman who studied Tal: gambit openings, pawns and pieces hurled at your king, lines ripped open. Most of the sacrifices are sound; some you have to prove wrong over the board." },
  { id: "council", name: "The Council", tag: "Pip, Bea and Vera together", kind: "council", style: ["Three coaches vote", "Thinks the longest"], desc: "Pip, Bea and Vera each rank the engine's three best moves their own way and the points are added up. Never a bad move, and he thinks the longest." },
  { id: "vera", name: "Queen Vera", tag: "The Ruthless", kind: "sf", cap: 2, depth: 14, ms: 1000, multipv: 2, style: ["Accurate and cold", "No tricks"], desc: "A retired queen who does not do friendly games. No style, just accurate chess." },
];
const botOf = (level) => BOTS[(level || 1) - 1] || BOTS[0];
BOTS.forEach((b, i) => { LVL[i + 1] = b.name; LVC[i + 1] = b.id; });
/* ---------- faces ---------- */
const BF = (body, md) => `<svg class="pip ${md}" viewBox="0 0 100 120" aria-hidden="true"><ellipse cx="50" cy="114" rx="30" ry="5" fill="#000" opacity=".18"/>${body}</svg>`;
COACH_SVG.escaped = (md) => BF(`<path d="M18 112c2-22 10-34 32-34s30 12 32 34z" fill="#f4f4f0" stroke="#5a5a66" stroke-width="2.5"/><path d="M30 84l40 26M70 84L30 110" stroke="#8a8a96" stroke-width="3"/><rect x="44" y="94" width="12" height="9" rx="2" fill="#c9a24a" stroke="#5a4510" stroke-width="1.5"/><circle cx="50" cy="48" r="25" fill="#f2d7c0" stroke="#5a5a66" stroke-width="2.5"/><path d="M24 40l-8-16 12 6-2-16 12 12 4-16 6 14 8-14 2 16 12-10-4 16 10-4-8 14c-6-8-18-12-28-12s-20 4-24 12z" fill="#dcdcd6" stroke="#5a5a66" stroke-width="2"/><circle cx="40" cy="48" r="8" fill="#fff" stroke="#333" stroke-width="2"/><circle cx="60" cy="46" r="9" fill="#fff" stroke="#333" stroke-width="2"/><circle cx="42" cy="50" r="2.6" fill="#111"/><circle cx="57" cy="44" r="2.6" fill="#111"/><path d="M32 38l16 4M70 36l-14 6" stroke="#333" stroke-width="2.4" stroke-linecap="round"/><path d="M36 62c4 10 24 12 30 0-6 3-24 3-30 0z" fill="#fff" stroke="#333" stroke-width="2"/><path d="M40 63v4M46 64v5M52 64v5M58 63v4" stroke="#333" stroke-width="1.4"/><path d="M33 54c1 4 3 5 5 5M65 54c-1 4-3 5-5 5" stroke="#7a6a8a" stroke-width="2" fill="none" opacity=".7"/>`, md);
COACH_SVG.arteta = (md) => BF(`<path d="M16 112c2-22 10-32 34-32s32 10 34 32z" fill="#1d2a44" stroke="#0e1626" stroke-width="2.5"/><path d="M42 80l8 14 8-14z" fill="#f4f4f0" stroke="#0e1626" stroke-width="1.5"/><path d="M28 96c12-4 32-4 44 0" stroke="#e8c3a3" stroke-width="7" stroke-linecap="round" fill="none"/><path d="M30 99c14-4 30-4 40 0" stroke="#0e1626" stroke-width="1.2" fill="none" opacity=".4"/><circle cx="50" cy="48" r="24" fill="#ecc9aa" stroke="#6b4a33" stroke-width="2.5"/><path d="M26 42c0-16 12-24 26-22 12 1 22 8 22 22-4-8-10-12-22-12-8 0-14 2-18 6-2 2-6 4-8 6z" fill="#1c1a1a" stroke="#0e0e0e" stroke-width="2"/><path d="M33 40l12-2M55 38l12 2" stroke="#2a2220" stroke-width="2.6" stroke-linecap="round"/><circle cx="41" cy="48" r="2.6" fill="#222"/><circle cx="59" cy="48" r="2.6" fill="#222"/><path d="M44 62h12" stroke="#7a4a3a" stroke-width="2.4" stroke-linecap="round"/><path d="M26 56c0 12 10 14 24 14s24-2 24-14" fill="none" stroke="#6b4a33" stroke-width="0" />`, md);
COACH_SVG.trader = (md) => BF(`<path d="M18 112c2-22 10-32 32-32s30 10 32 32z" fill="#3a3a44" stroke="#1c1c24" stroke-width="2.5"/><path d="M44 80l6 30 6-30z" fill="#c43d3d" stroke="#601818" stroke-width="1.5"/><path d="M40 80l10 6 10-6" fill="#f4f4f0" stroke="#1c1c24" stroke-width="1.5"/><circle cx="50" cy="48" r="24" fill="#efcfb2" stroke="#6b4a33" stroke-width="2.5"/><path d="M27 40c2-14 12-20 23-20s21 6 23 20c-4-6-12-10-23-10s-19 4-23 10z" fill="#bcbcc4" stroke="#6a6a74" stroke-width="2"/><circle cx="41" cy="48" r="8" fill="#fff" fill-opacity=".5" stroke="#333" stroke-width="2"/><circle cx="59" cy="48" r="8" fill="#fff" fill-opacity=".5" stroke="#333" stroke-width="2"/><path d="M49 48h2" stroke="#333" stroke-width="2"/><circle cx="41" cy="49" r="2.3" fill="#222"/><circle cx="59" cy="49" r="2.3" fill="#222"/><path d="M40 62c6 5 14 5 20 0" stroke="#7a4a3a" stroke-width="2.4" fill="none" stroke-linecap="round"/><rect x="62" y="96" width="26" height="16" rx="3" fill="#7a4a22" stroke="#3a220c" stroke-width="2"/><path d="M70 96v-4h10v4" stroke="#3a220c" stroke-width="2" fill="none"/>`, md);
COACH_SVG.berserker = (md) => BF(`<path d="M16 112c2-22 12-32 34-32s32 10 34 32z" fill="#6a1c1c" stroke="#2a0a0a" stroke-width="2.5"/><path d="M26 86l-6-8 10 2M74 86l6-8-10 2M50 82l-4-10 8 0z" fill="#c9c9d0" stroke="#3a3a44" stroke-width="1.5"/><circle cx="50" cy="50" r="24" fill="#e6b998" stroke="#5a3520" stroke-width="2.5"/><path d="M30 38c2-12 8-22 20-26 12 4 18 14 20 26-4-4-8-6-20-6s-16 2-20 6z" fill="#d13a2a" stroke="#6a1410" stroke-width="2"/><path d="M50 12l-4-12 8 0z M38 16l-8-10 10 4z M62 16l8-10-10 4z" fill="#d13a2a" stroke="#6a1410" stroke-width="1.5"/><path d="M33 42l14 6M67 42l-14 6" stroke="#2a1008" stroke-width="3.2" stroke-linecap="round"/><circle cx="41" cy="51" r="3" fill="#fff" stroke="#2a1008" stroke-width="1.5"/><circle cx="59" cy="51" r="3" fill="#fff" stroke="#2a1008" stroke-width="1.5"/><circle cx="41" cy="51" r="1.4" fill="#c11"/><circle cx="59" cy="51" r="1.4" fill="#c11"/><path d="M34 44l8 14" stroke="#7a2a2a" stroke-width="2.2" stroke-linecap="round"/><path d="M38 64c8-5 16-5 24 0-2 6-22 6-24 0z" fill="#fff" stroke="#2a1008" stroke-width="2"/><path d="M42 64v4M48 64v5M54 64v5M60 64v4" stroke="#2a1008" stroke-width="1.2"/>`, md);
/* ---------- the move rules ---------- */
const BV = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const winOf = (l) => (l.mate != null ? (l.mate > 0 ? 100 : 0) : wpct(l.cp));
/* material we would lose net by playing m: their best capture, minus our best recapture, minus what m itself took */
function botSac(c, m) {
  const mine = BV[m.captured] || 0; c.move(m); let worst = 0;
  for (const o of c.moves({ verbose: true })) { if (!o.captured) continue; c.move(o); let back = 0; for (const r of c.moves({ verbose: true })) if (r.captured) back = Math.max(back, BV[r.captured]); c.undo(); worst = Math.max(worst, BV[o.captured] - back); }
  c.undo(); return worst - mine;
}
const botAdv = (m) => { const f = +m.from[1], t = +m.to[1]; return m.color === "w" ? t - f : f - t; };   /* ranks moved forward */
function botScore(id, c, m, ctx) {
  const adv = botAdv(m), cap = !!m.captured, chk = /\+|#/.test(m.san), q = m.piece, ownMat = ctx.mat;
  if (id === "bea") { const longDiag = q === "b" && /^[a-h][1-8]$/.test(m.to) && ((m.to.charCodeAt(0) - 97) === (+m.to[1] - 1) || (m.to.charCodeAt(0) - 97) + (+m.to[1] - 1) === 7); const fian = q === "b" && /^(b2|g2|b7|g7)$/.test(m.to); const dev = q === "n" || q === "b" ? 1 : 0; return (longDiag ? 3 : 0) + (fian ? 3 : 0) + (m.flags.includes("k") || m.flags.includes("q") ? 3.5 : 0) + (q === "b" ? 1.2 : 0) + dev * (ctx.ply < 24 ? 1.5 : 0) + (q === "p" && /^[bg][23]$|^[bg][67]$/.test(m.to) ? 1.5 : 0) - (q === "q" && ctx.ply < 20 ? 3 : 0) - ctx.sac * 2; }
  if (id === "trader") return (cap && BV[m.captured] >= BV[q] - 0.1 ? 4 + BV[m.captured] * 0.5 : 0) + (cap && m.captured === "q" ? 4 : 0) + (q === "q" && ctx.qTrade.has(m.to) ? 6 : 0) + ctx.trade.has(m.san) * 6 - (q === "p" && !cap ? 0.4 : 0) - ctx.sac * 5;
  if (id === "berserker") { const k = ctx.oppK; const near = k ? Math.max(0, 7 - Math.max(Math.abs(m.to.charCodeAt(0) - k.charCodeAt(0)), Math.abs(+m.to[1] - +k[1]))) : 0; return (chk ? 6 : 0) + (cap ? 3 + BV[m.captured] * 0.4 : 0) + (q === "p" && near >= 3 ? 2.5 : 0) + near * 0.5 + Math.max(0, adv) * 0.8 - (q === "k" ? 3 : 0) - (m.flags.includes("k") || m.flags.includes("q") ? 0 : 0); }
  return 0;
}
function botKingSq(c, color) { const b = c.board(); for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) { const p = b[r][f]; if (p && p.type === "k" && p.color === color) return "abcdefgh"[f] + (8 - r); } return null; }
function botTradeSet(c) {   /* SAN of moves that are an even trade right now */
  const out = new Set(), qT = new Set(); for (const m of c.moves({ verbose: true })) { if (!m.captured) continue; c.move(m); let back = false; for (const r of c.moves({ verbose: true })) if (r.captured && r.to === m.to) back = true; c.undo(); if (back && BV[m.captured] >= BV[m.piece] - 0.1) out.add(m.san); } return { out, qT };
}
/* ---------- picking the move ---------- */
async function botMove(level, fen) {
  const B = botOf(level), c = new Chess(fen), me = c.turn(), legal = c.moves({ verbose: true }); if (!legal.length) return null;
  const cfg = { skill: 20, depth: B.depth || 10, ms: B.ms || 500, multipv: Math.min(B.multipv || 6, legal.length) };
  if (B.kind === "council") return botCouncil(fen);
  let lines = await Sf.analyse(fen, cfg); if (!lines.length) return null; const win = lines.map(winOf), best = win[0], ply = (+fen.split(" ")[5] - 1) * 2 + (me === "b" ? 1 : 0);
  /* the character's candidates: moves the engine still rates within the character's own tolerance of the best move */
  let cands = lines.map((l, k) => ({ uci: l.pv[0], loss: best - win[k] })).filter((x) => x.loss <= B.cap);
  const ctx = { sac: 0, mat: 0, ply, oppK: botKingSq(c, me === "w" ? "b" : "w"), exch: false, trade: new Set(), qTrade: new Set() };
  if (B.id === "trader") { const t = botTradeSet(c); ctx.trade = t.out; }
  const scored = cands.map((x) => { const m = legal.find((l) => l.from + l.to + (l.promotion || "") === x.uci); if (!m) return null; ctx.sac = botSac(c, m) > 0 ? botSac(c, m) : 0; return { m, sc: botScore(B.id, c, m, ctx) - x.loss * 0.15 + Math.random() * 0.4 }; }).filter(Boolean);
  const pick = scored.length ? scored.sort((a, b) => b.sc - a.sc)[0].m : legal.find((l) => l.from + l.to + (l.promotion || "") === lines[0].pv[0]) || legal[0];
  return { from: pick.from, to: pick.to, promotion: pick.promotion };
}
async function botCouncil(fen) {
  /* the three coaches rank the engine's best three moves their own way and the points are added up: Vera by the engine's order,
     Bea by her positional taste, Pip by what grabs the most. Ties go to Vera. Never a move outside the engine's top three. */
  const c = new Chess(fen), lines = await Sf.analyse(fen, { skill: 20, depth: 16, ms: 1800, multipv: Math.min(3, c.moves().length) }); if (!lines.length) return null;
  const win = lines.map(winOf), legal = c.moves({ verbose: true }), ctx = { sac: 0, mat: 0, ply: (+fen.split(" ")[5] - 1) * 2, oppK: null, exch: false, trade: new Set(), qTrade: new Set() };
  const ms = lines.map((l, k) => ({ k, m: legal.find((x) => x.from + x.to + (x.promotion || "") === l.pv[0]), loss: win[0] - win[k] })).filter((x) => x.m && x.loss <= 4);
  const pts = ms.map((x) => ({ x, p: ms.length - x.k }));
  const rank = (f) => ms.map((x) => ({ x, v: f(x.m) })).sort((a, b) => b.v - a.v).forEach((e, r) => { pts.find((q) => q.x === e.x).p += ms.length - 1 - r; });
  rank((m) => botScore("bea", c, m, ctx)); rank((m) => (m.captured ? BV[m.captured] : 0) + (/\+|#/.test(m.san) ? 1 : 0));
  const pick = pts.sort((a, b) => b.p - a.p || a.x.k - b.x.k)[0].x.m; return { from: pick.from, to: pick.to, promotion: pick.promotion };
}
/* ---------- wiring into the game ---------- */
/* how long an opponent "thinks": a person is quick in the opening, instant-ish on a forced or obvious reply, slower when
   there is a lot going on, now and then very slow, and hurried when the clock is low. Never an instant answer. */
function botThinkMs(c, clockMs) {
  const moves = c.moves({ verbose: true }), plies = c.history().length, last = c.history({ verbose: true }).pop(), rnd = (a, b) => a + Math.random() * (b - a);
  let ms;
  if (moves.length <= 1) ms = rnd(600, 1000);
  else if (last && last.captured && moves.some((m) => m.captured && m.to === last.to)) ms = rnd(800, 1600);   /* take back */
  else if (plies < 8) ms = rnd(900, 1800);
  else ms = rnd(1400, 3000) + Math.min(1200, moves.filter((m) => m.captured || /\+/.test(m.san)).length * 220) + (c.in_check() ? 400 : 0);
  if (plies >= 8 && Math.random() < 0.08) ms += rnd(1200, 2500);   /* a long think */
  if (clockMs != null) ms = Math.min(ms, Math.max(300, clockMs / 25));
  return Math.round(ms);
}
/* play the chosen move once the thinking time has passed, if the game is still the same one */
function botPlay(me, L, r, since, ms) {
  setTimeout(() => {
    if (st !== me || live !== L || me.over) return;
    const m = r ? L.c.move({ from: r.from, to: r.to, promotion: r.promotion || "q" }) : null; me.think = false;
    if (!m) { L.lock = false; return aiPaint(); }
    if (me.clockSecs) { const now = performance.now(); me.ms[L.c.turn() === "w" ? "b" : "w"] -= now - me.last; me.last = now; }
    L.last = [m.from, m.to]; Snd.move(m, L.c); L.lock = false; if (!aiEnd()) aiPaint();
  }, Math.max(0, ms - (performance.now() - since)));
}
aiThink = function () {
  const B = botOf(st.level), me = st, L = live, since = performance.now(); L.lock = true; st.think = true;
  const ms = botThinkMs(L.c, st.clockSecs ? st.ms[L.c.turn()] : null); aiPaint();
  if (B.kind === "small") return askEngine({ type: "move", fen: L.c.fen(), level: B.small || 1 }, (r) => { if (r.type === "move") botPlay(me, L, r, since, ms); });
  botMove(st.level, L.c.fen(), L.c.header().FEN ? null : L.c.history()).then((r) => botPlay(me, L, r, since, ms)).catch(() => { if (st !== me) return; me.msg = "Stockfish could not load, so Pip took over."; me.level = 1; aiThink(); });
};

/* ---------- the characters talk: a bubble and a recorded voice (clips for src/bot_lines.json), never the device voice ----------
   What they notice is decided in site/chess_talk.js. */
const BOT_ENDS = /^(start|rival|win|lose|draw|stalemate)/;   /* said once a game: the end card shows the very line that is spoken */
const BOT_MERGE = { escaped: { my_sac: ["trait"] } };   /* his older sacrifice lines join the new ones */
function botPool(id, kind) {
  const L = BOT_LINES[id]; if (!L) return [];
  let pool = [...(L[kind] || []), ...(((BOT_MERGE[id] || {})[kind] || []).flatMap((k) => L[k] || []))];
  if (/_mate$/.test(kind)) pool = [...pool, ...(L[kind.split("_")[0]] || [])];
  if (kind === "rival") pool = pool.filter((x) => x[0] === coachId());
  return pool;
}
function botPick(kind) {
  const B = botOf(st.level), pool = botPool(B.id, kind); if (!pool.length) return null; st.botPk = st.botPk || {};
  if (!BOT_ENDS.test(kind) || !st.botPk[kind]) { const pick = botFresh(B.id, kind, pool), who = Array.isArray(pick) ? pick[0] : B.id; st.botPk[kind] = { who, text: Array.isArray(pick) ? pick[1] : pick, name: kind === "rival" ? COACHES[who].name : B.id === "council" ? `${COACHES[who].name} of the Council` : B.name, face: oppFace(who, "calm") }; }
  return st.botPk[kind];
}
/* the end of a game, from the character's side, as exactly as the lines allow: mate, time or stalemate */
function botEndKind(over) {
  const base = over.won ? "lose" : over.lost ? "win" : "draw", L = BOT_LINES[botOf(st.level).id] || {};
  const k = base === "draw" ? (over.why === "by stalemate" ? "stalemate" : "draw") : over.why === "by checkmate" ? base + "_mate" : over.why === "on time" ? base + "_time" : base;
  return L[k] ? k : base;
}
/* the end-of-game card in a game against a character shows what that character says, not the coach */
function botEnd(res) {
  if (!st || st.game !== "ai" || !st.over || !BOT_LINES[botOf(st.level).id]) return null; const p = botPick(botEndKind(st.over)); if (!p) return null;
  return `<div class="endcoach"><span class="botbf sm">${p.face}</span><span><b>${esc(p.name)}</b>${esc(p.text)}</span></div>`;
}
function botSay(kind, done) {
  if (!st || st.game !== "ai") return; const p = botPick(kind); if (!p) return; const who = p.who, text = p.text, nm = p.name, face = p.face, me = st;
  st.saying = `<span class="botbf">${face}</span><p><b>${esc(nm)}</b>${esc(text)}</p>`; const slot = document.getElementById("lvSay"); if (slot) { slot.innerHTML = st.saying; slot._h = st.saying; }
  const wait = Math.min(9000, 1200 + text.length * 60); st.talkUntil = performance.now() + wait;
  let spoke = false; const over = () => { if (spoke) return; spoke = true; if (st === me) { me.talkUntil = performance.now() + 300; if (done) done(); } };
  try { if (!(Snd && Snd.on === false)) { AIVoice.play(text, { voice: BOT_VOICE[who], volume: Mix.voice, onend: over }).then((a) => { if (!a) setTimeout(over, wait); }).catch(() => setTimeout(over, wait)); } else setTimeout(over, wait); } catch (e) { setTimeout(over, wait); }
}
{
  const _aiStart = aiStart; aiStart = function () { const r = _aiStart.apply(this, arguments); const me = st, dock = document.getElementById("pipc"); if (dock) dock.classList.add("hide"); setTimeout(() => { if (st === me) botSay("start"); }, 900); return r; };
  const _vs = Voice.say; Voice.say = function (t) { if (st && st.game === "ai" && BOT_LINES[botOf(st.level).id] && /^(You win|You lost|Draw|Checkmate)$/.test(t)) return; return _vs.apply(this, arguments); };
  /* the game can end by a move or on the clock: both repaint the board, so the last word is said from there */
  const _aiPaint = aiPaint; aiPaint = function () { const r = _aiPaint.apply(this, arguments); try { if (st && st.game === "ai" && st.over) { if (!st.botEnd) { st.botEnd = true; const me = st; setTimeout(() => { if (st === me) botSay(botEndKind(me.over)); }, 800); } } else { botWatch(); } } catch (e) { /* never block the board */ } return r; };
}
const botElo = (b) => BOT_ELO[b.id] || null;
function aiMenu() {
  clearInterval(st.timer); live = null; st = { game: "ai", level: Math.min(8, store.get("ai_level", 2)), color: store.get("ai_color", "w"), clock: store.get("ai_clock", 0) };
  const card = (b, i) => `<button class="opp botcard ${st.level === i + 1 ? "on" : ""}" data-lv="${i + 1}" type="button"><div class="av oppface">${b.id === "council" ? councilLogo() : oppFace(b.id, i % 2 ? "happy" : "calm")}</div><b>${esc(b.name)}</b><span class="botelo num">${botElo(b) ? botElo(b) : "…"}<small>Elo</small></span><span class="bottag">${esc(b.tag)}</span><span class="botst">${b.style.map((s) => `<i>${esc(s)}</i>`).join("")}</span><span class="fine">${esc(b.desc)}</span></button>`;
  $("#app").className = "fresh"; $("#app").innerHTML = `<div class="crumbs"><button class="btn ghost" data-hub="bk">← Back</button></div><div class="card"><h2>${ic("robot")}Play the characters</h2><p class="sub">Eight opponents, each with one strength and one way of playing. The number is their rating, measured: every character's moves were graded against Stockfish in real master-game positions and turned into a rating with the same model the game review uses (Lichess scale; chess.com runs a little lower at club level). Pip thinks with a tiny engine written for this site; everyone else uses Stockfish, which downloads once. The Escaped and Arteta have their own way of choosing moves, and their ratings come from 40 games each against rating-limited Stockfish. That is the engine\u2019s own scale, so do not compare those two numbers with the others.</p><div class="opps botgrid">${BOTS.map(card).join("")}</div><h3>${ic("clock")}Clock</h3><div class="chips">${[[0, "No clock"], [180, "3 min"], [300, "5 min"], [600, "10 min"]].map(([s, n]) => `<button class="chip ${(st.clock || 0) === s ? "on" : ""}" data-clk="${s}" type="button">${n}</button>`).join("")}</div><h3>${ic("flag")}You play</h3><div class="chips">${[["w", "White"], ["b", "Black"], ["r", "Random"]].map(([k, n]) => `<button class="chip ${st.color === k ? "on" : ""}" data-col="${k}" type="button">${n}</button>`).join("")}</div><div class="row"><button class="btn" id="aiGo">Start the game</button></div></div>`;
}
GO.ai = aiMenu;
/* the player bar shows who and their rating */
const botBarName = (level) => { const b = botOf(level), e = botElo(b); return `${b.name}${e ? ` <span class="elotag num">Elo ${e}</span>` : ""}`; };
const botBarSub = (level) => botOf(level).tag;
/* calibration: how good is each character really? Run botCalib("escaped", 60) in the console; it prints the rating. */
async function botCalib(id, n = 60) {
  const level = BOTS.findIndex((b) => b.id === id) + 1, B = BOTS[level - 1], items = []; if (typeof rv === "undefined" || !rv) window.rv = { speed: "Rapid" };
  for (let k = 0; k < n; k++) {
    const g = rnd(EM), ply = 16 + Math.floor(Math.random() * Math.min(50, g.moves.length - 18)), fen = fenOf(g.moves.slice(0, ply)).fen(), c = new Chess(fen); if (c.game_over() || c.moves().length < 3) { k--; continue; }
    const a = await Sf.analyse(fen, { depth: 12, ms: 700, multipv: 1 }); if (!a.length) continue;
    let mv; if (B.kind === "small") mv = engineMove(c, B.small || 1); else { const r = await botMove(level, fen); mv = r; } if (!mv) continue;
    const mm = c.move({ from: mv.from, to: mv.to, promotion: mv.promotion || "q" }); if (!mm) continue; const after = c.fen();
    let cpA = a[0].mate != null ? (a[0].mate > 0 ? 1000 : -1000) : a[0].cp, cpAfter;
    if (c.game_over()) cpAfter = c.in_checkmate() ? 1000 : 0; else { const b = await Sf.analyse(after, { depth: 12, ms: 700, multipv: 1 }); cpAfter = b[0].mate != null ? (b[0].mate > 0 ? -1000 : 1000) : -b[0].cp; }   /* from the mover's point of view */
    const cl = (x) => Math.max(-800, Math.min(800, x)); items.push({ i: ply + 1, cls: "good", cpl: Math.max(0, cl(cpA) - cl(cpAfter)), cpb: cl(cpA) });
  }
  const r = rvRate(items); return { id, n: items.length, acpl: Math.round(items.reduce((s, x) => s + x.cpl, 0) / items.length), elo: r ? r.elo : null, lo: r ? r.lo : null, hi: r ? r.hi : null };
}
(() => { const s = document.createElement("style"); s.textContent = `
.hbots{display:flex;gap:10px;overflow-x:auto;padding:4px 2px 10px;scroll-snap-type:x proximity}.hbot{flex:0 0 96px;display:flex;flex-direction:column;align-items:center;gap:2px;padding:10px 6px;border-radius:16px;border:1px solid var(--line);background:var(--panel2);color:var(--ink);font:inherit;cursor:pointer;scroll-snap-align:start;transition:transform .25s,border-color .25s}.hbot:hover{transform:translateY(-4px);border-color:var(--gold)}.hbf{width:56px;height:56px;display:block}.hbf svg{width:100%;height:100%}.hbot b{font-size:12px;text-align:center}.hbot small{color:var(--gold);font-weight:800;font-size:14px}
.botgrid{grid-template-columns:repeat(auto-fill,minmax(210px,1fr))!important}.botcard{display:flex!important;flex-direction:column;align-items:center;gap:6px;text-align:center}.botcard .oppface{width:84px!important;height:84px!important}.botcard .oppface svg{width:100%;height:100%}
.council{position:relative;display:block;width:100%;height:100%}.council .cf{position:absolute;width:62%;height:62%;border-radius:50%;background:var(--panel);box-shadow:0 0 0 2px var(--gold),0 3px 8px #0006;overflow:hidden}.council .cf svg{width:100%!important;height:100%!important;display:block}.council .cf0{left:0;bottom:2%;z-index:1}.council .cf2{right:0;bottom:2%;z-index:1}.council .cf1{left:19%;top:0;z-index:2}
.botbf.sm{width:48px;height:48px;flex:none;display:inline-block}.botbf.sm svg{width:100%;height:100%}#pipc .botbf{width:96px;height:96px;flex:none;filter:drop-shadow(0 10px 18px #0007)}#pipc .botbf svg{width:100%;height:100%}#pipc .botbf .council{width:96px;height:96px}
.elotag{display:inline-block;margin-left:6px;padding:1px 8px;border-radius:99px;border:2px solid var(--gold);color:var(--gold);font:800 13px/1.5 var(--mono);white-space:nowrap;vertical-align:middle}.botelo{font:800 30px/1 var(--mono);color:var(--gold)}.botelo small{display:block;font:700 9px var(--mono);letter-spacing:.16em;text-transform:uppercase;opacity:.7;margin-top:2px}.bottag{font:700 11px var(--mono);letter-spacing:.1em;text-transform:uppercase;opacity:.85}
.botst{display:flex;flex-wrap:wrap;gap:4px;justify-content:center}.botst i{font-style:normal;font:700 10px var(--mono);padding:3px 8px;border-radius:99px;background:color-mix(in srgb,var(--gold) 16%,transparent);border:1px solid color-mix(in srgb,var(--gold) 35%,var(--line))}`; document.head.appendChild(s); })();
/* ---------- how The Escaped and Arteta choose a move ----------
   Objective quality comes first. Stockfish lists the best moves with what each one costs in winning chances (percentage
   points, "loss"). Style is a bonus measured in those same points and kept small, so it picks between moves of similar
   quality and can never outweigh a bad one. The one exception is a sacrifice, which is searched two plies deeper and
   accepted only when it is sound (costs little) or speculative (costs more, but leaves a real attack and a playable
   position). Strength is set by three numbers per character, tuned by playing matches (tests/bot_arena.js):
   search depth (sacrifices are always checked deeper), how much chance (noise) decides between close moves, and how often a smaller, human mistake slips in. */
const BRAIN = (() => {
  const P = {
    escaped: { depth: 7, verify: 11, ms: 1000, multi: 8, noise: 1.2, slip: 0.04, slipMax: 13, maxLoss: 8, spec: 12, floor: 30, specPerGame: 3, sound: 11, wild: 13, weigh: 1.1 },
    arteta: { depth: 7, verify: 9, ms: 1000, multi: 8, noise: 0.5, slip: 0, slipMax: 12, maxLoss: 6, spec: 0, floor: 100, specPerGame: 0, sound: 0, wild: 0, weigh: 1.4 },
  };
  /* openings in the character's own taste; followed while the game stays on one of them */
  const BOOK = {
    escaped: {
      w: ["e4 e5 f4 exf4 Nf3 g5 Bc4", "e4 e5 Nf3 Nc6 d4 exd4 Bc4 Nf6 e5 d5", "e4 e5 Nf3 Nc6 Bc4 Bc5 b4 Bxb4 c3 Ba5 d4", "e4 c5 d4 cxd4 c3 dxc3 Nxc3 Nc6 Nf3 d6 Bc4", "e4 e6 d4 d5 Nc3 Nf6 Bg5", "e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6 h4", "e4 d5 exd5 Qxd5 Nc3 Qa5 d4", "e4 d6 d4 Nf6 Nc3 g6 f4"],
      b: ["e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6", "e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 Nf6 Nc3 e5", "e4 c5 Nc3 Nc6 g3 g6", "d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5", "d4 Nf6 c4 c5 d5 b5 cxb5 a6", "d4 Nf6 c4 e6 Nf3 c5 d5 exd5 cxd5 d6", "d4 Nf6 Nf3 g6", "c4 e5 Nc3 Nf6", "Nf3 c5"],
    },
    arteta: {
      w: ["d4 d5 Bf4 Nf6 e3 c5 c3 Nc6 Nd2 e6 Ngf3", "d4 Nf6 Bf4 e6 e3 d5 Nf3 c5 c3", "d4 g6 Bf4 Bg7 e3 d6 Nf3", "e4 e5 Nf3 Nc6 Bc4 Bc5 d3 Nf6 c3 d6 O-O O-O", "e4 e5 Nf3 Nc6 Bb5 a6 Bxc6 dxc6 O-O f6 d4", "e4 e6 d4 d5 exd5 exd5 Bd3", "e4 c6 d4 d5 exd5 cxd5 Bd3 Nc6 c3", "e4 c5 c3 d5 exd5 Qxd5 d4"],
      b: ["e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6", "e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2", "e4 c6 d4 d5 exd5 cxd5", "e4 c6 Nc3 d5 Nf3 Bg4", "d4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O", "d4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4", "d4 d5 Nf3 Nf6 Bf4 e6", "d4 d5 Bf4 Nf6 e3 e6", "c4 e6 Nc3 d5", "Nf3 d5 g3 c6"],
    },
  };
  const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 }, ROOK_FILES = "abcdefgh";
  let engine = null;
  const uciOf = (m) => m.from + m.to + (m.promotion || "");
  const rnd = () => Math.random(), gumbel = () => -Math.log(-Math.log(Math.min(0.999999, Math.max(1e-6, rnd()))));

  function book(id, history) {
    if (!history || history.length > 14) return null;
    const side = history.length % 2 ? "b" : "w", on = BOOK[id][side].map((l) => l.split(" ")).filter((l) => l.length > history.length && history.every((m, k) => l[k] === m));
    return on.length ? on[Math.floor(rnd() * on.length)][history.length] : null;
  }

  /* ---- what a position looks like ---- */
  const squares = (c) => { const out = []; c.board().forEach((row, r) => row.forEach((p, f) => { if (p) out.push({ ...p, f, r: 8 - r, sq: ROOK_FILES[f] + (8 - r) }); })); return out; };
  /* how hard `us` is pressing the other king: how many of our moves land on or next to it (a queen's counts more) */
  function pressure(fen, us) {
    const t = rvTurn(fen, us); if (!t) return 3;   /* we are giving check */
    const c = new Chess(fen), king = botKingSq(c, us === "w" ? "b" : "w"); if (!king) return 0;
    const near = (sq) => Math.max(Math.abs(sq.charCodeAt(0) - king.charCodeAt(0)), Math.abs(+sq[1] - +king[1])) <= 1;
    const who = {}; for (const m of t.moves({ verbose: true })) if (near(m.to)) who[m.from] = m.piece === "q" ? 2 : 1;
    return Object.values(who).reduce((a, b) => a + b, 0);
  }
  /* 0 (snug) to 3 (bare): missing pawns in front of a king, and whether it is still in the middle */
  function exposure(fen, colour) {
    const c = new Chess(fen), P_ = squares(c), k = P_.find((p) => p.type === "k" && p.color === colour); if (!k) return 0;
    const dir = colour === "w" ? 1 : -1; let shield = 0;
    for (let df = -1; df <= 1; df++) if (P_.some((p) => p.type === "p" && p.color === colour && p.f === k.f + df && (p.r - k.r) * dir >= 1 && (p.r - k.r) * dir <= 2)) shield++;
    return Math.max(0, 3 - shield - (k.f === 0 || k.f === 7 ? 1 : 0)) + (k.f >= 3 && k.f <= 4 ? 1 : 0);
  }
  const material = (c, col) => squares(c).reduce((a, p) => a + (p.color === col ? VAL[p.type] : -VAL[p.type]), 0);
  const heavy = (c) => squares(c).reduce((a, p) => a + (p.type === "p" || p.type === "k" ? 0 : VAL[p.type]), 0);
  const openFile = (c, f) => !squares(c).some((p) => p.type === "p" && p.f === f);
  function centre(fen, us) {
    const t = rvTurn(fen, us); if (!t) return 0; const set = new Set(["d4", "e4", "d5", "e5", "c4", "f4", "c5", "f5"]); let n = 0;
    for (const m of t.moves({ verbose: true })) if (set.has(m.to)) n += "de".includes(m.to[0]) && "45".includes(m.to[1]) ? 1 : 0.4;
    return n;
  }
  const mobility = (fen, us) => { const t = rvTurn(fen, us); return t ? t.moves().length : 0; };

  /* ---- style: a small bonus, in winning-chance points ---- */
  function features(fen, m) {
    const us = m.color, them = us === "w" ? "b" : "w", after = new Chess(fen); after.move({ from: m.from, to: m.to, promotion: m.promotion });
    const a = after.fen(), before = new Chess(fen);
    const trade = !!m.captured && VAL[m.captured] <= VAL[m.piece] && after.moves({ verbose: true }).some((r) => r.captured && r.to === m.to);
    return {
      m, after, check: /[+#]/.test(m.san), trade, queenTrade: trade && m.captured === "q",
      press: pressure(a, us) - pressure(fen, us), pressNow: pressure(a, us), bare: exposure(a, them), ownBare: exposure(a, us) - exposure(fen, us),
      storm: m.piece === "p" && !m.captured && (() => { const k = botKingSq(after, them); return !!k && Math.abs(m.to.charCodeAt(0) - k.charCodeAt(0)) <= 1 && (us === "w" ? +m.to[1] >= 4 : +m.to[1] <= 5) && (k[1] === (them === "w" ? "1" : "8") || k[1] === (them === "w" ? "2" : "7")); })(),
      opens: !!m.captured && m.piece === "p" && (() => { const k = botKingSq(after, them); const f = m.from.charCodeAt(0) - 97; return !!k && Math.abs(f - (k.charCodeAt(0) - 97)) <= 1 && openFile(after, f); })(),
      castle: m.flags.includes("k") || m.flags.includes("q"), ply: before.history().length,
      plyNo: (+fen.split(" ")[5] - 1) * 2 + (us === "b" ? 1 : 0), mat: material(before, us), ending: heavy(before) <= 20,
    };
  }
  function styleEscaped(F, x) {
    const m = F.m; let s = 0;
    s += F.check ? 2 : 0;
    s += Math.max(-3, Math.min(6, F.press * 1.6)) + Math.min(2.5, F.pressNow * 0.3) * (F.bare >= 2 ? 1.5 : 1);
    s += (F.storm ? 2.8 : 0) + (F.opens ? 2.8 : 0);
    if (F.trade && !x.winning) s -= F.queenTrade ? 8 : 3;   /* keep the pieces on while there is something to attack with */
    if (m.piece === "n" || m.piece === "b") s += F.plyNo < 20 && (m.from[1] === "1" || m.from[1] === "8") ? 1.5 : 0;
    s += F.castle && F.plyNo < 24 ? 1 : 0;
    return Math.max(-8, Math.min(9, s));
  }
  /* the wall: king safe first, everyone close to home, swap pieces off, then squeeze the ending */
  function styleArteta(F, fen, x) {
    const m = F.m, us = m.color, them = us === "w" ? "b" : "w", a = F.after.fen(), rank = (sq) => (us === "w" ? +sq[1] : 9 - +sq[1]); let s = 0;
    if (F.ending) {   /* now he plays to win it, slowly: trade down when ahead, bring the king in, push what can be pushed */
      if (F.trade) s += F.mat >= 1 ? 3 : 0;
      return s + (m.piece === "k" ? 0.8 : 0) + (m.piece === "p" && F.mat >= 1 ? 0.8 : 0);
    }
    s += F.castle ? 5 : 0;
    s -= Math.max(0, F.ownBare) * 3 + (m.piece === "k" && !F.castle ? 1.5 : 0);
    if (F.trade) s += F.mat <= -2 ? 0.5 : F.queenTrade ? 5 : 2.5;
    s += Math.max(-3, Math.min(3, (pressure(fen, them) - pressure(a, them)) * 1.2));   /* take their attackers away */
    if (m.piece !== "k" && !F.castle) s -= Math.max(0, rank(m.to) - 4) * 1.4 + (F.storm ? 3 : 0);   /* stay on our side */
    if (!m.captured && m.piece !== "p" && rank(m.to) < rank(m.from)) s += 0.8;   /* regroup */
    if (F.plyNo < 20) s += ((m.piece === "n" || m.piece === "b") && rank(m.from) === 1 && rank(m.to) <= 3 ? 2.5 : 0) - (m.piece === "q" && !m.captured ? 2 : 0) + (m.piece === "p" && "cde".includes(m.to[0]) && rank(m.to) <= 4 ? 1 : 0);
    s -= F.check && !m.captured ? 0.8 : 0;
    return Math.max(-7, Math.min(7, s));
  }

  /* ---- sacrifices ---- */
  const isOffer = (fen, F) => { const off = TALK.offered(fen, F.after.fen(), F.m); return off && (VAL[F.m.captured] || 0) < VAL[off.piece] ? off : null; };
  /* "sound", "speculative" or null (no justification): x = {loss, win after, mate} from the deeper search */
  function judgeSac(p, F, off, x, used, behind) {
    if (x.mate != null && x.mate > 0) return "sound";
    if (x.loss <= 3.5) return "sound";
    const attack = F.check || F.press >= 2 || (F.pressNow >= 3 && F.bare >= 1) || F.opens;
    if (p.spec && x.loss <= p.spec && x.win >= p.floor && attack && used < p.specPerGame && behind > -3 && (off.piece !== "q" || x.loss <= 5)) return "speculative";
    return null;
  }

  async function move(id, fen, history, past) {
    const p = P[id], c = new Chess(fen), legal = c.moves({ verbose: true }); if (!legal.length) return null;
    const out = (m, why) => ({ from: m.from, to: m.to, promotion: m.promotion, why });
    if (legal.length === 1) return out(legal[0], "forced");
    const b = book(id, history); if (b) { const m = legal.find((l) => l.san === b); if (m) return out(m, "book"); }
    engine = engine || mkSf();
    const lines = await engine.analyse(fen, { skill: 20, depth: p.depth, ms: p.ms, multipv: Math.min(p.multi, legal.length) });
    if (!lines.length) return null;
    const val = (l) => ({ win: winOf(l), mate: l.mate });
    const best = Math.max(...lines.map(winOf));
    const byUci = new Map(legal.map((m) => [uciOf(m), m]));
    let cands = lines.map((l) => ({ m: byUci.get(l.pv[0]), ...val(l), loss: best - winOf(l) })).filter((x) => x.m);
    const mating = cands.filter((x) => x.mate != null && x.mate > 0).sort((a, b2) => a.mate - b2.mate)[0];
    if (mating) return out(mating.m, "mate");
    const safe = cands.filter((x) => !(x.mate != null && x.mate < 0)); if (safe.length) cands = safe;

    /* a piece left for nothing is taken, whatever the style would rather do */
    const free = cands.filter((x) => { if (VAL[x.m.captured] < 3 || !x.m.captured || x.loss > 4) return false; const t = new Chess(fen); t.move({ from: x.m.from, to: x.m.to, promotion: x.m.promotion }); return !t.moves({ verbose: true }).some((r) => r.captured && r.to === x.m.to); }).sort((a, b2) => VAL[b2.m.captured] - VAL[a.m.captured] || a.loss - b2.loss)[0];
    if (free) return out(free.m, "free");

    /* every offer of material, including ones the first search did not list, looked at more deeply */
    const offers = [];
    for (const m of legal) {
      if (!m.captured && m.piece === "k") continue;
      const F = features(fen, m), off = isOffer(fen, F); if (off) offers.push({ m, F, off, heat: (F.check ? 3 : 0) + Math.max(0, F.press) + (F.opens ? 2 : 0) + (m.captured ? 1 : 0) });
    }
    let sacs = [];
    if (offers.length) {
      const pick = offers.sort((a, b2) => b2.heat - a.heat).slice(0, id === "escaped" ? 7 : 4);
      const deep = await engine.analyse(fen, { skill: 20, depth: p.verify, ms: p.ms, multipv: pick.length, moves: pick.map((x) => uciOf(x.m)) }).catch(() => []);
      const behind = material(c, c.turn()), used = past ? past.spec : 0;
      for (const l of deep) {
        const o = pick.find((x) => uciOf(x.m) === l.pv[0]); if (!o) continue;
        const x = { m: o.m, ...val(l), loss: Math.max(0, best - winOf(l)), F: o.F };
        x.kind = judgeSac(p, o.F, o.off, x, used, behind); sacs.push(x);
      }
    }
    const offered = new Set(offers.map((o) => uciOf(o.m)));
    /* an offer with no justification is only ever played if it is simply the best move on the board */
    cands = cands.filter((x) => !offered.has(uciOf(x.m)) || x.loss <= 1.5);
    const winning = best >= 75, limit = best >= 90 || best <= 10 ? 3 : p.maxLoss;
    cands = cands.filter((x) => x.loss <= p.slipMax);
    for (const s of sacs) if (s.kind) { cands = cands.filter((x) => uciOf(x.m) !== uciOf(s.m)); cands.push(s); }
    if (!cands.length) cands = [{ m: byUci.get(lines[0].pv[0]) || legal[0], loss: 0, win: best }];

    /* a human slip: now and then a lesser move, never when one move is clearly the point of the position, never one that
       just leaves something hanging */
    const sorted = [...cands].sort((a, b2) => a.loss - b2.loss), gap = sorted[1] ? sorted[1].loss - sorted[0].loss : 99;
    const slip = rnd() < p.slip && gap < 14 && best > 8 && best < 92;
    const seen = new Set(past ? past.fens : []);
    const scored = cands.map((x) => {
      const F = x.F || features(fen, x.m), sacBonus = x.kind === "sound" ? p.sound : x.kind === "speculative" ? p.wild : 0;
      let s = (id === "escaped" ? styleEscaped(F, { winning }) : styleArteta(F, fen, { winning })) + sacBonus;
      if (best >= 60 && seen.has(F.after.fen().split(" ").slice(0, 4).join(" "))) s = Math.min(s, 0) - 20;   /* do not repeat a good position away */
      if (F.after.in_stalemate() && best > 40) s -= 100;
      const allowed = x.kind ? p.spec : slip ? p.slipMax : limit;
      const q = slip && x.loss >= 5 ? 6 : 0;
      return { x, ok: x.loss <= allowed, score: -x.loss * (slip ? 0.15 : 1) + s * p.weigh * (winning && id === "escaped" ? 0.5 : 1) + q + gumbel() * p.noise };
    }).filter((y) => y.ok).sort((a, b2) => b2.score - a.score);
    const chosen = scored.length ? scored[0].x : sorted[0];
    return out(chosen.m, chosen.kind || (slip && chosen.loss >= 5 ? "slip" : "move"));
  }

  return { P, BOOK, move, book, pressure, exposure, features, judgeSac };
})();

/* these two choose their moves above; the other characters keep their own rules */
{
  const _botMove = botMove;
  botMove = async function (level, fen, history) {
    const B = botOf(level); if (!BRAIN.P[B.id]) return _botMove(level, fen, history);
    /* what happened before in this game: the positions reached (not to repeat one by accident) and speculative sacrifices made */
    const mem = botMove.mem && botMove.mem.st === st && fen.split(" ")[5] >= botMove.mem.no ? botMove.mem : (botMove.mem = { st, fens: [], spec: 0, no: 1 });
    mem.no = +fen.split(" ")[5]; mem.fens.push(fen.split(" ").slice(0, 4).join(" "));
    const r = await BRAIN.move(B.id, fen, history, mem);
    if (r && r.why === "speculative") mem.spec++;
    if (r) { const c = new Chess(fen); if (c.move({ from: r.from, to: r.to, promotion: r.promotion || "q" })) mem.fens.push(c.fen().split(" ").slice(0, 4).join(" ")); }
    return r;
  };
}
/* ---------- the end of a game against a character: resign, then a short summary before the full review ----------
   The card counts your best moments with a quick Stockfish pass (depth 12). The full Game review searches deeper, so its
   numbers can differ; the card says so. */
const ENDC = (() => {
  const KINDS = [["brilliant", "Brilliant", "!!"], ["great", "Great", "!"], ["best", "Best", "★"], ["excellent", "Excellent", "✓"], ["good", "Good", "✓"], ["inaccuracy", "Inaccuracy", "?!"], ["mistake", "Mistake", "?"], ["blunder", "Blunder", "??"]];
  let engine = null;
  const cache = new Map();
  const look = (fen) => {
    if (!cache.has(fen)) { engine = engine || mkSf(); cache.set(fen, engine.analyse(fen, { depth: 12, ms: 500, multipv: 2 })); }
    return cache.get(fen);
  };
  /* grade your own moves; me = "w" or "b" */
  async function grade(startFen, H, me, alive) {
    const c = new Chess(); c.load(startFen); const n = {}; KINDS.forEach(([k]) => { n[k] = 0; }); let moves = 0;
    for (const x of H) {
      const before = c.fen(), m = c.move({ from: x.from, to: x.to, promotion: x.promotion }); if (!m) break;
      if (m.color !== me) continue; if (!alive()) return null;
      const a = await look(before); if (!a.length) continue; moves++;
      const win = winOf(a[0]), second = a[1] ? winOf(a[1]) : win, uci = m.from + m.to + (m.promotion || "");
      let after; if (c.game_over()) after = c.in_checkmate() ? 100 : 50; else { const b = await look(c.fen()); after = b.length ? 100 - winOf(b[0]) : win; }
      const best = a[0].pv[0] === uci, loss = best ? 0 : Math.max(0, win - after), off = TALK.offered(before, c.fen(), m);
      const k = off && (VAL_(m.captured) < VAL_(off.piece)) && (loss <= 2 ? after >= 45 : loss <= 10 && after >= 55) && win < 95 ? "brilliant"
        : best && win - second >= 25 && !m.captured ? "great" : best ? "best" : loss < 2 ? "excellent" : loss < 5 ? "good" : loss < 10 ? "inaccuracy" : loss < 20 ? "mistake" : "blunder";
      n[k]++;
    }
    return { n, moves };
  }
  const VAL_ = (p) => ({ p: 1, n: 3, b: 3, r: 5, q: 9 })[p] || 0;
  /* the three tiles shown: your finest first, and if the game went badly, the worst thing in it */
  function tiles(n) {
    const good = KINDS.slice(0, 5).filter(([k]) => n[k]), bad = KINDS.slice(5).reverse().filter(([k]) => n[k]);
    const pick = [...good.slice(0, bad.length ? 2 : 3), ...bad.slice(0, 1)];
    return (pick.length ? pick : KINDS.slice(2, 5)).slice(0, 3).map(([k, name, mark]) => `<div class="ectile ${k}"><b><i>${mark}</i>${n[k]}</b><small>${name}</small></div>`).join("");
  }
  function card(o) {
    if (st.hideEnd) return "";
    const head = o.won ? "You won!" : o.lost ? "You lost" : "A draw", why = o.why.charAt(0).toUpperCase() + o.why.slice(1), H = live.c.history();
    const coach = endCoach(o.won ? "win" : o.lost ? "loss" : "draw");
    const stats = st.stats ? (st.stats.moves ? tiles(st.stats.n) : "") : H.length ? `<p class="ecwait">Checking your moves…</p>` : "";
    return `<div class="endov ecwrap ${o.won ? "win" : o.lost ? "loss" : "draw"}"><div class="eccard" role="dialog" aria-label="Game over">
      <button type="button" class="ecx" data-ecx aria-label="Close and look at the board">×</button>
      <h3>${o.won ? ic("trophy") : ""}${head}</h3><p class="ecwhy">${esc(why)}</p>${coach || ""}
      <div class="ectiles">${stats}</div>${st.stats && st.stats.moves ? `<p class="ecnote">A quick look at your ${st.stats.moves} moves. The review checks deeper.</p>` : ""}
      ${H.length ? `<button class="btn ecreview" id="aiReview" type="button">★ Game review</button>` : ""}
      <div class="ecrow"><button class="btn ghost" id="aiNew" type="button">New game</button><button class="btn ghost" id="aiAgain" type="button">Rematch</button></div></div></div>`;
  }
  /* what sits under the board */
  function controls() {
    if (!st.over) { const armed = st.resignArm && performance.now() - st.resignArm < 4000; return `<button class="btn ghost ${armed ? "armed" : ""}" data-resign type="button" ${live.c.history().length ? "" : "disabled"}>${ic("flag")}${armed ? "Tap again to resign" : "Resign"}</button>`; }
    return st.hideEnd ? `<button class="btn" id="aiReview" type="button">Game review</button><button class="btn ghost" id="aiAgain" type="button">Rematch</button>` : "";
  }
  function start() {
    if (st.grading || !st.over || !live.c.history().length) return; st.grading = true;
    const me = st, L = live, fen = L.c.header().FEN || new Chess().fen();
    grade(fen, L.c.history({ verbose: true }), L.color, () => st === me && live === L).then((r) => { if (r && st === me && live === L) { me.stats = r; aiPaint(); } }).catch(() => { if (st === me && live === L) { me.stats = { n: {}, moves: 0 }; aiPaint(); } });
  }
  function resign() {
    if (!st || st.game !== "ai" || st.over || !live) return;
    const rec = store.get("ai_rec", { w: 0, d: 0, l: 0 }); rec.l++; store.set("ai_rec", rec);
    st.over = { won: false, lost: true, why: "by resignation" }; st.think = false; live.lock = true; live.sel = null; live.targets = []; live.caps = []; document.getElementById("promo")?.remove(); clearInterval(st.timer);
    try { Snd.end(false); } catch (e) { /* quiet */ } aiPaint();
  }
  document.addEventListener("click", (e) => {
    const q = (s) => e.target.closest && e.target.closest(s);
    if (q("[data-resign]")) { if (st.resignArm && performance.now() - st.resignArm < 4000) return resign(); st.resignArm = performance.now(); const me = st; aiPaint(); setTimeout(() => { if (st === me && !st.over && st.game === "ai") aiPaint(); }, 4100); return; }
    if (q("[data-ecx]")) { st.hideEnd = true; aiPaint(); }
  });
  const s = document.createElement("style"); s.textContent = `
.endov.ecwrap{justify-content:flex-start;padding:8px;gap:0;overflow-y:auto;background:rgba(8,12,10,.55)}
.eccard{position:relative;margin:auto;width:min(100%,360px);display:flex;flex-direction:column;gap:8px;padding:14px;border-radius:14px;background:#26251f;color:#fff;box-shadow:0 22px 60px -18px #000;text-align:center}
.eccard h3{display:flex;align-items:center;justify-content:center;gap:8px;margin:0;font:800 26px/1.1 Fraunces,serif;color:#fff}.eccard h3 .ic{color:var(--gold);width:26px;height:26px}
.eccard .ecwhy{margin:0;color:#c8c6bd;font-weight:700;font-size:13px}.eccard .endcoach{margin:0;display:flex;align-items:center;gap:8px;text-align:left;background:none;padding:0}.eccard .endcoach>span:last-child{flex:1;min-width:0;background:#fff;color:#1d1c18;border-radius:12px;padding:8px 10px;font-size:13px;line-height:1.35}.eccard .endcoach>span:last-child b{display:block;font-size:10px;letter-spacing:.08em;text-transform:uppercase;color:#6b665a}
.ecx{position:absolute;top:6px;right:8px;border:0;background:none;color:#c8c6bd;font:700 24px/1 inherit;cursor:pointer;padding:4px 6px}
.ectiles{display:flex;gap:8px;justify-content:center;min-height:52px;align-items:stretch}.ectile{flex:1;min-width:0;border-radius:10px;background:#34332c;padding:7px 4px}.ectile b{display:flex;gap:5px;align-items:center;justify-content:center;font-size:17px}.ectile i{font:800 10px/17px Inter,sans-serif;font-style:normal;width:17px;height:17px;border-radius:50%;background:currentColor}.ectile i{color:#fff;background:var(--k)}.ectile small{display:block;font-weight:700;font-size:12px;color:var(--k)}
.ectile.brilliant{--k:#1baca6}.ectile.great{--k:#5c8bb0}.ectile.best{--k:#81b64c}.ectile.excellent{--k:#96bc4b}.ectile.good{--k:#97af8b}.ectile.inaccuracy{--k:#f0c15c}.ectile.mistake{--k:#e6912c}.ectile.blunder{--k:#e0453f}
.ecwait,.ecnote{margin:0;color:#a9a69c;font-size:12px;align-self:center}
.eccard .ecreview{width:100%;justify-content:center;background:#81b64c!important;color:#fff!important;font-size:18px;padding:12px;border:0;box-shadow:0 4px 0 #5d8537}.ecrow{display:flex;gap:8px}.ecrow .btn{flex:1;justify-content:center}
[data-resign]{display:inline-flex;align-items:center;gap:6px}[data-resign].armed{border-color:var(--bad);color:var(--bad)}[data-resign]:disabled{opacity:.45;cursor:default}
@media (max-width:520px){.eccard{padding:10px;gap:6px}.eccard h3{font-size:20px}.eccard .botbf.sm{width:36px;height:36px}.eccard .endcoach>span:last-child{font-size:12px;padding:6px 8px}.eccard .ecreview{font-size:15px;padding:9px}.ectiles{min-height:44px}.ecnote{display:none}.eccard .endcoach{display:none}}`; document.head.appendChild(s);
  return { card, controls, start, resign, grade, tiles };
})();
/* ---------- what the characters notice during a game ----------
   After every half-move the position is checked twice: by the rules (captures, checks, castling, offers of material, odd
   moves) and by a small Stockfish of its own (who is better, and how much the last move cost). The most interesting thing
   found becomes one line. Event names are the kinds in src/bot_lines.json; "i" is the character, "u" is you. */
const TALK = (() => {
  let sf = null;
  const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  /* priority: 4 always speaks, 3 big, 2 ordinary, 1 filler. gap = fewest half-moves since the last line. */
  const GAP = { 4: 1, 3: 2, 2: 3, 1: 6 };
  const PRI = {
    u_sac_good: 4, u_sac_dubious: 4, u_sac_blunder: 4, my_sac: 4, my_sac_taken: 4, my_sac_declined: 3, u_sac_taken: 3,
    comeback: 4, collapse: 4, lost_queen: 4, took_queen: 4, u_brilliant: 4, u_blunder: 4, my_blunder: 4, promo_u: 4, promo_me: 4,
    trait: 3, check: 3, give_check: 2, escape: 2, ouch: 2, take: 2, trade: 2, castle_u: 2, u_aggressive: 2, u_passive: 2, u_weird: 3,
    ahead: 3, behind: 3, defend: 3, tense: 2, endgame: 3, mid: 2, open: 2, story: 1, taunt: 1,
  };
  const MAX_LINES = 34;

  /* what the side that just moved is offering: the biggest capture now open to the other side that nets them two or more points
     and was not already there before the move */
  function offered(before, after, mv) {
    const them = mv.color === "w" ? "b" : "w", took = VAL[mv.captured] || 0;
    const nets = (c) => {
      const out = {};
      for (const m of c.moves({ verbose: true })) {
        if (!m.captured || VAL[m.captured] < 3) continue;
        c.move(m); let back = 0;
        for (const r of c.moves({ verbose: true })) if (r.captured && r.to === m.to) back = Math.max(back, VAL[r.captured]);
        c.undo();
        const net = VAL[m.captured] - back;
        if (net >= 2 && (!out[m.to] || net > out[m.to].net)) out[m.to] = { sq: m.to, piece: m.captured, net };
      }
      return out;
    };
    const turned = rvTurn(before, them), old = turned ? nets(turned) : {};
    const fresh = Object.values(nets(new Chess(after))).filter((x) => (x.sq === mv.to || !old[x.sq]) && x.net - took >= 2);
    return fresh.sort((a, b) => b.net - a.net)[0] || null;
  }

  /* everything that can be seen from the rules alone. H = verbose history, f = the positions before and after the last move */
  function facts(H, fens, myColor) {
    const n = H.length, m = H[n - 1], before = fens[n - 1], after = fens[n], mine = m.color === myColor;   /* mine = the character's move */
    const c = new Chess(after), prev = H[n - 2], wasCheck = prev ? /[+#]/.test(prev.san) : false;
    let heavy = 0, queens = 0;
    c.board().forEach((r) => r.forEach((p) => { if (p && "nbrq".includes(p.type)) heavy += VAL[p.type]; if (p && p.type === "q") queens++; }));
    const rank = (sq) => +sq[1], fwd = m.color === "w" ? 1 : -1, home = m.color === "w" ? 1 : 8;
    const king = botKingSq(c, m.color === "w" ? "b" : "w");
    const near = king ? Math.max(Math.abs(m.to.charCodeAt(0) - king.charCodeAt(0)), Math.abs(rank(m.to) - rank(king))) : 8;
    const castle = m.flags.includes("k") || m.flags.includes("q");
    const recapture = !!(m.captured && prev && prev.captured && prev.to === m.to);
    const off = offered(before, after, m);
    const shuffle = !!(H[n - 3] && H[n - 3].from === m.to && H[n - 3].to === m.from && !m.captured);
    const retreat = !m.captured && m.piece !== "p" && m.piece !== "k" && rank(m.to) === home && rank(m.from) !== home;
    const weird = n <= 16 && ((m.piece === "q" && n <= 8 && !m.captured) || (m.piece === "k" && !castle && !wasCheck && !m.captured) || (m.piece === "p" && n <= 10 && /^[ah]/.test(m.to) && !m.captured) || (m.piece === "n" && /^[ah]/.test(m.to) && !m.captured));
    const aggressive = n >= 10 && !m.captured && near <= 2 && (rank(m.to) - rank(m.from)) * fwd > 0 && m.piece !== "k" && heavy > 20;
    return { n, m, mine, off, heavy, endgame: heavy <= 20, opening: n <= 12, recapture, wasCheck, castle, shuffle, retreat, weird, aggressive, check: /\+/.test(m.san), mate: /#/.test(m.san), queensGone: queens === 0 };
  }

  /* the events this half-move raised, most interesting first. ev = {after, loss, onlyBest} from the character's side, or null.
     S = what has already been said or is pending (kept between calls). */
  function events(F, ev, S, id) {
    const out = [], add = (k) => out.push(k), m = F.m, mine = F.mine, pending = S.pending;
    S.pending = null;
    const loss = ev ? ev.loss : null, me = ev ? ev.after : null;   /* me = the character's winning chances now, 0..100 */
    /* an offer made last move: was it taken or left? */
    if (pending && pending.n === F.n - 1) {
      const took = !!m.captured && m.to === pending.sq;
      if (pending.mine && !mine) add(took ? "my_sac_taken" : "my_sac_declined");
      else if (!pending.mine && mine && took) add("u_sac_taken");
    }
    /* a new offer */
    if (F.off && !F.mate && !F.recapture) {
      const uMe = me == null ? null : 100 - me;   /* your winning chances */
      if (!mine) {
        if (loss != null && loss >= 15) add("u_sac_blunder");
        else if (loss != null && loss >= 5) add("u_sac_dubious");
        else if (loss != null && uMe >= 40) add("u_sac_good");
        else add("u_sac_dubious");
      } else if (loss == null || loss < 20) add("my_sac");
      else add("my_blunder");
      S.pending = { n: F.n, sq: F.off.sq, mine };
    }
    if (m.promotion) add(mine ? "promo_me" : "promo_u");
    if (m.captured === "q" && !F.recapture) add(mine ? "took_queen" : "lost_queen");
    if (ev && !F.off && !F.mate) {
      if (loss >= 20) add(mine ? "my_blunder" : "u_blunder");
      else if (!mine && ev.onlyBest && !F.recapture && !F.wasCheck) add("u_brilliant");
    }
    if (ev) {
      /* the story of the game */
      if (me >= 75) S.wasUp = F.n; if (me <= 25) S.wasDown = F.n;
      if (S.wasDown != null && me >= 55) { add("comeback"); S.wasDown = null; }
      else if (S.wasUp != null && me <= 45) { add("collapse"); S.wasUp = null; }
      else if (me >= 80 && !S.said.ahead) add("ahead");
      else if (me <= 22 && !S.said.behind) add("behind");
      if (mine && me <= 35 && ev.onlyBest) add("defend");
      S.level = me > 38 && me < 62 ? S.level + 1 : 0;
      if (F.n >= 30 && S.level >= 8 && !S.said.tense) add("tense");
    }
    if (F.check) add(mine ? "give_check" : "check");
    else if (mine && F.wasCheck) add("escape");
    if (m.captured && m.captured !== "q") {
      if (F.recapture && m.captured !== "p") add("trade");
      else if (!F.recapture && m.captured !== "p") add(mine ? "take" : "ouch");
    }
    /* the thing each one is known for */
    if (mine && ((id === "berserker" && F.check) || (id === "trader" && m.captured && m.captured !== "p" && F.n > 8) || (id === "arteta" && F.n >= 8 && !m.captured && !F.check && F.quietChance) || (id === "bea" && m.piece === "b" && /^(b2|g2|b7|g7)$/.test(m.to)))) add("trait");
    if (!mine && F.castle) add("castle_u");
    if (!mine && F.weird) add("u_weird");
    if (!mine && F.aggressive) add("u_aggressive");
    if (!mine && (F.shuffle || F.retreat) && F.n > 10) add("u_passive");
    if (F.endgame && !S.said.endgame) add("endgame");
    else if (F.n >= 18 && F.n <= 30 && !F.endgame && !S.said.mid) add("mid");
    if (F.opening && F.n >= 3 && !S.custom && (S.said.open || 0) < 2) add("open");
    if (F.n >= 8) add(S.chat % 2 ? "story" : "taunt");
    return out.sort((a, b) => PRI[b] - PRI[a]);
  }

  const fresh = (custom) => ({ said: {}, pending: null, wasUp: null, wasDown: null, level: 0, chat: 0, lines: 0, last: -9, custom, seen: 0, evals: [] });

  /* Stockfish's view of one position, as the character's winning chances */
  async function look(fen, myColor) {
    const c = new Chess(fen);
    if (c.game_over()) return null;
    sf = sf || mkSf();
    const lines = await sf.analyse(fen, { skill: 20, depth: 12, ms: 350, multipv: 2 });
    if (!lines.length) return null;
    const turn = c.turn(), mineOf = (l) => { const w = lineW(l, turn).w; return myColor === "w" ? w : 100 - w; };
    const best = mineOf(lines[0]), second = lines[1] ? mineOf(lines[1]) : best;
    return { me: best, best: lines[0].pv[0], gap: Math.abs(best - second), turn };
  }

  /* what the last move cost the side that played it, and whether it was the only good one */
  function judge(prev, now, m, myColor, mine) {
    if (!now) return null;
    if (!prev) return { after: now.me, loss: 0, onlyBest: false };
    const mover = (x) => (mine ? x : 100 - x), loss = Math.max(0, mover(prev.me) - mover(now.me));
    const uci = m.from + m.to + (m.promotion || "");
    return { after: now.me, loss, onlyBest: prev.best === uci && prev.gap >= 28 && loss <= 3 };
  }

  /* Arteta's squad: who each of his pieces is, by the square it started on (file a to h) */
  const SQUAD = { back: ["Gabriel", "Eze", "Odegaard", "Bruno", "Raya", "Rice", "Saka", "Saliba"], pawns: ["Calafiori", "Lewis-Skelly", "Zubimendi", "Merino", "Gyokeres", "Havertz", "Timber", "White"] };
  /* follow every piece through the moves; returns for each half-move {mover, taken} = player names (or null when it was not one of his) */
  function squad(H, colour) {
    const at = {}, rank = colour === "w" ? ["1", "2"] : ["8", "7"];
    "abcdefgh".split("").forEach((f, i) => { at[f + rank[0]] = SQUAD.back[i]; at[f + rank[1]] = SQUAD.pawns[i]; });
    return H.map((m) => {
      const his = m.color === colour, gone = m.flags.includes("e") ? m.to[0] + m.from[1] : m.to;
      let taken = null, mover = null;
      if (his) {
        mover = at[m.from] || null; delete at[m.from]; if (mover) at[m.to] = mover;
        if (m.flags.includes("k") || m.flags.includes("q")) { const r = m.from[1], a = (m.flags.includes("k") ? "h" : "a") + r, b = (m.flags.includes("k") ? "f" : "d") + r; if (at[a]) { at[b] = at[a]; delete at[a]; } }
      } else if (m.captured) { taken = at[gone] || null; delete at[gone]; }
      return { mover, taken };
    });
  }

  /* which of his player lines fits this event, if any */
  function playerKind(ev, H, colour) {
    const who = squad(H, colour), n = H.length - 1, m = H[n], w = who[n];
    if (ev === "check") return "check:Raya";
    if ((ev === "ouch" || ev === "lost_queen" || ev === "my_sac_taken") && w.taken) return "lost:" + w.taken;
    if ((ev === "take" || ev === "trade" || ev === "took_queen") && m.color === colour && w.mover) return "take:" + w.mover;
    if ((ev === "story" || ev === "taunt" || ev === "trait") && Math.random() < 0.5) {
      const last = m.color === colour ? w.mover : who[n - 1] && who[n - 1].mover;
      return last ? "move:" + last : null;
    }
    return null;
  }

  return { PRI, GAP, MAX_LINES, offered, facts, events, fresh, look, judge, squad, playerKind };
})();

/* which kinds can stand in when a character has no line of its own for an event */
const TALK_ALSO = { give_check: ["trait"], take: ["taunt"], u_sac_taken: ["take"], took_queen: ["take"], lost_queen: ["ouch"], my_sac: ["trait"] };

/* the next line of a kind, never repeating until the whole pool has been heard, across games too */
function botFresh(botId, kind, pool) {
  const key = (x) => (Array.isArray(x) ? x[1] : x), K = "bk_said_" + botId;
  let all; try { all = JSON.parse(localStorage.getItem(K)) || {}; } catch (e) { all = {}; }
  let used = (all[kind] || []).filter((t) => pool.some((x) => key(x) === t));
  let left = pool.filter((x) => !used.includes(key(x)));
  if (!left.length) { const lastSaid = used[used.length - 1]; used = []; left = pool.filter((x) => key(x) !== lastSaid); if (!left.length) left = pool; }
  const pick = left[Math.floor(Math.random() * left.length)];
  used.push(key(pick)); all[kind] = used;
  try { localStorage.setItem(K, JSON.stringify(all)); } catch (e) { /* rotation just resets next visit */ }
  return pick;
}

function botWatch() {
  if (!st || st.game !== "ai" || !live || st.over) return;
  const H = live.c.history({ verbose: true }), n = H.length;
  const T = st.talk = st.talk || TALK.fresh(false);
  if (T.seen === n) return;
  T.seen = n;
  if (!n) return;
  const B = botOf(st.level), L = BOT_LINES[B.id]; if (!L) return;
  /* rebuild the positions from the game itself, so a game started from a position works too */
  const walk = new Chess(); walk.load(live.c.header().FEN || new Chess().fen());
  T.custom = !!live.c.header().FEN;
  const fens = [walk.fen()]; H.forEach((x) => { walk.move({ from: x.from, to: x.to, promotion: x.promotion }); fens.push(walk.fen()); });
  const me = st, myColor = live.color === "w" ? "b" : "w";
  const F = TALK.facts(H, fens, myColor);
  const pre = new Chess(fens[n - 1]); F.quietChance = pre.moves({ verbose: true }).some((z) => z.captured && BV[z.captured] >= 3);
  const evalOf = (k) => (T.evals[k] = T.evals[k] || TALK.look(fens[k], myColor).catch(() => null));
  const both = Promise.all([evalOf(n - 1), evalOf(n)]);
  const slow = new Promise((res) => setTimeout(() => res([null, null]), 3000));
  T.chain = (T.chain || Promise.resolve()).then(() => Promise.race([both, slow])).then(([a, b]) => {
    if (st !== me || me.over || !live || live.c.history().length - n > 2) return;
    const ev = TALK.judge(a, b, F.m, myColor, F.mine);
    const list = TALK.events(F, ev, T, B.id);
    if (T.lines >= TALK.MAX_LINES) return;
    for (const ev1 of list) {
      const pri = TALK.PRI[ev1], kind = [ev1, ...(TALK_ALSO[ev1] || [])].find((k) => L[k] && L[k].length);
      if (!kind || n - T.last < TALK.GAP[pri]) continue;
      if (performance.now() < (st.talkUntil || 0) && pri <= (st.talkPri || 0)) return;   /* do not talk over a line that matters as much */
      if (ev1 === "story" || ev1 === "taunt") { if (Math.random() < 0.45) return; T.chat++; }
      T.said[ev1] = (T.said[ev1] || 0) + 1; T.lines++; T.last = n; st.talkPri = pri;
      const named = B.id === "arteta" && !T.custom ? TALK.playerKind(ev1, H, myColor) : null;   /* from a set position nobody knows who is who */
      botSay(named && L[named] ? named : kind);
      return;
    }
  }).catch(() => { /* talk never breaks a game */ });
}
/* ---------- Settings and your profile, as in football and basketball: a gear and a face in the top bar ----------
   Every choice is a row of cards to swipe or tap. The profile shows only what chess really keeps: your nickname and account,
   your best score in each game, your record against the characters and your daily streak. */
const CS = {
  get: (k, d) => { try { return localStorage.getItem("bkc_" + k) || d; } catch (e) { return d; } },
  set: (k, v) => { try { localStorage.setItem("bkc_" + k, v); } catch (e) { /* blocked */ } },
  apply() {
    const d = document.documentElement;
    if (CS.get("contrast", "0") === "1") d.setAttribute("data-contrast", "high"); else d.removeAttribute("data-contrast");
    if (CS.get("motion", "") === "reduced") d.setAttribute("data-motion", "reduced"); else d.removeAttribute("data-motion");
    d.style.setProperty("--zoom", { s: 0.92, m: 1, l: 1.1, xl: 1.2 }[CS.get("text", "m")] || 1);
  },
};
CS.apply();
const uxRow = (id, cards) => `<div class="uxrow" data-uxrow="${id}"><button type="button" class="uxarrow" data-uxgo="-1" aria-label="Previous">‹</button><div class="uxtrack">${cards.join("")}</div><button type="button" class="uxarrow" data-uxgo="1" aria-label="Next">›</button></div>`;
const uxCard = (key, val, on, body) => `<div class="uxcard ${on ? "on" : ""}" role="button" tabindex="0" aria-pressed="${on}" data-ux="${key}|${val}">${body}</div>`;
const uxChips = (key, items, cur) => `<div class="chips">${items.map(([v, n]) => `<button type="button" class="chip ${cur === v ? "on" : ""}" aria-pressed="${cur === v}" data-ux="${key}|${v}">${n}</button>`).join("")}</div>`;
function uxPage(kind) { clearInterval(st.timer); live = null; rvStop(); st = { game: kind }; fresh(); window.scrollTo(0, 0); }

function settingsPage() {
  uxPage("settings");
  const look = lookNow(), coach = coachId(), text = CS.get("text", "m"), mode = CS.get("coach_hide", "0") === "1" ? "off" : PIPV.on ? "on" : "quiet";
  const lookArt = { auto: ["#0a0f1f", "#fffdf8", "#e8c35a"], cyber: ["#0a0f1f", "#3ef2ff", "#141b33"], classic: ["#0e1411", "#e8c35a", "#16201b"], light: ["#f2efe7", "#9a6200", "#fffdf8"] };
  const lookNote = { auto: "Switches with your device", cyber: "Neon glow on a dark board", classic: "Gold and deep green", light: "Warm paper and ink" };
  const looks = LOOKS.map(([k, n]) => uxCard("look", k, look === k, `<span class="uxlook" style="--a:${lookArt[k][0]};--b:${lookArt[k][1]};--c:${lookArt[k][2]}"><i></i><i></i><i></i></span><b>${n}</b><small>${lookNote[k]}</small>`));
  const coaches = Object.entries(COACHES).map(([k, c]) => uxCard("coach", k, coach === k, `<span class="uxface">${oppFace(k, "happy")}</span><b>${esc(c.name)}</b><small>${esc(c.blurb)}</small><button type="button" class="btn ghost uxhear" data-uxhear="${k}">▶ Hear</button>`));
  const texts = [["s", "Small", 13], ["m", "Normal", 16], ["l", "Large", 19], ["xl", "Extra large", 23]].map(([k, n, px]) => uxCard("text", k, text === k, `<span class="uxtext" style="font-size:${px}px">Mate in two?</span><b>${n}</b>`));
  const slider = (id, l, v) => `<label class="uxslide">${l}<input type="range" id="${id}" min="0" max="100" value="${Math.round(v * 100)}"><span id="${id}V">${Math.round(v * 100)}%</span></label>`;
  $("#app").innerHTML = `<div class="crumbs"><button class="btn ghost" data-go="home">← Menu</button></div><div class="card uxpage"><h2>${ic("bolt")}Settings</h2>
    <h3>Your look</h3>${uxRow("look", looks)}
    <h3>Your coach</h3><p class="fine">They sit in the corner, narrate and review your games. In a game against a character they step away.</p>${uxRow("coach", coaches)}<p class="fine">Coach</p>${uxChips("mode", [["on", "Talks"], ["quiet", "Bubbles only"], ["off", "Hidden"]], mode)}
    <h3>Text size</h3>${uxRow("text", texts)}
    <h3>Display</h3><div class="chips"><button type="button" class="chip ${CS.get("contrast", "0") === "1" ? "on" : ""}" data-ux="contrast|flip" aria-pressed="${CS.get("contrast", "0") === "1"}">High contrast</button><button type="button" class="chip ${CS.get("motion", "") === "reduced" ? "on" : ""}" data-ux="motion|flip" aria-pressed="${CS.get("motion", "") === "reduced"}">Less motion</button></div>
    <h3>Sound</h3><div class="row"><button class="chip ${Snd.on ? "on" : ""}" data-snd="1" type="button">Sound ${Snd.on ? "on" : "off"}</button><button class="chip ${Snd.mus ? "on" : ""}" data-mus="1" type="button">Music ${Snd.mus ? "on" : "off"}</button><button class="chip ${Mix.say ? "on" : ""}" data-say="1" type="button">Voice ${Mix.say ? "on" : "off"}</button></div>${slider("mxFx", "Effects", Mix.fx)}${slider("mxMus", "Music", Mix.music)}${slider("mxVoice", "Voice", Mix.voice)}
    <h3>Account</h3>${uxAccount()}</div>`;
  $("#app").querySelectorAll(".uxcard.on").forEach((c) => { const t = c.parentElement; t.scrollLeft = c.offsetLeft - (t.clientWidth - c.clientWidth) / 2; });
}

function uxAccount() {
  if (!Cloud.on) return `<p class="fine">Accounts are not switched on for this copy of the site, so your progress stays in this browser.</p>`;
  if (Cloud.signedIn) return `<p>Signed in as <b>${esc(Cloud.session.user.email)}</b>${Cloud.nick ? `, playing as <b>${esc(Cloud.nick)}</b>` : ""}.</p><div class="row"><button type="button" class="btn" data-uxacct="in">Change nickname</button><button type="button" class="btn ghost" data-cm="out">Sign out</button></div>`;
  return `<p class="fine">You are playing as a guest, so your progress stays in this browser. One free account works for football, basketball and chess, keeps your bests and puts you on the leaderboards.</p><div class="row"><button type="button" class="btn" data-uxacct="in">Sign in</button><button type="button" class="btn ghost" data-uxacct="up">Create account</button></div>`;
}

function myPage() {
  uxPage("me");
  const rec = store.get("ai_rec", { w: 0, d: 0, l: 0 }), streak = dStreak(), played = rec.w + rec.d + rec.l;
  const bests = BOARDS.map(([k, n, unit]) => [n, bestOf(k), unit]).filter((x) => x[1] > 0);
  $("#app").innerHTML = `<div class="crumbs"><button class="btn ghost" data-go="home">← Menu</button></div><div class="card uxpage">
    <div class="uxhead"><span class="uxface">${oppFace(coachId(), "happy")}</span><div><h2>${esc(Cloud.signedIn ? Cloud.nick || "Your account" : "Guest")}</h2><p class="fine">Your chess profile. Football and basketball keep their own.</p></div><button type="button" class="btn ghost" data-uxopen="settings">Settings</button></div>
    <div class="tiles"><div class="tile"><small>Against the characters</small><b>${rec.w}-${rec.d}-${rec.l}</b><span class="fine">${played ? "won, drawn, lost" : "no games finished yet"}</span></div><div class="tile"><small>Daily streak</small><b>${streak}</b><span class="fine">${streak === 1 ? "day" : "days"}</span></div><div class="tile"><small>Games with a best score</small><b>${bests.length}</b><span class="fine">of ${BOARDS.length}</span></div></div>
    <h3>Your best scores</h3>${bests.length ? `<table class="tb"><tbody>${bests.map(([n, v, u]) => `<tr><td>${esc(n)}</td><td><b>${v}</b> <span class="fine">${esc(u)}</span></td></tr>`).join("")}</tbody></table>` : `<p class="fine">Nothing yet. Finish a game and your best score shows here.</p>`}
    <div class="row"><button type="button" class="btn ghost" data-go="board">${ic("trophy")}Leaderboards</button></div>
    <h3>Account</h3>${uxAccount()}</div>`;
}

function uxPick(key, v) {
  if (key === "look") { try { localStorage.setItem("bkc_look", v); } catch (e) { /* blocked */ } document.documentElement.setAttribute("data-theme", lookResolve(v)); thPaint(); if (Cloud.signedIn) Cloud.push(); }
  if (key === "coach") { CS.set("coach", v); if (PIPV.on) pipSay(pipPick("start", 0)); }
  if (key === "mode") { CS.set("coach_hide", v === "off" ? "1" : "0"); PIPV.on = v === "on"; try { localStorage.setItem("bk_pip_voice", PIPV.on ? "1" : "0"); } catch (e) { /* blocked */ } if (v !== "on") AIVoice.stop(); }
  if (key === "text") CS.set("text", v);
  if (key === "contrast") CS.set("contrast", CS.get("contrast", "0") === "1" ? "0" : "1");
  if (key === "motion") CS.set("motion", CS.get("motion", "") === "reduced" ? "full" : "reduced");
  CS.apply();
}
document.addEventListener("click", (e) => {
  const q = (s) => e.target.closest && e.target.closest(s);
  if (q("#setBtn")) return settingsPage();
  if (q("#meBtn")) return myPage();
  if (q("[data-uxopen]")) return settingsPage();
  const a = q("[data-uxacct]"); if (a) return acctModal(a.dataset.uxacct);
  const h = q("[data-uxhear]"); if (h) { e.stopPropagation(); const k = h.dataset.uxhear, line = (COACH_LINES[k] && COACH_LINES[k].start && COACH_LINES[k].start[0]) || PIP.start[0]; AIVoice.play(line, { voice: COACHES[k].voice, volume: Mix.voice }); return; }
  const go = q("[data-uxgo]"); if (go) { const t = go.parentElement.querySelector(".uxtrack"), card = t.firstElementChild; t.scrollBy({ left: +go.dataset.uxgo * (card.offsetWidth + 12), behavior: "smooth" }); return; }
  const c = q("[data-ux]"); if (!c) return;
  const [key, v] = c.dataset.ux.split("|"), top = window.scrollY; uxPick(key, v); settingsPage(); window.scrollTo(0, top); try { Snd.tick(); } catch (er) { /* quiet */ }
});
document.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.classList && e.target.classList.contains("uxcard")) { e.preventDefault(); e.target.click(); } });
/* after signing in or out from one of these pages, show the new state */
{ const _acct = acctPaint; acctPaint = function () { _acct.apply(this, arguments); setTimeout(() => { if (typeof st !== "undefined" && st.game === "me") myPage(); else if (typeof st !== "undefined" && st.game === "settings") settingsPage(); }, 0); }; }
(() => {
  const bar = document.getElementById("acctBtn"), th = document.getElementById("thBtn");
  if (bar) bar.insertAdjacentHTML("beforebegin", `<button class="pill" id="setBtn" type="button" title="Settings: look, coach, text size, sound" aria-label="Settings">${ic("gear") }<span class="uxlab">Settings</span></button>`);
  if (bar) bar.insertAdjacentHTML("afterend", `<button class="pill" id="meBtn" type="button" title="Your profile and best scores" aria-label="Your profile">${ic("user")}<span class="uxlab">Profile</span></button>`);
  if (th) th.hidden = true;   /* the looks now live in Settings */
  const s = document.createElement("style"); s.textContent = `
#app{zoom:var(--zoom,1)}
:root[data-contrast="high"]{--muted:color-mix(in srgb,var(--ink) 85%,var(--bg))!important;--line:color-mix(in srgb,var(--ink) 55%,transparent)!important}:root[data-contrast="high"] .card,:root[data-contrast="high"] .chip,:root[data-contrast="high"] .btn.ghost{border-width:2px}
:root[data-motion="reduced"] *,:root[data-motion="reduced"] *::before,:root[data-motion="reduced"] *::after{animation-duration:.001s!important;animation-iteration-count:1!important;transition-duration:.001s!important;scroll-behavior:auto!important}
#thBtn[hidden]{display:none}#setBtn,#meBtn{display:inline-flex;align-items:center;gap:6px}@media (max-width:1000px){.uxlab{display:none}}
.uxpage{min-width:0}.uxpage h3{margin:18px 0 4px}
.uxrow{display:flex;align-items:center;gap:6px;min-width:0}.uxtrack{flex:1;min-width:0;display:flex;gap:12px;overflow-x:auto;scroll-snap-type:x proximity;padding:8px 2px 12px;scrollbar-width:none;position:relative}.uxtrack::-webkit-scrollbar{display:none}
.uxarrow{flex:none;width:34px;height:34px;border-radius:50%;border:1px solid var(--line);background:var(--panel2);color:var(--ink);font:700 20px/1 inherit;cursor:pointer}
.uxcard{flex:0 0 clamp(170px,56vw,220px);scroll-snap-align:center;display:flex;flex-direction:column;align-items:center;gap:6px;text-align:center;padding:14px 12px;border-radius:18px;border:2px solid var(--line);background:var(--panel2);cursor:pointer;opacity:.75;transition:opacity .2s,border-color .2s,transform .2s}.uxcard:hover{opacity:1;transform:translateY(-2px)}.uxcard.on{opacity:1;border-color:var(--gold);box-shadow:0 10px 30px -14px var(--gold)}.uxcard small{color:var(--muted);line-height:1.35}
.uxlook{display:block;position:relative;width:100%;height:96px;border-radius:12px;background:var(--a);overflow:hidden}.uxlook i{position:absolute;border-radius:6px}.uxlook i:nth-child(1){left:10%;top:18%;width:34%;height:64%;background:var(--c)}.uxlook i:nth-child(2){left:52%;top:30%;width:36%;height:10px;background:var(--b)}.uxlook i:nth-child(3){left:52%;top:54%;width:24%;height:10px;background:var(--b);opacity:.6}
.uxface{display:flex;align-items:center;justify-content:center;width:96px;height:96px;flex:none}.uxface svg{width:100%!important;height:100%!important}
.uxtext{display:flex;align-items:center;justify-content:center;min-height:70px;font-weight:700}
.uxslide{display:grid;grid-template-columns:70px minmax(0,1fr) 44px;gap:8px;align-items:center;margin:6px 0;max-width:420px}
.uxhead{display:flex;gap:14px;align-items:center;flex-wrap:wrap}.uxhead div{flex:1;min-width:150px}.uxhead h2{margin:0}`; document.head.appendChild(s);
  if (location.hash === "#settings") setTimeout(settingsPage, 400);
  if (location.hash === "#profile") setTimeout(myPage, 400);
})();
/* ---------- ranks, badges and achievements, as in football and basketball ----------
   Everything is earned from things that really happen here: games against the characters, puzzles, dailies, quiz streaks,
   reviews and friend games. A watcher looks at the page's state every couple of seconds, so the games themselves are
   untouched. Games started from a set-up position earn experience but no achievements. */
const PROG = (() => {
  const TIERS = [["Common", "#9aa3b2"], ["Uncommon", "#4ade80"], ["Rare", "#38bdf8"], ["Epic", "#c084fc"], ["Legendary", "#fbbf24"]];
  const LEVELS = [["Pawn", 0], ["Knight", 150], ["Bishop", 400], ["Rook", 900], ["Queen", 1800], ["King", 3200], ["Grandmaster", 5500]];
  /* id, name, how, tier 0..4, icon */
  const ACH = [
    ["first", "First move", "Finish a game against a character", 0, "flag"], ["win1", "Off the mark", "Beat any character", 0, "trophy"],
    ["beat_pip", "Pawn taken", "Beat Pip", 0, "swords"], ["beat_berserker", "Fire put out", "Beat the Berserker", 2, "swords"], ["beat_bea", "Out-positioned", "Beat Bishop Bea", 2, "swords"], ["beat_trader", "Bad deal for him", "Beat the Trader", 2, "swords"],
    ["beat_escaped", "Back to the ward", "Beat the Escaped", 3, "swords"], ["beat_council", "Overruled", "Beat the Council", 3, "swords"], ["beat_vera", "Regicide", "Beat Queen Vera", 3, "crown"], ["beat_arteta", "Through the wall", "Beat Arteta", 4, "crown"], ["all8", "Clean sweep", "Beat all eight characters", 4, "crown"],
    ["draw1", "Honours even", "Draw with a character", 1, "flag"], ["games25", "Regular", "Finish 25 games against characters", 2, "robot"],
    ["mate", "Checkmate", "Win by checkmate", 0, "target"], ["quick", "Miniature", "Checkmate in 25 moves or fewer", 3, "bolt"], ["marathon", "Long haul", "Play a game of 60 moves or more", 1, "clock"],
    ["castle", "Tucked in", "Castle and win", 0, "flag"], ["promote", "Coronation", "Promote a pawn", 1, "crown"], ["under", "Odd choice", "Win after promoting to something other than a queen", 3, "bulb"], ["queenless", "Who needs her", "Win after losing your queen", 3, "eye"],
    ["brill", "Brilliancy", "Play a brilliant move against a character", 3, "bulb"], ["clean", "Spotless", "20 moves or more with no mistake or blunder", 2, "eye"],
    ["pz10", "Warmed up", "Solve 10 puzzles", 1, "puzzle"], ["pz100", "Tactician", "Solve 100 puzzles", 3, "puzzle"],
    ["daily1", "Today's work", "Complete a daily challenge", 0, "clock"], ["daily3", "Full house", "All three dailies in one day", 1, "clock"],
    ["streak3", "Warming up", "Three days in a row", 0, "bolt"], ["streak7", "Seven-day run", "Seven days in a row", 2, "bolt"], ["streak30", "Ever present", "Thirty days in a row", 4, "bolt"],
    ["quiz5", "On a roll", "A streak of 5 in a guessing game", 1, "brain"], ["quiz15", "Unstoppable", "A streak of 15 in a guessing game", 3, "brain"],
    ["review1", "Film session", "Open a game review", 0, "chart"], ["friend", "Good company", "Finish a game against a friend", 1, "user"],
  ];
  const AVATARS = ["pip", "vera", "bea", "arteta", "escaped", "berserker", "trader"];
  const load = () => ({ xp: 0, ach: {}, days: {}, badges: [], beat: {}, pz: 0, avatar: "", ...store.get("prof", {}) });
  const save = (p) => { store.set("prof", p); if (Cloud.signedIn) { clearTimeout(save.t); save.t = setTimeout(() => Cloud.push(), 2500); } };
  const level = (xp) => { let i = 0; LEVELS.forEach(([, t], k) => { if (xp >= t) i = k; }); const next = LEVELS[i + 1]; return { i, name: LEVELS[i][0], from: LEVELS[i][1], to: next ? next[1] : null, next: next ? next[0] : null }; };
  const def = (id) => ACH.find((a) => a[0] === id);
  const badge = (id, big) => { const a = def(id); return a ? `<span class="pgb t${a[3]} ${big ? "big" : ""}" title="${esc(a[1])} · ${TIERS[a[3]][0]}">${ic(a[4])}</span>` : ""; };
  const worn = (p) => (p.badges || []).filter((id) => p.ach[id]).slice(0, 3);

  /* ---- earning ---- */
  const queue = [];
  function toast(html) {
    queue.push(html); if (queue.length > 1) return;
    const next = () => { const t = Object.assign(document.body.appendChild(document.createElement("div")), { className: "pgtoast" }); t.setAttribute("role", "status"); t.innerHTML = queue[0]; setTimeout(() => { t.remove(); queue.shift(); if (queue.length) next(); }, queue.length > 3 ? 1600 : 3200); };
    next();
  }
  function add(p, xp) {
    if (!xp) return; const before = level(p.xp).i; p.xp += xp; const day = todayK(); p.days[day] = (p.days[day] || 0) + 1;
    const now = level(p.xp); if (now.i > before) toast(`<b>Rank up</b><span>You are now a ${esc(now.name)}</span>`);
  }
  function give(p, id) { if (p.ach[id] || !def(id)) return false; const a = def(id); p.ach[id] = todayK(); toast(`${badge(id, true)}<span><b>Achievement unlocked</b>${esc(a[1])}: ${esc(a[2])}</span>`); return true; }

  function gameOver(p) {
    const o = st.over, B = botOf(st.level), H = live.c.history({ verbose: true }), me = live.color, custom = !!live.c.header().FEN, moves = Math.ceil(H.length / 2);
    if (H.length < 10 && o.why === "by resignation") return;   /* resigning at once earns nothing */
    const elo = BOT_ELO[B.id] || 1000;
    add(p, o.won ? 80 + Math.round(elo / 50) : o.lost ? 20 : 40);
    if (custom) return;
    give(p, "first");
    if (!o.won && !o.lost) give(p, "draw1");
    if (moves >= 60) give(p, "marathon");
    const mine = H.filter((m) => m.color === me);
    if (mine.some((m) => m.promotion)) give(p, "promote");
    if (!o.won) return;
    p.beat[B.id] = 1; give(p, "win1"); give(p, "beat_" + B.id); if (BOTS.every((b) => p.beat[b.id])) give(p, "all8");
    if (o.why === "by checkmate") { give(p, "mate"); if (moves <= 25) give(p, "quick"); }
    if (mine.some((m) => m.flags.includes("k") || m.flags.includes("q"))) give(p, "castle");
    if (mine.some((m) => m.promotion && m.promotion !== "q")) give(p, "under");
    if (H.some((m) => m.color !== me && m.captured === "q")) give(p, "queenless");
  }

  function tick() {
    if (typeof st === "undefined" || typeof Cloud === "undefined") return;
    const p = load(), was = JSON.stringify(p);
    if (st.game === "ai" && st.over && live && !st.progDone) { st.progDone = true; gameOver(p); }
    if (st.game === "ai" && st.over && st.stats && st.stats.moves && !st.progStats && live && !live.c.header().FEN) { st.progStats = true; const n = st.stats.n; if (n.brilliant) give(p, "brill"); if (st.stats.moves >= 20 && !n.mistake && !n.blunder) give(p, "clean"); }
    if (st.pz && st.pz.done && !st.pz.progDone) { st.pz.progDone = true; if (st.pz.ok) { p.pz++; add(p, 8); } }
    if (st.q && st.q.chosen != null && !st.q.progDone && st.streak > 0) { st.q.progDone = true; add(p, 3); }
    if (st.game === "review" && !st.progDone) { st.progDone = true; add(p, 10); give(p, "review1"); }
    if (typeof OG !== "undefined" && OG && OG.over && !OG.progDone) { OG.progDone = true; add(p, 30); give(p, "friend"); }
    /* things that are simply true by now */
    const rec = store.get("ai_rec", { w: 0, d: 0, l: 0 }), total = rec.w + rec.d + rec.l;
    if (total > 0) give(p, "first"); if (rec.w > 0) give(p, "win1"); if (total >= 25) give(p, "games25");
    if (p.pz >= 10) give(p, "pz10"); if (p.pz >= 100) give(p, "pz100");
    const done = Object.keys(dGet(todayK())).length, seenDaily = p.dailyDay === todayK() ? p.dailyN : 0;
    if (done > seenDaily) { add(p, 20 * (done - seenDaily)); p.dailyDay = todayK(); p.dailyN = done; }
    if (done >= 1) give(p, "daily1"); if (done >= 3) give(p, "daily3");
    const streak = dStreak(); if (streak >= 3) give(p, "streak3"); if (streak >= 7) give(p, "streak7"); if (streak >= 30) give(p, "streak30");
    const quiz = Math.max(...["next", "recog", "blunder", "open", "mate"].map((k) => bestOf(k))); if (quiz >= 5) give(p, "quiz5"); if (quiz >= 15) give(p, "quiz15");
    if (JSON.stringify(p) !== was) save(p);
  }

  /* ---- the profile page ---- */
  const face = (av) => oppFace(AVATARS.includes(av) ? av : coachId(), "happy");
  function calendar(p) {
    const cells = []; const now = Date.now();
    for (let k = 83; k >= 0; k--) { const key = new Date(now - k * 864e5).toISOString().slice(0, 10), n = p.days[key] || 0; cells.push(`<i class="d${n === 0 ? 0 : n < 3 ? 1 : n < 8 ? 2 : 3}" title="${key}: ${n}"></i>`); }
    return `<div class="pgcal">${cells.join("")}</div><p class="fine">Each square is a day over the last 12 weeks; brighter means more done.</p>`;
  }
  const dayRun = (p) => { let s = 0; for (let k = 0; k < 400; k++) { const key = new Date(Date.now() - k * 864e5).toISOString().slice(0, 10); if (p.days[key]) s++; else if (k > 0) break; } return s; };
  function page() {
    tick(); uxPage("me");
    const p = load(), lv = level(p.xp), pct = lv.to ? Math.round((100 * (p.xp - lv.from)) / (lv.to - lv.from)) : 100, got = ACH.filter((a) => p.ach[a[0]]).length;
    const rec = store.get("ai_rec", { w: 0, d: 0, l: 0 }), played = rec.w + rec.d + rec.l, bests = BOARDS.map(([k, n, unit]) => [n, bestOf(k), unit]).filter((x) => x[1] > 0), w = worn(p);
    const slots = [0, 1, 2].map((i) => (w[i] ? `<button type="button" class="pgslot on" data-pgwear="${w[i]}" title="Tap to take off">${badge(w[i], true)}<small>${esc(def(w[i])[1])}</small></button>` : `<span class="pgslot"><i></i><small>Empty</small></span>`)).join("");
    const grid = [...ACH].sort((a, b) => !!p.ach[b[0]] - !!p.ach[a[0]] || b[3] - a[3]).map(([id, n, d, t]) => `<button type="button" class="pgach t${t} ${p.ach[id] ? "on" : ""} ${w.includes(id) ? "worn" : ""}" ${p.ach[id] ? `data-pgwear="${id}"` : "disabled"}>${badge(id)}<b>${esc(n)}</b><small>${esc(d)}</small><em>${TIERS[t][0]}${w.includes(id) ? " · worn" : ""}</em></button>`).join("");
    const next = ACH.filter((a) => !p.ach[a[0]]).sort((a, b) => a[3] - b[3]).slice(0, 3);
    $("#app").innerHTML = `<div class="crumbs"><button class="btn ghost" data-go="home">← Menu</button></div>
    <div class="card uxpage"><div class="pghero"><span class="pgav">${face(p.avatar)}</span><div class="pgwho"><h2>${esc(Cloud.signedIn ? Cloud.nick || "Your account" : "Guest")} <span class="pgbs">${w.map((id) => badge(id)).join("")}</span></h2><p><b class="pgrank">${esc(lv.name)}</b> · level ${lv.i + 1} · ${p.xp.toLocaleString()} XP</p><div class="pgbar"><i style="width:${pct}%"></i></div><p class="fine">${lv.next ? `${(lv.to - p.xp).toLocaleString()} XP to ${esc(lv.next)}` : "Top rank"}</p></div><button type="button" class="btn ghost" data-uxopen="settings">Settings</button></div>
      <div class="tiles"><div class="tile"><small>Against the characters</small><b>${rec.w}-${rec.d}-${rec.l}</b><span class="fine">${played ? "won, drawn, lost" : "no games finished yet"}</span></div><div class="tile"><small>Day streak</small><b>${dayRun(p)}</b><span class="fine">days</span></div><div class="tile"><small>Achievements</small><b>${got}</b><span class="fine">of ${ACH.length}</span></div><div class="tile"><small>Puzzles solved</small><b>${p.pz}</b><span class="fine">since this update</span></div></div></div>
    <div class="card uxpage"><h3>Badges <span class="fine">${w.length} of 3 worn</span></h3><p class="fine">Tap an unlocked achievement to wear it. Worn badges show by your name on this page and under the board.</p><div class="pgslots">${slots}</div>${next.length ? `<p class="fine">Next up: ${next.map((a) => `${esc(a[1])} (${esc(a[2].toLowerCase())})`).join("; ")}.</p>` : ""}</div>
    <div class="card uxpage"><h3>Achievements <span class="fine">${got} of ${ACH.length}</span></h3><div class="pggrid">${grid}</div></div>
    <div class="card uxpage"><h3>Your picture</h3><div class="pgavs">${AVATARS.map((a) => `<button type="button" class="pgavopt ${p.avatar === a ? "on" : ""}" data-pgav="${a}" aria-label="${a}">${oppFace(a, "calm")}</button>`).join("")}</div><h3>Streak calendar</h3>${calendar(p)}
      <h3>Your best scores</h3>${bests.length ? `<table class="tb"><tbody>${bests.map(([n, v, u]) => `<tr><td>${esc(n)}</td><td><b>${v}</b> <span class="fine">${esc(u)}</span></td></tr>`).join("")}</tbody></table>` : `<p class="fine">Nothing yet. Finish a game and your best score shows here.</p>`}
      <div class="row"><button type="button" class="btn ghost" data-go="board">${ic("trophy")}Leaderboards</button></div><h3>Account</h3>${uxAccount()}</div>`;
  }
  document.addEventListener("click", (e) => {
    const q = (s) => e.target.closest && e.target.closest(s);
    const wear = q("[data-pgwear]"), av = q("[data-pgav]"); if (!wear && !av) return;
    const p = load(), top = window.scrollY;
    if (wear) { const id = wear.dataset.pgwear; let w = worn(p); w = w.includes(id) ? w.filter((x) => x !== id) : [...w, id].slice(-3); p.badges = w; }
    if (av) p.avatar = av.dataset.pgav;
    save(p); page(); window.scrollTo(0, top);
  });
  /* your name under the board, with the badges you wear */
  const youName = () => { const p = load(); return `${esc(Cloud.signedIn && Cloud.nick ? Cloud.nick : "You")} <span class="pgbs">${worn(p).map((id) => badge(id)).join("")}</span>`; };
  /* kept with your account when signed in: experience and achievements are merged, never lost */
  const merge = (a, b) => ({ ...a, ...b, xp: Math.max(a.xp || 0, b.xp || 0), pz: Math.max(a.pz || 0, b.pz || 0), ach: { ...(b.ach || {}), ...(a.ach || {}) }, days: { ...(b.days || {}), ...(a.days || {}) }, beat: { ...(b.beat || {}), ...(a.beat || {}) }, badges: (a.badges && a.badges.length ? a.badges : b.badges) || [], avatar: a.avatar || b.avatar || "" });
  const _bests = Cloud.bests.bind(Cloud); Cloud.bests = () => ({ ..._bests(), prof: load() });
  const _pull = Cloud.pull.bind(Cloud);
  Cloud.pull = async function () {
    await _pull(); const t = await this.token(); if (!t) return;
    try { const r = await fetch(`${this.cfg.url}/rest/v1/progress?select=data`, { headers: this.hdr(t) }); if (!r.ok) return; const rows = await r.json(), d = rows[0] && rows[0].data; if (d && d.prof) store.set("prof", merge(load(), d.prof)); } catch (e) { /* offline */ }
  };
  const s = document.createElement("style"); s.textContent = `
.pghero{display:flex;gap:16px;align-items:center;flex-wrap:wrap}.pgav{width:110px;height:120px;flex:none}.pgav svg{width:100%!important;height:100%!important}.pgwho{flex:1;min-width:190px}.pgwho h2{margin:0;display:flex;gap:8px;align-items:center;flex-wrap:wrap}.pgwho p{margin:4px 0}.pgrank{color:var(--gold)}
.pgbar{height:12px;border-radius:99px;background:var(--line);overflow:hidden;max-width:420px}.pgbar i{display:block;height:100%;border-radius:99px;background:linear-gradient(90deg,var(--gold),#ff8a3d);transition:width .8s}
.pgb{--bc:#9aa3b2;display:inline-grid;place-items:center;width:22px;height:22px;flex:none;border-radius:7px;color:var(--bc);background:color-mix(in srgb,var(--bc) 20%,transparent);border:1.5px solid color-mix(in srgb,var(--bc) 60%,transparent);vertical-align:middle}.pgb .ic{width:13px;height:13px}.pgb.big{width:42px;height:42px;border-radius:12px}.pgb.big .ic{width:24px;height:24px}
.t1{--bc:#35c46a}.t2{--bc:#2f9fe0}.t3{--bc:#a66cf0}.t4{--bc:#d99a12}.pgb.t3,.pgb.t4{box-shadow:0 0 12px -2px var(--bc)}.pgbs{display:inline-flex;gap:4px}
.pgslots{display:flex;gap:10px;flex-wrap:wrap}.pgslot{width:96px;display:flex;flex-direction:column;align-items:center;gap:4px;padding:10px 6px;border-radius:14px;border:1.5px dashed var(--line);background:none;color:var(--ink);font:inherit;text-align:center}.pgslot.on{border-style:solid;background:var(--panel2);cursor:pointer}.pgslot i{width:42px;height:42px;border-radius:12px;background:var(--line);opacity:.5}
.pggrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px}.pgach{--bc:#9aa3b2;display:flex;flex-direction:column;align-items:flex-start;gap:3px;text-align:left;padding:10px;border-radius:14px;border:1.5px solid var(--line);background:var(--panel2);color:var(--ink);font:inherit}.pgach.t1{--bc:#35c46a}.pgach.t2{--bc:#2f9fe0}.pgach.t3{--bc:#a66cf0}.pgach.t4{--bc:#d99a12}.pgach:disabled{opacity:.5}.pgach.on{cursor:pointer;border-color:color-mix(in srgb,var(--bc) 70%,transparent)}.pgach.worn{box-shadow:0 0 0 2px var(--bc)}.pgach small{color:var(--muted);line-height:1.3}.pgach em{font:700 10px var(--mono);font-style:normal;letter-spacing:.1em;text-transform:uppercase;color:var(--bc)}
.pgavs{display:flex;gap:8px;flex-wrap:wrap}.pgavopt{width:64px;height:72px;padding:4px;border-radius:14px;border:2px solid var(--line);background:var(--panel2);cursor:pointer}.pgavopt.on{border-color:var(--gold)}.pgavopt svg{width:100%!important;height:100%!important}
.pgcal{display:grid;grid-template-rows:repeat(7,12px);grid-auto-flow:column;grid-auto-columns:12px;gap:3px;overflow-x:auto;padding:4px 0}.pgcal i{border-radius:3px;background:var(--line)}.pgcal i.d1{background:color-mix(in srgb,var(--gold) 40%,var(--line))}.pgcal i.d2{background:color-mix(in srgb,var(--gold) 70%,var(--line))}.pgcal i.d3{background:var(--gold)}
.pgtoast{position:fixed;left:50%;top:max(14px,env(safe-area-inset-top));transform:translateX(-50%);z-index:100000;display:flex;gap:10px;align-items:center;max-width:min(380px,92vw);padding:10px 14px;border-radius:14px;background:#26251f;color:#fff;border:1.5px solid var(--gold);box-shadow:0 18px 40px -12px #000;font-size:13px;animation:pgin .35s cubic-bezier(.2,1.3,.4,1)}.pgtoast b{display:block}@keyframes pgin{from{opacity:0;transform:translate(-50%,-16px)}}`; document.head.appendChild(s);
  setInterval(() => { try { tick(); } catch (e) { /* progress never breaks a game */ } }, 2000);
  return { ACH, LEVELS, level, load, save, tick, page, youName, badge };
})();
myPage = function () { PROG.page(); };

document.addEventListener("click", (e) => {
  const mvp = e.target.closest && e.target.closest("[data-ply]"); if (mvp && rvActive()) { rvGo(+mvp.dataset.ply, { sound: false }); return; }
  const sq = e.target.closest && e.target.closest("[data-sq]"); if (sq && live && document.querySelector(".board.play")) return liveClick(sq.dataset.sq);
  const t = e.target.closest("button"); if (!t) return;
  if (t.dataset.lk) { const k = t.dataset.lk; $("#lkRes").innerHTML = k[0] === "p" ? lkPlayer(+k.slice(1)) : `<div class="card" style="background:var(--panel);margin-top:12px">${lkEvent(+k.slice(1))}</div>`; countUp($("#lkRes")); $("#lkRes").scrollIntoView({ behavior: "smooth", block: "nearest" }); return; }
  if (t.dataset.lv) { st.level = +t.dataset.lv; store.set("ai_level", st.level); document.querySelectorAll("[data-lv]").forEach((x) => x.classList.toggle("on", x.dataset.lv === t.dataset.lv)); return; }
  if (t.dataset.clk != null) { st.clock = +t.dataset.clk; store.set("ai_clock", st.clock); document.querySelectorAll("[data-clk]").forEach((x) => x.classList.toggle("on", x.dataset.clk === t.dataset.clk)); return; }
  if (t.dataset.col) { st.color = t.dataset.col; store.set("ai_color", st.color); document.querySelectorAll("[data-col]").forEach((x) => x.classList.toggle("on", x.dataset.col === t.dataset.col)); return; }
  if (t.id === "pgnGo") { const c = new Chess(), txt = $("#pgnIn").value.trim(); if (!txt || !(c.load_pgn(txt, { sloppy: true }) || c.load_pgn("1. " + txt.replace(/^1\.\s*/, ""), { sloppy: true }))) { $("#pgnMsg").textContent = "I could not read that game. Paste a PGN or a list of moves."; return; } const sans = c.history(), h = c.header(); if (sans.length < 4) { $("#pgnMsg").textContent = "The game is too short to review."; return; } const tcm = /^(\d+)(?:\+(\d+))?/.exec(h.TimeControl || ""), est = tcm ? +tcm[1] + 40 * (+tcm[2] || 0) : 0, speed = !tcm ? "" : est < 180 ? "bullet" : est < 480 ? "blitz" : est < 1500 ? "rapid" : "classical"; const me = String(store.get("rv_me", "") || impUser().user || "").toLowerCase(), meCol = me && String(h.Black || "").toLowerCase() === me ? "b" : "w"; return reviewStart(sans.slice(0, 200), meCol, { from: "pgn", cc: /chess\.com/i.test(h.Site || ""), ratings: [+h.WhiteElo || 0, +h.BlackElo || 0], names: [h.White || "White", h.Black || "Black"], result: h.Result || "", speed }); }
  if (t.id === "pgnElite") { const g = rnd(EM); return reviewStart(g.moves.slice(0, 90), "w", { from: "elite", names: [g.white, g.black], result: g.result }); }
  if (t.id === "aiGo") return aiStart(st.level, st.color);
  if (t.id === "aiNew") return aiMenu();
  if (t.id === "aiAgain") { const lv = st.level, col = live.color === "w" ? "b" : "w", clock = st.clockSecs; clearInterval(st.timer); st = { game: "ai", clock }; return aiStart(lv, col); }   /* same opponent, colours swapped */
  if (t.id === "aiReview") return reviewStart(live.c.history(), live.color, { from: "ai", names: ((o) => (live.color === "w" ? ["You", o] : [o, "You"]))(typeof botOf === "function" ? botOf(st.level).name : "Computer") });
  if (t.id === "rvBack") { const was = rv && rv.from; rvStop(); return was === "explorer" ? explorerPage() : was === "ai" ? aiMenu() : was === "online" ? olMenu() : was === "champ" ? champPage() : was === "rank" ? GO.rank() : reviewIntro(); }
  if (t.dataset.rv != null && t.dataset.rv !== "" && rvActive()) { const v = t.dataset.rv; if (v === "play") return rvPlay(); if (v === "best") { rv.showBest = !rv.showBest; store.set("rv_best", rv.showBest); return rvPaint(); } if (v === "flip") return rvFlip(); if (v === "pen") return rvPenToggle(); if (v === "xstart") return rv.ex ? rvxEnd() : rvxStart(); if (v === "xundo") return rvxUndo(); if (v === "xeng") return rvxEngine(); if (v === "xreset") return rvxReset(); if (v === "xend") return rvxEnd(); if (v === "retry1") return rvRetry(); if (v === "retryshow") return rvRetryShow(); if (v === "retryend") return rvRetryEnd(); if (v === "pipv") { PIPV.on = !PIPV.on; try { localStorage.setItem("bk_pip_voice", PIPV.on ? "1" : "0"); } catch (e) { /* private */ } if (!PIPV.on) AIVoice.stop(); t.classList.toggle("on", PIPV.on); return; } if (v === "retry") { const f = rv.from, sans = rv.sans, col = rv.color, nm = rv.names, rs = rv.result; return reviewStart(sans, col, { from: f, names: nm, result: rs }); } return rvGo(v === "0" ? 0 : v === "9999" ? rv.N : rv.i + +v, { sound: v === "1" }); }
  if (t.dataset.diff) { DIFF = t.dataset.diff; store.set("diff", DIFF); document.querySelectorAll("[data-diff]").forEach((x) => x.classList.toggle("on", x.dataset.diff === DIFF)); const n = $("#dnote"); if (n) n.textContent = DNOTE[DIFF]; return; }
  if (t.dataset.hub) { fresh(); return hub(t.dataset.hub); }
  if (t.dataset.intro) { fresh(); Usage.play("ch", t.dataset.intro); return intro(t.dataset.intro); }
  if (t.id === "thBtn") { const nx = LOOKS[(LOOKS.findIndex((x) => x[0] === lookNow()) + 1) % LOOKS.length][0]; document.documentElement.setAttribute("data-theme", lookResolve(nx)); try { localStorage.setItem("bkc_look", nx); } catch (e) { /* storage blocked */ } thPaint(); if (Cloud.signedIn) Cloud.push(); return; }
  if (t.id === "sndBtn") { const m = document.getElementById("mixPop"); if (m) { m.remove(); return; } const sl = (id, l, v) => `<label class="fine" style="display:grid;grid-template-columns:70px 1fr 38px;gap:8px;align-items:center;margin:6px 0">${l}<input type="range" id="${id}" min="0" max="100" value="${Math.round(v * 100)}"><span id="${id}V">${Math.round(v * 100)}%</span></label>`; const d = document.createElement("div"); d.id = "mixPop"; d.className = "card"; d.setAttribute("style", "position:fixed;right:12px;top:58px;z-index:9000;width:min(300px,92vw);box-shadow:0 18px 50px -12px #000"); d.innerHTML = `<h3 style="margin-top:0">${ic("bolt")}Sound</h3><div class="row"><button class="chip ${Snd.on ? "on" : ""}" data-snd="1" type="button">Sound ${Snd.on ? "on" : "off"}</button><button class="chip ${Snd.mus ? "on" : ""}" data-mus="1" type="button">Music ${Snd.mus ? "on" : "off"}</button><button class="chip ${Mix.say ? "on" : ""}" data-say="1" type="button">Voice ${Mix.say ? "on" : "off"}</button></div>${sl("mxFx", "Effects", Mix.fx)}${sl("mxMus", "Music", Mix.music)}${sl("mxVoice", "Voice", Mix.voice)}<p class="fine" style="margin:6px 0 0">All sounds are made live in your browser.</p>`; document.body.appendChild(d); return; }
  if (t.dataset.snd) { Snd.on = !Snd.on; store.set("snd", Snd.on); Snd.init(); Snd.remix(); if (!Snd.on) Snd.musicStop(); else Snd.ok(); paintSnd(); t.classList.toggle("on", Snd.on); t.textContent = "Sound " + (Snd.on ? "on" : "off"); return; }
  if (t.dataset.mus) { Snd.mus = !Snd.mus; store.set("mus", Snd.mus); Snd.mus ? Snd.musicStart() : Snd.musicStop(); t.classList.toggle("on", Snd.mus); t.textContent = "Music " + (Snd.mus ? "on" : "off"); return; }
  if (t.dataset.say) { Mix.say = !Mix.say; Snd.remix(); t.classList.toggle("on", Mix.say); t.textContent = "Voice " + (Mix.say ? "on" : "off"); if (Mix.say) Voice.say("Let's play"); return; }
  if (t.id === "home") { live = null; clearInterval(st.timer); fresh(); return home(); }
  if (t.dataset.go) { live = null; clearInterval(st.timer); return pageTo(() => { fresh(); GO[t.dataset.go](); }, $("#app")); }
  const g = st.game;
  if (g === "call") { if (t.dataset.r != null) { st.pick = +t.dataset.r; return callRender(); } if (t.dataset.l != null) { st.len = +t.dataset.l; return callRender(); } if (t.id === "lock") return callLock(); if (t.id === "next") return callNext(); }
  if (g === "elite") { if (t.dataset.ep != null) { const k = st.stage; st.picks[k] = +t.dataset.ep; Snd.tick && 0; return eliteRun(); } if (t.id === "eskip") { const g2 = st.g, tg = st.stage < 2 ? CHK[st.stage + 1] : g2.moves.length; while (st.ply < tg) { const m = live.c.move(g2.moves[st.ply]); live.last = [m.from, m.to]; st.ply++; } st.skipAnim = true; clearInterval(st.timer); if (st.stage < 2) { st.stage++; return eliteAsk(); } return eliteReveal(); } if (t.id === "enextg") { if (st.i >= 2) return finish("Predict who won", st.you, st.mod, 18, "elite", "elite"); st.i++; return eliteGame(); } }
  if (g === "next") { if (t.dataset.nm != null && st.q.chosen == null) { st.q.chosen = st.q.opts[+t.dataset.nm]; st.streak = st.q.chosen === st.q.real ? st.streak + 1 : 0; st.q.chosen === st.q.real ? Snd.ok() : Snd.bad(); bump("next", st.streak); return nextRender(); } if (t.id === "nmnext") return nextQ(); }
  if (g === "recog") { if (t.dataset.rc != null && st.q.chosen == null) { st.q.chosen = st.q.opts[+t.dataset.rc]; st.streak = st.q.chosen === st.q.ans ? st.streak + 1 : 0; bump("recog", st.streak); return recogRender(); } if (t.id === "rcnext") return recogQ(); }
  if (g === "blunder") { if (t.dataset.bl && st.q.chosen == null) { st.q.chosen = t.dataset.bl; st.streak = st.q.chosen === st.q.cls ? st.streak + 1 : 0; bump("blunder", st.streak); return blunderRender(); } if (t.id === "blnext") return blunderQ(); }
  if (g === "open") { if (t.dataset.o != null && st.q.chosen == null) { st.q.chosen = st.q.opts[+t.dataset.o]; st.streak = st.q.chosen === st.q.o ? st.streak + 1 : 0; st.q.chosen === st.q.o ? Snd.ok() : Snd.bad(); bump("open", st.streak); return openRender(); } if (t.id === "onext") { if (st.q.chosen !== st.q.o) st.streak = 0; return openNext(); } }
  if (g === "trainer") { if (t.id === "trnext") return trainerNext(); if (t.id === "trhint") { st.msg = `Hint: ${st.book[st.i]}`; return trainerPaint(); } }
  if (g === "mate") { if (t.dataset.mn) { st.n = +t.dataset.mn; return mateNext(); } if (t.id === "mnext") return mateNext(); }
  if (g === "elo" && t.id === "enext2") return eloNext();
  if (g === "ai" && t.dataset.ai) return aiStart(+t.dataset.ai);
  if (g === "who") { if (t.id === "wgo") return whoGuess(); if (t.id === "wbuzz") return whoBuzz(); if (t.id === "wnext") return whoNext(); }
});
document.addEventListener("pointerdown", (e) => {
  const el = e.target.closest && e.target.closest(".board.play [data-own]"); if (!el || !live || live.lock || e.button > 0) return; const s = el.dataset.sq, p = live.c.get(s); if (!p) return;
  liveClick(s); const g = document.createElement("div"); g.className = "dghost pc-" + p.color + p.type; document.body.appendChild(g); const mv = (ev) => { g.style.left = ev.clientX + "px"; g.style.top = ev.clientY + "px"; }; mv(e);
  const q0 = document.querySelector('[data-sq="' + s + '"] .pcz'); if (q0) q0.style.opacity = 0.25;
  const up = (ev) => { document.removeEventListener("pointermove", mv); document.removeEventListener("pointerup", up); g.remove(); const x = document.elementFromPoint(ev.clientX, ev.clientY), tt = x && x.closest && x.closest("[data-sq]"); if (tt && tt.dataset.sq !== s) { liveClick(tt.dataset.sq); } else { const q = document.querySelector('[data-sq="' + s + '"] .pcz'); if (q) q.style.opacity = 1; } };
  document.addEventListener("pointermove", mv); document.addEventListener("pointerup", up); e.preventDefault();
});
document.addEventListener("input", (e) => { const k = { mxFx: "fx", mxMus: "music", mxVoice: "voice" }[e.target.id]; if (!k) return; Mix[k] = e.target.value / 100; const l = document.getElementById(e.target.id + "V"); if (l) l.textContent = e.target.value + "%"; Snd.remix(); });
document.addEventListener("click", (e) => { const m = document.getElementById("mixPop"); if (m && !m.contains(e.target) && e.target.id !== "sndBtn" && !e.target.closest("#sndBtn")) m.remove(); });
document.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.id === "win") { e.preventDefault(); whoGuess(); } else if (e.code === "Space" && st.game === "who" && st.q && st.q.phase === "play" && !/INPUT|TEXTAREA/.test(e.target.tagName || "")) { e.preventDefault(); whoBuzz(); } });
paintSnd();

/* ---------- loading screens: a collectible card each time, with rarities ---------- */
const CS_TIPS = ["Buzz early in Who is this player?: points fall as the clues arrive.", "Predict who won: a correct call before move 1 is worth 3 points.", "Review a game: paste any PGN and every move gets a grade.", "Play my AI with a clock to practise blitz.", "Mate puzzles come from real Lichess puzzles, rated by thousands of solves.", "In Blunder or fine?, Stockfish's own verdict is hidden until you answer.", "Estimate my Elo adapts to your answers: ten puzzles, one estimate.", "The model has never seen the tournament you look up.", "Every top-level game in Guess the next move is real.", "Drag a piece or click it and then the square."];
const csSeen = () => store.get("splash", {});
function csCatalog() { const pl = PLAYERS.filter((p) => p.img), com = pl.filter((p) => !p.champ).slice(0, 60), unc = pl.filter((p) => p.champ).slice(0, 14), big = EM.map((g, i) => [g, i]).filter(([g]) => ["World Championship", "Candidates", "Norway Chess", "Tata Steel"].includes(g.kind) && g.moves.length >= 50).slice(0, 30), mate = PZ.filter((p) => p.rating >= 1700 && p.themes.some((x) => /mateIn[23]/.test(x))).slice(0, 14);
  return { com, unc, big, mate }; }
function csNotebook() { const rows = PLAYERS.slice(0, 7); return `<div class="sp-notebook"><div class="nb-paper"><svg class="nb-pencil" viewBox="0 0 48 48"><path d="M6 42l4-12 24-24a4 4 0 0 1 6 0l2 2a4 4 0 0 1 0 6L18 38 6 42z" fill="#f2c14e" stroke="#7a5a10" stroke-width="2"/><path d="M6 42l4-12 8 8z" fill="#f3d8b0" stroke="#7a5a10" stroke-width="2"/><path d="M6 42l2-6 4 4z" fill="#333"/></svg><div class="nb-title">Power rankings</div><div class="nb-sub">highest peak ratings in our data</div><ol>${rows.map((p, i) => `<li style="--i:${i}"><b>${i + 1}. ${esc(p.n)}</b><span>${p.peak}</span></li>`).join("")}</ol><div class="nb-note">Before the models, there was a notebook: power rankings built from nothing but watching and counting.</div></div></div>`; }
function csCard(p, unc) { const init = p.n.split(" ").map((w) => w[0]).slice(0, 2).join(""); return `<div class="cs-poster ${unc ? "cs-unc" : ""}"><div class="cs-bgname">${esc(p.n.split(" ").slice(-1)[0])}</div>${unc ? `<div class="cs-crown">${ic("crown")}</div>` : ""}${p.img ? `<img class="cs-photo" src="${esc(p.img.replace("http://", "https://"))}?width=420" alt="" referrerpolicy="no-referrer" onerror="this.outerHTML='<div class=&quot;cs-photo ini&quot;>${esc(init)}</div>'">` : `<div class="cs-photo ini">${esc(init)}</div>`}<div class="cs-name">${esc(p.n)}</div><div class="cs-sub">${unc ? "World Champion · " : ""}peak rating ${p.peak}${p.country ? " · " + esc(p.country) : ""}</div></div>`; }
function runSplash() {
  const sp = $("#splash"); if (!sp) return; $("#spLogo").innerHTML = ic("crown"); const cat = csCatalog(), local = location.hostname === "localhost", r = local && /[?&]secret\b/.test(location.search) ? 0 : (local ? ({ legendary: 0.03, rare: 0.15, uncommon: 0.4, common: 0.9 })[new URLSearchParams(location.search).get("splash")] : undefined) ?? Math.random(), seen = csSeen();
  const kind = r < 0.012 ? "secret" : r < 0.07 ? "legendary" : r < 0.25 ? "rare" : r < 0.5 ? "uncommon" : "common"; let id, name, rar, html = "";
  if (kind === "secret") { id = "s:notebook"; name = "The Notebook"; rar = "Secret"; html = csNotebook(); }
  else if (kind === "legendary" && cat.mate.length) { const p = rnd(cat.mate), n = +(p.themes.find((x) => /mateIn/.test(x)) || "mateIn2").slice(-1); id = "z:" + p.fen.slice(0, 24); name = `Mate in ${n}`; rar = "Legendary"; html = `<div class="cs-leg"><div class="cs-bd" id="csBd"></div><div class="cs-cap"><b>Mate in ${n}</b>A real puzzle rated ${p.rating} on Lichess. Watch the solution.</div></div>`; sp._pz = p; }
  else if (kind === "rare" && cat.big.length) { const [g, gi] = rnd(cat.big), ply = 24 + Math.floor(Math.random() * Math.min(40, g.moves.length - 26)), c = fenOf(g.moves.slice(0, ply)), h = c.history({ verbose: true }), lm = h.length ? [h[h.length - 1].from, h[h.length - 1].to] : null; id = "g:" + gi; const sn = (n) => { const w = nice(n).split(" "); return w[w.length - 1].length <= 2 ? w[0] : w[w.length - 1]; }; name = sn(g.white) + " v " + sn(g.black); rar = "Rare"; html = `<div class="cs-leg" style="animation:none"><div class="cs-bd">${boardHTML(c, { last: lm })}</div><div class="cs-cap"><b>${esc(nice(g.white))} v ${esc(nice(g.black))}</b>${esc(g.event)} · after move ${Math.floor(ply / 2)} · ${g.result === "1/2-1/2" ? "½-½" : g.result}</div></div>`; }
  else if (kind === "uncommon" && cat.unc.length) { const p = rnd(cat.unc); id = "c:" + p.n; name = p.n; rar = "Uncommon"; html = csCard(p, true); }
  else { const p = rnd(cat.com); id = "p:" + p.n; name = p.n; rar = "Common"; html = csCard(p, false); }
  $("#csArt").innerHTML = html; $("#csName").textContent = name; const rr = $("#csRar"); rr.textContent = rar; rr.className = "rar r-" + rar.toLowerCase(); sp.className = "k-" + kind; $("#csTip").textContent = rnd(CS_TIPS);
  const total = cat.com.length + cat.unc.length + cat.big.length + cat.mate.length + (seen["s:notebook"] || id === "s:notebook" ? 1 : 0), fresh = !seen[id]; seen[id] = (seen[id] || 0) + 1; store.set("splash", seen); const n = Object.keys(seen).length; if (fresh) $("#csNew").textContent = `New! ${n} of ${total}`;
  if (kind === "secret") setTimeout(() => { try { Snd.ok(); } catch (e) { /* ok */ } }, 1600);
  const dur = kind === "secret" ? 10500 : kind === "common" ? 2300 : 3600; $("#csBar").animate([{ width: "0%" }, { width: "100%" }], { duration: dur, fill: "forwards", easing: "linear" });
  if (sp._pz) { const p = sp._pz, c = new Chess(p.fen), bd = $("#csBd"), draw = (last) => { bd.innerHTML = boardHTML(c, { last }); }, mv = (u) => { const m = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); draw(m ? [m.from, m.to] : null); }; draw(null); let k = 0; const step = () => { if (!document.body.contains(bd) || k >= p.moves.length) return; mv(p.moves[k++]); setTimeout(step, 900); }; setTimeout(step, 700); }
  let closed = false; const hide = () => { if (closed) return; closed = true; sp.classList.add("out"); setTimeout(() => { sp.remove(); chessThemePick(); }, 700); }; sp.addEventListener("click", hide); setTimeout(hide, dur);
}
home();
runSplash();
/* slow device? measure two seconds while the tab is visible, and switch to lighter visuals only if it is clearly low */
setTimeout(() => { if (matchMedia("(prefers-reduced-motion: reduce)").matches || document.hidden) return; let n = 0, t0 = performance.now(), aborted = false; const vis = () => { if (document.hidden) aborted = true; }; document.addEventListener("visibilitychange", vis); const f = (ts) => { n++; if (aborted) return; if (ts - t0 < 2500) requestAnimationFrame(f); else { document.removeEventListener("visibilitychange", vis); if (n * 1000 / (ts - t0) < 30) document.documentElement.dataset.perf = "low"; } }; requestAnimationFrame(f); }, 3000);
