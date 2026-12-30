/* Bundle Binder · cards that live inside a bigger photo (a binder page or board photo).
   A card's photo path can end in "#box=x,y,w,h,r": the card's box inside the photo as fractions
   of its width and height, plus the photo's width ÷ height. The same photo then serves every
   card on it, and the board can show the real photo with each card as a tap spot. */
(function () {
  "use strict";
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  var RX = /#box=(-?[\d.]+),(-?[\d.]+),([\d.]+),([\d.]+),([\d.]+)$/;
  function parse(p) {
    var m = RX.exec(p || ""); if (!m) return null;
    var b = { src: p.slice(0, m.index), x: +m[1], y: +m[2], w: +m[3], h: +m[4], r: +m[5] };
    return b.w > 0 && b.h > 0 && b.r > 0 ? b : null;
  }
  function base(p) { return String(p || "").replace(/#.*$/, ""); }
  function make(src, box, W, H) {   // box in pixels {x, y, w, h} of a W × H photo
    var f = function (v) { return (Math.round(v * 10000) / 10000).toString(); };
    return base(src) + "#box=" + [box.x / W, box.y / H, box.w / W, box.h / H, W / H].map(f).join(",");
  }
  // markup for one card: a plain <img>, or a cropped view of the shared photo
  function html(p, url, alt, fit) {
    var b = parse(p);
    if (!b) return '<img src="' + esc(url(base(p))) + '" alt="' + esc(alt || "") + '" loading="lazy" draggable="false">';
    var H = 1000 / b.r;
    return '<svg class="crop" viewBox="' + [b.x * 1000, b.y * H, b.w * 1000, b.h * H].map(function (v) { return v.toFixed(1); }).join(" ") + '" preserveAspectRatio="xMidYMid ' + (fit === "cover" ? "slice" : "meet") + '"'
      + (alt ? ' role="img" aria-label="' + esc(alt) + '"' : ' aria-hidden="true"') + '><image href="' + esc(url(b.src)) + '" width="1000" height="' + H.toFixed(1) + '" preserveAspectRatio="none"/></svg>';
  }
  // the part of a loaded photo that a path shows, in pixels (for drawing onto a canvas)
  function srcRect(p, img) {
    var b = parse(p), W = img.naturalWidth, H = img.naturalHeight;
    return b ? { x: b.x * W, y: b.y * H, w: b.w * W, h: b.h * H } : { x: 0, y: 0, w: W, h: H };
  }
  // when every card on a board is cut from the same photo, that photo is the board
  function boardPhoto(paths) {
    if (!paths.length) return null;
    var first = parse(paths[0]); if (!first) return null;
    for (var i = 1; i < paths.length; i++) { var b = parse(paths[i]); if (!b || b.src !== first.src) return null; }
    return { src: first.src, r: first.r };
  }

  /* Find the cards on a page photo laid out as a rows × cols grid (binder page, gridded board).
     Each grid cell is searched for the card: the biggest solid run of rows and columns that
     differ from the paper. Falls back to the cell itself. Returns pixel boxes in reading order. */
  function pageCards(img, rows, cols) {
    rows = rows || 3; cols = cols || 3;
    var W = img.naturalWidth || img.width, H = img.naturalHeight || img.height;
    var k = Math.min(1, 900 / Math.max(W, H)), w = Math.max(1, Math.round(W * k)), h = Math.max(1, Math.round(H * k));
    var cv = document.createElement("canvas"); cv.width = w; cv.height = h;
    var cx = cv.getContext("2d", { willReadFrequently: true }); cx.drawImage(img, 0, 0, w, h);
    var px = cx.getImageData(0, 0, w, h).data;
    // paper colour: the brightest common tone
    var hist = new Uint32Array(256);
    for (var i = 0; i < px.length; i += 16) hist[(px[i] + px[i + 1] + px[i + 2]) / 3 | 0]++;
    var tot = 0, n = px.length / 16, paper = 255; for (var v = 255; v >= 0; v--) { tot += hist[v]; if (tot > n * 0.25) { paper = v; break; } }
    var ink = new Uint8Array(w * h);
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
      var o = (y * w + x) * 4, r = px[o], g = px[o + 1], bl = px[o + 2], mx = Math.max(r, g, bl), mn = Math.min(r, g, bl);
      ink[y * w + x] = (mx - mn > 40 || (r + g + bl) / 3 < paper - 38) ? 1 : 0;
    }
    function run(prof, minFrac) {   // longest stretch where the profile is above minFrac (small gaps allowed)
      var best = [0, prof.length], bl = 0, start = -1, gap = 0, maxGap = Math.max(2, prof.length * 0.04);
      for (var t = 0; t <= prof.length; t++) {
        var on = t < prof.length && prof[t] >= minFrac;
        if (on) { if (start < 0) start = t; gap = 0; }
        else if (start >= 0) { gap++; if (gap > maxGap || t === prof.length) { var e = t - gap + 1; if (e - start > bl) { bl = e - start; best = [start, e]; } start = -1; gap = 0; } }
      }
      return bl > prof.length * 0.3 ? best : null;
    }
    var out = [];
    for (var rr = 0; rr < rows; rr++) for (var cc = 0; cc < cols; cc++) {
      var x0 = Math.round(cc * w / cols), x1 = Math.round((cc + 1) * w / cols), y0 = Math.round(rr * h / rows), y1 = Math.round((rr + 1) * h / rows);
      var mxg = Math.round((x1 - x0) * 0.05), myg = Math.round((y1 - y0) * 0.05);   // skip the drawn grid lines
      var ax = x0 + mxg, bx = x1 - mxg, ay = y0 + myg, by = y1 - myg;
      var rowP = new Float32Array(by - ay), colP = new Float32Array(bx - ax);
      for (var yy = ay; yy < by; yy++) for (var xx = ax; xx < bx; xx++) if (ink[yy * w + xx]) { rowP[yy - ay]++; colP[xx - ax]++; }
      for (var q = 0; q < rowP.length; q++) rowP[q] /= (bx - ax);
      for (q = 0; q < colP.length; q++) colP[q] /= (by - ay);
      var ry = run(rowP, 0.25), rx = run(colP, 0.25), box;
      if (ry && rx) {
        var padX = (rx[1] - rx[0]) * 0.03, padY = (ry[1] - ry[0]) * 0.03;
        box = { x: Math.max(x0, ax + rx[0] - padX), y: Math.max(y0, ay + ry[0] - padY) };
        box.w = Math.min(x1, ax + rx[1] + padX) - box.x; box.h = Math.min(y1, ay + ry[1] + padY) - box.y;
        box.found = true;
      } else box = { x: x0 + mxg, y: y0 + myg, w: x1 - x0 - 2 * mxg, h: y1 - y0 - 2 * myg };
      box.cell = [x0, y0, x1, y1];
      out.push(box);
    }
    // white-bordered cards blend into the paper and come out too small: grow each box to at least
    // the typical card size on this page, around its own centre, kept inside its cell
    var found = out.filter(function (b) { return b.found; });
    function med(a) { a = a.slice().sort(function (p, q) { return p - q; }); return a.length ? a[a.length >> 1] : 0; }
    var mw = med(found.map(function (b) { return b.w; })), mh = med(found.map(function (b) { return b.h; }));
    return out.map(function (b) {
      var c = b.cell;
      if (found.length >= 3) {
        if (b.w < mw * 0.92) { var cxm = b.x + b.w / 2; b.w = Math.min(mw, c[2] - c[0]); b.x = Math.max(c[0], Math.min(c[2] - b.w, cxm - b.w / 2)); }
        if (b.h < mh * 0.92) { var cym = b.y + b.h / 2; b.h = Math.min(mh, c[3] - c[1]); b.y = Math.max(c[1], Math.min(c[3] - b.h, cym - b.h / 2)); }
      }
      return { x: b.x / k, y: b.y / k, w: b.w / k, h: b.h / k };
    });
  }

  /* Photos copied to this site by tools/mirror_photos.py (photos/list.js says which). Everything else, and any copy that
     doesn't load, comes from Supabase. */
  var here = null, ROOT = (document.currentScript && document.currentScript.src || "").replace(/[^\/]*$/, "");
  function photo(p, small) {   // the address on this site, or "" when there's no copy here
    if (!here) { here = {}; String(window.BBPhotos || "").split(" ").forEach(function (i) { if (i) here[i] = 1; }); }
    var m = /^cards\/([0-9a-f-]{36})\.jpg$/.exec(base(p)); return m && here[m[1]] ? ROOT + "photos/" + (small ? "s/" : "") + m[1] + ".webp" : "";
  }
  document.addEventListener("error", function (e) {
    var t = e.target, a = t && (t.tagName === "IMG" ? "src" : t.tagName === "image" ? "href" : ""), u = a && t.getAttribute(a), m = u && u.indexOf(ROOT + "photos/") === 0 && /([0-9a-f-]{36})\.webp$/.exec(u);
    if (m) t.setAttribute(a, (window.BB_CONFIG || {}).supabaseUrl + "/storage/v1/object/public/card-photos/cards/" + m[1] + ".jpg");
  }, true);

  window.BBCrop = { photo: photo, parse: parse, base: base, make: make, html: html, srcRect: srcRect, boardPhoto: boardPhoto, pageCards: pageCards };
})();
