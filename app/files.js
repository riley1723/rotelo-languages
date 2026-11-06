/*
 * Reads whatever the learner drops in and turns it into text (or images) for Claude.
 * Libraries load on demand from cdnjs, the only outside source the page uses.
 */
var LCFiles = (function () {
  "use strict";
  var CDN = "https://cdnjs.cloudflare.com/ajax/libs/";
  var LIBS = {
    pdf: [CDN + "pdf.js/3.11.174/pdf.min.js", CDN + "pdf.js/3.11.174/pdf.worker.min.js"],
    docx: [CDN + "mammoth/1.4.2/mammoth.browser.min.js"],
    xlsx: [CDN + "xlsx/0.18.5/xlsx.full.min.js"],
    zip: [CDN + "jszip/3.10.1/jszip.min.js"]
  };
  var loaded = {};
  function loadScript(url) {
    if (!loaded[url]) loaded[url] = new Promise(function (res, rej) {
      var s = document.createElement("script"); s.src = url; s.async = true;
      s.onload = res; s.onerror = function () { delete loaded[url]; rej(new Error("Couldn't load a file reader. Check your connection.")); };
      document.head.appendChild(s);
    });
    return loaded[url];
  }
  function need(kind) { return LIBS[kind].reduce(function (p, u) { return p.then(function () { return loadScript(u); }); }, Promise.resolve()); }

  var IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
  var TEXT_EXT = ["txt", "md", "markdown", "csv", "tsv", "json", "xml", "srt", "vtt", "html", "htm", "rtf", "tex", "yaml", "yml"];
  function ext(name) { var m = /\.([a-z0-9]+)$/i.exec(name || ""); return m ? m[1].toLowerCase() : ""; }
  function kindOf(file) {
    var e = ext(file.name), t = (file.type || "").toLowerCase();
    if (IMAGE_TYPES.indexOf(t) >= 0 || ["png", "jpg", "jpeg", "webp", "gif"].indexOf(e) >= 0) return "image";
    if (["heic", "heif"].indexOf(e) >= 0) return "heic";
    if (e === "pdf" || t === "application/pdf") return "pdf";
    if (e === "docx") return "docx";
    if (["xlsx", "xls", "ods", "numbers"].indexOf(e) >= 0) return "sheet";
    if (e === "zip" || t === "application/zip") return "zip";
    if (TEXT_EXT.indexOf(e) >= 0 || t.indexOf("text/") === 0 || t === "application/json") return "text";
    return "other";
  }
  function label(kind) { return { image: "Image", pdf: "PDF", docx: "Word document", sheet: "Spreadsheet", zip: "Zip (e.g. a Notion export)", text: "Text", heic: "iPhone photo", other: "File" }[kind]; }
  function size(n) { return n < 1024 ? n + " B" : n < 1048576 ? Math.round(n / 1024) + " KB" : (n / 1048576).toFixed(1) + " MB"; }

  function htmlToText(html) {
    var doc = new DOMParser().parseFromString(html, "text/html");
    doc.querySelectorAll("script,style").forEach(function (n) { n.remove(); });
    doc.querySelectorAll("br,p,div,li,tr,h1,h2,h3,h4,h5,h6").forEach(function (n) { n.append("\n"); });
    doc.querySelectorAll("td,th").forEach(function (n) { n.append("\t"); });
    return (doc.body ? doc.body.textContent : "").replace(/\n{3,}/g, "\n\n").trim();
  }
  function textOf(name, raw) {
    var e = ext(name);
    if (e === "html" || e === "htm") return htmlToText(raw);
    if (e === "rtf") return raw.replace(/\\par[d]?/g, "\n").replace(/\{\*?\\[^{}]+}|[{}]|\\\S+ ?/g, "").trim();
    return raw;
  }

  function readPdf(buf, maxImages) {
    return need("pdf").then(function () {
      var lib = window.pdfjsLib;
      lib.GlobalWorkerOptions.workerSrc = LIBS.pdf[1]; // runs on the page itself (pdf.worker loaded as a script)
      return lib.getDocument({ data: buf }).promise;
    }).then(function (pdf) {
      var pages = [], i = 1;
      function next() {
        if (i > pdf.numPages) return Promise.resolve();
        var n = i++;
        return pdf.getPage(n).then(function (page) {
          return page.getTextContent().then(function (tc) {
            var lines = [], last = null;
            tc.items.forEach(function (it) {
              var y = it.transform ? Math.round(it.transform[5]) : 0;
              if (last !== null && Math.abs(y - last) > 2) lines.push("\n"); else if (lines.length) lines.push(" ");
              lines.push(it.str); last = y;
            });
            pages.push({ page: page, text: lines.join("").replace(/[ \t]+/g, " ").trim() });
          });
        }).then(next);
      }
      return next().then(function () {
        var text = pages.map(function (p) { return p.text; }).join("\n\n").trim();
        if (text.replace(/\s/g, "").length > 30 || !maxImages) return { text: text, images: [] };
        // A scanned PDF has no text layer: send its first pages as pictures instead.
        var imgs = [];
        return pages.slice(0, maxImages).reduce(function (p, pg) {
          return p.then(function () {
            var vp = pg.page.getViewport({ scale: 1.6 }), c = document.createElement("canvas");
            c.width = vp.width; c.height = vp.height;
            return pg.page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise.then(function () {
              return new Promise(function (r) { c.toBlob(function (b) { if (b) imgs.push(b); r(); }, "image/png"); });
            });
          });
        }, Promise.resolve()).then(function () { return { text: "", images: imgs, scanned: true }; });
      });
    });
  }
  function readDocx(buf) { return need("docx").then(function () { return window.mammoth.extractRawText({ arrayBuffer: buf }); }).then(function (r) { return r.value || ""; }); }
  function readSheet(buf) {
    return need("xlsx").then(function () {
      var wb = window.XLSX.read(buf, { type: "array" });
      return wb.SheetNames.map(function (n) { return "## " + n + "\n" + window.XLSX.utils.sheet_to_csv(wb.Sheets[n]); }).join("\n\n");
    });
  }
  function readZip(buf, depth) {
    return need("zip").then(function () { return window.JSZip.loadAsync(buf); }).then(function (zip) {
      var entries = [];
      zip.forEach(function (path, entry) { if (!entry.dir && !/(^|\/)(__MACOSX|\.)/.test(path)) entries.push(entry); });
      var out = { texts: [], images: [], skipped: [] };
      return entries.slice(0, 200).reduce(function (p, entry) {
        return p.then(function () {
          var fake = { name: entry.name, type: "", size: 0 };
          var k = kindOf(fake);
          if (k === "text") return entry.async("string").then(function (s) { out.texts.push({ name: entry.name, text: textOf(entry.name, s) }); });
          if (k === "image") return entry.async("blob").then(function (b) { out.images.push(b); });
          if ((k === "pdf" || k === "docx" || k === "sheet" || (k === "zip" && depth < 2))) return entry.async("arraybuffer").then(function (ab) {
            return readOne({ name: entry.name, type: "", size: ab.byteLength, _buf: ab }, 0, depth + 1).then(function (r) {
              out.texts = out.texts.concat(r.texts); out.images = out.images.concat(r.images); out.skipped = out.skipped.concat(r.skipped);
            });
          });
          out.skipped.push({ name: entry.name, reason: "can't read this kind of file" });
        });
      }, Promise.resolve()).then(function () { return out; });
    });
  }
  function buffer(file) { return file._buf ? Promise.resolve(file._buf) : file.arrayBuffer(); }

  /** One file -> {texts:[{name,text}], images:[Blob], skipped:[{name,reason}]} */
  function readOne(file, maxImages, depth) {
    var k = kindOf(file), name = file.name;
    var empty = { texts: [], images: [], skipped: [] };
    function fail(reason) { return { texts: [], images: [], skipped: [{ name: name, reason: reason }] }; }
    if (k === "image") return Promise.resolve({ texts: [], images: [file], skipped: [] });
    if (k === "heic") return Promise.resolve(fail("iPhone HEIC photos can't be read here. Take a screenshot instead (PNG or JPEG)."));
    if (k === "text") return file.text().then(function (s) { return { texts: [{ name: name, text: textOf(name, s) }], images: [], skipped: [] }; });
    if (k === "pdf") return buffer(file).then(function (b) { return readPdf(b, maxImages); }).then(function (r) {
      if (!r.text && !r.images.length) return fail("no readable text in this PDF");
      return { texts: r.text ? [{ name: name, text: r.text }] : [], images: r.images, skipped: [] };
    });
    if (k === "docx") return buffer(file).then(readDocx).then(function (t) { return { texts: [{ name: name, text: t }], images: [], skipped: [] }; });
    if (k === "sheet") return buffer(file).then(readSheet).then(function (t) { return { texts: [{ name: name, text: t }], images: [], skipped: [] }; });
    if (k === "zip") return buffer(file).then(function (b) { return readZip(b, depth || 0); });
    if (ext(name) === "doc") return Promise.resolve(fail("old .doc files can't be read. Save it as .docx or PDF."));
    return file.text().then(function (s) {
      // Unknown type: accept it if it looks like plain text.
      if (s && !/[\u0000-\u0008\u000E-\u001F]/.test(s.slice(0, 2000))) return { texts: [{ name: name, text: s }], images: [], skipped: [] };
      return fail("can't read this kind of file");
    }, function () { return fail("can't read this kind of file"); }).then(function (r) { return r || empty; });
  }

  /** Many files -> merged result. maxImages caps how many PDF pages may be turned into pictures. */
  function readAll(files, maxImages, onProgress) {
    var out = { texts: [], images: [], skipped: [] }, i = 0;
    return files.reduce(function (p, f) {
      return p.then(function () {
        if (onProgress) onProgress(++i, files.length, f.name);
        return readOne(f, maxImages, 0).catch(function (e) { return { texts: [], images: [], skipped: [{ name: f.name, reason: (e && e.message) || "couldn't open it" }] }; });
      }).then(function (r) { out.texts = out.texts.concat(r.texts); out.images = out.images.concat(r.images); out.skipped = out.skipped.concat(r.skipped); });
    }, Promise.resolve()).then(function () { return out; });
  }

  /** Split text into chunks of at most max characters on line boundaries. */
  function chunk(text, max) {
    var lines = text.split("\n"), chunks = [], cur = "";
    lines.forEach(function (l) {
      while (l.length > max) { if (cur) { chunks.push(cur); cur = ""; } chunks.push(l.slice(0, max)); l = l.slice(max); }
      if ((cur + "\n" + l).length > max && cur) { chunks.push(cur); cur = l; } else cur = cur ? cur + "\n" + l : l;
    });
    if (cur.trim()) chunks.push(cur);
    return chunks;
  }

  return { readAll: readAll, need: need, kindOf: kindOf, label: label, size: size, chunk: chunk, LIBS: LIBS };
})();
