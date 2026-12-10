/* ============================================================
   Sign customizations, applied around any sign type's renderer:
   - spec.extras: extra text boxes and pictures. Each one either
     floats on top of the sign where it was dragged, or ("Make room",
     dock: top|bottom|left|right) takes a band along that edge while
     the rest of the sign re-fits in the space that's left;
   - spec.nudge: small position nudges per element ({key: {x, y}},
     fractions of the sign's width/height);
   - spec.style.accent: the sign's main color (Ace Red by default).
   A sign with none of these renders byte-for-byte as before.
   ============================================================ */
"use strict";

/* Color choices offered in the editor. Ace brand first; the others are
   for seasonal or department signs. Any #RRGGBB also works (custom). */
const SIGN_COLORS = [
  { id: "#D40029", label: "Ace Red" },
  { id: "#9E0620", label: "Dark Red" },
  { id: "#000000", label: "Black" },
  { id: "#1F6F3F", label: "Green" },
  { id: "#1D4E89", label: "Blue" },
  { id: "#E36C0A", label: "Orange" },
  { id: "#6B2C91", label: "Purple" },
];
const EXTRA_TEXT_COLORS = ["#000000", "#D40029", "#FFFFFF", "#6D6E71", "#1D4E89", "#1F6F3F"];
const EXTRA_BG_COLORS = ["", "#D40029", "#000000", "#FFD200", "#E6E7E8", "#FFFFFF"];
const EXTRA_FONTS = { regular: "RobotoRegular", bold: "RobotoBold", black: "RobotoBlack" };
const NUDGE_MAX = 0.25;

const isHex = (c) => /^#[0-9a-f]{6}$/i.test(String(c || ""));

function validExtras(spec) {
  const list = spec && Array.isArray(spec.extras) ? spec.extras : [];
  return list.filter((x) => x && (x.kind === "image" ? !!x.src : String(x.text || "").trim()));
}

function hasNudges(spec) {
  const n = spec && spec.nudge;
  return !!n && Object.keys(n).some((k) => n[k] && (Math.abs(n[k].x || 0) > 1e-4 || Math.abs(n[k].y || 0) > 1e-4));
}

function signAccent(spec) {
  const a = spec && spec.style && spec.style.accent;
  return isHex(a) && a.toUpperCase() !== ACE_RED ? a : null;
}

/* ---------- free editing (6.0) ----------
   spec.xf = {partKey: {x, y, s, r, off}}: any part of the sign (a
   g[data-elem] group) moved by x/y (fractions of the sign's width and
   height), scaled by s and turned r degrees about its own center, or
   removed (off). Applied on top of the automatic layout, so nothing
   else on the sign shifts. The editor's selection box (freeedit.js)
   writes it; xfTransform is shared so a live drag and the final
   drawing can never disagree. */
const XF_S_MIN = 0.2, XF_S_MAX = 5;
function xfClean(t) {
  const n = (v, d) => (typeof v === "number" && isFinite(v) ? v : d);
  return {
    x: Math.max(-1.5, Math.min(1.5, n(t && t.x, 0))), y: Math.max(-1.5, Math.min(1.5, n(t && t.y, 0))),
    s: Math.max(XF_S_MIN, Math.min(XF_S_MAX, n(t && t.s, 1))), r: ((n(t && t.r, 0) % 360) + 360) % 360, off: !!(t && t.off),
  };
}
function xfIsIdentity(t) {
  const c = xfClean(t);
  return !c.off && Math.abs(c.x) < 1e-4 && Math.abs(c.y) < 1e-4 && Math.abs(c.s - 1) < 1e-4 && (c.r < 1e-3 || c.r > 360 - 1e-3);
}
function hasXf(spec) {
  const x = spec && spec.xf;
  return !!x && Object.keys(x).some((k) => x[k] && !xfIsIdentity(x[k]));
}
/* The transform for a part whose untransformed box is centered on cx,cy. */
function xfTransform(t, cx, cy, W, H) {
  const c = xfClean(t);
  const f = (v) => (Math.round(v * 100) / 100).toString();
  return `translate(${f(c.x * W)} ${f(c.y * H)}) rotate(${f(c.r)} ${f(cx)} ${f(cy)}) translate(${f(cx)} ${f(cy)}) scale(${(Math.round(c.s * 1000) / 1000)}) translate(${f(-cx)} ${f(-cy)})`;
}
/* A part's center is only known once it is laid out, so the sign is
   measured in a hidden, attached copy (getBBox needs a live document). */
let _xfHost = null;
function applyXf(body, xf, vw, vh, W, H) {
  if (!_xfHost || !_xfHost.isConnected) {
    _xfHost = document.createElement("div");
    _xfHost.setAttribute("aria-hidden", "true");
    _xfHost.style.cssText = "position:absolute;left:-99999px;top:0;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none";
    document.body.appendChild(_xfHost);
  }
  const SVGNS = "http://www.w3.org/2000/svg";
  _xfHost.innerHTML = `<svg xmlns="${SVGNS}" width="${vw}" height="${vh}" viewBox="0 0 ${vw} ${vh}">${body}</svg>`;
  const root = _xfHost.firstElementChild;
  try {
    for (const g of Array.from(root.querySelectorAll("g[data-elem]"))) {
      const key = g.getAttribute("data-elem");
      const t = xf[key];
      if (!t || xfIsIdentity(t) || !g.isConnected) continue;
      // only whole parts of the sign: not the pieces inside one product
      // of a Multi Product sign, and not a part nested inside another
      if (g.closest("g[data-product]") || (g.parentElement && g.parentElement.closest("g[data-elem]"))) continue;
      if (t.off) { g.remove(); continue; }
      const wrap = document.createElementNS(SVGNS, "g");
      g.parentNode.insertBefore(wrap, g);
      wrap.appendChild(g);
      let bb;
      try { bb = wrap.getBBox(); } catch (e) { continue; }
      if (!bb || (!bb.width && !bb.height)) continue;
      wrap.setAttribute("data-xf", key);
      wrap.setAttribute("transform", xfTransform(t, bb.x + bb.width / 2, bb.y + bb.height / 2, W, H));
    }
    // XML out (not innerHTML): the PDF export parses this as XML
    return stripSvgRoot(new XMLSerializer().serializeToString(root));
  } finally {
    _xfHost.innerHTML = "";
  }
}

function isCustomized(spec) {
  return validExtras(spec).length > 0 || hasNudges(spec) || !!signAccent(spec) || hasXf(spec);
}

const stripSvgRoot = (svg) => svg.replace(/^<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "");

/* Wrap each nudged g[data-elem] in a translate. DOM-based: element groups
   nest, so a string replace can't find their matching close tags. */
function applyNudges(body, nudge, w, h) {
  const doc = new DOMParser().parseFromString(
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">${body}</svg>`, "image/svg+xml");
  const root = doc.documentElement;
  if (!root || root.nodeName !== "svg") return body; // parse error: leave as is
  for (const g of Array.from(root.querySelectorAll("g[data-elem]"))) {
    const n = nudge[g.getAttribute("data-elem")];
    if (!n) continue;
    const dx = Math.max(-NUDGE_MAX, Math.min(NUDGE_MAX, n.x || 0)) * w;
    const dy = Math.max(-NUDGE_MAX, Math.min(NUDGE_MAX, n.y || 0)) * h;
    if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) continue;
    const wrap = doc.createElementNS("http://www.w3.org/2000/svg", "g");
    wrap.setAttribute("transform", `translate(${dx.toFixed(2)},${dy.toFixed(2)})`);
    g.parentNode.insertBefore(wrap, g);
    wrap.appendChild(g);
  }
  const out = new XMLSerializer().serializeToString(root);
  return stripSvgRoot(out);
}

/* One extra box's markup inside rect r. `i` tags it for the editor's
   drag/select (inert in print). */
async function extraMarkup(x, i, r, opts) {
  let m = "";
  const o = opts || {};
  const rad = Math.min(r.w, r.h) * 0.08;
  if (isHex(x.bg)) m += roundRect(r.x, r.y, r.w, r.h, rad, x.bg, null, 0);
  else if (o.panel) m += roundRect(r.x, r.y, r.w, r.h, rad, "none", GRAY5, Math.max(1.1, o.stroke || 1.2));
  if (x.kind === "image") {
    try {
      const uri = await toDataURI(x.src, "png");
      const nat = await imageSize(uri);
      const pad = Math.min(r.w, r.h) * (isHex(x.bg) ? 0.08 : 0.02);
      const k = Math.min((r.w - 2 * pad) / nat.w, (r.h - 2 * pad) / nat.h);
      const w = nat.w * k, h = nat.h * k;
      m += `<image x="${(r.x + (r.w - w) / 2).toFixed(2)}" y="${(r.y + (r.h - h) / 2).toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" href="${uri}"/>`;
    } catch (e) { /* unreadable picture: leave the box empty */ }
  } else {
    const fam = EXTRA_FONTS[x.weight] || EXTRA_FONTS.black;
    const lines = String(x.text || "").split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 8);
    const padX = r.w * (isHex(x.bg) ? 0.06 : 0.02), padY = r.h * (isHex(x.bg) ? 0.1 : 0.04);
    const aw = r.w - 2 * padX, ah = r.h - 2 * padY;
    const lh = 1.14;
    let size = ah / (lines.length * lh);
    for (const l of lines) size = Math.min(size, fitTextSize(l, fam, size, aw, 4));
    size *= Math.max(0.3, Math.min(1, x.scale || 1));
    const color = isHex(x.color) ? x.color : (isHex(x.bg) && x.bg !== "#FFFFFF" && x.bg !== "#E6E7E8" && x.bg !== "#FFD200" ? "#FFFFFF" : INK);
    const anchor = x.align === "left" ? "start" : x.align === "right" ? "end" : "middle";
    const tx = x.align === "left" ? r.x + padX : x.align === "right" ? r.x + r.w - padX : r.x + r.w / 2;
    const blockH = lines.length * size * lh;
    let y = r.y + (r.h - blockH) / 2 + size * 0.86;
    for (const l of lines) {
      m += svgText(tx, y, l, fam, size, color, { anchor });
      y += size * lh;
    }
  }
  // 6.0: a box can be turned about its own center
  const rot = typeof x.r === "number" && isFinite(x.r) && Math.abs(x.r % 360) > 1e-3
    ? ` transform="rotate(${(Math.round(x.r * 100) / 100)} ${(r.x + r.w / 2).toFixed(2)} ${(r.y + r.h / 2).toFixed(2)})"` : "";
  return `<g data-extra="${i}"${rot}>${m}</g>`;
}

/* "Make room" bands come off the edges in list order; the sign itself
   keeps at least half of each dimension. Returns the sign's own rect
   (rx, ry, rw, rh) and the bands. */
function dockBands(extras, W, H) {
  const m = frameMargin(W, H);
  let rx = 0, ry = 0, rw = W, rh = H;
  const bands = [];
  for (const x of extras) {
    if (!x.dock) continue;
    const frac = Math.max(0.08, Math.min(0.45, x.band || (x.dock === "top" || x.dock === "bottom" ? 0.2 : 0.3)));
    if (x.dock === "top" || x.dock === "bottom") {
      const bh = Math.min(H * frac, rh - H * 0.5);
      if (bh < 12) continue;
      const by = x.dock === "top" ? ry : ry + rh - bh;
      bands.push({ x, r: { x: rx + m, y: by + m, w: rw - 2 * m, h: bh - m } });
      if (x.dock === "top") ry += bh;
      rh -= bh;
    } else {
      const bw = Math.min(W * frac, rw - W * 0.5);
      if (bw < 12) continue;
      const bx = x.dock === "left" ? rx : rx + rw - bw;
      bands.push({ x, r: { x: bx + m, y: ry + m, w: bw - m, h: rh - 2 * m } });
      if (x.dock === "left") rx += bw;
      rw -= bw;
    }
  }
  return { rx, ry, rw, rh, bands };
}

/* The size (inches) the sign itself renders at once docked extras have
   taken their bands — what signLeftOff() lays out. */
function customInnerSize(spec, Win, Hin) {
  if (!isCustomized(spec)) return { w: Win, h: Hin };
  const d = dockBands(validExtras(spec), Win * PPI, Hin * PPI);
  return { w: d.rw / PPI, h: d.rh / PPI };
}

/* Render a sign of type t with its customizations at Win × Hin inches. */
async function renderCustomized(t, spec, Win, Hin) {
  if (!isCustomized(spec)) return t.render(spec, Win, Hin);
  const W = Win * PPI, H = Hin * PPI;
  const all = Array.isArray(spec.extras) ? spec.extras : [];
  const extras = validExtras(spec);
  const m = frameMargin(W, H);
  const { rx, ry, rw, rh, bands } = dockBands(extras, W, H);
  // the docked band panels sit flush with the sign's own frame line
  for (const b of bands) {
    if (b.x.dock === "top") b.r.h -= m * 0.5;
    else if (b.x.dock === "bottom") { b.r.y += m * 0.5; b.r.h -= m * 0.5; }
    else if (b.x.dock === "left") b.r.w -= m * 0.5;
    else { b.r.x += m * 0.5; b.r.w -= m * 0.5; }
  }
  let body = stripSvgRoot(await t.render(spec, rw / PPI, rh / PPI));
  if (hasNudges(spec)) body = applyNudges(body, spec.nudge, rw, rh);
  if (hasXf(spec)) body = applyXf(body, spec.xf, rw, rh, W, H);
  const accent = signAccent(spec);
  if (accent) body = body.replace(/#D40029/gi, accent);
  let out = `<rect x="0" y="0" width="${W}" height="${H}" fill="#ffffff"/>` +
    (rx || ry ? `<g transform="translate(${rx.toFixed(2)},${ry.toFixed(2)})">${body}</g>` : body);
  const stroke = Math.max(1.1, Math.min(W, H) / 340);
  for (const b of bands) out += await extraMarkup(b.x, all.indexOf(b.x), b.r, { panel: true, stroke });
  for (const x of extras) {
    if (x.dock) continue;
    const r = {
      x: (x.x == null ? 0.3 : x.x) * W, y: (x.y == null ? 0.4 : x.y) * H,
      w: Math.max(0.04, x.w || 0.4) * W, h: Math.max(0.03, x.h || 0.14) * H,
    };
    out += await extraMarkup(x, all.indexOf(x), r);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${out}</svg>`;
}
