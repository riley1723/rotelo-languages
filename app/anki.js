/*
 * Reads Anki deck packages (.apkg / .colpkg) entirely in the page.
 *  - LCSqlite: a small read-only SQLite file reader (table and index b-trees, overflow pages, UTF-8).
 *  - LCAnki:   opens the package (zip), picks the collection (anki21b = zstd, anki21, anki2),
 *              and returns decks plus each card's text and its scheduling (FSRS if Anki had it,
 *              otherwise estimated from the interval and ease).
 */
var LCSqlite = (function () {
  "use strict";
  function open(u8) {
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var magic = new TextDecoder().decode(u8.subarray(0, 15));
    if (magic !== "SQLite format 3") throw new Error("not a SQLite database");
    var pageSize = dv.getUint16(16); if (pageSize === 1) pageSize = 65536;
    var usable = pageSize - u8[20];
    var dec = new TextDecoder("utf-8");
    function page(n) { return (n - 1) * pageSize; }
    function varint(off) {
      var v = 0;
      for (var i = 0; i < 8; i++) { var b = u8[off + i]; v = v * 128 + (b & 0x7f); if (!(b & 0x80)) return [v, i + 1]; }
      return [v * 256 + u8[off + 8], 9];
    }
    function readInt(off, n) {
      var v = 0, neg = u8[off] & 0x80;
      for (var i = 0; i < n; i++) v = v * 256 + u8[off + i];
      return neg ? v - Math.pow(2, 8 * n) : v;
    }
    function payload(cellOff, total, isIndex) {
      // local part, then follow overflow pages
      var X = isIndex ? Math.floor((usable - 12) * 64 / 255) - 23 : usable - 35;
      if (total <= X) return u8.subarray(cellOff, cellOff + total);
      var M = Math.floor((usable - 12) * 32 / 255) - 23, K = M + ((total - M) % (usable - 4));
      var local = K <= X ? K : M;
      var out = new Uint8Array(total), got = local;
      out.set(u8.subarray(cellOff, cellOff + local), 0);
      var next = dv.getUint32(cellOff + local);
      while (next && got < total) {
        var po = page(next), take = Math.min(usable - 4, total - got);
        out.set(u8.subarray(po + 4, po + 4 + take), got); got += take;
        next = dv.getUint32(po);
      }
      return out;
    }
    function record(p) {
      var pdv = new DataView(p.buffer, p.byteOffset, p.byteLength);
      var h = vi(p, 0), hdrEnd = h[0], o = h[1], types = [];
      while (o < hdrEnd) { var t = vi(p, o); types.push(t[0]); o += t[1]; }
      var vals = [], d = hdrEnd;
      types.forEach(function (t) {
        if (t === 0) vals.push(null);
        else if (t >= 1 && t <= 6) { var n = [0, 1, 2, 3, 4, 6, 8][t]; vals.push(intAt(p, d, n)); d += n; }
        else if (t === 7) { vals.push(pdv.getFloat64(d)); d += 8; }
        else if (t === 8) vals.push(0);
        else if (t === 9) vals.push(1);
        else if (t >= 12 && t % 2 === 0) { var bl = (t - 12) / 2; vals.push(p.subarray(d, d + bl)); d += bl; }
        else if (t >= 13) { var tl = (t - 13) / 2; vals.push(dec.decode(p.subarray(d, d + tl))); d += tl; }
        else vals.push(null);
      });
      return vals;
    }
    function vi(arr, off) {
      var v = 0;
      for (var i = 0; i < 8; i++) { var b = arr[off + i]; v = v * 128 + (b & 0x7f); if (!(b & 0x80)) return [v, i + 1]; }
      return [v * 256 + arr[off + 8], 9];
    }
    function intAt(arr, off, n) {
      var v = 0, neg = arr[off] & 0x80;
      for (var i = 0; i < n; i++) v = v * 256 + arr[off + i];
      return neg ? v - Math.pow(2, 8 * n) : v;
    }
    /** Walk a b-tree; calls fn(rowid, values) for each row. */
    function walk(root, fn) {
      var stack = [root], guard = 0;
      while (stack.length) {
        if (++guard > 5e6) throw new Error("database too large or damaged");
        var pn = stack.pop(), base = page(pn), h = base + (pn === 1 ? 100 : 0);
        var type = u8[h], n = dv.getUint16(h + 3), interior = type === 2 || type === 5, ptrs = h + (interior ? 12 : 8);
        var kids = [];
        for (var i = 0; i < n; i++) {
          var c = base + dv.getUint16(ptrs + i * 2);
          if (type === 13) { // table leaf
            var a = varint(c), r = varint(c + a[1]);
            fn(r[0], record(payload(c + a[1] + r[1], a[0], false)));
          } else if (type === 5) { // table interior
            kids.push(dv.getUint32(c));
          } else if (type === 10) { // index leaf
            var s = varint(c); fn(null, record(payload(c + s[1], s[0], true)));
          } else if (type === 2) { // index interior
            kids.push(dv.getUint32(c));
            var s2 = varint(c + 4); fn(null, record(payload(c + 4 + s2[1], s2[0], true)));
          }
        }
        if (interior) kids.push(dv.getUint32(h + 8));
        for (var k = kids.length - 1; k >= 0; k--) stack.push(kids[k]);
      }
    }
    var schema = {};
    walk(1, function (rowid, v) {
      if (v[0] === "table") schema[v[1]] = { root: v[3], sql: v[4] || "" };
    });
    function columns(sql) {
      var m = /\(([\s\S]*)\)/.exec(sql); if (!m) return [];
      var body = m[1], parts = [], depth = 0, cur = "";
      for (var i = 0; i < body.length; i++) {
        var ch = body[i];
        if (ch === "(") depth++; else if (ch === ")") depth--;
        if (ch === "," && depth === 0) { parts.push(cur); cur = ""; } else cur += ch;
      }
      parts.push(cur);
      return parts.map(function (p) { return p.trim(); })
        .filter(function (p) { return p && !/^(primary|unique|check|foreign|constraint)\b/i.test(p); })
        .map(function (p) { var w = /^["`\[]?([^\s"`\]]+)/.exec(p); return { name: w[1], pk: /integer\s+primary\s+key/i.test(p) }; });
    }
    return {
      tables: function () { return Object.keys(schema); },
      has: function (t) { return !!schema[t]; },
      rows: function (t) {
        var s = schema[t]; if (!s) return [];
        var cols = columns(s.sql), out = [];
        walk(s.root, function (rowid, v) {
          var o = {};
          cols.forEach(function (c, i) { o[c.name] = c.pk && (v[i] === null || v[i] === undefined) && rowid !== null ? rowid : v[i]; });
          out.push(o);
        });
        return out;
      }
    };
  }
  return { open: open };
})();

var LCAnki = (function () {
  "use strict";
  function localDate(ms) {
    var d = new Date(ms);
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function addDays(iso, n) { var p = iso.split("-"), d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]) + n * 86400000); return d.toISOString().slice(0, 10); }
  function plausible(iso) { return iso >= "2005-01-01" && iso <= "2100-01-01"; }
  function json(s) { try { return s ? JSON.parse(s) : {}; } catch (e) { return {}; } }

  /** file -> {decks:[{id,name,count}], cards:[...], skippedMedia, total} */
  function read(file) {
    if (!window.JSZip) throw new Error("zip reader not loaded");
    return file.arrayBuffer().then(function (buf) { return JSZip.loadAsync(buf); }).then(function (zip) {
      var pick = ["collection.anki21b", "collection.anki21", "collection.anki2"].filter(function (n) { return zip.file(n); })[0];
      if (!pick) throw new Error("This doesn't look like an Anki deck package.");
      return zip.file(pick).async("uint8array").then(function (u8) {
        if (pick === "collection.anki21b") {
          if (!window.fzstd) throw new Error("decompressor not loaded");
          u8 = fzstd.decompress(u8);
        }
        return parse(LCSqlite.open(u8));
      });
    });
  }

  function parse(db) {
    var col = db.rows("col")[0] || {};
    var crtDay = col.crt ? localDate(col.crt * 1000) : null;
    // decks: separate table in newer collections, JSON in col.decks in older ones
    var deckNames = {};
    if (db.has("decks")) db.rows("decks").forEach(function (d) { if (d.id != null) deckNames[d.id] = String(d.name || "").replace(/\x1f/g, "::"); });
    if (!Object.keys(deckNames).length) { var dj = json(col.decks); Object.keys(dj).forEach(function (k) { deckNames[k] = dj[k].name; }); }
    var notes = {};
    db.rows("notes").forEach(function (n) { notes[n.id] = { fields: String(n.flds || "").split("\x1f"), tags: String(n.tags || "").trim() }; });
    var lastRev = {};
    if (db.has("revlog")) db.rows("revlog").forEach(function (r) { if (!lastRev[r.cid] || r.id > lastRev[r.cid]) lastRev[r.cid] = r.id; });
    var t = localDate(Date.now()), counts = {}, cards = [];
    db.rows("cards").forEach(function (c) {
      var note = notes[c.nid]; if (!note) return;
      var did = c.odid ? c.odid : c.did, due = c.odid ? c.odue : c.due;
      counts[did] = (counts[did] || 0) + 1;
      var data = json(c.data), type = c.type, queue = c.queue, sched;
      if (type === 0) sched = { state: "new" };
      else {
        var last = lastRev[c.id] ? localDate(lastRev[c.id]) : data.lrt ? localDate(data.lrt * 1000) : null;
        var dueDate = null;
        if (queue === 1 || (type === 1 && due > 1e9)) dueDate = localDate(due * 1000); // learning: epoch seconds
        else if (crtDay && due > -1 && due < 100000) dueDate = addDays(crtDay, due);
        if (!dueDate || !plausible(dueDate)) dueDate = last && c.ivl > 0 ? addDays(last, c.ivl) : t;
        // If the stored due date doesn't fit the review history (e.g. the export changed the collection's start date), trust the history.
        if (lastRev[c.id] && c.ivl > 0 && queue !== 1 && (dueDate < last || dueDate > addDays(last, c.ivl * 2 + 7))) dueDate = addDays(last, c.ivl);
        if (!last || !plausible(last)) last = c.ivl > 0 ? addDays(dueDate, -c.ivl) : t;
        if (last > t) last = t;
        var s = +data.s > 0 ? +data.s : c.ivl > 0 ? c.ivl : 1;
        var d = +data.d > 0 ? +data.d : 5 + (2500 - (c.factor || 2500)) / 200;
        sched = { state: "review", stability: Math.round(s * 1e6) / 1e6, difficulty: Math.round(Math.min(10, Math.max(1, d)) * 1e6) / 1e6,
          reps: c.reps || 0, lapses: c.lapses || 0, last_review: last, due: dueDate, fsrs: +data.s > 0 };
      }
      cards.push({ id: c.id, nid: c.nid, did: did, ord: c.ord, suspended: queue === -1, fields: note.fields, tags: note.tags, sched: sched, reps: c.reps || 0 });
    });
    var decks = Object.keys(counts).map(function (id) { return { id: id, name: deckNames[id] || "Deck " + id, count: counts[id] }; })
      .sort(function (a, b) { return a.name.localeCompare(b.name); });
    return { decks: decks, cards: cards, fsrs: cards.some(function (c) { return c.sched.fsrs; }) };
  }
  return { read: read, parse: parse };
})();
