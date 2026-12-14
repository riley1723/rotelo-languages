/*
 * Rotelo Languages app.
 * Data lives in this artifact's database (claude.use("db")):
 *   coach/profile          learner settings
 *   coach/backup           backup status (last file, last Notion backup, Notion page)
 *   coach/app              app version this copy runs
 *   cards/<id>             one word: card text + FSRS schedule (state new|review|known)
 *   days/<YYYY-MM-DD>      that day's review tally
 *   quizzes/<id>           personalised quizzes (status pending|done|skipped, results, feedback)
 *   checkins/log           dated quiz notes
 * Claude can read and write the same documents from a chat.
 */
(function () {
  "use strict";
  var $app = document.getElementById("app");
  var APP_VERSION = "0.15.0";
  // Feedback goes to the developer's Google Form. Nothing is sent unless the learner presses Submit on the form itself.
  var FEEDBACK_URL = "https://docs.google.com/forms/d/e/1FAIpQLScoqIvrz9x8AZUv9IiFfrPKXZPfoedhq6NBw_K8Mil2kNkSzA/viewform?usp=pp_url&entry.886746754=";
  var S = {
    db: null, sample: null, downloads: null, mcp: null, canImages: false, maxImages: 0,
    profile: null, profileLoaded: false, cards: {}, cardsLoaded: false,
    quizzes: {}, checkins: [], backup: {}, view: "home", busy: false, files: [], addLevel: "new", wordsQ: "", dayDocs: {}, wordsF: "all", addMode: "words", job: null, jobLoaded: false, jobRunning: false, jobProgress: null, editingDraft: null, days: {}
  };

  // ------------------------------------------------------------ helpers --
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c]; }); }
  function norm(s, keepAccents) {
    s = String(s || "").toLowerCase().trim().replace(/[¿?¡!.,;:"'«»“”]/g, "").replace(/\s+/g, " ");
    return keepAccents ? s : s.normalize("NFD").replace(/[̀-ͯ]/g, "");
  }
  function today() { return FSRS.today(); }
  function cardList() { return Object.keys(S.cards).map(function (k) { return S.cards[k]; }); }
  function studyCards() { return cardList().filter(function (c) { return c.state !== "known"; }); }
  function maxIdNum() {
    var max = 0;
    Object.keys(S.cards).forEach(function (id) { var n = parseInt(String(id).replace(/\D/g, ""), 10); if (n > max) max = n; });
    return max;
  }
  function lang() { return (S.profile && S.profile.target_language) || "your language"; }
  function fmtDate(iso) {
    if (!iso) return "";
    var t = today();
    if (iso <= t) return "today";
    if (iso === FSRS.addDays(t, 1)) return "tomorrow";
    var d = new Date(iso + "T00:00:00");
    return d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  }
  function fmtWhen(isoTime) {
    if (!isoTime) return "never";
    var d = new Date(isoTime);
    return d.toLocaleDateString(undefined, { day: "numeric", month: "short" }) + ", " + d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }
  function daysSince(isoTime) { return isoTime ? (Date.now() - new Date(isoTime).getTime()) / 86400000 : Infinity; }
  function clozeParts(front) { var m = /\{\{c\d+::(.*?)(?:::(.*?))?\}\}/.exec(front || ""); return m ? { answer: m[1], hint: m[2] || "" } : null; }
  /** Pull a clue out of the sentence: a {{c1::x::hint}} hint, or English in brackets at the end. */
  function splitFront(front) {
    var f = String(front || ""), clue = "";
    f = f.replace(/\{\{c(\d+)::(.*?)::(.*?)\}\}/, function (_, n, a, h) { clue = h; return "{{c" + n + "::" + a + "}}"; });
    var m = /\s*[(\[]([^()\[\]{}]*)[)\]]\s*([.!?…]*)\s*$/.exec(f);
    if (m && /\}\}/.test(f.slice(0, m.index))) { clue = clue || m[1].trim(); f = f.slice(0, m.index) + (m[2] || ""); }
    return { front: f, clue: clue };
  }
  function renderCloze(front, reveal) {
    front = splitFront(front).front;
    return esc(front).replace(/\{\{c\d+::(.*?)(?:::(.*?))?\}\}/, function (_, a, hint) {
      return reveal ? '<span class="answer">' + a + "</span>" : '<span class="gap">&nbsp;</span>';
    });
  }
  /**
   * Words that are tripping you up right now: missed (rated Again) in the last 3 weeks and not
   * answered right twice in a row since. Once you get a word right twice running it drops off,
   * so the list follows how you're doing now instead of every miss you've ever had.
   * withOlder tops the list up with long-term tricky words you've reviewed in the last 2 months
   * (used for Claude's prompts, which want a few struggling words even on a quiet week).
   */
  var WEAK_DAYS = 21;
  function weakCards(limit, withOlder) {
    var t = today(), since = FSRS.addDays(t, -WEAK_DAYS), docs = S.dayDocs || {}, recent = {};
    Object.keys(docs).forEach(function (d) {
      if (d < since || d > t) return;
      (docs[d].missed || []).forEach(function (id) { var r = recent[id] || (recent[id] = { n: 0, last: "" }); r.n++; if (d > r.last) r.last = d; });
    });
    function stillWeak(c) {
      var r = recent[c.id];
      if (!r || c.state !== "review") return false;
      // right_run counts correct answers in a row (from version 0.15). Older cards without it: still weak unless reviewed since the last miss.
      if (typeof c.right_run === "number") return c.right_run < 2;
      return (c.last_review || "") <= r.last;
    }
    var list = studyCards().filter(stillWeak).sort(function (a, b) {
      var ra = recent[a.id], rb = recent[b.id];
      return (rb.n - ra.n) || (rb.last < ra.last ? -1 : rb.last > ra.last ? 1 : 0) || ((b.difficulty || 0) - (a.difficulty || 0));
    });
    if (withOlder && list.length < (limit || 15)) {
      var have = {}; list.forEach(function (c) { have[c.id] = 1; });
      var old = FSRS.addDays(t, -60);
      list = list.concat(studyCards().filter(function (c) {
        return !have[c.id] && c.state === "review" && (c.last_review || "") >= old && !((c.right_run || 0) >= 3) && ((c.lapses || 0) >= 2 || (c.difficulty || 0) >= 7.5);
      }).sort(function (a, b) { return ((b.lapses || 0) * 2 + (b.difficulty || 0)) - ((a.lapses || 0) * 2 + (a.difficulty || 0)); }));
    }
    return list.slice(0, limit || 15);
  }
  /** Matching key for a word, so "el perro", "Perro" and "perro (dog)" count as the same word. */
  var ARTICLE_RE = /^(el|la|los|las|un|una|unos|unas|le|les|der|die|das|ein|eine|il|lo|gli|the|to)\s+/;
  function wordKey(s) {
    var k = norm(s).replace(/\s*\([^)]*\)/g, "").replace(/\s*\[[^\]]*\]/g, "").trim();
    var bare = k.replace(ARTICLE_RE, "");
    return bare || k;
  }
  /** A short message at the bottom of the screen, with an Undo button when undo is given. Survives re-renders. */
  var toastTimer = null;
  function toast(msg, undo) {
    var el = document.getElementById("toast");
    if (!el) { el = document.createElement("div"); el.id = "toast"; el.className = "toast"; el.setAttribute("role", "status"); document.body.appendChild(el); }
    clearTimeout(toastTimer);
    el.innerHTML = "<span>" + esc(msg) + "</span>" + (undo ? '<button class="toast-undo" id="toast-undo">Undo</button>' : "");
    el.hidden = false;
    if (undo) document.getElementById("toast-undo").addEventListener("click", function () { el.hidden = true; clearTimeout(toastTimer); undo(); });
    toastTimer = setTimeout(function () { el.hidden = true; }, undo ? 10000 : 4000);
  }
  function hideToast() { var el = document.getElementById("toast"); if (el) el.hidden = true; clearTimeout(toastTimer); }

  // ------------------------------------------------------- milestones --
  var WORD_MILESTONES = [25, 50, 100, 250, 500, 750, 1000, 1500, 2000, 2500, 3000, 4000, 5000, 6000, 7500, 10000, 15000, 20000];
  var STREAK_MILESTONES = [7, 14, 30, 50, 100, 150, 200, 365, 500, 730, 1000];
  function fmtNum(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ","); }
  function reached(list, n) { var r = 0; list.forEach(function (m) { if (n >= m) r = m; }); return r; }
  /** The milestone to celebrate now, if one has been passed since the last celebration. */
  function pendingMilestone() {
    var seen = (S.profile && S.profile.milestones) || {};
    var w = reached(WORD_MILESTONES, cardList().length);
    if (w && w > (seen.words || 0)) return { kind: "words", n: w, title: "You know " + fmtNum(w) + " words and phrases!", sub: w >= 1000 ? "That's a real vocabulary. Most everyday conversation runs on the first couple of thousand words." : "Every one of them is a word you can use. Keep going." };
    var s = streakInfo().n, sm = reached(STREAK_MILESTONES, s);
    if (sm && sm > (seen.streak || 0)) return { kind: "streak", n: sm, title: sm + "-day streak!", sub: "Little and often is exactly how words stick." };
    return null;
  }
  function markMilestone(m) {
    var seen = Object.assign({}, (S.profile && S.profile.milestones) || {}); seen[m.kind] = m.n;
    return setProfile({ milestones: seen });
  }
  function celebrateCard(m, noButton) {
    var bits = "";
    for (var i = 0; i < 18; i++) bits += '<i style="--x:' + ((i * 37) % 100) + "%;--d:" + ((i * 7) % 10) / 10 + "s;--h:" + ((i * 53) % 360) + '"></i>';
    return '<div class="card celebrate" role="status"><div class="confetti" aria-hidden="true">' + bits + '</div><div class="party" aria-hidden="true">🎉</div><h1>' + esc(m.title) + '</h1><p class="muted">' + esc(m.sub) + "</p>" + (noButton ? "" : '<div class="row" style="justify-content:center"><button class="btn" id="ms-ok">Nice!</button></div>') + "</div>";
  }
  function dueCards() {
    var t = today();
    var reviews = studyCards().filter(function (c) { return c.state === "review" && c.due && c.due <= t; })
      .sort(function (a, b) { return a.due < b.due ? -1 : a.due > b.due ? 1 : (b.difficulty || 0) - (a.difficulty || 0); });
    var limit = (S.profile && +S.profile.new_cards_per_day) || 20;
    var newToday = studyCards().filter(function (c) { return c.state === "review" && c.reps === 1 && c.last_review === t && !c.start_level; }).length;
    var fresh = studyCards().filter(function (c) { return c.state === "new"; })
      .sort(function (a, b) { return a.id < b.id ? -1 : 1; }).slice(0, Math.max(0, limit - newToday));
    return { reviews: reviews, fresh: fresh, all: reviews.concat(fresh) };
  }
  function sampleError(e) {
    var code = e && e.code;
    if (code === "not_granted" || code === "sampling_disabled") return "Claude isn't allowed to help on this page. You can allow it next time it asks.";
    if (code === "rate_limited") return "Claude's busy or you've hit a usage limit. Try again in a little while.";
    if (code === "invalid_json") return "Claude's answer came back in the wrong shape. Try again.";
    if (code === "cancelled") return "Stopped.";
    if (code === "refused") return "Claude couldn't help with that input. Try rewording it.";
    if (code === "image_rejected") return "One of the images couldn't be read (wrong type or too big). Try a PNG or JPEG screenshot.";
    if (code === "images_unavailable") return "Images can't be sent from here. Paste the words as text instead.";
    if (code === "prompt_too_large") return "That's too much text at once. Try fewer files.";
    if (code === "empty_completion") return "Claude didn't find anything to work with. Check the file has the words in it.";
    return "Something went wrong reaching Claude. Try again.";
  }
  // How well the learner already knows a word decides where it starts in FSRS.
  // Non-new levels replay a short run of reviews ending today (FSRS only cares about elapsed days).
  var LEVELS = [
    ["new", "New to me", "Starts in today's review, like any new card.", "New"],
    ["seen", "Seen it a few times", "Skips the first step: first review in about 2 days.", "Seen it"],
    ["fair", "Know it fairly well", "First review in about 11 days.", "Fairly well"],
    ["well", "Know it well", "First review in about 6 weeks.", "Know it well"],
    ["known", "Already know it: no card", "Added to your known words so sentences can use them, without cards.", "No card"]
  ];
  var LEVEL_GRADES = { seen: [3], fair: [3, 3], well: [3, 3, 3] };
  function startSchedule(level, t) {
    var g = LEVEL_GRADES[level];
    if (!g) return { state: "new", due: t, stability: null, difficulty: null, reps: 0, lapses: 0, last_review: "" };
    var c = { state: "new", reps: 0, lapses: 0 }, day = "2000-01-01", r = null;
    g.forEach(function (x) { r = FSRS.schedule(c, x, day); c = Object.assign(c, r); day = r.due; });
    // Spread first reviews ±20% so a big import at one level doesn't all fall due on the same day.
    var days = r.interval_days <= 2 ? r.interval_days : Math.max(1, Math.round(r.interval_days * (0.8 + 0.4 * Math.random())));
    return { state: "review", stability: r.stability, difficulty: r.difficulty, reps: r.reps, lapses: 0, last_review: t, due: FSRS.addDays(t, days) };
  }
  var ANKI_LEVEL = ["anki", "Keep Anki's schedule", "Keeps when each card is next due in Anki and how well you know it.", "From Anki"];
  function levelOptions(sel, short, noKnown, withAnki) {
    return (withAnki ? [ANKI_LEVEL] : []).concat(LEVELS).filter(function (l) { return !(noKnown && l[0] === "known"); }).map(function (l) { return '<option value="' + l[0] + '"' + (l[0] === sel ? " selected" : "") + ">" + esc(short ? l[3] : l[1]) + "</option>"; }).join("");
  }
  /** Basic cards: which way round to ask. "mixed" alternates per card and per review. */
  /** Which way round to ask, for every card. Stored as basic_direction for older installs. */
  function basicDir(c) {
    var d = (S.profile && S.profile.basic_direction) || "production";
    if (d !== "mixed") return d;
    if (!c._dir) { var h = 0; String(c.id || c.word).split("").forEach(function (ch) { h = (h * 31 + ch.charCodeAt(0)) % 997; }); c._dir = ((c.reps || 0) + h) % 2 ? "recognition" : "production"; }
    return c._dir;
  }

  // ---- card editor (used on the new-cards screen, in Words and during review) ----
  function toBrackets(front) { return splitFront(front).front.replace(/\{\{c\d+::(.*?)\}\}/g, "[$1]"); }
  function fromBrackets(text) {
    var m = String(text || "").match(/\[[^\[\]]+\]/g) || [];
    return m.length === 1 ? text.replace(/\[([^\[\]]+)\]/, "{{c1::$1}}") : null;
  }
  function openEditor(el, c, lockKnown, onSave, onCancel) {
    var cloze = c.card_type !== "basic";
    var h = '<div class="editor"><div class="tag">Edit card</div>' +
      '<label class="field"><span>Word</span><input type="text" id="e-word" value="' + esc(c.word) + '"></label>' +
      '<label class="field"><span>Meaning</span><input type="text" id="e-meaning" value="' + esc(c.meaning) + '"></label>';
    if (!lockKnown) {
      h += '<label class="field"><span>Card type</span><select id="e-type"><option value="cloze"' + (cloze ? " selected" : "") + '>Fill-in-the-blank</option><option value="basic"' + (cloze ? "" : " selected") + ">Basic (word and meaning)</option></select></label>" +
        '<div id="e-cloze"><label class="field"><span>Sentence: put [square brackets] around the blank</span><textarea id="e-front">' + esc(cloze ? toBrackets(c.front) : "") + "</textarea></label>" +
        '<label class="field"><span>Translation</span><textarea id="e-back">' + esc(cloze ? c.back : "") + "</textarea></label>" +
        '<label class="field"><span>Clue (optional: shown when you tap Clue; the meaning is used if empty)</span><input type="text" id="e-clue" value="' + esc(cloze ? (c.clue || splitFront(c.front).clue) : "") + '"></label></div>' +
        '<label class="field"><span>Note (optional)</span><input type="text" id="e-notes" value="' + esc(c.notes || "") + '"></label>';
    }
    h += '<div class="error" id="e-err" hidden></div><div class="row"><button class="btn" id="e-save">Save</button><button class="btn ghost" id="e-cancel">Cancel</button></div></div>';
    el.innerHTML = h;
    var type = document.getElementById("e-type");
    function sync() { if (type) document.getElementById("e-cloze").hidden = type.value !== "cloze"; }
    if (type) { type.addEventListener("change", sync); sync(); }
    function val(id) { return document.getElementById(id).value.trim(); }
    document.getElementById("e-cancel").addEventListener("click", onCancel);
    document.getElementById("e-save").addEventListener("click", function () {
      var err = document.getElementById("e-err"), btn = this;
      function bad(m) { err.hidden = false; err.textContent = m; }
      var f = { word: val("e-word"), meaning: val("e-meaning") };
      if (!f.word || !f.meaning) return bad("Word and meaning can't be empty.");
      if (!lockKnown) {
        f.card_type = type.value; f.notes = val("e-notes");
        if (f.card_type === "cloze") {
          var fr = fromBrackets(val("e-front"));
          if (!fr) return bad("Put [square brackets] around exactly one word or phrase in the sentence. That's the blank.");
          if (/^[\s¿¡"'(«“]*\{\{c/.test(fr)) return bad("Put a few words before the blank so you have some context.");
          f.front = fr; f.back = val("e-back"); f.clue = val("e-clue");
        } else { f.front = f.word; f.back = f.meaning; f.clue = ""; }
      }
      btn.disabled = true;
      Promise.resolve().then(function () { return onSave(f); }).catch(function () { btn.disabled = false; bad("Couldn't save that. Try again."); });
    });
    var w = document.getElementById("e-word"); if (w) w.focus();
  }

  function setProfile(fields) {
    var data = Object.assign({}, S.profile || {}, fields);
    return S.db.doc("coach/profile").set(data).then(function () { S.profile = data; });
  }
  function setBackup(fields) {
    var data = Object.assign({}, S.backup || {}, fields);
    return S.db.doc("coach/backup").set(data).then(function () { S.backup = data; });
  }

  // -------------------------------------------------------------- data --
  function saveCard(card) {
    var body = Object.assign({}, card); delete body.id;
    return S.db.doc("cards/" + card.id).set(body).then(function () { S.cards[card.id] = card; });
  }
  function updateCard(id, fields) {
    return S.db.doc("cards/" + id).update(fields).then(function () { Object.assign(S.cards[id], fields); });
  }
  // Each rating is added to today's tally straight away, so closing mid-review loses nothing (and the streak counts it).
  var dayQ = Promise.resolve();
  function queueDay(g, id) {
    var t = today(), k = { 1: "again", 2: "hard", 3: "good", 4: "easy" }[g];
    S.days[t] = (S.days[t] || 0) + 1;
    dayQ = dayQ.then(function () {
      var ref = S.db.doc("days/" + t);
      return ref.get().then(function (snap) {
        var d = snap.exists ? Object.assign({}, snap.data()) : { reviewed: 0, again: 0, hard: 0, good: 0, easy: 0, missed: [] };
        d.reviewed = (d.reviewed || 0) + 1; d[k] = (d[k] || 0) + 1;
        if (g === 1) d.missed = (d.missed || []).concat([id]).slice(-200);
        // Clearing everything due counts for the streak, even below the goal; next_due lets later days with nothing due count as rest days.
        var left = dueCards().all.length;
        d.cleared = left === 0; d.next_due = nextDue();
        S.dayDocs[t] = d;
        return ref.set(d);
      });
    }).catch(function () {});
  }
  /** Take back one rating from today's tally (Undo in review). */
  function unqueueDay(g, id) {
    var t = today(), k = { 1: "again", 2: "hard", 3: "good", 4: "easy" }[g];
    S.days[t] = Math.max(0, (S.days[t] || 0) - 1);
    dayQ = dayQ.then(function () {
      var ref = S.db.doc("days/" + t);
      return ref.get().then(function (snap) {
        if (!snap.exists) return;
        var d = Object.assign({}, snap.data());
        d.reviewed = Math.max(0, (d.reviewed || 0) - 1); d[k] = Math.max(0, (d[k] || 0) - 1);
        if (g === 1) { var m = (d.missed || []).slice(), at = m.lastIndexOf(id); if (at >= 0) m.splice(at, 1); d.missed = m; }
        d.cleared = dueCards().all.length === 0 && d.reviewed > 0; d.next_due = nextDue();
        S.dayDocs[t] = d;
        return ref.set(d);
      });
    }).catch(function () {});
  }
  /** The next day anything will be waiting: tomorrow if there are new cards left, otherwise the earliest review. */
  function nextDue() {
    var t = today(), tomorrow = FSRS.addDays(t, 1);
    if (studyCards().some(function (c) { return c.state === "new"; })) return tomorrow;
    var dues = studyCards().filter(function (c) { return c.state === "review" && c.due; }).map(function (c) { return c.due; }).sort();
    var next = dues.filter(function (x) { return x > t; })[0];
    return dues.length && dues[0] <= t ? t : (next || "9999-12-31");
  }
  function logDay(tally) {
    var ref = S.db.doc("days/" + today());
    return ref.get().then(function (snap) {
      var d = snap.exists ? Object.assign({}, snap.data()) : { reviewed: 0, again: 0, hard: 0, good: 0, easy: 0, missed: [] };
      d.reviewed = (d.reviewed || 0) + tally.reviewed;
      ["again", "hard", "good", "easy"].forEach(function (k) { d[k] = (d[k] || 0) + tally[k]; });
      d.missed = (d.missed || []).concat(tally.missed).slice(-200);
      return ref.set(d);
    });
  }
  function addCheckin(note) {
    var entries = S.checkins.concat([{ date: today(), note: note }]).slice(-150);
    return S.db.doc("checkins/log").set({ entries: entries }).then(function () { S.checkins = entries; });
  }
  /** Run tasks with a little parallelism (different documents only). */
  function pool(items, worker, width, onStep) {
    var i = 0, done = 0;
    return new Promise(function (resolve, reject) {
      if (!items.length) return resolve();
      var failed = false;
      function launch() {
        if (failed) return;
        if (i >= items.length) { if (done === items.length) resolve(); return; }
        var item = items[i++];
        worker(item).then(function () { done++; if (onStep) onStep(done, items.length); launch(); }, function (e) { failed = true; reject(e); });
      }
      for (var k = 0; k < Math.min(width, items.length); k++) launch();
    });
  }

  // ------------------------------------------------------- card checker --
  var FUNCTION_WORDS = {
    spanish: "a al de del el la los las lo un una unos unas y o e u en con sin por para que qué no sí se me te le les nos mi mis tu tus su sus es son yo tú usted ustedes como muy más",
    french: "à au aux de du des le la les l un une et ou en dans avec sans pour par que qui ne pas je tu il elle on nous vous ils elles me te se mon ma mes ton ta tes son sa ses est c ce d j n qu s",
    italian: "a al alla di del della il lo la i gli le l un uno una e o in con su per che non io tu lui lei noi voi loro mi ti si ci mio mia tuo tua suo sua è",
    portuguese: "a o as os ao à de do da dos das um uma e ou em no na nos nas com sem por para que não sim se me te lhe eu tu você ele ela nós meu minha seu sua é",
    german: "der die das den dem des ein eine einen einem einer und oder in im an am auf mit ohne für zu zum zur von vom nicht ich du er sie es wir ihr mein meine dein ist"
  };
  function tokens(text) {
    return (String(text || "").replace(/\{\{c\d+::(.*?)(?:::.*?)?\}\}/g, " ").toLowerCase().match(/[\p{L}]+(?:['’][\p{L}]+)?/gu)) || [];
  }
  function checkCards(drafts) {
    var vocab = {};
    (FUNCTION_WORDS[String(lang()).toLowerCase()] || "").split(" ").forEach(function (w) { vocab[w] = 1; });
    cardList().forEach(function (c) { tokens(c.word).forEach(function (t) { vocab[t] = 1; }); });
    drafts.forEach(function (c) { tokens(c.word).forEach(function (t) { vocab[t] = 1; }); });
    drafts.forEach(function (c) {
      var issues = [];
      if (c.card_type === "cloze") {
        var blanks = (c.front.match(/\{\{c\d+::/g) || []).length;
        if (blanks !== 1) issues.push(blanks + " blanks (needs exactly 1)");
        if (/^[\s¿¡"'(«“]*\{\{c/.test(c.front)) issues.push("starts with the blank");
      }
      c._issues = issues;
      c._unknown = tokens(c.front).filter(function (t, i, a) { return !vocab[t] && a.indexOf(t) === i; });
    });
    return drafts;
  }

  // ------------------------------------------------------------ prompts --
  function knownBlock(max, extra) {
    var words = cardList().sort(function (a, b) { return (b.added || "") < (a.added || "") ? -1 : 1; }).slice(0, max || 3000)
      .map(function (c) { return c.word + " = " + c.meaning; });
    if (extra && extra.length) words = words.concat(extra.map(function (w) { return w.word + " = " + w.meaning + " (new this batch)"; }));
    return words.length ? words.join("\n") : "(none yet: the learner is just starting)";
  }
  function learnerLine() {
    var p = S.profile || {};
    return "Learner: learning " + (p.target_language || "?") + (p.variety ? " (" + p.variety + ")" : "") + ", native language " + (p.native_language || "English") + ".";
  }
  var CARD_RULES = [
    "Card rules (follow every one):",
    "- One card per listed word. Never skip a word.",
    "- Cloze cards: one or two short, natural sentences in the target language with exactly ONE blank, written {{c1::answer}}.",
    "- Everything around the blank must be words from the KNOWN list (which includes this batch's new words), or very common function words (articles, basic pronouns, 'and', 'of', 'to', 'in', 'that' and their equivalents). Names of people and places are fine. Regular forms of known words are fine; no new tenses or irregular forms the learner hasn't met. If a sentence needs an unknown word, use a simpler known one or rebuild the sentence.",
    "- The blank must be recallable, not just recognisable: give a situational clue that points to the word and a constraint so only one known word fits.",
    "- Never start a sentence with the blank: put some context before it.",
    "- Reuse older known words on purpose, especially the struggling ones listed, when they fit naturally.",
    "- Vary sentence shapes across the batch (statements, questions, two-line dialogue, negatives, 'because/so' sentences).",
    "- Never put the English word, a translation or a clue in brackets or parentheses in 'front'. 'front' is only the target-language sentence with the blank. Put a short English clue for the blank (usually just its meaning) in 'clue'.",
    "- 'back' is the full translation of the sentence into the learner's native language.",
    "- 'notes' only when the word shows a pattern worth flagging (max 2 short sentences), else empty.",
    "- Basic cards: 'front' = the target-language word (with article for gendered nouns), 'back' = its meaning. Use basic cards for greetings, exclamations or anything that can't sit naturally in a sentence, or when the learner asked for basic cards."
  ].join("\n");
  function extractPrompt(text, hasImages, part) {
    return [
      "Extract the vocabulary from a language learner's material" + (part ? " (part " + part + ")" : "") + (hasImages ? ", including the attached image(s)" : "") + ".",
      learnerLine(),
      "Return every word or phrase in the target language with its meaning in the learner's native language. Keep multi-word phrases together and keep articles with gendered nouns. If a meaning is missing, give the most likely one. Ignore headings, page numbers, dates, lesson titles and anything not in the target language. If the same word appears twice, list it once.",
      'Reply with only JSON: {"words":[{"word":"","meaning":""}]}',
      text ? '"""\n' + text + '\n"""' : "(see image)"
    ].join("\n");
  }
  function cardsPrompt(batch, allNew, style) {
    return [
      "You are writing flashcards for a language learner's own deck.",
      learnerLine(),
      "Card style requested: " + (style === "basic" ? "basic cards only" : style === "mixed" ? "cloze where natural, basic otherwise" : "cloze cards (basic only where cloze can't work)") + ".",
      "", "KNOWN words (word = meaning):", knownBlock(2800, allNew), "",
      "Struggling words: " + (weakCards(10, true).map(function (c) { return c.word; }).join(", ") || "none"), "",
      "Write one card for EACH of these words, in this order:",
      batch.map(function (w) { return "- " + w.word + " = " + w.meaning; }).join("\n"), "",
      CARD_RULES, "",
      'Reply with only JSON: {"cards":[{"word":"","meaning":"","card_type":"cloze","front":"","back":"","clue":"","notes":""}]}'
    ].join("\n");
  }
  function quizPrompt(hardest, lastNote) {
    var weak = weakCards(12, true);
    return [
      "Build a short personalised quiz for a language learner.",
      learnerLine(),
      "What the learner says they're finding hardest: " + (hardest || "(nothing given: focus on their struggling words)"),
      lastNote ? "Last quiz: " + lastNote : "",
      "Struggling words (id: word = meaning): " + (weak.map(function (c) { return c.id + ": " + c.word + " = " + c.meaning; }).join("; ") || "none yet"),
      "", "KNOWN words (the only vocabulary allowed around a tested item, plus common function words):", knownBlock(2500), "",
      "Write 12 questions. About half target what they said is hardest; the rest target the struggling words (or recent words if there are none).",
      "Mix the types: mc (4 plausible options from the same word class), blank (a sentence with {{c1::answer}}; they type the missing word; never start with the blank), type (translate a short phrase into the target language), form (pick the right conjugation/gender/agreement from 3-4 options).",
      "Never put English, a translation or a hint in brackets or parentheses in 'prompt' (a 'type' question's prompt is the English phrase itself, which is fine). Put a short English clue in 'hint' instead; the app shows it only when the learner taps Clue.",
      "Every question: one-sentence 'explain'; 'word' = the word or pattern tested; 'card_id' = the id when it tests a struggling word, else empty; 'accept' = other answers that are also correct.",
      'Reply with only JSON: {"title":"","focus":"(3-6 words)","questions":[{"type":"mc","prompt":"","hint":"","options":[],"answer":"","accept":[],"explain":"","card_id":"","word":""}]}'
    ].filter(Boolean).join("\n");
  }

  // ------------------------------------------------------------- shell --
  var BRAND = '<img src="logo.webp" alt="">';
  var GEAR = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';

  function shell(inner, opts) {
    opts = opts || {};
    var nav = "", gear = "";
    if (S.profile && !opts.noNav) {
      var items = [["home", "Today"], ["add", "Add words"], ["review", "Review"], ["quiz", "Quiz"], ["words", "Words/Phrases"]];
      nav = '<nav class="nav">' + items.map(function (it) { return '<button data-go="' + it[0] + '" class="' + (S.view === it[0] ? "on" : "") + '">' + it[1] + "</button>"; }).join("") + "</nav>";
      gear = '<button class="gear' + (S.view === "settings" ? " on" : "") + '" data-go="settings" title="Settings" aria-label="Settings">' + GEAR + "</button>";
    }
    $app.innerHTML = '<main><header class="top"><div class="brandrow"><div class="brand" data-go="home">' + BRAND + "<span>Rotelo Languages</span></div>" + gear + "</div>" + nav + "</header>" + inner + "</main>";
    $app.querySelectorAll("[data-go]").forEach(function (el) { el.addEventListener("click", function () { go(el.getAttribute("data-go")); }); });
  }
  function go(view) {
    if (view !== S.view && view !== "words") { S.wordsQ = ""; S.wordsF = "all"; }
    if (view !== "add") S.addStyle = null;
    if (view === "quiz") { S.quizTab = "new"; S.quizOpen = null; S.pastQuizzes = null; }
    S.busy = false; S.flash = null; S.editingDraft = null;
    S.view = view; window.scrollTo(0, 0); render();
  }
  function render() {
    if (!S.db) return;
    if (!S.profileLoaded || !S.cardsLoaded) { shell('<div class="card"><p class="muted">Loading your words…</p></div>', { noNav: true }); return; }
    if (!S.profile) return viewSetup();
    ({ home: viewHome, settings: viewSettings, add: viewAdd, review: viewReview, quiz: viewQuiz, words: viewWords }[S.view] || viewHome)();
  }

  // ------------------------------------------------------------- boot --
  function boot() {
    shell('<div class="card"><p class="muted">Connecting…</p></div>', { noNav: true });
    var timer = setTimeout(function () {
      shell('<div class="card"><h1>Can\'t reach your data yet</h1><p class="muted">Open this page from Claude (claude.ai or the Claude app) while signed in. If you are, give it a moment and it will load by itself.</p></div>', { noNav: true });
    }, 10000);
    claude.use("db").then(function (db) {
      if (!db) { clearTimeout(timer); shell('<div class="card"><h1>Open this in Claude</h1><p class="muted">Rotelo saves your words in your Claude account, so it only works when opened from Claude while signed in.</p></div>', { noNav: true }); return; }
      S.db = db;
      db.doc("coach/profile").onSnapshot(function (snap) {
        clearTimeout(timer);
        S.profile = snap.exists ? Object.assign({}, snap.data()) : null; S.profileLoaded = true;
        if (!S.busy) render();
      }, function () { clearTimeout(timer); S.profileLoaded = true; render(); });
      db.collection("cards").onSnapshot(function (snap) {
        var next = {};
        snap.docs.forEach(function (d) { next[d.id] = Object.assign({ id: d.id }, d.data()); });
        S.cards = next; S.cardsLoaded = true;
        if (!S.busy) render();
      }, function () { S.cardsLoaded = true; render(); });
      db.collection("quizzes").where("status", "==", "pending").onSnapshot(function (snap) {
        S.quizzes = {};
        snap.docs.forEach(function (d) { S.quizzes[d.id] = Object.assign({ id: d.id }, d.data()); });
        if (!S.busy && (S.view === "home" || S.view === "quiz")) render();
      }, function () {});
      loadJob().then(function () { S.jobLoaded = true; if (!S.busy || S.view === "add") { if (S.view === "add") S.busy = false; render(); } }, function () { S.jobLoaded = true; });
      db.collection("days").onSnapshot(function (snap) {
        var d = {}, full = {}; snap.docs.forEach(function (x) { var v = x.data() || {}; d[x.id] = v.reviewed || 0; full[x.id] = v; });
        S.days = d; S.dayDocs = full;
        if (!S.busy && S.view === "home") render();
      }, function () {});
      db.doc("checkins/log").onSnapshot(function (snap) { S.checkins = snap.exists ? (snap.data().entries || []).slice() : []; }, function () {});
      db.doc("coach/backup").onSnapshot(function (snap) {
        S.backup = snap.exists ? Object.assign({}, snap.data()) : {};
        if (!S.busy && (S.view === "settings" || S.view === "home")) render();
      }, function () {});
      // Record which app version this copy runs, so Claude can offer updates. Written only when it changes.
      db.doc("coach/app").get().then(function (snap) {
        if (!snap.exists || snap.data().version !== APP_VERSION) return db.doc("coach/app").set({ version: APP_VERSION, updated: today() });
      }).catch(function () {});
    });
    claude.use("sample").then(function (s) {
      S.sample = s;
      if (s && s.limits) s.limits().then(function (l) { S.canImages = !!(l && l.images); S.maxImages = (l && l.images && l.images.maxCount) || 0; }, function () {});
      if (S.view === "add" && !S.busy) render();
    });
    claude.use("downloads").then(function (d) { S.downloads = d; });
    claude.use("mcp").then(function (m) { S.mcp = m; if (S.view === "settings" && !S.busy) render(); });
  }

  // ------------------------------------------------- first-run setup --
  function radio(name, value, title, sub, checked) {
    return '<label class="choice"><input type="radio" name="' + name + '" value="' + value + '"' + (checked ? " checked" : "") + '><span><b>' + title + "</b><small>" + sub + "</small></span></label>";
  }
  function learningFields(p) {
    return '<label class="field"><span>What are you learning?</span><input type="text" id="f-lang" placeholder="e.g. Spanish" value="' + esc(p.target_language || "") + '"></label>' +
      '<label class="field"><span>Your native language</span><input type="text" id="f-native" placeholder="e.g. English" value="' + esc(p.native_language || "English") + '"></label>' +
      '<label class="field"><span>Regional variety (optional)</span><input type="text" id="f-variety" placeholder="e.g. Latin American Spanish" value="' + esc(p.variety || "") + '"></label>' +
      '<label class="field"><span>Where you learn new words (optional)</span><input type="text" id="f-sources" placeholder="e.g. Pimsleur, Duolingo" value="' + esc((p.sources || []).join(", ")) + '"></label>' +
      '<label class="field"><span>New cards per day</span><input type="number" id="f-new" min="1" max="200" value="' + esc(p.new_cards_per_day || 20) + '"></label>';
  }
  function readLearningFields(p) {
    var langV = document.getElementById("f-lang").value.trim();
    if (!langV) return null;
    return {
      target_language: langV,
      native_language: document.getElementById("f-native").value.trim() || "English",
      variety: document.getElementById("f-variety").value.trim(),
      sources: document.getElementById("f-sources").value.split(",").map(function (s) { return s.trim(); }).filter(Boolean),
      new_cards_per_day: Math.max(1, Math.min(200, parseInt(document.getElementById("f-new").value, 10) || 20)),
      deck_name: p.deck_name || langV
    };
  }
  function viewSetup() {
    shell('<div class="card"><h1>Welcome</h1><p class="muted">A few quick questions and Rotelo is ready. You can change any of this later with the ⚙ button.</p></div>' +
      '<div class="card"><h2>About you</h2>' + learningFields({}) + '<div class="error" id="f-err" hidden></div><div class="row"><button class="btn" id="f-save">Start</button></div></div>', { noNav: true });
    document.getElementById("f-save").addEventListener("click", function () {
      var data = readLearningFields({}), err = document.getElementById("f-err");
      if (!data) { err.hidden = false; err.textContent = "Tell me which language you're learning."; return; }
      Object.assign(data, { created: today(), answer_mode: "type", basic_direction: "production", card_style: "basic", backup_reminder: true, backup_notion: false });
      this.disabled = true;
      setProfile(data).then(function () { S.view = "add"; render(); }, function (e) { err.hidden = false; err.textContent = "Couldn't save (" + (e && e.code) + ")."; });
    });
  }

  // ------------------------------------------------------------- home --
  function lastBackupTime() {
    var b = S.backup || {}, t = [b.last_file, b.last_notion].filter(Boolean).sort();
    return t.length ? t[t.length - 1] : null;
  }
  function backupDue() {
    var b = S.backup || {};
    if (!S.profile || S.profile.backup_reminder === false) return false;
    if (cardList().length < 10) return false;
    if (b.snoozed_until && new Date(b.snoozed_until).getTime() > Date.now()) return false;
    return daysSince(lastBackupTime()) >= 7;
  }
  function streakGoal() { return Math.max(1, parseInt(S.profile && S.profile.streak_goal, 10) || 10); }
  function streakInfo() {
    var goal = streakGoal(), t = today(), docs = S.dayDocs || {};
    function met(d) { var x = docs[d]; return !!x && ((x.reviewed || 0) >= goal || (x.cleared && (x.reviewed || 0) > 0)); }
    // A day nothing was due doesn't break the streak (it doesn't add to it either).
    function rest(d) {
      var x = docs[d];
      if (x && x.rest) return true;
      if (x && (x.reviewed || 0) > 0) return false;
      var before = Object.keys(docs).filter(function (k) { return k < d && docs[k].next_due; }).sort().pop();
      return !!before && docs[before].next_due > d;
    }
    var left = dueCards().all.length, count = S.days[t] || 0;
    var todayDone = count >= goal || (left === 0 && count > 0), todayRest = left === 0 && count === 0;
    var n = todayDone ? 1 : 0, d = FSRS.addDays(t, -1);
    for (var guard = 0; guard < 2000; guard++) { if (met(d)) n++; else if (!rest(d)) break; d = FSRS.addDays(d, -1); }
    var first = Object.keys(docs).sort()[0], best = n, run = 0;
    if (first) for (var day = first; day < t; day = FSRS.addDays(day, 1)) { if (met(day)) { run++; if (run > best) best = run; } else if (!rest(day)) run = 0; }
    var week = [];
    for (var i = 6; i >= 0; i--) { var wd = FSRS.addDays(t, -i); week.push({ day: wd, met: i === 0 ? todayDone : met(wd), rest: i === 0 ? todayRest : (!met(wd) && rest(wd)), n: S.days[wd] || 0, today: i === 0 }); }
    return { goal: goal, need: Math.min(goal, count + left), n: n, todayDone: todayDone, todayRest: todayRest, cleared: todayDone && count < goal, todayCount: count, best: Math.max(best, n), week: week };
  }
  var FLAME = '<svg viewBox="0 0 24 24" width="38" height="38" aria-hidden="true"><path d="M12 2c.9 3.4-1.6 5.1-1.6 7.6 0 1.3.8 2.3 2 2.3 1.6 0 2.5-1.4 2-3.4 2.7 1.8 4.6 4.7 4.6 7.7A7 7 0 0 1 12 23a7 7 0 0 1-7-6.8c0-3.3 2-5.5 3.6-7.5C10.1 6.7 11.6 4.6 12 2z"/><path class="core" d="M12 23a3.4 3.4 0 0 1-3.4-3.3c0-1.9 1.5-3 2.4-4.4.4 1.2 1.3 1.6 2.1 1.4.2 1 1.3 1.6 1.3 3A3.4 3.4 0 0 1 12 23z"/></svg>';
  function streakCard() {
    var s = streakInfo();
    var dots = s.week.map(function (w) {
      var wd = new Date(w.day + "T00:00:00").toLocaleDateString(undefined, { weekday: "narrow" });
      return '<div class="sday' + (w.met ? " met" : "") + (w.rest ? " rest" : "") + (w.today ? " today" : "") + '" title="' + esc(w.day) + ": " + (w.rest ? "nothing due" : w.n + " reviewed") + '"><span></span><small>' + esc(wd) + "</small></div>";
    }).join("");
    var sub = s.todayDone ? (s.cleared ? "Everything due today is done ✓" : "Today's goal done ✓") : s.todayRest ? "Nothing due today, so your streak is safe" : s.todayCount + " of " + s.need + " reviews today" + (s.n ? " to keep it going" : " to start a streak");
    return '<div class="card streak' + (s.todayDone ? " lit" : "") + '"><div class="flame">' + FLAME + '</div><div class="snum"><b>' + s.n + "</b><span>day streak</span></div>" +
      '<div class="sweek">' + dots + '</div><div class="ssub small muted">' + esc(sub) + (s.best > s.n ? " · Best: " + s.best + " days" : "") + "</div></div>";
  }
  function viewHome() {
    var due = dueCards(), all = cardList(), t = today();
    var learned = studyCards().filter(function (c) { return (c.stability || 0) >= 21; }).length;
    var pending = Object.keys(S.quizzes).map(function (k) { return S.quizzes[k]; });
    var future = studyCards().filter(function (c) { return c.state === "review" && c.due > t; }).map(function (c) { return c.due; }).sort();
    var html = "";
    if (S.job) {
      var jm = S.job.meta, jt;
      if (S.jobRunning) jt = '<b>Making your cards…</b> <span id="h-jobline">' + esc((S.jobProgress && S.jobProgress.line) || "") + "</span>";
      else if (jm.stage === "preview") jt = "<b>New cards are ready to check.</b> " + S.job.drafts.length + " from " + esc(jm.batch) + ".";
      else if (jm.stage === "choose") jt = "<b>" + jm.fresh.length + " new words are waiting.</b> Choose what to do with them.";
      else jt = "<b>Adding words is paused.</b> " + esc(jm.batch) + ": pick up where it left off.";
      html += '<div class="banner"><span>' + jt + '</span><button class="btn" data-go="add">' + (S.jobRunning ? "View" : "Continue") + "</button></div>";
    }
    if (pending.length) {
      var pq = pending[0], pp = pq.progress && pq.progress.i ? pq.progress.i : 0;
      html += pp ? '<div class="banner"><span><b>You\'re partway through a quiz.</b> Question ' + (pp + 1) + " of " + (pq.questions || []).length + '.</span><button class="btn" data-go="quiz">Continue</button></div>'
        : '<div class="banner"><span><b>Claude made you a personalised quiz.</b> ' + esc(pq.focus || "") + '</span><button class="btn" data-go="quiz">Take it</button></div>';
    }
    if (due.all.length === 0 && !(S.dayDocs || {})[t] && cardList().length && S.restMarked !== t) {
      S.restMarked = t;
      var restDoc = { reviewed: 0, again: 0, hard: 0, good: 0, easy: 0, missed: [], rest: true, next_due: nextDue() };
      S.db.doc("days/" + t).get().then(function (snap) { if (!snap.exists) return S.db.doc("days/" + t).set(restDoc); }).catch(function () {});
    }
    var noMeaning = missingMeaning().length;
    if (noMeaning && S.sample) html += '<div class="banner"><span><b>' + noMeaning + " card" + (noMeaning === 1 ? " has" : "s have") + ' no meaning yet</b>, so there\'s no clue for ' + (noMeaning === 1 ? "it" : "them") + '. Claude can fill these in.</span><button class="btn" id="h-meanings">Fill them in</button></div>';
    if (backupDue()) html += '<div class="banner warn"><span><b>Back up your progress.</b> ' + (lastBackupTime() ? "Last backup " + esc(fmtWhen(lastBackupTime())) + "." : "You haven't made a backup yet.") + '</span><span class="row" style="margin:0;flex-wrap:nowrap"><button class="btn" id="h-backup">Back up</button><button class="link" id="h-snooze">Not now</button></span></div>';
    var ms = pendingMilestone();
    if (ms) html += celebrateCard(ms);
    html += '<div class="card"><h1>' + (due.all.length ? "Ready when you are" : all.length ? "All caught up" : "Let's add your first words") + "</h1>";
    var doneToday = S.days[t] || 0;
    html += '<p class="muted">' + (due.all.length ? (doneToday ? "You've reviewed " + doneToday + " card" + (doneToday === 1 ? "" : "s") + " today. Still to go: " : "") + due.reviews.length + " review" + (due.reviews.length === 1 ? "" : "s") + " and " + due.fresh.length + " new card" + (due.fresh.length === 1 ? "" : "s") + "." :
      all.length ? (doneToday ? "You reviewed " + doneToday + " card" + (doneToday === 1 ? "" : "s") + " today. " : "Nothing due. ") + "Next review " + (future.length ? fmtDate(future[0]) : "after you add words") + "." : "Paste a word list, or drop in a file or screenshot from your lesson, and Claude will turn it into cards.") + "</p>";
    html += '<div class="tiles four"><div class="tile"><b>' + doneToday + '</b><span>reviewed today</span></div><div class="tile"><b>' + due.all.length + '</b><span>left today</span></div><button class="tile link-tile" data-go="words"><b>' + all.length + '</b><span>words/phrases known ›</span></button><div class="tile"><b>' + learned + '</b><span>well learned</span></div></div>';
    html += due.all.length ? '<button class="btn big" data-go="review">Start review</button>' : '<button class="btn big" data-go="add">Add words</button>';
    html += "</div>";
    html += streakCard();
    html += '<button class="btn ghost big" data-go="quiz">Personalised quiz</button>';
    var weak = weakCards(5);
    if (weak.length) html += '<div class="card" style="margin-top:14px"><div class="tag">Keeps tripping you up</div>' + weak.map(function (c) { return "<div><b>" + esc(c.word) + "</b> <span class=\"muted\">" + esc(c.meaning || c.clue || "") + "</span></div>"; }).join("") + "</div>";
    shell(html);
    var mo = document.getElementById("ms-ok");
    if (mo) mo.addEventListener("click", function () { mo.disabled = true; markMilestone(ms).then(render, render); });
    var hb = document.getElementById("h-backup");
    if (hb) hb.addEventListener("click", function () { go("settings"); });
    var hm = document.getElementById("h-meanings"); if (hm) hm.addEventListener("click", function () { fixMeanings(missingMeaning(), "home"); });
    var hs = document.getElementById("h-snooze");
    if (hs) hs.addEventListener("click", function () { setBackup({ snoozed_until: new Date(Date.now() + 7 * 86400000).toISOString() }).then(render, render); });
  }

  // ------------------------------------------------------------ add --
  // Adding words is a "job" saved in the addjob collection, so closing the page never loses it:
  //   addjob/meta   stage (extracting | choose | cards | preview), batch, level, counters and word lists
  //   addjob/tNNN   text still to be read (lets extraction pick up again)
  //   addjob/dNNN   drafted cards, 25 per document
  // Only one job runs at a time, and it keeps running while you use other tabs.
  var JOB_CHUNK = 25, jobQ = Promise.resolve(), draftTimer = null;
  function pad3(n) { return String(n).padStart(3, "0"); }
  function jobWrite(fn) { jobQ = jobQ.then(fn, fn).catch(function () {}); return jobQ; }
  function cleanDraft(d) {
    return { word: d.word, meaning: d.meaning || "", card_type: d.card_type || "cloze", front: d.front || "", back: d.back || "", notes: d.notes || "", clue: d.clue || "", level: d.level || "new", upgrade: d.upgrade || "", sched: d.sched || null };
  }
  function saveJobMeta() {
    if (!S.job) return Promise.resolve();
    var m = JSON.parse(JSON.stringify(S.job.meta));
    return jobWrite(function () { return S.db.doc("addjob/meta").set(m); });
  }
  function saveJobDrafts(fromIndex) {
    if (!S.job) return Promise.resolve();
    var drafts = S.job.drafts.map(cleanDraft), n = Math.ceil(drafts.length / JOB_CHUNK), old = S.job.meta.nChunks || 0;
    var start = Math.min(Math.floor((fromIndex || 0) / JOB_CHUNK), n);
    S.job.meta.nChunks = n;
    var m = JSON.parse(JSON.stringify(S.job.meta));
    return jobWrite(function () {
      var ops = [];
      for (var k = start; k < n; k++) (function (k) { ops.push(function () { return S.db.doc("addjob/d" + pad3(k)).set({ cards: drafts.slice(k * JOB_CHUNK, (k + 1) * JOB_CHUNK) }); }); })(k);
      for (var j = n; j < old; j++) (function (j) { ops.push(function () { return S.db.doc("addjob/d" + pad3(j)).delete(); }); })(j);
      ops.push(function () { return S.db.doc("addjob/meta").set(m); });
      return pool(ops, function (op) { return op(); }, 3);
    });
  }
  function saveJobDraftsSoon() { clearTimeout(draftTimer); draftTimer = setTimeout(function () { saveJobDrafts(0); }, 700); }
  function loadJob() {
    return S.db.collection("addjob").get().then(function (snap) {
      var meta = null, d = [], t = [];
      snap.docs.forEach(function (doc) {
        var x = doc.data();
        if (doc.id === "meta") meta = x;
        else if (doc.id[0] === "d") d.push([doc.id, x.cards || []]);
        else if (doc.id[0] === "t") t.push([doc.id, x.text || ""]);
      });
      d.sort(); t.sort();
      S.job = meta ? { meta: meta, drafts: [].concat.apply([], d.map(function (x) { return x[1]; })), texts: t.map(function (x) { return x[1]; }), images: null } : null;
    });
  }
  function clearJob() {
    clearTimeout(draftTimer);
    S.job = null; S.jobStop = true; if (S.jobCtl) S.jobCtl.abort();
    return jobWrite(function () {
      return S.db.collection("addjob").get().then(function (snap) {
        return pool(snap.docs.map(function (d) { return d.id; }), function (id) { return S.db.doc("addjob/" + id).delete(); }, 4);
      });
    });
  }
  function setJobProgress(line, frac) {
    S.jobProgress = { line: line, frac: frac };
    setProgress(line, frac, "jp");
    var h = document.getElementById("h-jobline"); if (h) h.textContent = line;
  }
  function afterJobChange() {
    if (S.view === "add" && S.editingDraft == null) { S.busy = false; render(); }
    else if (S.view === "home" && !S.busy) render();
  }
  function knownDraft(w) { return { word: w.word, meaning: w.meaning, card_type: "known", front: "", back: "", notes: "", clue: "", level: "known" }; }
  /** Tidy a card from Claude or an import: one blank, any clue moved out of the sentence. */
  function normDraft(c, level) {
    var card = { word: String(c.word || "").trim(), meaning: String(c.meaning || "").trim(), card_type: c.card_type === "basic" ? "basic" : "cloze",
      front: String(c.front || ""), back: String(c.back || ""), notes: String(c.notes || ""), clue: String(c.clue || ""), level: level || "new" };
    if (card.card_type === "cloze") {
      if (!/\{\{c\d+::/.test(card.front)) card.card_type = "basic";
      else { var sf = splitFront(card.front); card.front = sf.front; if (!card.clue) card.clue = sf.clue; }
    }
    if (card.card_type === "basic") { card.front = card.word; card.back = card.meaning; card.clue = ""; }
    return card;
  }

  function runJob() {
    if (S.jobRunning || !S.job || !S.sample) return;
    var job = S.job;
    S.jobRunning = true; S.jobError = ""; S.jobStop = false;
    function alive() { return S.job === job && !S.jobStop; }
    function step() {
      if (!alive()) return Promise.resolve();
      var m = job.meta;
      if (m.stage === "extracting") return extractStep(job).then(function (more) { return more ? step() : (alive() ? finishExtract(job).then(step) : null); });
      if (m.stage === "cards") return cardsStep(job).then(function (more) {
        if (more) return step();
        if (!alive()) return;
        m.stage = "preview"; m.note = "";
        return saveJobMeta();
      });
      return Promise.resolve();
    }
    afterJobChange();
    step().then(function () { S.jobRunning = false; afterJobChange(); }, function (e) {
      S.jobRunning = false;
      if (S.job === job && !(e && e.code === "cancelled")) S.jobError = sampleError(e);
      afterJobChange();
    });
  }
  function stopJob() { S.jobStop = true; if (S.jobCtl) S.jobCtl.abort(); }
  /** One Claude call, with one quiet retry for hiccups. */
  function askJson(prompt, opts) {
    S.jobCtl = new AbortController();
    var o = Object.assign({ signal: S.jobCtl.signal, cache: false }, opts);
    return S.sample.json(prompt, o).catch(function (e) {
      var code = e && e.code;
      if (code === "cancelled" || code === "not_granted" || code === "sampling_disabled" || S.jobStop) throw e;
      return new Promise(function (r) { setTimeout(r, 2500); }).then(function () {
        if (S.jobStop) throw { code: "cancelled" };
        S.jobCtl = new AbortController(); o.signal = S.jobCtl.signal;
        return S.sample.json(prompt, o);
      });
    });
  }
  function extractStep(job) {
    var m = job.meta, nText = m.chunksTotal || 0, total = nText + (m.imgTotal || 0), done = (m.chunkDone || 0) + (m.imgDone || 0), part;
    if ((m.chunkDone || 0) < nText) part = { text: job.texts[m.chunkDone] || "", images: [], kind: "t" };
    else if (job.images && (m.imgDone || 0) < job.images.length) part = { text: "", images: job.images[m.imgDone], kind: "i" };
    else return Promise.resolve(false);
    setJobProgress(total > 1 ? "Claude is pulling out the words (part " + (done + 1) + " of " + total + ")…" : "Claude is pulling out the words…", 0.05 + 0.4 * done / total);
    var opts = { modelTier: "quick" };
    if (part.images.length) opts.images = part.images;
    return askJson(extractPrompt(part.text, part.images.length > 0, total > 1 ? (done + 1) + " of " + total : ""), opts).then(function (res) {
      if (S.job !== job) return false;
      ((res && res.words) || []).forEach(function (w) { if (w && w.word) m.words.push({ word: String(w.word).trim(), meaning: String(w.meaning || "").trim() }); });
      if (part.kind === "t") m.chunkDone = (m.chunkDone || 0) + 1; else m.imgDone = (m.imgDone || 0) + 1;
      return saveJobMeta().then(function () { return true; });
    });
  }
  function finishExtract(job) {
    var m = job.meta;
    if (!job.images && (m.imgTotal || 0) > (m.imgDone || 0)) m.skipped.push({ name: (m.imgTotal - (m.imgDone || 0)) + " image group(s)", reason: "not read before the page closed, so add those images again" });
    // Words you already have (as a card or a known word) are never made again, even written differently ("el perro" / "perro").
    var existing = {}; cardList().forEach(function (c) { existing[wordKey(c.word)] = 1; });
    var seen = {}, fresh = [], already = [];
    m.words.forEach(function (w) {
      var k = wordKey(w.word); if (!k || seen[k]) return; seen[k] = 1;
      if (existing[k]) already.push(w.word); else fresh.push(w);
    });
    m.already = already; m.words = []; m.chunksTotal = 0; m.chunkDone = 0; job.texts = [];
    jobWrite(function () { return S.db.collection("addjob").get().then(function (snap) { return pool(snap.docs.filter(function (d) { return d.id[0] === "t"; }).map(function (d) { return d.id; }), function (id) { return S.db.doc("addjob/" + id).delete(); }, 4); }); });
    if (m.knownOnly || !fresh.length) { job.drafts = fresh.map(knownDraft); m.stage = "preview"; return saveJobDrafts(0); }
    m.fresh = fresh; m.round = 0;
    m.stage = fresh.length > 40 ? "choose" : "cards";
    return saveJobMeta();
  }
  function cardsStep(job) {
    var m = job.meta, size = 15, rounds = Math.ceil(m.fresh.length / size);
    if ((m.round || 0) >= rounds) return Promise.resolve(false);
    var r = m.round || 0, part = m.fresh.slice(r * size, (r + 1) * size);
    setJobProgress(rounds > 1 ? "Writing cards " + (r * size + 1) + "–" + Math.min((r + 1) * size, m.fresh.length) + " of " + m.fresh.length + "…" : "Claude is writing sentences using only words you know. Up to a minute.", 0.45 + 0.55 * r / rounds);
    return askJson(cardsPrompt(part, m.fresh, m.style), {}).then(function (res) {
      if (S.job !== job) return false;
      var from = job.drafts.length;
      ((res && res.cards) || []).forEach(function (c) { var d = normDraft(c, m.level); if (d.word) job.drafts.push(d); });
      m.round = r + 1;
      return saveJobDrafts(from).then(function () { return true; });
    });
  }

  // ---- screens ----
  function viewAdd() {
    if (!S.jobLoaded) { shell('<div class="card"><p class="muted">Loading…</p></div>'); return; }
    if (S.job) return viewJob();
    var imp = S.addMode === "import";
    var html = '<div class="seg"><button data-mode="words" class="' + (imp ? "" : "on") + '">New words</button><button data-mode="import" class="' + (imp ? "on" : "") + '">Cards I\'ve already made</button></div><div class="card">';
    if (!imp) {
      html += '<h1>Add words</h1><p class="muted">Type or paste the new words from your lesson (with or without meanings), and/or drop in files: screenshots, PDFs, Word or Notion exports, spreadsheets, text files.</p>';
      html += '<label class="field"><span>Words or notes (optional if you add files)</span><textarea id="a-text" placeholder="todavía, por eso, la farmacia, necesito…"></textarea></label>';
    } else {
      html += '<h1>Import your cards</h1><p class="muted">Bring in flashcards you\'ve already made in Anki, Quizlet or a spreadsheet. Fill-in-the-blank (cloze) cards and two-sided cards both work, and nothing is rewritten.</p>';
      html += '<p class="small muted"><b>From Anki</b>: File → Export → <b>Anki Deck Package (.apkg)</b> with <b>Include scheduling information</b> ticked. Your cards keep their review history and next due dates. From Quizlet: Export, then paste below. Spreadsheets: front in the first column, back in the second.</p>';
      html += '<label class="field"><span>Paste cards (optional if you add files)</span><textarea id="a-text" placeholder="Front [Tab] Back, one card per line"></textarea></label>';
    }
    html += '<label class="field"><span>Upload files (optional)</span></label><div class="drop" id="a-drop" tabindex="0" role="button" aria-label="Choose files to upload"><b>Drop files here</b> or <u>choose files</u><div class="small muted">' + (imp ? "Anki decks (.apkg), Anki or Quizlet text exports, CSV or spreadsheets" : "Images, PDF, Word, Excel, CSV, text, Markdown, HTML or a .zip (like a Notion export)") + '</div><input type="file" id="a-files" multiple hidden></div><div class="list" id="a-list" style="margin-top:8px"></div>';
    if (imp) html += '<label class="field"><span>On two-sided cards, which side is in ' + esc(lang()) + '?</span><select id="a-side"><option value="front">The front</option><option value="back">The back</option></select></label>';
    html += '<label class="field"><span>' + (imp ? "Name for this set (optional)" : "Where are these from? (optional)") + '</span><input type="text" id="a-batch" placeholder="' + (imp ? "e.g. My Anki deck" : "e.g. Pimsleur L4 Lesson 12") + '"></label>';
    var lvSel = imp && S.addLevel === "known" ? "new" : (S.addLevel || "new");
    if (!imp) {
      var rec = styleRecommendation(), cur = S.addStyle || rec.style;
      var names = { basic: "Basic cards", mixed: "A mix", cloze: "Fill-in-the-blank cards" }, subs = { basic: "Word on one side, meaning on the other.", mixed: "Fill-in-the-blank where a sentence works, basic otherwise.", cloze: "A short sentence built from words you know, with the new word blanked out." };
      html += '<div id="a-style-wrap"><label class="field"><span>What kind of cards?</span></label><div class="choices">' + ["basic", "mixed", "cloze"].map(function (k) {
        return radio("astyle", k, names[k] + (k === rec.style ? " (recommended)" : ""), subs[k], k === cur);
      }).join("") + '</div><p class="small muted" style="margin:6px 0 0">' + esc(rec.why) + "</p></div>";
    }
    html += '<label class="field"><span>How well do you know these?' + (imp ? " (not used for Anki decks, which keep their own schedule)" : "") + '</span><select id="a-level">' + levelOptions(lvSel, false, imp) + '</select></label><p class="small muted" id="a-level-help" style="margin:6px 0 0"></p><p class="small muted" style="margin:2px 0 0">You can change it for single words before saving.</p>';
    html += '<div class="error" id="a-err" hidden></div><div class="row"><button class="btn" id="a-go">' + (imp ? "Preview cards" : S.sample ? "Make my cards" : "Add words") + "</button></div>";
    if (!S.sample && !imp) html += '<p class="small muted" style="margin-top:12px">Claude isn\'t available on this page right now, so type one word per line as <i>word = meaning</i> and you\'ll get basic cards. Files need Claude.</p>';
    html += "</div>";
    shell(html);
    $app.querySelectorAll("[data-mode]").forEach(function (b) { b.addEventListener("click", function () { S.addMode = b.getAttribute("data-mode"); render(); }); });
    var drop = document.getElementById("a-drop"), input = document.getElementById("a-files");
    function drawFiles() {
      document.getElementById("a-list").innerHTML = S.files.map(function (f, i) {
        return '<div class="item file"><span><b>' + esc(f.name) + '</b> <span class="small muted">' + esc(LCFiles.label(LCFiles.kindOf(f))) + " · " + esc(LCFiles.size(f.size || 0)) + '</span></span><button class="x" data-rmf="' + i + '" title="Remove" aria-label="Remove ' + esc(f.name) + '">✕</button></div>';
      }).join("");
      document.querySelectorAll("[data-rmf]").forEach(function (b) { b.addEventListener("click", function () { S.files.splice(+b.getAttribute("data-rmf"), 1); drawFiles(); }); });
    }
    function addFiles(list) { Array.prototype.forEach.call(list || [], function (f) { if (!S.files.some(function (g) { return g.name === f.name && g.size === f.size; })) S.files.push(f); }); drawFiles(); }
    drop.addEventListener("click", function () { input.click(); });
    drop.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); input.click(); } });
    input.addEventListener("change", function () { addFiles(input.files); input.value = ""; });
    ["dragenter", "dragover"].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add("over"); }); });
    ["dragleave", "drop"].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove("over"); }); });
    drop.addEventListener("drop", function (e) { addFiles(e.dataTransfer && e.dataTransfer.files); });
    drawFiles();
    var lv = document.getElementById("a-level");
    function lvHelp() { S.addLevel = lv.value; document.getElementById("a-level-help").textContent = LEVELS.filter(function (l) { return l[0] === lv.value; })[0][2]; }
    function styleShow() { var w = document.getElementById("a-style-wrap"); if (w) w.hidden = lv.value === "known"; }
    lv.addEventListener("change", function () { lvHelp(); styleShow(); }); lvHelp(); styleShow();
    document.querySelectorAll("input[name=astyle]").forEach(function (r) { r.addEventListener("change", function () { S.addStyle = r.value; }); });
    document.getElementById("a-go").addEventListener("click", imp ? startImport : startAdd);
  }

  function progressScreen(title, line, onStop, prefix) {
    var p = prefix || "p";
    shell('<div class="card"><h1>' + esc(title) + '</h1><p class="thinking" id="' + p + '-line">' + esc(line) + '</p><div class="bar"><span id="' + p + '-bar" style="width:4%"></span></div>' + (onStop ? '<div class="row"><button class="btn ghost" id="p-stop">Stop</button></div>' : "") + (p === "jp" ? '<p class="small muted" style="margin-top:12px">You can leave this page or use other tabs. Your progress is saved as it goes.</p>' : "") + "</div>");
    if (onStop) document.getElementById("p-stop").addEventListener("click", onStop);
  }
  function setProgress(line, frac, prefix) {
    var p = prefix || "p", l = document.getElementById(p + "-line"), b = document.getElementById(p + "-bar");
    if (l && line) l.textContent = line;
    if (b && frac != null) b.style.width = Math.max(4, Math.min(100, frac * 100)) + "%";
  }

  function viewJob() {
    var m = S.job.meta;
    if (m.stage === "preview") return viewPreview();
    if (m.stage === "choose") return viewChoose();
    if (S.jobRunning) {
      S.busy = true;
      progressScreen(m.stage === "extracting" ? "Reading your words…" : "Writing your cards…", (S.jobProgress && S.jobProgress.line) || "Working…", stopJob, "jp");
      setProgress(null, S.jobProgress && S.jobProgress.frac, "jp");
      return;
    }
    var done = m.stage === "cards" ? S.job.drafts.length + " of " + m.fresh.length + " cards written" : (m.chunkDone || 0) + " of " + ((m.chunksTotal || 0) + (m.imgTotal || 0)) + " parts read";
    var html = '<div class="card"><h1>Adding words is paused</h1><p class="muted"><b>' + esc(m.batch) + "</b>: " + esc(done) + ".</p>";
    html += S.jobError ? '<p class="error">' + esc(S.jobError) + "</p>" : '<p class="muted">It stopped because the page was closed or you pressed Stop. Nothing has been lost.</p>';
    if (!S.sample) html += '<p class="small muted">Claude isn\'t available on this page right now, so it can\'t carry on yet.</p>';
    html += '<div class="stack"><button class="btn big" id="j-resume"' + (S.sample ? "" : " disabled") + ">Carry on</button>";
    if (m.stage === "cards" && S.job.drafts.length) html += '<button class="btn ghost big" id="j-check">Check the ' + S.job.drafts.length + " cards written so far</button>";
    html += '<button class="link danger" id="j-discard">Discard and start again</button></div></div>';
    shell(html);
    document.getElementById("j-resume").addEventListener("click", runJob);
    var ck = document.getElementById("j-check");
    if (ck) ck.addEventListener("click", function () {
      var left = m.fresh.length - (m.round || 0) * 15;
      m.stage = "preview"; m.note = left > 0 ? "Stopped early: the last " + left + " words didn't get cards. Add them again later if you want them." : "";
      saveJobMeta(); render();
    });
    armDiscard("j-discard");
  }
  function armDiscard(id) {
    var b = document.getElementById(id); if (!b) return;
    b.addEventListener("click", function () {
      if (!b.dataset.armed) { b.dataset.armed = "1"; b.textContent = "Tap again to discard"; return; }
      clearJob(); S.editingDraft = null; render();
    });
  }
  function viewChoose() {
    var m = S.job.meta, rounds = Math.ceil(m.fresh.length / 15);
    shell('<div class="card"><h1>' + m.fresh.length + ' new words found</h1><p class="muted">That\'s a big batch. Making a card for every one takes ' + rounds + " rounds with Claude (a few minutes) and uses more of your Claude usage. Your progress is saved as it goes.</p>" +
      '<p class="small muted">' + esc(m.fresh.slice(0, 30).map(function (w) { return w.word; }).join(", ")) + (m.fresh.length > 30 ? "…" : "") + "</p>" +
      '<div class="stack"><button class="btn big" id="b-cards">Make cards for all ' + m.fresh.length + '</button><button class="btn ghost big" id="b-known">Add them as known words instead</button><button class="link danger" id="b-discard">Discard</button></div></div>');
    document.getElementById("b-cards").addEventListener("click", function () { m.stage = "cards"; saveJobMeta(); runJob(); });
    document.getElementById("b-known").addEventListener("click", function () {
      S.job.drafts = m.fresh.map(knownDraft); m.knownOnly = true; m.stage = "preview";
      saveJobDrafts(0); render();
    });
    armDiscard("b-discard");
  }

  /** Fill-in-the-blank sentences need words to build from, so recommend by how many the learner knows. */
  function styleRecommendation() {
    var n = cardList().length;
    if (n < 60) return { style: "basic", why: "You have " + n + " word" + (n === 1 ? "" : "s") + " so far. Fill-in-the-blank sentences can only use words you already know, so basic cards work better until you have about 60." };
    if (n < 200) return { style: "mixed", why: "You know " + n + " words: enough for simple sentences, so a mix works well. Fill-in-the-blank becomes the best choice at around 200." };
    return { style: "cloze", why: "You know " + n + " words, so Claude can build natural sentences around each new word." };
  }
  function startAdd() {
    var text = document.getElementById("a-text").value.trim();
    var batch = document.getElementById("a-batch").value.trim() || ("Added " + today());
    S.addLevel = document.getElementById("a-level").value;
    var knownOnly = S.addLevel === "known", err = document.getElementById("a-err"), files = S.files.slice();
    var style = ((document.querySelector("input[name=astyle]:checked") || {}).value) || styleRecommendation().style;
    if (!knownOnly && S.profile && S.profile.card_style !== style) setProfile({ card_style: style }).catch(function () {});
    if (!text && !files.length) { err.hidden = false; err.textContent = "Type some words or add a file first."; return; }
    function newJob(fields) {
      return { meta: Object.assign({ id: Date.now(), created: new Date().toISOString(), stage: "extracting", mode: "words", batch: batch, level: S.addLevel, knownOnly: knownOnly,
        style: style, chunksTotal: 0, chunkDone: 0, imgTotal: 0, imgDone: 0, words: [], skipped: [], already: [], fresh: [], round: 0, nChunks: 0, note: "" }, fields || {}),
        drafts: [], texts: [], images: null };
    }
    if (!S.sample) {
      if (files.length) { err.hidden = false; err.textContent = "Reading files needs Claude, which isn't available on this page right now."; return; }
      var lines = text.split(/\n+/).map(function (l) { var p = l.split(/\s*[=:\t–-]\s*/); return { word: (p[0] || "").trim(), meaning: (p[1] || "").trim() }; }).filter(function (d) { return d.word && d.meaning; });
      S.job = newJob({ stage: "preview" });
      S.job.drafts = lines.map(function (w) { return knownOnly ? knownDraft(w) : normDraft({ word: w.word, meaning: w.meaning, card_type: "basic" }, S.addLevel); });
      saveJobDrafts(0); render(); return;
    }
    S.busy = true;
    progressScreen(files.length ? "Reading your files…" : "Reading your words…", files.length ? "Opening " + files.length + " file" + (files.length === 1 ? "" : "s") + "…" : "Getting started…", null, "jp");
    LCFiles.readAll(files, Math.min(S.maxImages || 0, 8), function (i, n, name) { setProgress("Opening " + name + " (" + i + " of " + n + ")…", i / n * 0.05, "jp"); })
      .then(function (read) {
        var fullText = [text].concat(read.texts.map(function (t) { return "--- " + t.name + " ---\n" + t.text; })).filter(function (s) { return s && s.trim(); }).join("\n\n");
        var images = S.canImages ? read.images : [], skipped = read.skipped.slice();
        if (!S.canImages && read.images.length) skipped.push({ name: read.images.length + " image(s)", reason: "images can't be sent from here" });
        if (!fullText.trim() && !images.length) throw { code: "nothing", skipped: skipped };
        var chunks = fullText.trim() ? LCFiles.chunk(fullText, 7000) : [], groups = [], per = Math.max(1, S.maxImages || 4);
        for (var i = 0; i < images.length; i += per) groups.push(images.slice(i, i + per));
        S.job = newJob({ chunksTotal: chunks.length, imgTotal: groups.length, skipped: skipped });
        S.job.texts = chunks; S.job.images = groups; S.files = [];
        chunks.forEach(function (c, k) { jobWrite(function () { return S.db.doc("addjob/t" + pad3(k)).set({ text: c }); }); });
        saveJobMeta();
        runJob();
      })
      .catch(function (e) {
        S.busy = true;
        var msg = e && e.code === "nothing" ? "Couldn't find any text or images in " + (e.skipped && e.skipped.length ? "those files: " + e.skipped.map(function (s) { return s.name + " (" + s.reason + ")"; }).join("; ") : "that") + "." : (e && e.message && !e.code ? e.message : sampleError(e));
        shell('<div class="card"><h1>That didn\'t work</h1><p class="error">' + esc(msg) + '</p><div class="row"><button class="btn" data-go="add">Back</button></div></div>');
      });
  }

  // ---- importing cards made elsewhere ----
  function parseRows(text, sep) {
    var rows = [], row = [], f = "", q = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; continue; }
      if (ch === '"' && f === "") { q = true; continue; }
      if (ch === sep) { row.push(f); f = ""; continue; }
      if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(f); rows.push(row); row = []; f = ""; continue; }
      f += ch;
    }
    if (f !== "" || row.length) { row.push(f); rows.push(row); }
    return rows;
  }
  function htmlToPlain(s) {
    s = String(s || "").replace(/\[sound:[^\]]*\]/g, "").replace(/<br\s*\/?>/gi, " ").replace(/<\/(div|p|li)>/gi, " ").replace(/<[^>]+>/g, "");
    var t = document.createElement("textarea"); t.innerHTML = s; return t.value.replace(/\s+/g, " ").trim();
  }
  /** A two-sided card written as a gapped sentence ("Mañana necesito mucha ___" / "suerte (I need a lot of luck)") -> a real fill-in-the-blank card. */
  function gapToCloze(a, b) {
    var front = /_{3,}/.test(a) ? a : /_{3,}/.test(b) ? b : null, other = front === a ? b : a;
    if (!front || !other) return null;
    var m = /^(.*?)\s*\((.+)\)\s*$/.exec(other), ans = (m ? m[1] : other).trim(), trans = m ? m[2].trim() : "";
    if (!ans || ans.length > 60) return null;
    return normDraft({ word: ans, meaning: "", card_type: "cloze", front: front.replace(/_{3,}/, "{{c1::" + ans + "}}"), back: trans });
  }
  /** Anki "Notes in Plain Text", Quizlet, CSV/TSV -> draft cards. A cloze note with c1 and c2 becomes two cards. */
  function parseCardText(text, side) {
    var sep = null, skip = {}, tagsCol = -1, body = [], out = [];
    text.split(/\r?\n/).forEach(function (l) {
      var m;
      if ((m = /^#separator:(.+)$/i.exec(l))) { var v = m[1].trim().toLowerCase(); sep = { tab: "\t", comma: ",", semicolon: ";", pipe: "|", space: " " }[v] || v[0]; }
      else if ((m = /^#(guid|notetype|deck) column:(\d+)/i.exec(l))) skip[+m[2] - 1] = 1;
      else if ((m = /^#tags column:(\d+)/i.exec(l))) tagsCol = +m[2] - 1;
      else if (/^#[a-z ]+:/i.test(l)) { /* other Anki header */ }
      else if (/^--- .* ---$/.test(l)) { /* file marker */ }
      else body.push(l);
    });
    var txt = body.join("\n");
    if (!sep) sep = /\t/.test(txt) ? "\t" : (/;/.test(txt) && !/,/.test(txt)) ? ";" : ",";
    parseRows(txt, sep).forEach(function (r, idx) {
      var f = r.filter(function (_, i) { return !skip[i] && i !== tagsCol; }).map(htmlToPlain);
      if (!f.length || !f[0]) return;
      if (idx === 0 && /^(front|term|question|word|text)$/i.test(f[0])) return;
      var a = f[0], b = f[1] || "";
      if (/\{\{c\d+::/.test(a)) {
        var nums = [];
        a.replace(/\{\{c(\d+)::/g, function (_, n) { if (nums.indexOf(n) < 0) nums.push(n); });
        nums.forEach(function (n) {
          var ans = "", hint = "";
          var front = a.replace(/\{\{c(\d+)::(.*?)(?:::(.*?))?\}\}/g, function (_, k, x, h) {
            if (k === n && !ans) { ans = x; hint = h || ""; return "{{c1::" + x + "}}"; }
            return x;
          });
          if (ans) out.push(normDraft({ word: ans, meaning: hint, card_type: "cloze", front: front, back: b, clue: hint }));
        });
      } else {
        var gc = gapToCloze(a, b);
        if (gc) { out.push(gc); return; }
        var w = side === "back" ? b : a, mn = side === "back" ? a : b;
        if (w) out.push(normDraft({ word: w, meaning: mn, card_type: "basic" }));
      }
    });
    return out;
  }
  function meaningsPrompt(items) {
    return [
      "For each flashcard below, give the meaning in " + ((S.profile && S.profile.native_language) || "English") + " of the word or phrase in [brackets], as it is used there. A few words each.",
      learnerLine(),
      items.map(function (x) { return x.i + ": " + x.text; }).join("\n"),
      'Reply with only JSON: {"meanings":[{"i":0,"meaning":""}]}'
    ].join("\n");
  }
  /** Ask Claude for missing meanings, 40 at a time, retrying each group once. list items: {d (card or draft), i}. */
  function askMeanings(list, prefix, onEach) {
    var groups = []; for (var k = 0; k < list.length; k += 40) groups.push(list.slice(k, k + 40));
    var g = 0;
    function ask(grp) {
      var items = grp.map(function (x) { return { i: x.i, text: x.d.card_type === "cloze" ? toBrackets(x.d.front) : "[" + x.d.word + "]" }; });
      return S.sample.json(meaningsPrompt(items), { modelTier: "quick", cache: false });
    }
    return groups.reduce(function (p, grp) {
      return p.then(function () {
        g++; setProgress("Claude is adding meanings (" + Math.min(g * 40, list.length) + " of " + list.length + ")…", g / groups.length, prefix);
        return ask(grp).catch(function () { return new Promise(function (r) { setTimeout(r, 2000); }).then(function () { return ask(grp); }); })
          .then(function (res) {
            var byI = {}; grp.forEach(function (x) { byI[x.i] = x.d; });
            return Promise.all(((res && res.meanings) || []).map(function (r) { var d = byI[+r.i]; if (d && !d.meaning && r.meaning) return onEach(d, String(r.meaning).trim()); }));
          }, function () { /* leave blank: they can edit, or fill later from Words/Phrases */ });
      });
    }, Promise.resolve());
  }
  function fillMeanings(drafts) {
    var need = drafts.map(function (d, i) { return { d: d, i: i }; }).filter(function (x) { return !x.d.meaning; });
    if (!need.length || !S.sample) return Promise.resolve();
    return askMeanings(need, "jp", function (d, m) { d.meaning = m; if (d.card_type === "basic" && !d.back) d.back = m; });
  }
  function missingMeaning() { return cardList().filter(function (c) { return !String(c.meaning || "").trim(); }); }
  /** Fill in meanings for saved cards that don't have one (older imports). */
  function fixMeanings(cards, back) {
    if (!S.sample || !cards.length) return;
    S.busy = true;
    progressScreen("Adding meanings…", "Claude is working out what each word means in its sentence.", null);
    var done = 0;
    askMeanings(cards.map(function (c, i) { return { d: c, i: i }; }), "p", function (c, m) {
      var f = { meaning: m }; if (c.card_type === "basic" && !c.back) f.back = m;
      return updateCard(c.id, f).then(function () { done++; });
    }).then(function () {
      var left = missingMeaning().length; S.busy = true;
      shell('<div class="card"><h1>Meanings added</h1><p class="muted">' + done + " card" + (done === 1 ? "" : "s") + " now have a meaning, so the Clue button works on them." + (left ? " " + left + " still don't; you can add those with Edit." : "") +
        '</p><div class="row"><button class="btn" data-go="' + (back || "home") + '">Done</button></div></div>');
    });
  }
  function startImport() {
    var text = document.getElementById("a-text").value.trim(), files = S.files.slice(), err = document.getElementById("a-err");
    var side = document.getElementById("a-side").value, batch = document.getElementById("a-batch").value.trim() || ("Imported " + today());
    var level = document.getElementById("a-level").value; S.addLevel = level;
    if (!text && !files.length) { err.hidden = false; err.textContent = "Paste some cards or add a file first."; return; }
    var apkg = files.filter(isApkg), rest = files.filter(function (f) { return !isApkg(f); });
    S.busy = true;
    progressScreen("Reading your cards…", "Opening files…", null, "jp");
    if (apkg.length) {
      LCFiles.need("zip").then(function () {
        return apkg.reduce(function (p, f, i) {
          return p.then(function (list) { setProgress("Opening " + f.name + " (" + (i + 1) + " of " + apkg.length + ")…", 0.1 + 0.2 * i / apkg.length, "jp"); return LCAnki.read(f).then(function (r) { r.name = f.name; return list.concat([r]); }); });
        }, Promise.resolve([]));
      }).then(function (pkgs) { chooseDecks(pkgs, rest, text, side, batch, level); }, function (e) {
        S.busy = true;
        shell('<div class="card"><h1>That didn\'t work</h1><p class="error">Couldn\'t open that Anki file (' + esc((e && e.message) || "error") + '). If it keeps happening, export again from Anki with <b>Support older Anki versions</b> ticked.</p><div class="row"><button class="btn" data-go="add">Back</button></div></div>');
      });
      return;
    }
    importFrom(rest, text, side, batch, level, []);
  }
  function isApkg(f) { return /\.(apkg|colpkg)$/i.test(f.name); }
  /** Anki package: choose decks, then turn its cards into drafts that keep their schedule. */
  function chooseDecks(pkgs, rest, text, side, batch, level) {
    var decks = [];
    pkgs.forEach(function (p, pi) { p.decks.forEach(function (d) { decks.push({ key: pi + ":" + d.id, name: d.name, count: d.count }); }); });
    var all = [].concat.apply([], pkgs.map(function (p) { return p.cards; }));
    var nNew = all.filter(function (c) { return c.sched.state === "new"; }).length, nSus = all.filter(function (c) { return c.suspended; }).length, fsrs = pkgs.some(function (p) { return p.fsrs; });
    S.busy = true;
    var html = '<div class="card"><h1>Import from Anki</h1><p class="muted">' + all.length + " cards: " + (all.length - nNew) + " you've studied and " + nNew + " new. " +
      (fsrs ? "Anki was using FSRS, so your memory data comes across as it is." : "Your Anki intervals are turned into FSRS memory data, so cards stay roughly on the same schedule.") + "</p>";
    html += '<label class="field"><span>Which decks?</span></label><div class="choices">' + decks.map(function (d) {
      return '<label class="choice"><input type="checkbox" data-deck="' + esc(d.key) + '"' + (d.count ? " checked" : "") + "><span><b>" + esc(d.name) + "</b><small>" + d.count + " cards</small></span></label>";
    }).join("") + "</div>";
    if (nSus) html += '<label class="field"><span>You suspended ' + nSus + " card" + (nSus === 1 ? "" : "s") + ' in Anki. What should happen to ' + (nSus === 1 ? "it" : "them") + '?</span><select id="ak-sus"><option value="skip">Leave them out</option><option value="keep">Import them too</option></select></label>';
    html += '<p class="small muted" style="margin-top:10px">Each card keeps when it\'s next due in Anki. You can change that for any card on the next screen.</p>';
    html += '<div class="row"><button class="btn" id="ak-go">Continue</button><button class="btn ghost" data-go="add">Cancel</button></div></div>';
    shell(html);
    document.getElementById("ak-go").addEventListener("click", function () {
      var pick = {}; $app.querySelectorAll("[data-deck]").forEach(function (b) { if (b.checked) pick[b.getAttribute("data-deck")] = 1; });
      var sus = document.getElementById("ak-sus"), skipSus = sus ? sus.value === "skip" : false, drafts = [], noText = 0;
      pkgs.forEach(function (p, pi) {
        var basicSeen = {};
        p.cards.forEach(function (c) {
          if (!pick[pi + ":" + c.did] || (skipSus && c.suspended)) return;
          var a = htmlToPlain(c.fields[0] || ""), b = htmlToPlain(c.fields[1] || ""), d;
          if (/\{\{c\d+::/.test(a)) {
            var n = String(c.ord + 1), ans = "", hint = "";
            var front = a.replace(/\{\{c(\d+)::(.*?)(?:::(.*?))?\}\}/g, function (_, k, x, h) { if (k === n && !ans) { ans = x; hint = h || ""; return "{{c1::" + x + "}}"; } return x; });
            if (!ans) { noText++; return; }
            d = normDraft({ word: ans, meaning: hint, card_type: "cloze", front: front, back: b, clue: hint }, "anki");
          } else if ((d = gapToCloze(a, b))) {
            d.level = "anki";
          } else {
            var w = side === "back" ? b : a, mn = side === "back" ? a : b;
            if (!w) { noText++; return; }
            if (basicSeen[c.nid] != null) { var prev = drafts[basicSeen[c.nid]]; if (c.reps > (prev._reps || 0)) { prev.sched = c.sched; prev._reps = c.reps; } return; }
            d = normDraft({ word: w, meaning: mn, card_type: "basic" }, "anki"); d._reps = c.reps; basicSeen[c.nid] = drafts.length;
          }
          d.sched = c.sched; drafts.push(d);
        });
      });
      var skipped = noText ? [{ name: noText + " card(s)", reason: "only pictures or sound, no text" }] : [];
      progressScreen("Reading your cards…", "Getting your cards ready…", null, "jp");
      importFrom(rest, text, side, batch, level, drafts, skipped);
    });
  }
  function importFrom(files, text, side, batch, level, preset, presetSkipped) {
    LCFiles.readAll(files, 0, function (i, n, name) { setProgress("Opening " + name + "…", i / n * 0.3, "jp"); }).then(function (read) {
      var drafts = [];
      [text].concat(read.texts.map(function (t) { return t.text; })).forEach(function (t) { if (t && t.trim()) drafts = drafts.concat(parseCardText(t, side)); });
      drafts.forEach(function (d) { d.level = level; });
      drafts = (preset || []).concat(drafts);
      read.skipped = (presetSkipped || []).concat(read.skipped);
      if (!drafts.length) throw { code: "nocards", skipped: read.skipped };
      return fillMeanings(drafts).then(function () {
        S.files = [];
        S.job = { meta: { id: Date.now(), created: new Date().toISOString(), stage: "preview", mode: "import", batch: batch, level: level, knownOnly: false, skipped: read.skipped, already: [], fresh: [], round: 0, nChunks: 0, note: "" }, drafts: drafts, texts: [], images: null };
        saveJobDrafts(0); S.busy = false; render();
      });
    }).catch(function (e) {
      S.busy = true;
      var msg = e && e.code === "nocards" ? "Couldn't find any cards in that. Use a plain-text export with the front and back separated by a tab or a comma, one card per line." : "Couldn't read that (" + ((e && (e.code || e.message)) || "error") + ").";
      shell('<div class="card"><h1>That didn\'t work</h1><p class="error">' + esc(msg) + '</p><div class="row"><button class="btn" data-go="add">Back</button></div></div>');
    });
  }

  // ---- checking the new cards before saving ----
  function viewPreview() {
    var m = S.job.meta, drafts = S.job.drafts, imp = m.mode === "import", knownOnly = !!m.knownOnly;
    var keyOf = imp ? function (w) { return norm(w); } : wordKey;
    var existing = {}; cardList().forEach(function (c) { var k = keyOf(c.word); (existing[k] = existing[k] || []).push(c); });
    var dupes = [], seen = {};
    var kept = drafts.filter(function (d) {
      var k = keyOf(d.word), key = imp ? k + "|" + norm(d.front) : k;
      if (!k || seen[key]) return false; seen[key] = 1;
      var ex = existing[k];
      d.upgrade = "";
      if (!ex) return true;
      if (imp) {
        var knownOne = ex.filter(function (c) { return c.state === "known"; })[0];
        if (knownOne && d.card_type !== "known") { d.upgrade = knownOne.id; return true; }
        if (!ex.some(function (c) { return norm(c.front) === norm(d.front); })) return true;
      }
      dupes.push(d.word); return false;
    });
    if (kept.length !== drafts.length) {
      S.job.drafts = drafts = kept;
      if (dupes.length) m.already = (m.already || []).concat(dupes);
      saveJobDraftsSoon();
    }
    if (!knownOnly && !imp) checkCards(drafts);
    S.busy = true;
    var html = '<div class="card"><h1>' + (knownOnly ? drafts.length + " word" + (drafts.length === 1 ? "" : "s") + " to add" : drafts.length + (imp ? " cards to import" : " new card" + (drafts.length === 1 ? "" : "s"))) + "</h1>";
    html += '<p class="small muted">' + esc(m.batch) + " · saved here until you save or discard them, even if you close the page.</p>";
    if (m.note) html += '<p class="muted">' + esc(m.note) + "</p>";
    var known = m.already || [];
    if (known.length) html += '<p class="small muted">Already in your words, so no new cards for: ' + esc(known.slice(0, 40).join(", ")) + (known.length > 40 ? " and " + (known.length - 40) + " more" : "") + "</p>";
    if (m.skipped && m.skipped.length) html += '<p class="small error">Couldn\'t read: ' + esc(m.skipped.map(function (s) { return s.name + " (" + s.reason + ")"; }).join("; ")) + "</p>";
    var anyAnki = drafts.some(function (d) { return d.sched; }), CAP = 200;
    if (!knownOnly && drafts.length > 1) html += '<div class="row" style="margin:6px 0 10px;align-items:center;gap:8px"><span class="small muted">Set all to</span><select class="mini" id="pv-all"><option value="">…</option>' + levelOptions("", true, false, anyAnki) + "</select></div>";
    if (drafts.length > CAP) html += '<p class="small muted">Showing the first ' + CAP + " of " + drafts.length + ". All " + drafts.length + " will be saved.</p>";
    html += '<div class="list">' + drafts.slice(0, CAP).map(function (d, i) {
      if (i === S.editingDraft) return '<div class="item" id="ed-slot"></div>';
      var body = knownOnly || d.card_type === "known" ? "" : d.card_type === "cloze" ? '<div style="margin-top:4px">' + renderCloze(d.front, true) + '</div><div class="small muted">' + esc(d.back) + "</div>" : '<div class="small muted">Basic card</div>';
      var flags = "";
      if (d.upgrade) flags += '<div class="small muted">Replaces this known word with a card.</div>';
      if (d.level === "anki" && d.sched) flags += '<div class="small muted">From Anki: ' + (d.sched.state === "new" ? "new card" : "next review " + esc(fmtDate(d.sched.due))) + "</div>";
      if (!d.meaning) flags += '<div class="flag">No meaning yet. Tap Edit to add one.</div>';
      if (d._issues && d._issues.length) flags += '<div class="flag">⚠ ' + esc(d._issues.join("; ")) + "</div>";
      if (d._unknown && d._unknown.length) flags += '<div class="flag">Words you may not know yet: ' + esc(d._unknown.join(", ")) + "</div>";
      if (d.notes && d.card_type !== "known") flags += '<div class="small muted">' + esc(d.notes) + "</div>";
      var acts = (knownOnly ? "" : '<select class="mini" data-lv="' + i + '" title="How well you know it">' + levelOptions(d.level, true, false, !!d.sched) + "</select>") +
        '<button class="mini" data-ed="' + i + '">Edit</button><button class="x" data-rm="' + i + '" title="Remove">✕</button>';
      return '<div class="item"><div class="head"><span><span class="word">' + esc(d.word) + '</span> <span class="muted">' + esc(d.meaning) + '</span></span><span class="acts">' + acts + "</span></div>" + body + flags + "</div>";
    }).join("") + "</div>";
    if (!drafts.length) html += '<p class="muted">Nothing new to add.</p>';
    html += '<div class="error" id="d-err" hidden></div><div class="row">' + (drafts.length ? '<button class="btn" id="d-save">Save ' + drafts.length + (knownOnly ? " word" : " card") + (drafts.length === 1 ? "" : "s") + "</button>" : '<button class="btn" id="d-done">Done</button>') + '<button class="btn ghost danger" id="d-discard">Discard</button></div></div>';
    shell(html);
    $app.querySelectorAll("[data-rm]").forEach(function (b) {
      b.addEventListener("click", function () {
        var i = +b.getAttribute("data-rm"), job = S.job, d = job.drafts.splice(i, 1)[0];
        S.editingDraft = null; saveJobDraftsSoon(); render();
        toast("Removed " + d.word + ".", function () {
          if (S.job !== job) return;
          job.drafts.splice(Math.min(i, job.drafts.length), 0, d); saveJobDraftsSoon();
          if (S.view === "add") render();
        });
      });
    });
    $app.querySelectorAll("[data-lv]").forEach(function (sel) { sel.addEventListener("change", function () { S.job.drafts[+sel.getAttribute("data-lv")].level = sel.value; saveJobDraftsSoon(); }); });
    $app.querySelectorAll("[data-ed]").forEach(function (b) { b.addEventListener("click", function () { S.editingDraft = +b.getAttribute("data-ed"); render(); }); });
    var all = document.getElementById("pv-all");
    if (all) all.addEventListener("change", function () { if (!all.value) return; S.job.drafts.forEach(function (d) { if (all.value !== "anki" || d.sched) d.level = all.value; }); saveJobDraftsSoon(); render(); });
    if (S.editingDraft != null && document.getElementById("ed-slot")) {
      var idx = S.editingDraft;
      openEditor(document.getElementById("ed-slot"), drafts[idx], knownOnly || drafts[idx].card_type === "known", function (f) {
        Object.assign(S.job.drafts[idx], f); S.editingDraft = null; saveJobDraftsSoon(); render();
      }, function () { S.editingDraft = null; render(); });
      document.getElementById("ed-slot").scrollIntoView({ block: "center" });
    }
    var dd = document.getElementById("d-done"); if (dd) dd.addEventListener("click", function () { clearJob(); go("add"); });
    armDiscard("d-discard");
    var save = document.getElementById("d-save");
    if (save) save.addEventListener("click", saveFromPreview);
  }

  function saveFromPreview() {
    var m = S.job.meta, drafts = S.job.drafts.slice(), t = today(), base = maxIdNum() + 1, k = 0;
    var btn = document.getElementById("d-save"); btn.disabled = true;
    var cards = drafts.map(function (d) {
      var lv = m.knownOnly ? "known" : (d.level || "new"), known = lv === "known";
      var sch = known ? { state: "known", due: "", stability: null, difficulty: null, reps: 0, lapses: 0, last_review: "" }
        : lv === "anki" && d.sched && d.sched.state === "review" ? { state: "review", stability: d.sched.stability, difficulty: d.sched.difficulty, reps: d.sched.reps || 0, lapses: d.sched.lapses || 0, last_review: d.sched.last_review, due: d.sched.due }
        : startSchedule(lv === "anki" ? "new" : lv, t);
      var id = d.upgrade && S.cards[d.upgrade] ? d.upgrade : "c" + String(base + (k++)).padStart(5, "0");
      return Object.assign({ id: id, word: d.word, meaning: d.meaning, card_type: known ? "known" : d.card_type,
        front: known ? "" : d.front || "", back: known ? "" : d.back || "", notes: known ? "" : d.notes || "", clue: known ? "" : d.clue || "",
        batch: m.batch, source: m.mode === "import" ? (d.sched ? "anki" : "import") : "", tags: "", added: t, start_level: known || lv === "new" || lv === "anki" ? "" : lv }, sch);
    });
    pool(cards, function (c) { return saveCard(c); }, 4, function (d, n) { btn.textContent = "Saving " + d + " of " + n + "…"; })
      .then(function () {
        var batch = m.batch, knownOnly = m.knownOnly;
        clearJob(); S.editingDraft = null; S.busy = true; S.addLevel = "new";
        var nNew = cards.filter(function (c) { return c.state === "new"; }).length, nLater = cards.filter(function (c) { return c.state === "review"; }).length, nKnown = cards.length - nNew - nLater;
        var nAnki = cards.filter(function (c) { return c.source === "anki" && c.state === "review"; }).length;
        var parts = [];
        if (nNew) parts.push(nNew + " new (they'll come in at your daily new-card limit)");
        if (nAnki) parts.push(nAnki + " kept their Anki schedule");
        if (nLater - nAnki > 0) parts.push((nLater - nAnki) + " scheduled for later, based on how well you know them");
        if (nKnown) parts.push(nKnown + " added as known words (no cards)");
        var ms = pendingMilestone();
        if (ms && ms.kind !== "words") ms = null;
        if (ms) markMilestone(ms).catch(function () {});
        shell((ms ? celebrateCard(ms, true) : "") + '<div class="card"><h1>' + cards.length + (knownOnly ? " words added" : " words saved") + '</h1><p class="muted">' +
          (knownOnly ? "They'll be used in your fill-in-the-blank sentences from now on." : esc(parts.join("; ")) + ".") + "</p><div class=\"row\">" +
          (knownOnly ? "" : '<button class="btn" data-go="review">Review now</button>') + '<button class="btn ghost" data-go="add">Add more</button>' +
          (knownOnly ? "" : '<button class="btn ghost" id="d-export">Export these</button>') + "</div></div>");
        var ex = document.getElementById("d-export");
        if (ex) ex.addEventListener("click", function () { S.exportBatch = batch; go("words"); });
        autoBackup();
      }, function (e) {
        // Saved ones drop out of the list automatically next time it's drawn.
        render();
        var err = document.getElementById("d-err");
        if (err) { err.hidden = false; err.textContent = e && e.code === "quota_exceeded" ? "Rotelo is full. Delete some words first." : "Some cards didn't save. The ones that did are gone from this list. Tap Save to try the rest."; }
      });
  }

  // ----------------------------------------------------------- review --
  var R = null;
  function flipMode() { return S.profile && S.profile.answer_mode === "flip"; }
  function viewReview() {
    var due = dueCards().all;
    if (!due.length) {
      var t = today(), future = studyCards().filter(function (c) { return c.state === "review" && c.due > t; }).map(function (c) { return c.due; }).sort();
      shell('<div class="card"><h1>Nothing due</h1><p class="muted">' + (future.length ? "Your next review is " + fmtDate(future[0]) + "." : "Add some words to get started.") + '</p><div class="row"><button class="btn" data-go="add">Add words</button></div></div>');
      return;
    }
    R = { offset: S.days[today()] || 0, queue: due.map(function (c) { return Object.assign({}, c); }), pos: 0, practice: [], results: [], revealed: false, busy: false, hinted: false };
    S.busy = true;
    showCard();
  }
  /** Fill-in-the-blank card asked the other way: show the whole sentence, answer with its meaning. */
  function sentenceMode(c) { return c.card_type === "cloze" && !!c.back && basicDir(c) === "recognition"; }
  function expected(card) {
    if (sentenceMode(card)) return card.back;
    if (card.card_type === "cloze") return (clozeParts(card.front) || {}).answer || card.word;
    return basicDir(card) === "recognition" ? (card.back || card.meaning) : (card.front || card.word);
  }
  /** Edit distance, for forgiving small spelling slips. */
  function lev(a, b) {
    if (a === b) return 0;
    var prev = [], cur = [];
    for (var j = 0; j <= b.length; j++) prev[j] = j;
    for (var i = 1; i <= a.length; i++) {
      cur = [i];
      for (var k = 1; k <= b.length; k++) cur[k] = Math.min(prev[k] + 1, cur[k - 1] + 1, prev[k - 1] + (a[i - 1] === b[k - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[b.length];
  }
  /** Close enough to count: one slip in 5-8 letters, two in longer answers. Short words must be exact (sin/son are different words). */
  function closeSpelling(given, target) {
    var g = norm(given), t = norm(target), n = t.replace(/\s/g, "").length;
    var tol = n <= 4 ? 0 : n <= 8 ? 1 : 2;
    return tol > 0 && lev(g, t) <= tol;
  }
  function judge(given, target) {
    if (!given) return null;
    var g = norm(given, true), t = norm(target, true);
    if (g === t) return "right";
    if (norm(given) === norm(target)) return "almost";
    if (closeSpelling(given, target)) return "almost";
    if (g === t.replace(/^(el|la|los|las|un|una|le|les|l|der|die|das|il|lo|gli|o|a|os|as)\s+/, "")) return "almost";
    return "wrong";
  }
  function reviewFrame(inner) {
    var graded = R.queue.filter(function (c) { return !c.practice; }).length;
    var card = R.queue[R.pos];
    var off = R.offset || 0, total = off + graded;
    var meta = card && card.practice ? "Practice on a missed word (not graded)" : "Card " + (off + Math.min(R.pos + 1, graded)) + " of " + total + " today";
    var undo = R.last ? '<button class="link" id="r-undo" title="Undo your last answer (U)">↶ Undo “' + esc(R.last.word) + "”</button>" : "";
    shell('<div class="row" style="margin:0;justify-content:space-between;gap:12px"><span class="muted small">' + meta + '</span><span class="row" style="margin:0;gap:14px">' + undo + '<button class="link" id="r-stop">Finish</button></span></div><div class="bar"><span style="width:' + ((off + Math.min(R.pos, graded)) / total * 100) + '%"></span></div><div class="card" id="r-card">' + inner + "</div>");
    document.getElementById("r-stop").addEventListener("click", function () { finishReview(true); });
    var ub = document.getElementById("r-undo"); if (ub) ub.addEventListener("click", undoRate);
  }
  function showCard() {
    R.revealed = false; R.busy = false; R.hinted = false; R.given = null; R.editing = false;
    var c = R.queue[R.pos], html = "";
    var pre = c.practice ? "Practice · " : c.state === "new" ? "New · " : "";
    if (c.card_type === "cloze" && sentenceMode(c)) {
      html += '<div class="tag">' + pre + 'What does this mean?</div><p class="prompt">' + renderCloze(c.front, true) + "</p>";
      html += c.meaning ? '<div class="hints"><button class="link" id="r-clue">What does the highlighted part mean?</button></div><p class="muted" id="r-cluetext" hidden><b>' + esc(clozeParts(splitFront(c.front).front) ? clozeParts(splitFront(c.front).front).answer : c.word) + "</b> = " + esc(c.meaning) + "</p>" : "";
    } else if (c.card_type === "cloze") {
      var clue = c.clue || splitFront(c.front).clue || c.meaning;
      html += '<div class="tag">' + pre + 'Fill the gap</div><p class="prompt">' + renderCloze(c.front, false) + "</p>";
      html += '<div class="hints">' + (clue ? '<button class="link" id="r-clue">Clue</button>' : "") + (c.back ? '<button class="link" id="r-hint">Translation</button>' : "") + "</div>" +
        '<p class="muted" id="r-cluetext" hidden>Clue: <b>' + esc(clue) + '</b></p><p class="muted" id="r-trans" hidden>' + esc(c.back) + "</p>";
    } else if (basicDir(c) === "recognition") {
      html += '<div class="tag">' + pre + 'What does this mean?</div><p class="prompt"><b>' + esc(c.front || c.word) + "</b></p>";
    } else {
      html += '<div class="tag">' + pre + 'How do you say…</div><p class="prompt"><b>' + esc(c.back || c.meaning) + "</b></p>";
    }
    if (!flipMode()) html += '<input type="text" id="r-typed" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="' + (c.card_type === "cloze" && sentenceMode(c) ? "Type what it means (optional)" : "Type your answer (optional)") + '" style="margin-top:14px">';
    html += '<div class="row"><button class="btn" id="r-reveal">' + (flipMode() ? "Flip" : "Show answer") + '</button></div><div class="keys">' + (flipMode() ? "Space or Enter flips" : "Enter shows the answer") + " · then 1–4 to rate</div>";
    reviewFrame(html);
    var hint = document.getElementById("r-hint");
    if (hint) hint.addEventListener("click", function () { R.hinted = true; document.getElementById("r-trans").hidden = false; hint.hidden = true; });
    var clueB = document.getElementById("r-clue");
    if (clueB) clueB.addEventListener("click", function () { R.hinted = true; document.getElementById("r-cluetext").hidden = false; clueB.hidden = true; });
    document.getElementById("r-reveal").addEventListener("click", reveal);
    var typed = document.getElementById("r-typed");
    if (typed) {
      typed.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); reveal(); } });
      if (window.matchMedia("(hover: hover)").matches) typed.focus();
    }
  }
  function reveal() {
    if (R.revealed) return;
    R.revealed = true;
    if (R.given == null) R.given = ((document.getElementById("r-typed") || {}).value || "").trim();
    var c = R.queue[R.pos], given = R.given;
    var target = expected(c), verdict = sentenceMode(c) ? null : judge(given.trim(), target), html = '<div class="tag">Answer</div>';
    if (sentenceMode(c)) {
      html += '<p class="prompt">' + esc(c.back) + '</p><p class="muted">' + renderCloze(c.front, true) + (c.meaning ? " · <b>" + esc(c.word) + "</b> = " + esc(c.meaning) : "") + "</p>";
      if (given) html += '<div class="check almost">You wrote: “' + esc(given) + '”. Compare it with the answer, then rate yourself.</div>';
    } else if (c.card_type === "cloze") html += '<p class="prompt">' + renderCloze(c.front, true) + "</p>" + (c.back ? '<p class="muted">' + esc(c.back) + "</p>" : "");
    else html += '<p class="prompt"><b>' + esc(target) + '</b></p><p class="muted">' + esc(basicDir(c) === "recognition" ? (c.front || c.word) : (c.back || c.meaning)) + "</p>";
    if (verdict) html += '<div class="check ' + verdict + '">' + (verdict === "right" ? "✓ You typed it right" : verdict === "almost" ? "Almost: you typed “" + esc(given) + "” (check the spelling, accents or article)" : "✗ You typed “" + esc(given) + "”") + "</div>";
    if (c.notes) html += '<div class="note">' + esc(c.notes) + "</div>";
    if (!c.practice) {
      var pv = FSRS.previews(c, today()), names = { 1: "Again", 2: "Hard", 3: "Good", 4: "Easy" };
      html += '<div class="rates">' + [1, 2, 3, 4].map(function (r) { return '<button class="rate" data-r="' + r + '"><b>' + names[r] + "</b><small>" + pv[r] + "</small></button>"; }).join("") + '</div><div class="keys">1 Again · 2 Hard · 3 Good · 4 Easy</div>';
    } else html += '<div class="row"><button class="btn" id="r-next">Next</button></div>';
    html += '<div class="error" id="r-err" hidden></div><div style="text-align:right;margin-top:8px"><button class="link small" id="r-edit">Edit this card</button></div>';
    document.getElementById("r-card").innerHTML = html;
    document.getElementById("r-edit").addEventListener("click", function () {
      R.editing = true;
      var base = S.cards[c.id] || c;
      function back() { R.editing = false; R.revealed = false; reveal(); }
      openEditor(document.getElementById("r-card"), base, base.state === "known", function (f) {
        return updateCard(c.id, f).then(function () { Object.assign(c, f); back(); });
      }, back);
    });
    var suggest = verdict === "right" ? (R.hinted ? 2 : 3) : verdict === "almost" ? 2 : verdict === "wrong" ? 1 : 0;
    document.querySelectorAll(".rate").forEach(function (b) { if (+b.dataset.r === suggest) b.classList.add("suggest"); b.addEventListener("click", function () { rate(+b.dataset.r); }); });
    var nx = document.getElementById("r-next"); if (nx) { nx.addEventListener("click", advance); nx.focus(); }
  }
  function rate(g) {
    var c = R.queue[R.pos];
    if (R.busy || R.editing || !R.revealed || c.practice) return;
    R.busy = true;
    document.querySelectorAll(".rate").forEach(function (b) { b.disabled = true; });
    var cur = S.cards[c.id] || c, res = FSRS.schedule(cur, g, today());
    var fields = { state: res.state, stability: res.stability, difficulty: res.difficulty, reps: res.reps, lapses: res.lapses, last_review: res.last_review, due: res.due,
      last_grade: g, right_run: g >= 3 ? (cur.right_run || 0) + 1 : 0 };
    var before = {};
    Object.keys(fields).forEach(function (k) { before[k] = cur[k] === undefined ? null : cur[k]; });
    var snapshot = { pos: R.pos, id: c.id, word: c.word, g: g, before: before, queue: R.queue.slice(), practice: R.practice.slice() };
    updateCard(c.id, fields).then(function () {
      R.last = snapshot;
      R.results.push({ card: c, rating: g });
      queueDay(g, c.id);
      if (g === 1) R.practice.push(c);
      advance();
    }, function () {
      R.busy = false;
      document.querySelectorAll(".rate").forEach(function (b) { b.disabled = false; });
      var e = document.getElementById("r-err"); e.hidden = false; e.textContent = "Couldn't save that answer. Check your connection and tap again.";
    });
  }
  /** Undo the last rating: the card goes back to how it was, the day's tally drops by one, and you see the card again. */
  function undoRate() {
    var u = R && R.last;
    if (!u || R.busy || R.done) return;
    R.busy = true;
    updateCard(u.id, u.before).then(function () {
      unqueueDay(u.g, u.id);
      R.results.pop(); R.queue = u.queue; R.practice = u.practice; R.pos = u.pos; R.last = null;
      showCard();
    }, function () {
      R.busy = false;
      toast("Couldn't undo that. Check your connection and try again.");
    });
  }
  function advance() {
    R.pos += 1;
    if (R.pos === R.queue.length && R.practice.length) {
      R.queue = R.queue.concat(R.practice.map(function (c) { return Object.assign({}, c, { practice: true }); })); R.practice = [];
    }
    if (R.pos < R.queue.length) showCard(); else finishReview(false);
  }
  function finishReview(early) {
    if (!R || R.done) return;
    R.done = true; S.busy = true; // keep the summary on screen
    var res = R.results, n = res.length;
    var missed = res.filter(function (x) { return x.rating === 1; }), hard = res.filter(function (x) { return x.rating === 2; });
    if (!n) { go("home"); return; }
    var tally = { reviewed: n, again: missed.length, hard: hard.length, good: res.filter(function (x) { return x.rating === 3; }).length, easy: res.filter(function (x) { return x.rating === 4; }).length, missed: missed.map(function (x) { return x.card.id; }) };
    var html = '<div class="card center"><div class="tag">' + (early ? "Finished early" : "All done") + '</div><div class="big-num">' + (n - missed.length) + " / " + n + '</div><p class="muted">remembered</p></div>';
    html += '<div class="card"><div class="tag">Missed</div>' + (missed.length ? missed.map(function (x) { return "<div><b>" + esc(x.card.word) + '</b> <span class="muted">' + esc(x.card.meaning) + "</span></div>"; }).join("") : '<p class="muted">Nothing. Clean sweep.</p>') +
      (hard.length ? '<p class="small muted" style="margin-top:8px">Hard: ' + esc(hard.map(function (x) { return x.card.word; }).join(", ")) + "</p>" : "") +
      '<div id="r-coach"></div><div class="row"><button class="btn" data-go="home">Done</button></div></div>';
    shell(html);
    autoBackup();
    if (missed.length && S.sample) coachSays("r-coach", [
      "You're a friendly, concise language coach. " + learnerLine(),
      "They just reviewed " + n + " flashcards and remembered " + (n - missed.length) + ".",
      "Missed: " + missed.map(function (x) { return x.card.word + " (" + x.card.meaning + ")" + (x.card.card_type === "cloze" ? " in: " + x.card.front.replace(/\{\{c\d+::(.*?)(::.*?)?\}\}/, "[$1]") : ""); }).join("; "),
      hard.length ? "Hard: " + hard.map(function (x) { return x.card.word; }).join(", ") : "",
      "Write 2-4 short lines of plain text, no markdown: for each missed word, one memory hook or a contrast with a word it's easily confused with. If there's nothing good to say about one, skip it. End with nothing else."
    ].filter(Boolean).join("\n"), "quick");
  }

  function coachSays(elId, prompt, tier, onDone) {
    var el = document.getElementById(elId);
    if (!el || !S.sample) return;
    el.innerHTML = '<div class="coach-says"><div class="tag">From Rotelo</div><span class="thinking" id="' + elId + '-t">Thinking…</span></div>';
    var t = document.getElementById(elId + "-t");
    S.sample(prompt, { modelTier: tier || "default", cache: false, onText: function (u) { t.className = ""; t.textContent = u.text; } })
      .then(function (r) { t.className = ""; t.textContent = r.text; if (onDone) onDone(r.text); },
        function (e) { if (e && e.text) { t.className = ""; t.textContent = e.text; } else { t.className = "small muted"; t.textContent = sampleError(e); } });
  }

  // ------------------------------------------------- personalised quiz --
  var Q = null;
  function quizTabs(on) {
    return '<div class="seg"><button data-qtab="new" class="' + (on === "new" ? "on" : "") + '">New quiz</button><button data-qtab="past" class="' + (on === "past" ? "on" : "") + '">Previous quizzes</button></div>';
  }
  function wireQuizTabs() {
    $app.querySelectorAll("[data-qtab]").forEach(function (b) { b.addEventListener("click", function () { S.quizTab = b.getAttribute("data-qtab"); S.quizOpen = null; window.scrollTo(0, 0); render(); }); });
  }
  function viewQuiz() {
    if (S.quizTab === "past") return viewPastQuizzes();
    var pending = Object.keys(S.quizzes).map(function (k) { return S.quizzes[k]; }).sort(function (a, b) { return (b.created || "") < (a.created || "") ? -1 : 1; });
    if (pending.length) {
      var q = pending[0], at = q.progress && q.progress.i ? q.progress.i : 0, nq = (q.questions || []).length;
      shell(quizTabs("new") + '<div class="card"><h1>' + esc(q.title || "Your personalised quiz") + '</h1><p class="muted">' + (q.focus ? "Focus: " + esc(q.focus) + ". " : "") + nq + " questions." +
        (at ? " You've answered " + at + " so far." : " Claude made this one for you.") + '</p><div class="row"><button class="btn" id="c-start">' + (at ? "Continue" : "Start") + "</button>" +
        (at ? '<button class="btn ghost" id="c-restart">Start again</button>' : "") + '<button class="btn ghost" id="c-new">Make a different one</button></div></div>');
      wireQuizTabs();
      document.getElementById("c-start").addEventListener("click", function () { runQuiz(q); });
      var rs = document.getElementById("c-restart");
      if (rs) rs.addEventListener("click", function () { q.progress = null; S.db.doc("quizzes/" + q.id).update({ progress: null }).catch(function () {}); runQuiz(q); });
      document.getElementById("c-new").addEventListener("click", function () { S.quizzes = {}; S.db.doc("quizzes/" + q.id).update({ status: "skipped" }).catch(function () {}); askHardest(); });
      return;
    }
    askHardest();
  }
  function askHardest() {
    var last = S.checkins.length ? S.checkins[S.checkins.length - 1] : null;
    var weak = weakCards(4).map(function (c) { return c.word; });
    var html = quizTabs("new") + '<div class="card"><h1>Personalised quiz</h1><p class="muted">What\'s been hardest to remember lately? Words, verb endings, gender, little linking words, phrases that come out wrong… anything. Claude builds a quiz around it.</p>';
    if (weak.length) html += '<p class="small muted">Your cards say these keep tripping you up: ' + esc(weak.join(", ")) + ".</p>";
    html += '<textarea id="c-hard" placeholder="e.g. ser vs estar, and I keep forgetting todavía">' + esc(S.quizPrefill || "") + "</textarea>";
    S.quizPrefill = "";
    if (!S.sample) html += '<p class="error">Claude isn\'t available on this page right now, so it can\'t build a quiz. You can also ask for one in a chat with Claude.</p>';
    html += '<div class="error" id="c-err" hidden></div><div class="row"><button class="btn" id="c-build"' + (S.sample ? "" : " disabled") + '>Build my quiz</button></div></div>';
    shell(html);
    wireQuizTabs();
    document.getElementById("c-build").addEventListener("click", function () {
      if (!cardList().length) { var e = document.getElementById("c-err"); e.hidden = false; e.textContent = "Add some words first so the quiz has something to work with."; return; }
      buildQuiz(document.getElementById("c-hard").value.trim(), last && last.note);
    });
  }
  // ---- previous quizzes ----
  function quizWhen(q) { return q.finished || q.created || ""; }
  function scoreClass(score) { var m = /(\d+)\/(\d+)/.exec(score || ""); if (!m || !+m[2]) return ""; var r = m[1] / m[2]; return r >= 0.8 ? "good" : r >= 0.5 ? "warn" : "bad"; }
  function viewPastQuizzes() {
    if (!S.pastQuizzes) {
      shell(quizTabs("past") + '<div class="card"><p class="muted">Loading your quizzes…</p></div>'); wireQuizTabs();
      S.db.collection("quizzes").where("status", "==", "done").get().then(function (snap) {
        S.pastQuizzes = snap.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); }).sort(function (a, b) { return quizWhen(b) < quizWhen(a) ? -1 : 1; });
      }, function () { S.pastQuizzes = []; }).then(function () { if (S.view === "quiz" && S.quizTab === "past") render(); });
      return;
    }
    if (S.quizOpen) {
      var open = S.pastQuizzes.filter(function (q) { return q.id === S.quizOpen; })[0];
      if (open) return viewPastQuiz(open);
    }
    var html = quizTabs("past") + '<div class="card"><h1>Previous quizzes</h1>';
    if (!S.pastQuizzes.length) html += '<p class="muted">Quizzes you finish show up here, with your answers and Rotelo\'s notes.</p>';
    else html += '<div class="list">' + S.pastQuizzes.map(function (q) {
      var sc = (q.summary && q.summary.score) || "";
      return '<button class="item pq" data-pq="' + esc(q.id) + '"><div class="head"><span><b>' + esc(q.title || "Quiz") + '</b><div class="small muted">' + esc(fmtWhen(quizWhen(q))) + (q.focus ? " · " + esc(q.focus) : "") + "</div></span>" +
        '<span class="score ' + scoreClass(sc) + '">' + esc(sc) + " ›</span></div></button>";
    }).join("") + "</div>";
    html += "</div>";
    shell(html); wireQuizTabs();
    $app.querySelectorAll("[data-pq]").forEach(function (b) { b.addEventListener("click", function () { S.quizOpen = b.getAttribute("data-pq"); window.scrollTo(0, 0); render(); }); });
  }
  function viewPastQuiz(q) {
    var res = q.results || [], qs = q.questions || [], sc = (q.summary && q.summary.score) || "";
    var html = quizTabs("past") + '<div class="card"><button class="link" id="pq-back">‹ All quizzes</button><h1 style="margin-top:8px">' + esc(q.title || "Quiz") + "</h1>";
    html += '<p class="muted">' + esc(fmtWhen(quizWhen(q))) + (q.focus ? " · " + esc(q.focus) : "") + ' · <span class="score ' + scoreClass(sc) + '">' + esc(sc) + "</span></p>";
    if (q.hardest) html += '<div class="tag" style="margin-top:12px">What you said was hardest</div><p style="margin-top:2px">' + esc(q.hardest) + "</p>";
    if (q.feedback) html += '<div class="coach-says"><div class="tag">From Rotelo</div><div style="white-space:pre-line">' + esc(q.feedback) + "</div></div>";
    html += "</div>";
    var missedWords = [];
    html += '<div class="card"><h2>Questions</h2><div class="list">' + qs.map(function (x, i) {
      var r = res.filter(function (y) { return y.index === i; })[0], v = r ? r.verdict : "skipped";
      if (v === "wrong" || v === "almost") missedWords.push(x.word || x.answer);
      var mark = v === "right" ? '<span class="mark good">✓</span>' : v === "almost" ? '<span class="mark warn">≈</span>' : v === "wrong" ? '<span class="mark bad">✗</span>' : '<span class="mark">–</span>';
      var body = '<div>' + gapify(quizClue(x).prompt) + "</div>";
      if (r && v !== "right") body += '<div class="small">You put: <b>' + esc(r.given) + "</b></div>";
      if (v !== "right") body += '<div class="small">Answer: <b>' + esc(x.answer) + "</b></div>";
      if (x.explain) body += '<div class="small muted">' + esc(x.explain) + "</div>";
      return '<div class="item pqq">' + mark + '<div style="flex:1">' + body + "</div></div>";
    }).join("") + "</div>";
    if (missedWords.length) html += '<div class="row"><button class="btn" id="pq-again">Quiz me on the ones I missed</button></div>';
    html += "</div>";
    shell(html); wireQuizTabs();
    document.getElementById("pq-back").addEventListener("click", function () { S.quizOpen = null; render(); });
    var again = document.getElementById("pq-again");
    if (again) again.addEventListener("click", function () {
      S.quizPrefill = "Again: " + missedWords.filter(function (w, i, a) { return w && a.indexOf(w) === i; }).join(", "); S.quizTab = "new"; S.quizOpen = null; window.scrollTo(0, 0); render();
    });
  }
  function buildQuiz(hard, lastNote) {
    S.busy = true;
    var ctl = new AbortController();
    progressScreen("Building your quiz…", "Claude is writing questions around what you said, using only words you know. Up to a minute.", function () { ctl.abort(); });
    S.sample.json(quizPrompt(hard, lastNote), { signal: ctl.signal, cache: false }).then(function (q) {
      var qs = ((q && q.questions) || []).filter(function (x) { return x && x.prompt && x.answer; }).map(function (x) {
        return { type: ["mc", "blank", "type", "form"].indexOf(x.type) >= 0 ? x.type : "type", prompt: String(x.prompt), options: Array.isArray(x.options) ? x.options.map(String) : [],
          answer: String(x.answer), hint: String(x.hint || ""), accept: Array.isArray(x.accept) ? x.accept.map(String) : [], explain: String(x.explain || ""), card_id: String(x.card_id || ""), word: String(x.word || "") };
      });
      if (!qs.length) throw { code: "invalid_json" };
      var quiz = { title: String(q.title || lang() + " quiz"), focus: String(q.focus || ""), hardest: hard, created: new Date().toISOString(), status: "pending", source: "page", questions: qs };
      var id = "q-" + Date.now();
      if (hard) addCheckin("Hardest lately: " + hard).catch(function () {});
      return S.db.doc("quizzes/" + id).set(quiz).then(function () { quiz.id = id; runQuiz(quiz); });
    }).catch(function (e) {
      S.busy = false;
      if (e && e.code === "cancelled") return go("quiz");
      shell('<div class="card"><h1>That didn\'t work</h1><p class="error">' + esc(sampleError(e)) + '</p><div class="row"><button class="btn" data-go="quiz">Back</button></div></div>');
    });
  }
  function shuffle(a) { for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
  function runQuiz(quiz) {
    var pr = quiz.progress || {};
    Q = { quiz: quiz, qs: quiz.questions || [], i: pr.i || 0, results: (pr.results || []).slice(), answered: false, chosen: null, opts: [] };
    S.busy = true;
    showQuestion();
  }
  function quizFrame(inner) {
    shell('<div class="row" style="margin:0;justify-content:space-between"><span class="muted small">' + esc(Q.quiz.title || "Personalised quiz") + '</span><span class="muted small">' + Math.min(Q.i + 1, Q.qs.length) + " / " + Q.qs.length + '</span></div><div class="bar"><span style="width:' + (Q.i / Q.qs.length * 100) + '%"></span></div><div class="card" id="q-card">' + inner + "</div>");
  }
  /** Quiz clue: the question's hint, or English in brackets at the end of a gapped sentence (moved out of the sentence). */
  function quizClue(q) {
    var p = String(q.prompt || ""), clue = String(q.hint || "");
    if (/\{\{c\d+::|_{3,}/.test(p)) {
      var m = /\s*[(\[]([^()\[\]{}]*)[)\]]\s*([.!?…]*)\s*$/.exec(p);
      if (m && /\{\{c\d+::|_{3,}/.test(p.slice(0, m.index))) { clue = clue || m[1].trim(); p = p.slice(0, m.index) + (m[2] || ""); }
    }
    return { prompt: p, clue: clue };
  }
  function gapify(p) { return esc(p).replace(/\{\{c\d+::(.*?)\}\}/g, '<span class="gap">&nbsp;</span>').replace(/_{3,}/g, '<span class="gap">&nbsp;</span>'); }
  function showQuestion() {
    if (Q.i >= Q.qs.length) return finishQuiz();
    var q = Q.qs[Q.i]; Q.answered = false; Q.chosen = null;
    var opts = Q.opts[Q.i] || (Q.opts[Q.i] = shuffle((q.options || []).slice()));
    var qc = quizClue(q);
    var html = '<p class="prompt">' + gapify(qc.prompt) + "</p>";
    if (qc.clue) html += '<div class="hints"><button class="link" id="q-clue">Clue</button></div><p class="muted" id="q-cluetext" hidden>Clue: <b>' + esc(qc.clue) + "</b></p>";
    if ((q.type === "mc" || q.type === "form") && opts.length) html += '<div class="opts">' + opts.map(function (o, k) { return '<button class="opt" data-k="' + k + '">' + esc(o) + "</button>"; }).join("") + "</div>";
    else html += '<input type="text" id="q-ans" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Type your answer">';
    html += '<div id="q-fb"></div><div class="row"><button class="btn" id="q-go" disabled>Check</button></div>';
    quizFrame(html);
    var goBtn = document.getElementById("q-go"), input = document.getElementById("q-ans"), cb = document.getElementById("q-clue");
    if (cb) cb.addEventListener("click", function () { document.getElementById("q-cluetext").hidden = false; cb.hidden = true; });
    document.querySelectorAll(".opt").forEach(function (b) {
      b.addEventListener("click", function () { if (Q.answered) return; document.querySelectorAll(".opt").forEach(function (x) { x.classList.remove("chosen"); }); b.classList.add("chosen"); Q.chosen = opts[+b.dataset.k]; goBtn.disabled = false; });
    });
    if (input) {
      if (window.matchMedia("(hover: hover)").matches) input.focus();
      input.addEventListener("input", function () { goBtn.disabled = !input.value.trim(); });
      input.addEventListener("keydown", function (e) { if (e.key === "Enter" && !goBtn.disabled) { e.preventDefault(); goBtn.click(); } });
    }
    goBtn.addEventListener("click", function () { if (Q.answered) { Q.i++; showQuestion(); } else gradeQuestion(); });
  }
  function gradeQuestion() {
    var q = Q.qs[Q.i], input = document.getElementById("q-ans"), given = input ? input.value : Q.chosen;
    if (!given || !String(given).trim()) return;
    var targets = [q.answer].concat(q.accept || []), verdict = "wrong";
    var slip = "";
    if (targets.some(function (t) { return norm(t, true) === norm(given, true); })) verdict = "right";
    else if (targets.some(function (t) { return norm(t) === norm(given); })) { verdict = "almost"; slip = "accent"; }
    else if (input && targets.some(function (t) { return closeSpelling(given, t); })) { verdict = "almost"; slip = "spelling"; }
    Q.answered = true;
    Q.results.push({ index: Q.i, verdict: verdict, given: String(given) });
    S.db.doc("quizzes/" + Q.quiz.id).update({ progress: { i: Q.i + 1, results: Q.results } }).catch(function () {});
    if (input) input.disabled = true;
    var opts = Q.opts[Q.i] || q.options;
    document.querySelectorAll(".opt").forEach(function (b) { b.disabled = true; var v = opts[+b.dataset.k]; if (norm(v, true) === norm(q.answer, true)) b.classList.add("right"); else if (v === Q.chosen) b.classList.add("wrong"); });
    var head = verdict === "right" ? "Correct" : verdict === "almost" ? (slip === "accent" ? "Almost: check the accent. Answer: " : "Close enough: just a small spelling slip. Answer: ") + esc(q.answer) : "Not quite. Answer: " + esc(q.answer);
    document.getElementById("q-fb").innerHTML = '<div class="feedback ' + (verdict === "right" ? "good" : verdict === "almost" ? "warn" : "bad") + '"><b>' + head + "</b>" + (q.explain ? '<div class="explain">' + esc(q.explain) + "</div>" : "") + "</div>";
    var b = document.getElementById("q-go"); b.textContent = Q.i === Q.qs.length - 1 ? "See results" : "Next"; b.disabled = false; b.focus();
  }
  function finishQuiz() {
    S.busy = true; // keep the results on screen
    var right = 0, missed = [], slips = [];
    Q.results.forEach(function (r) {
      var q = Q.qs[r.index], item = { word: q.word || q.answer, answer: q.answer, given: r.given, explain: q.explain, prompt: q.prompt, card_id: q.card_id };
      if (r.verdict === "right") right++; else if (r.verdict === "almost") { right++; slips.push(item); } else missed.push(item);
    });
    var score = right + "/" + Q.results.length, t = today();
    var pulled = [];
    missed.concat(slips).forEach(function (m) {
      var c = m.card_id && S.cards[m.card_id];
      if (c && c.state === "review" && c.due > t) { pulled.push(c.word); updateCard(c.id, { due: t }).catch(function () {}); }
    });
    var summary = { score: score, missed: missed, accent_slips: slips, pulled_forward: pulled };
    S.db.doc("quizzes/" + Q.quiz.id).update({ status: "done", finished: new Date().toISOString(), results: Q.results, summary: summary }).catch(function () {});
    addCheckin("Quiz " + score + (Q.quiz.focus ? " (" + Q.quiz.focus + ")" : "") + ". Missed: " + (missed.map(function (m) { return m.word; }).join(", ") || "none")).catch(function () {});
    var html = '<div class="card center"><div class="tag">Quiz done</div><div class="big-num">' + score + "</div></div>";
    html += '<div class="card">' + (missed.length || slips.length ? '<div class="list">' + missed.concat(slips).map(function (m) {
      return '<div class="item"><b>' + esc(m.answer) + '</b>: you put “' + esc(m.given) + "”" + (slips.indexOf(m) >= 0 ? " (close enough)" : "") + (m.explain ? '<div class="small muted">' + esc(m.explain) + "</div>" : "") + "</div>";
    }).join("") + "</div>" : '<p>Clean sweep. Nice work.</p>');
    if (pulled.length) html += '<p class="small muted" style="margin-top:10px">Moved into today\'s review: ' + esc(pulled.join(", ")) + ".</p>";
    html += '<div id="q-coach"></div><div class="row">' + (pulled.length ? '<button class="btn" data-go="review">Review them now</button>' : "") + '<button class="btn ghost" data-go="home">Done</button></div></div>';
    shell(html);
    autoBackup();
    if (S.sample) coachSays("q-coach", [
      "You're a friendly, direct language coach giving a short review after a personalised quiz. " + learnerLine(),
      Q.quiz.hardest ? "They said they're finding this hardest: " + Q.quiz.hardest : "",
      "Quiz focus: " + (Q.quiz.focus || "mixed") + ". Score: " + score + ".",
      "Missed: " + (missed.map(function (m) { return "\"" + m.prompt + "\" answer " + m.answer + ", they put " + m.given; }).join("; ") || "none"),
      slips.length ? "Small accent or spelling slips (counted as right): " + slips.map(function (m) { return m.answer + " (they put " + m.given + ")"; }).join(", ") : "",
      "Write about five short lines of plain text, no markdown or bullets: the score in plain words; the PATTERN behind the misses (not a list of corrections); one concrete tip or rule of thumb; and what to focus on next in a few words."
    ].filter(Boolean).join("\n"), "default", function (text) {
      S.db.doc("quizzes/" + Q.quiz.id).update({ feedback: text }).catch(function () {});
    });
  }

  // ------------------------------------------------------------- words --
  function viewWords() {
    var all = cardList().sort(function (a, b) { return a.word.localeCompare(b.word); });
    var t = today();
    var batches = {}; studyCards().forEach(function (c) { if (c.batch) batches[c.batch] = (batches[c.batch] || "") < c.added ? c.added : batches[c.batch]; });
    var batchList = Object.keys(batches).sort(function (a, b) { return batches[a] < batches[b] ? 1 : -1; });
    var allBatches = {}; all.forEach(function (c) { if (c.batch) allBatches[c.batch] = (allBatches[c.batch] || 0) + 1; });
    var weakSet = {}; weakCards(100000).forEach(function (c) { weakSet[c.id] = 1; });
    var filters = [["all", "All"], ["new", "New cards"], ["due", "Due now"], ["studied", "Cards you've studied"], ["tricky", "Tricky right now"], ["known", "Known words (no card)"], ["cloze", "Fill-in-the-blank cards"], ["basic", "Basic cards"], ["nomeaning", "No meaning yet"]]
      .concat(Object.keys(allBatches).sort().map(function (b) { return ["b:" + b, "From: " + b + " (" + allBatches[b] + ")"]; }));
    if (!filters.some(function (f) { return f[0] === S.wordsF; })) S.wordsF = "all";
    var html = '<div class="card"><h1>Your words/phrases</h1>';
    html += '<p class="muted small">' + all.length + " words/phrases · " + studyCards().length + " with cards</p>";
    html += '<div class="filters"><input type="text" id="w-q" placeholder="Search" value="' + esc(S.wordsQ) + '"><select id="w-f">' + filters.map(function (f) { return '<option value="' + esc(f[0]) + '"' + (f[0] === S.wordsF ? " selected" : "") + ">" + esc(f[1]) + "</option>"; }).join("") + "</select></div>";
    html += '<div class="row" id="w-bulk" style="margin:0 0 10px;align-items:center;justify-content:space-between" hidden><span class="small muted" id="w-count"></span><span class="acts"><button class="mini" id="w-fill" hidden>Fill in meanings with Claude</button><button class="mini danger" id="w-delshown">Delete these</button></span></div>';
    html += '<div class="list" id="w-list"></div></div>';
    html += '<div class="card"><h2>Export to another app</h2><label class="field"><span>App</span><select id="w-app"><option value="anki-cloze">Anki (fill-in-the-blank)</option><option value="anki-basic">Anki (basic)</option><option value="quizlet">Quizlet</option><option value="csv">Other apps (CSV)</option></select></label>';
    html += '<label class="field"><span>Which cards</span><select id="w-scope">' + batchList.map(function (b) { return '<option value="b:' + esc(b) + '"' + (S.exportBatch === b ? " selected" : "") + ">" + esc(b) + "</option>"; }).join("") + '<option value="all">All cards</option></select></label>';
    html += '<div class="row"><button class="btn" id="w-dl">Download file</button><button class="btn ghost" id="w-copy">Copy</button></div><p class="small muted" id="w-how"></p></div>';
    if (all.length) html += '<div class="card"><h2>Start over</h2><p class="small muted">Delete every word/phrase and card in Rotelo. Your settings stay. To delete only some, search or filter above and use <b>Delete these</b>.</p><div class="row"><button class="btn ghost danger" id="w-clear">Clear all</button></div></div>';
    shell(html);
    S.exportBatch = null;
    function matchF(c, f) {
      if (f === "all") return true;
      if (f === "new") return c.state === "new";
      if (f === "due") return c.state !== "known" && c.due && c.due <= t;
      if (f === "studied") return c.state === "review";
      if (f === "tricky") return !!weakSet[c.id];
      if (f === "known") return c.state === "known";
      if (f === "cloze" || f === "basic") return c.state !== "known" && c.card_type === f;
      if (f === "nomeaning") return !String(c.meaning || "").trim();
      if (f.indexOf("b:") === 0) return c.batch === f.slice(2);
      return true;
    }
    var shown = [];
    function draw() {
      S.wordsQ = document.getElementById("w-q").value; S.wordsF = document.getElementById("w-f").value;
      var q = norm(S.wordsQ);
      shown = all.filter(function (c) { return matchF(c, S.wordsF) && (!q || norm(c.word).indexOf(q) >= 0 || norm(c.meaning).indexOf(q) >= 0); });
      var filtered = q || S.wordsF !== "all";
      document.getElementById("w-bulk").hidden = !filtered || !shown.length;
      document.getElementById("w-count").textContent = shown.length + " match" + (shown.length === 1 ? "" : "es");
      document.getElementById("w-delshown").textContent = "Delete these " + shown.length;
      document.getElementById("w-fill").hidden = !(S.sample && S.wordsF === "nomeaning" && shown.length);
      var rows = shown.slice(0, 300);
      document.getElementById("w-list").innerHTML = rows.map(function (c) {
        var badge = c.state === "known" ? '<span class="badge">known</span>' : c.state === "new" ? '<span class="badge due">new</span>' : c.due <= t ? '<span class="badge due">due</span>' : '<span class="badge">' + esc(fmtDate(c.due)) + "</span>";
        if (weakSet[c.id]) badge += ' <span class="badge hard">tricky</span>';
        return '<div class="item" data-item="' + esc(c.id) + '"><div class="head"><span><span class="word">' + esc(c.word) + '</span> <span class="muted">' + esc(c.meaning) + '</span></span><span class="acts">' + badge + ' <button class="mini" data-edit="' + esc(c.id) + '">Edit</button><button class="x" data-del="' + esc(c.id) + '" title="Delete">✕</button></span></div>' +
          (c.card_type === "cloze" ? '<div class="small muted">' + renderCloze(c.front, true) + "</div>" : "") + "</div>";
      }).join("") || '<p class="muted">' + (all.length ? "Nothing matches." : "No words yet.") + "</p>";
      if (shown.length > 300) document.getElementById("w-list").insertAdjacentHTML("beforeend", '<p class="small muted">Showing 300 of ' + shown.length + ". Search to find others.</p>");
      document.querySelectorAll("[data-edit]").forEach(function (b) {
        b.addEventListener("click", function () {
          var id = b.getAttribute("data-edit"), card = S.cards[id], item = document.querySelector('[data-item="' + id + '"]');
          if (!card || !item) return;
          S.busy = true; // hold the list still while editing
          var slot = document.createElement("div"); item.appendChild(slot);
          b.disabled = true;
          openEditor(slot, card, card.state === "known", function (f) {
            return updateCard(id, f).then(function () { S.busy = false; render(); });
          }, function () { S.busy = false; render(); });
        });
      });
      document.querySelectorAll("[data-del]").forEach(function (b) {
        b.addEventListener("click", function () {
          if (b.dataset.armed) {
            var id = b.dataset.del, gone = Object.assign({}, S.cards[id]);
            S.db.doc("cards/" + id).delete().then(function () {
              delete S.cards[id]; all = all.filter(function (c) { return c.id !== id; }); draw();
              toast("Deleted " + gone.word + ".", function () {
                saveCard(gone).then(function () { all.push(S.cards[id]); all.sort(function (a, b) { return a.word.localeCompare(b.word); }); if (S.view === "words") draw(); toast("Brought back " + gone.word + "."); }, function () { toast("Couldn't bring it back. Check your connection."); });
              });
            });
          }
          else { b.dataset.armed = "1"; b.textContent = "Delete?"; b.style.fontSize = ".8rem"; }
        });
      });
    }
    document.getElementById("w-q").addEventListener("input", draw);
    document.getElementById("w-f").addEventListener("change", draw);
    draw();
    var clr = document.getElementById("w-clear"); if (clr) clr.addEventListener("click", function () { confirmDelete(Object.keys(S.cards), true); });
    document.getElementById("w-fill").addEventListener("click", function () { fixMeanings(shown.slice(), "words"); });
    document.getElementById("w-delshown").addEventListener("click", function () { confirmDelete(shown.map(function (c) { return c.id; }), shown.length === all.length); });
    function build() {
      var app = document.getElementById("w-app").value, scope = document.getElementById("w-scope").value;
      var rows = studyCards().filter(function (c) { return scope === "all" || c.batch === scope.slice(2); });
      return { app: app, rows: rows, text: exportText(app, rows) };
    }
    var how = { "anki-cloze": "In Anki desktop: File → Import → choose the file. The note type, deck and tags are already set. Then sync to your phone.", "anki-basic": "In Anki desktop: File → Import → choose the file.", quizlet: "In Quizlet: create a set → Import → paste. Use Tab between term and definition and New line between cards.", csv: "Use your app's CSV import and match the front and back columns." };
    function setHow() { document.getElementById("w-how").textContent = how[document.getElementById("w-app").value]; }
    document.getElementById("w-app").addEventListener("change", setHow); setHow();
    document.getElementById("w-dl").addEventListener("click", function () {
      var b = build(), msg = document.getElementById("w-how");
      if (!b.rows.length) { msg.textContent = "No cards to export."; return; }
      if (!S.downloads) { msg.textContent = "Downloads aren't available here. Use Copy instead and paste into a text file."; return; }
      S.downloads.save({ filename: (S.profile.deck_name || "Rotelo Languages") + " " + today() + (b.app === "csv" ? ".csv" : ".txt"), data: b.text })
        .then(function () { setHow(); }, function (e) { if (e && e.code !== "declined") msg.textContent = "Couldn't download (" + e.code + "). Use Copy instead."; });
    });
    document.getElementById("w-copy").addEventListener("click", function () {
      var b = build(), msg = document.getElementById("w-how");
      navigator.clipboard.writeText(b.text).then(function () { msg.textContent = "Copied " + b.rows.length + " cards."; }, function () { msg.textContent = "Couldn't copy here."; });
    });
  }
  /** Delete a set of words (everything, or what's shown under the current search/filter). */
  function confirmDelete(ids, everything) {
    var n = ids.length; if (!n) return;
    var names = ids.slice(0, 12).map(function (id) { return S.cards[id] && S.cards[id].word; }).filter(Boolean);
    S.busy = true;
    shell('<div class="card"><h1>' + (everything ? "Clear all " + n + " words/phrases?" : "Delete " + n + " word" + (n === 1 ? "" : "s") + "/phrase" + (n === 1 ? "" : "s") + "?") + "</h1>" +
      (everything ? "" : '<p class="small muted">' + esc(names.join(", ")) + (n > names.length ? " and " + (n - names.length) + " more" : "") + "</p>") +
      "<p>This deletes " + (everything ? "every word and card" : "them and their cards") + ", including review history. You can undo it straight afterwards; after that, only a backup brings them back.</p>" +
      (S.profile.backup_notion ? '<p class="small muted">Your Notion backup still has them for now, but it updates to match the next time you add words, review or take a quiz. Download a backup file if you might want them back.</p>' : "") +
      '<div class="stack">' + (S.downloads ? '<button class="btn big" id="cl-backup">Download a backup, then delete</button>' : "") +
      '<button class="btn ghost big danger" id="cl-go">Delete without a backup</button><button class="link" data-go="words">Cancel</button></div><p class="small" id="cl-msg"></p></div>');
    function go2() { doDelete(ids, everything); }
    document.getElementById("cl-go").addEventListener("click", go2);
    var bk = document.getElementById("cl-backup");
    if (bk) bk.addEventListener("click", function () {
      var msg = document.getElementById("cl-msg"); msg.className = "small muted"; msg.textContent = "Preparing your backup…";
      downloadBackup().then(go2, function (e) { msg.className = "small error"; msg.textContent = e && e.code === "declined" ? "Download cancelled, so nothing was deleted." : "Couldn't save the backup, so nothing was deleted."; });
    });
  }
  function doDelete(ids, everything) {
    var gone = ids.map(function (id) { return S.cards[id] ? Object.assign({}, S.cards[id]) : null; }).filter(Boolean);
    progressScreen("Deleting…", "Deleting " + ids.length + " words/phrases.", null);
    pool(ids, function (id) { return S.db.doc("cards/" + id).delete().then(function () { delete S.cards[id]; }); }, 4, function (d, n) { setProgress("Deleted " + d + " of " + n + "…", d / n); })
      .then(function () {
        if (everything) Object.keys(S.quizzes).forEach(function (k) { S.db.doc("quizzes/" + k).update({ status: "skipped" }).catch(function () {}); });
        S.busy = true; S.wordsQ = ""; S.wordsF = "all";
        shell('<div class="card"><h1>' + (everything ? "All clear" : "Deleted " + ids.length) + '</h1><p class="muted">' + (everything ? "Your words are gone and your settings are unchanged." : "Those words and their cards are gone.") + ' Changed your mind? Undo puts them all back, review history included.</p><div class="row">' +
          '<button class="btn ghost" id="cl-undo">Undo</button>' + (everything ? '<button class="btn" data-go="add">Add words</button>' : '<button class="btn" data-go="words">Back to your words</button>') + '<button class="btn ghost" data-go="home">Done</button></div><p class="small" id="cl-umsg"></p></div>');
        document.getElementById("cl-undo").addEventListener("click", function () { undoDelete(gone); });
      }, function (e) {
        S.busy = true;
        shell('<div class="card"><h1>Deleting stopped</h1><p class="error">Some were deleted, but it stopped (' + esc((e && e.code) || "error") + '). Try again to delete the rest.</p><div class="row"><button class="btn" data-go="words">Back</button></div></div>');
      });
  }
  function undoDelete(gone) {
    progressScreen("Bringing them back…", "Restoring " + gone.length + " words/phrases.", null);
    pool(gone, function (c) { return saveCard(c); }, 4, function (d, n) { setProgress("Restored " + d + " of " + n + "…", d / n); })
      .then(function () {
        S.busy = true;
        shell('<div class="card"><h1>Back again</h1><p class="muted">All ' + gone.length + ' words/phrases are back, with their review history.</p><div class="row"><button class="btn" data-go="words">Your words</button><button class="btn ghost" data-go="home">Done</button></div></div>');
      }, function () {
        S.busy = true;
        shell('<div class="card"><h1>Some didn\'t come back</h1><p class="error">Restoring stopped partway. Check your connection and try again.</p><div class="row"><button class="btn" id="cl-retry">Try again</button></div></div>');
        document.getElementById("cl-retry").addEventListener("click", function () { undoDelete(gone.filter(function (c) { return !S.cards[c.id]; })); });
      });
  }
  function clean(s) { return String(s || "").replace(/[\t\r\n]+/g, " ").trim(); }
  function blanked(front) { front = splitFront(front).front; var p = clozeParts(front); return { q: front.replace(/\{\{c\d+::.*?\}\}/, "_____"), a: p ? p.answer : "" }; }
  function exportText(app, rows) {
    var deck = (S.profile && (S.profile.deck_name || S.profile.target_language)) || "Rotelo Languages";
    function fb(c) { if (c.card_type === "cloze") { var b = blanked(c.front); return [b.q, b.a + (c.back ? " (" + c.back + ")" : "")]; } return [c.front || c.word, c.back || c.meaning]; }
    if (app === "csv") {
      var q = function (v) { v = String(v == null ? "" : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
      return ["front,back,word,meaning,batch"].concat(rows.map(function (c) { var x = fb(c); return [x[0], x[1], c.word, c.meaning, c.batch].map(q).join(","); })).join("\n") + "\n";
    }
    if (app === "quizlet") return rows.map(function (c) { return fb(c).map(clean).join("\t"); }).join("\n") + "\n";
    var cloze = app === "anki-cloze";
    var mixed = S.profile && S.profile.basic_direction === "mixed";
    var lines = ["#separator:tab", "#html:false", "#notetype:" + (cloze ? "Cloze" : mixed ? "Basic (and reversed card)" : "Basic"), "#deck:" + deck, "#tags column:3"];
    rows.forEach(function (c) {
      var tag = clean(c.batch).replace(/\s+/g, "_");
      if (cloze) lines.push(c.card_type === "cloze" ? [clean(splitFront(c.front).front), clean(c.back), tag].join("\t") : [clean(c.word) + " = {{c1::" + clean(c.meaning) + "}}", "", tag].join("\t"));
      else lines.push(fb(c).map(clean).concat([tag]).join("\t"));
    });
    return lines.join("\n") + "\n";
  }

  // ---------------------------------------------------------- settings --
  function toggle(id, on, title, sub) {
    return '<label class="choice toggle"><input type="checkbox" id="' + id + '"' + (on ? " checked" : "") + '><span><b>' + title + "</b><small>" + sub + "</small></span></label>";
  }
  function viewSettings() {
    var p = S.profile || {}, b = S.backup || {}, mode = p.answer_mode || "type", dir = p.basic_direction || "production";
    var html = '<div class="card"><h1>Settings</h1><p class="muted small">Changes save when you tap Save, except backup switches, which save straight away.</p></div>';
    html += '<div class="card"><h2>Reviewing</h2><div class="choices">' +
      radio("mode", "type", "Type then check", "Type your answer (optional), then see if you got it.", mode === "type") +
      radio("mode", "flip", "Just flip", "No typing: think of the answer, flip the card, rate yourself.", mode === "flip") + "</div>" +
      '<label class="field"><span>Ask me…</span></label><div class="choices">' +
      radio("dir", "production", "To say it in " + esc(lang()) + " (recommended)", "Basic cards: you see the English and say the " + esc(lang()) + ". Fill-in-the-blank cards: you fill the gap.", dir === "production") +
      radio("dir", "recognition", "What it means", "Basic cards: you see the " + esc(lang()) + " and give the English. Fill-in-the-blank cards: you see the whole sentence and say what it means.", dir === "recognition") +
      radio("dir", "mixed", "Mix it up", "Each card switches between the two from one review to the next.", dir === "mixed") + "</div>" +
      '<label class="field"><span>Daily goal for your streak: review at least this many cards</span><input type="number" id="s-goal" min="1" max="500" value="' + streakGoal() + '"></label>' +
      '<p class="small muted" style="margin:6px 0 0">Clearing everything due also counts, and a day with nothing due won\'t break your streak.</p></div>';
    html += '<div class="card"><h2>Daily reminder</h2><p class="muted small">Get a notification on your phone if you haven\'t done your reviews by a certain time. Claude sends it, so it works even when this page is closed.</p>' +
      '<label class="field"><span>Remind me at</span><input type="time" id="s-rtime" value="' + esc(p.reminder_time || "19:00") + '" style="max-width:160px"></label>' +
      '<p class="small" id="s-rhow" style="margin-top:8px"></p></div>';
    html += '<div class="card"><h2>About you</h2>' + learningFields(p) + '<div class="error" id="s-err" hidden></div><div class="row"><button class="btn" id="s-save">Save</button></div></div>';
    // backups
    html += '<div class="card"><h2>Backups</h2><p class="muted small">Your words are saved in your Claude account. Backups keep a copy somewhere else too, in case this page is ever deleted.</p>';
    html += toggle("s-notion", p.backup_notion === true, "Back up to Notion automatically", "After each review, quiz or batch of new words, update a private “Rotelo Languages backup” page in your Notion." + (S.mcp ? "" : " The first time, Claude needs to connect Notion: you'll see how when you switch this on."));
    var notionStatus = "";
    if (p.backup_notion) {
      if (!S.mcp) notionStatus = "One-time step: in a chat with Claude, say “Turn on Notion backup for Rotelo”. Claude connects it, then reload this page.";
      else if (b.last_notion_error) notionStatus = "Last attempt didn't work: " + b.last_notion_error;
      else notionStatus = "Last Notion backup: " + fmtWhen(b.last_notion) + ".";
    }
    html += '<div class="small muted" id="s-nstatus" style="margin:6px 0 0 4px">' + esc(notionStatus) + (b.notion_url && p.backup_notion ? ' <a href="' + esc(b.notion_url) + '" target="_blank" rel="noopener">Open in Notion</a>' : "") + "</div>";
    if (p.backup_notion) html += '<div class="row"><button class="btn ghost" id="s-nnow">Back up to Notion now</button>' + (b.notion_page_id ? '<button class="btn ghost" id="s-nrestore">Restore from Notion</button>' : "") + "</div>";
    html += '<div style="margin-top:14px">' + toggle("s-remind", p.backup_reminder !== false, "Remind me to back up", "If there's been no backup for a week, show a reminder on the Today screen.") + "</div>";
    html += '<div class="row"><button class="btn" id="s-dl">Download backup file</button><button class="btn ghost" id="s-restore">Restore from a backup file</button><input type="file" id="s-file" accept=".json,application/json" hidden></div>';
    html += '<p class="small muted" style="margin-top:8px">Last backup file: ' + esc(fmtWhen(b.last_file)) + '.</p><div id="s-bmsg" class="small ' + (S.flash && S.flash.bad ? "error" : "muted") + '">' + esc(S.flash ? S.flash.text : "") + "</div></div>";
    html += '<div class="card"><h2>Send feedback</h2><p class="muted small">Found a bug, or have an idea? Tell the person who made Rotelo. Pressing Send opens a short Google Form with your message filled in; it\'s only sent when you press Submit there. No account needed.</p>' +
      '<textarea id="fb-text" maxlength="1500" placeholder="What\'s working, what isn\'t, what you\'d like…"></textarea>' +
      '<label class="choice" style="margin-top:8px"><input type="checkbox" id="fb-info" checked><span><b>Include app details</b><small>Adds the app version and the language you\'re learning. Nothing else.</small></span></label>' +
      '<div class="row"><button class="btn" id="fb-send">Send</button></div><p class="small" id="fb-msg"></p></div>';
    html += '<p class="small muted center">Rotelo Languages ' + APP_VERSION + "</p>";
    shell(html);
    var rt = document.getElementById("s-rtime");
    function rhow() {
      var v = rt.value || "19:00", hh = +v.split(":")[0], mm = v.split(":")[1], label = ((hh % 12) || 12) + ":" + mm + (hh < 12 ? " am" : " pm");
      document.getElementById("s-rhow").innerHTML = p.reminder_on && p.reminder_time === v
        ? "Reminder is on for " + esc(label) + ". To change or stop it, tell Claude in a chat (for example “Turn off my Rotelo reminder”)."
        : "To switch it on, say this to Claude in a chat: <b>“Set up my Rotelo reminder for " + esc(label) + "”</b>. Claude sets up a daily check and only notifies you if there's something to review.";
    }
    rt.addEventListener("change", function () { setProfile({ reminder_time: rt.value }).catch(function () {}); rhow(); }); rhow();
    document.getElementById("s-goal").addEventListener("change", function () { var v = Math.max(1, Math.min(500, parseInt(this.value, 10) || 10)); this.value = v; setProfile({ streak_goal: v }).catch(function () {}); });
    document.querySelectorAll("input[name=dir]").forEach(function (r) { r.addEventListener("change", function () { setProfile({ basic_direction: r.value }).catch(function () {}); }); });
    document.querySelectorAll("input[name=mode]").forEach(function (r) { r.addEventListener("change", function () { setProfile({ answer_mode: r.value }).catch(function () {}); }); });
    document.getElementById("s-save").addEventListener("click", function () {
      var data = readLearningFields(p), err = document.getElementById("s-err");
      if (!data) { err.hidden = false; err.textContent = "Tell me which language you're learning."; return; }
      var btn = this; btn.disabled = true;
      setProfile(data).then(function () { btn.textContent = "Saved"; setTimeout(function () { btn.textContent = "Save"; btn.disabled = false; }, 1500); }, function (e) { btn.disabled = false; err.hidden = false; err.textContent = "Couldn't save (" + (e && e.code) + ")."; });
    });
    document.getElementById("fb-send").addEventListener("click", function () {
      sendFeedback(document.getElementById("fb-text").value.trim(), document.getElementById("fb-info").checked, document.getElementById("fb-msg"));
    });
    var msg = document.getElementById("s-bmsg");
    function say(text, bad) { S.flash = { text: text, bad: !!bad }; msg.className = "small " + (bad ? "error" : "muted"); msg.textContent = text; }
    document.getElementById("s-notion").addEventListener("change", function () {
      var on = this.checked;
      setProfile({ backup_notion: on }).then(function () { if (on) runNotionBackup(true); else render(); });
    });
    document.getElementById("s-remind").addEventListener("change", function () { setProfile({ backup_reminder: this.checked }).catch(function () {}); });
    var nnow = document.getElementById("s-nnow"); if (nnow) nnow.addEventListener("click", function () { runNotionBackup(true); });
    var nres = document.getElementById("s-nrestore"); if (nres) nres.addEventListener("click", restoreFromNotion);
    document.getElementById("s-dl").addEventListener("click", function () {
      if (!S.downloads) { say("Downloads aren't available here. Open Rotelo in the Claude app or claude.ai to download a backup.", true); return; }
      say("Preparing your backup…");
      downloadBackup().then(function () { say("Backup saved. Keep the file somewhere safe, like your Documents folder or a cloud drive."); render(); },
          function (e) { say(e && e.code === "declined" ? "Download cancelled." : "Couldn't save the backup (" + ((e && e.code) || "error") + ").", e && e.code !== "declined"); });
    });
    var fileIn = document.getElementById("s-file");
    document.getElementById("s-restore").addEventListener("click", function () { fileIn.click(); });
    fileIn.addEventListener("change", function () {
      var f = fileIn.files && fileIn.files[0]; fileIn.value = "";
      if (!f) return;
      f.text().then(function (txt) { var data = JSON.parse(txt); confirmRestore(data, "file " + f.name); })
        .catch(function () { say("That file isn't a Rotelo Languages backup.", true); });
    });
  }

  // ----------------------------------------------------------- backups --
  function buildBackup() {
    return Promise.all([S.db.collection("days").get(), S.db.collection("quizzes").get()]).then(function (r) {
      var days = {}; r[0].docs.forEach(function (d) { days[d.id] = d.data(); });
      var quizzes = r[1].docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
      return { app: "rotelo-languages", format: 1, version: APP_VERSION, exported: new Date().toISOString(),
        profile: S.profile, cards: cardList(), days: days, quizzes: quizzes, checkins: S.checkins };
    });
  }
  function downloadBackup() {
    return buildBackup().then(function (data) {
      return S.downloads.save({ filename: "Rotelo Languages backup " + today() + ".json", data: JSON.stringify(data) });
    }).then(function () { return setBackup({ last_file: new Date().toISOString(), snoozed_until: null }); });
  }
  // Backups made before the rename say "language-coach"; both are accepted.
  function validBackup(d) { return d && (d.app === "rotelo-languages" || d.app === "language-coach") && Array.isArray(d.cards); }
  function confirmRestore(data, from) {
    if (!validBackup(data)) { shell('<div class="card"><h1>Not a backup</h1><p class="error">That doesn\'t look like a Rotelo Languages backup.</p><div class="row"><button class="btn" data-go="settings">Back</button></div></div>'); return; }
    S.busy = true;
    var nCards = data.cards.length, current = cardList().length;
    shell('<div class="card"><h1>Restore this backup?</h1><p class="muted">From your ' + esc(from) + (data.exported ? ", made " + esc(fmtWhen(data.exported)) : "") + ".</p>" +
      '<p>It has <b>' + nCards + " words</b>" + (data.quizzes ? ", " + data.quizzes.length + " quizzes" : "") + ". You currently have " + current + " words.</p>" +
      '<p class="small muted">Words in the backup replace the same words here (including their review schedule). Words that are only here stay as they are.</p>' +
      '<div class="row"><button class="btn" id="rs-go">Restore</button><button class="btn ghost" data-go="settings">Cancel</button></div></div>');
    document.getElementById("rs-go").addEventListener("click", function () { doRestore(data); });
  }
  function doRestore(data) {
    progressScreen("Restoring…", "Putting your words back.", null);
    var ops = [];
    if (data.profile) ops.push(function () { return S.db.doc("coach/profile").set(Object.assign({}, S.profile || {}, data.profile)); });
    data.cards.forEach(function (c) { if (c && c.id && /^[A-Za-z0-9_.~:@+-]+$/.test(c.id)) ops.push(function () { var b = Object.assign({}, c); delete b.id; return S.db.doc("cards/" + c.id).set(b); }); });
    Object.keys(data.days || {}).forEach(function (k) { if (/^\d{4}-\d{2}-\d{2}$/.test(k)) ops.push(function () { return S.db.doc("days/" + k).set(data.days[k]); }); });
    (data.quizzes || []).forEach(function (q) { if (q && q.id && /^[A-Za-z0-9_.~:@+-]+$/.test(q.id)) ops.push(function () { var b = Object.assign({}, q); delete b.id; return S.db.doc("quizzes/" + q.id).set(b); }); });
    if (Array.isArray(data.checkins)) ops.push(function () { return S.db.doc("checkins/log").set({ entries: data.checkins.slice(-150) }); });
    pool(ops, function (op) { return op(); }, 4, function (d, n) { setProgress("Restored " + d + " of " + n + " items…", d / n); })
      .then(function () {
        S.busy = true;
        shell('<div class="card"><h1>Restored</h1><p class="muted">' + data.cards.length + ' words are back, with their review schedule.</p><div class="row"><button class="btn" data-go="home">Done</button></div></div>');
      }, function (e) {
        S.busy = true;
        shell('<div class="card"><h1>Restore stopped</h1><p class="error">Part of the backup was restored, but it stopped (' + esc((e && e.code) || "error") + '). Try again: restoring twice is safe.</p><div class="row"><button class="btn" data-go="settings">Back</button></div></div>');
      });
  }

  // Notion: the backup is the JSON, gzipped and base64-encoded, split across code blocks of a private page.
  function bytesToB64(u8) { var s = "", step = 0x8000; for (var i = 0; i < u8.length; i += step) s += String.fromCharCode.apply(null, u8.subarray(i, i + step)); return btoa(s); }
  function b64ToBytes(b64) { var s = atob(b64), u8 = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i); return u8; }
  function encodeBackup(obj) {
    var json = JSON.stringify(obj);
    if (typeof CompressionStream === "undefined") return Promise.resolve({ format: "lc1-b64json", data: bytesToB64(new TextEncoder().encode(json)) });
    return new Response(new Blob([json]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer()
      .then(function (ab) { return { format: "lc1-gzip-b64", data: bytesToB64(new Uint8Array(ab)) }; });
  }
  function decodeBackup(format, b64) {
    var bytes = b64ToBytes(b64);
    if (format === "lc1-b64json") return Promise.resolve(JSON.parse(new TextDecoder().decode(bytes)));
    return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text().then(JSON.parse);
  }
  function notionErr(e) {
    var c = e && e.code;
    if (c === "server_not_connected" || c === "selection_required") return "Notion isn't connected. Add it in Claude: Settings → Connectors.";
    if (c === "needs_reauth") return "Your Notion connection needs reconnecting in Claude: Settings → Connectors.";
    if (c === "not_in_manifest" || c === "approval_required" || c === "not_granted") return "Notion access wasn't allowed for this page. Turn the switch off and on to be asked again.";
    if (c === "blocked_by_policy") return "Your organisation doesn't allow this.";
    return "Notion didn't respond (" + (c || "error") + "). It'll try again after your next session.";
  }
  var notionBusy = false;
  function runNotionBackup(manual) {
    if (notionBusy || !S.profile || !S.profile.backup_notion) return Promise.resolve();
    var st = document.getElementById("s-nstatus");
    if (!S.mcp) { if (st) st.textContent = "One-time step: in a chat with Claude, say “Turn on Notion backup for Rotelo”. Claude connects it, then reload this page."; return Promise.resolve(); }
    notionBusy = true;
    if (st && manual) st.textContent = "Backing up to Notion…";
    var b = S.backup || {}, pageId = b.notion_page_id;
    return buildBackup().then(function (data) { return encodeBackup(data).then(function (enc) { return { data: data, enc: enc }; }); }).then(function (x) {
      var blocks = []; for (var i = 0; i < x.enc.data.length; i += 1800) blocks.push("```\n" + x.enc.data.slice(i, i + 1800) + "\n```");
      var header = "Backup of your Rotelo Languages (" + esc(lang()) + "), written by the app. " + x.data.cards.length + " words. Updated " + fmtWhen(x.data.exported) + ".\n" +
        "To restore: open Rotelo Languages → ⚙ Settings → Restore from Notion. Please don't edit the blocks below.\n" + "Format: " + x.enc.format;
      var first = header + "\n" + blocks.slice(0, 30).join("\n"), rest = [];
      for (var j = 30; j < blocks.length; j += 30) rest.push(blocks.slice(j, j + 30).join("\n"));
      function create() {
        return S.mcp.callTool("Notion", "notion-create-pages", { creation_mode: "draft", allow_async: false, pages: [{ properties: { title: "Rotelo Languages backup" }, icon: "🗂️", content: first }] })
          .then(function (r) { var p = r && r.payload && r.payload.pages && r.payload.pages[0]; if (!p || !p.id) throw { code: "tool_error" }; pageId = p.id; return setBackup({ notion_page_id: p.id, notion_url: p.url || "" }); });
      }
      var start = pageId ? S.mcp.callTool("Notion", "notion-update-page", { page_id: pageId, command: "replace_content", new_str: first, allow_async: false })
        .catch(function (e) { if (e && e.code === "tool_error") return create(); throw e; }) : create();
      return start.then(function () {
        return rest.reduce(function (p, part) { return p.then(function () { return S.mcp.callTool("Notion", "notion-update-page", { page_id: pageId, command: "insert_content", content: part, position: { type: "end" }, allow_async: false }); }); }, Promise.resolve());
      }).then(function () { return setBackup({ last_notion: new Date().toISOString(), last_notion_error: "", snoozed_until: null }); });
    }).then(function () { notionBusy = false; if (S.view === "settings" && !S.busy) render(); },
      function (e) { notionBusy = false; setBackup({ last_notion_error: notionErr(e) }).catch(function () {}); if (st) st.textContent = notionErr(e); });
  }
  function autoBackup() { if (S.profile && S.profile.backup_notion) setTimeout(function () { runNotionBackup(false); }, 1500); }
  function restoreFromNotion() {
    var b = S.backup || {}, msg = document.getElementById("s-bmsg");
    if (!S.mcp || !b.notion_page_id) return;
    msg.className = "small muted"; msg.textContent = "Reading your Notion backup…";
    S.mcp.callTool("Notion", "notion-fetch", { id: b.notion_page_id }).then(function (r) {
      var p = r && r.payload, text = typeof p === "string" ? p : (p && p.text) || JSON.stringify(p || "");
      var fm = /Format: (lc1-[a-z0-9-]+)/.exec(text), parts = [], re = /```[a-z]*\n([A-Za-z0-9+/=\s]+?)\n```/g, m;
      while ((m = re.exec(text))) parts.push(m[1].replace(/\s+/g, ""));
      if (!fm || !parts.length) throw { code: "not_backup" };
      return decodeBackup(fm[1], parts.join(""));
    }).then(function (data) { confirmRestore(data, "Notion backup"); }, function (e) {
      msg.className = "small error"; msg.textContent = e && e.code === "not_backup" ? "Couldn't find backup data on that Notion page." : notionErr(e);
    });
  }

  // ---- feedback: Settings box + a small button in the corner of every screen ----
  function sendFeedback(text, withInfo, msgEl) {
    if (!text) { msgEl.className = "small error"; msgEl.textContent = "Type your feedback first."; return false; }
    if (withInfo) text += "\n\n(Rotelo Languages " + APP_VERSION + ", learning " + lang() + ")";
    var link = FEEDBACK_URL + encodeURIComponent(text);
    try { window.open(link, "_blank", "noopener"); } catch (e) { /* the link below still works */ }
    msgEl.className = "small muted";
    msgEl.innerHTML = 'The form should have opened in a new tab. Press <b>Submit</b> there to send it. If nothing opened, <a href="' + esc(link) + '" target="_blank" rel="noopener">open the form here</a>.';
    return true;
  }
  function mountFeedbackFab() {
    if (document.getElementById("fb-fab")) return;
    var wrap = document.createElement("div"); wrap.className = "fb-wrap";
    wrap.innerHTML = '<div class="fb-pop" id="fb-pop" hidden><div class="head"><b>Send feedback</b><button class="x" id="fb-close" aria-label="Close">✕</button></div>' +
      '<p class="small muted" style="margin:4px 0 8px">Bug or idea? It opens a short Google Form with your message filled in. Press Submit there to send.</p>' +
      '<textarea id="fb-ptext" maxlength="1500" placeholder="What\'s working, what isn\'t…"></textarea>' +
      '<label class="small muted" style="display:flex;gap:6px;align-items:center;margin-top:6px"><input type="checkbox" id="fb-pinfo" checked> Include app version and language</label>' +
      '<div class="row" style="margin-top:8px"><button class="btn" id="fb-psend">Send</button></div><p class="small" id="fb-pmsg"></p></div>' +
      '<button class="fb-fab" id="fb-fab" aria-label="Send feedback"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg><span>Feedback</span></button>';
    document.body.appendChild(wrap);
    var pop = document.getElementById("fb-pop");
    document.getElementById("fb-fab").addEventListener("click", function () { pop.hidden = !pop.hidden; if (!pop.hidden) document.getElementById("fb-ptext").focus(); });
    document.getElementById("fb-close").addEventListener("click", function () { pop.hidden = true; });
    document.getElementById("fb-psend").addEventListener("click", function () {
      if (sendFeedback(document.getElementById("fb-ptext").value.trim(), document.getElementById("fb-pinfo").checked, document.getElementById("fb-pmsg"))) document.getElementById("fb-ptext").value = "";
    });
  }

  // keyboard shortcuts for review
  document.addEventListener("keydown", function (e) {
    if (S.view !== "review" || !R || R.done || R.editing) return;
    var tag = (document.activeElement && document.activeElement.tagName) || "";
    if (!R.revealed && (e.key === " " || e.key === "Enter") && tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "BUTTON") { e.preventDefault(); reveal(); return; }
    if (R.revealed && /^[1-4]$/.test(e.key) && tag !== "INPUT" && tag !== "TEXTAREA") { e.preventDefault(); rate(+e.key); return; }
    if ((e.key === "u" || e.key === "U") && R.last && tag !== "INPUT" && tag !== "TEXTAREA") { e.preventDefault(); undoRate(); }
  });

  mountFeedbackFab();
  boot();
})();
