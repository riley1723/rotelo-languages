/*
 * FSRS-6 scheduler (default parameters, whole-day intervals, no fuzz).
 * Port of the Rotelo Languages Python core; matches py-fsrs configured with
 * learning_steps=() and relearning_steps=() and fuzzing off.
 */
var FSRS = (function () {
  "use strict";
  var W = [0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722,
    0.1666, 0.796, 1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425,
    0.0912, 0.0658, 0.1542];
  var RETENTION = 0.9, MAX_INTERVAL = 36500, MIN_D = 1, MAX_D = 10, MIN_S = 0.001;
  var DECAY = -W[20];
  var FACTOR = Math.pow(0.9, 1 / DECAY) - 1;

  function clampD(d) { return Math.min(Math.max(d, MIN_D), MAX_D); }
  function clampS(s) { return Math.max(s, MIN_S); }
  function initS(g) { return clampS(W[g - 1]); }
  function initD(g, clamp) { var d = W[4] - Math.exp(W[5] * (g - 1)) + 1; return clamp === false ? d : clampD(d); }
  function nextD(d, g) {
    var delta = -(W[6] * (g - 3));
    var damped = d + (10 - d) * delta / 9;
    return clampD(W[7] * initD(4, false) + (1 - W[7]) * damped);
  }
  function retrievability(t, s) { return Math.pow(1 + FACTOR * t / s, DECAY); }
  function recallS(d, s, r, g) {
    var hard = g === 2 ? W[15] : 1, easy = g === 4 ? W[16] : 1;
    return clampS(s * (1 + Math.exp(W[8]) * (11 - d) * Math.pow(s, -W[9]) * (Math.exp((1 - r) * W[10]) - 1) * hard * easy));
  }
  function forgetS(d, s, r) {
    var longTerm = W[11] * Math.pow(d, -W[12]) * (Math.pow(s + 1, W[13]) - 1) * Math.exp((1 - r) * W[14]);
    var shortTerm = s / Math.exp(W[17] * W[18]);
    return clampS(Math.min(longTerm, shortTerm));
  }
  function shortTermS(s, g) {
    var inc = Math.exp(W[17] * (g - 3 + W[18])) * Math.pow(s, -W[19]);
    if (g >= 2) inc = Math.max(inc, 1);
    return clampS(s * inc);
  }
  // Python round(): half to even
  function pyRound(x) {
    var f = Math.floor(x), diff = x - f;
    if (diff > 0.5) return f + 1;
    if (diff < 0.5) return f;
    return f % 2 === 0 ? f : f + 1;
  }
  function interval(s) {
    var days = (s / FACTOR) * (Math.pow(RETENTION, 1 / DECAY) - 1);
    return Math.min(Math.max(pyRound(days), 1), MAX_INTERVAL);
  }
  function round6(x) { return Math.round(x * 1e6) / 1e6; }

  // Dates are local calendar days as "YYYY-MM-DD".
  function dayNum(iso) { var p = iso.split("-"); return Date.UTC(+p[0], +p[1] - 1, +p[2]) / 86400000; }
  function addDays(iso, n) { var d = new Date((dayNum(iso) + n) * 86400000); return d.toISOString().slice(0, 10); }
  function today() {
    var d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  /** card: {state, stability, difficulty, reps, lapses, last_review}; g: 1..4; day: "YYYY-MM-DD" */
  function schedule(card, g, day) {
    var s = card.stability, d = card.difficulty, last = card.last_review;
    var reps = card.reps || 0, lapses = card.lapses || 0;
    var sNew, dNew;
    if (card.state === "new" || s == null || s === "" || d == null || d === "" || !last) {
      sNew = initS(g); dNew = initD(g);
    } else {
      s = +s; d = +d;
      var elapsed = Math.max(0, dayNum(day) - dayNum(last));
      dNew = nextD(d, g);
      if (elapsed === 0) sNew = shortTermS(s, g);
      else {
        var r = retrievability(elapsed, s);
        sNew = g === 1 ? forgetS(d, s, r) : recallS(d, s, r, g);
      }
    }
    if (g === 1 && reps > 0) lapses += 1;
    var iv = interval(sNew);
    return { state: "review", stability: round6(sNew), difficulty: round6(dNew), reps: reps + 1, lapses: lapses,
      last_review: day, due: addDays(day, iv), interval_days: iv };
  }

  function label(days) {
    if (days < 31) return days + "d";
    if (days < 365) return Math.round(days / 30.4) + "mo";
    return (days / 365).toFixed(1).replace(".0", "") + "y";
  }
  function previews(card, day) {
    var out = {};
    for (var g = 1; g <= 4; g++) out[g] = label(schedule(card, g, day).interval_days);
    return out;
  }

  return { schedule: schedule, previews: previews, today: today, addDays: addDays, dayNum: dayNum };
})();
if (typeof module !== "undefined") module.exports = FSRS;
