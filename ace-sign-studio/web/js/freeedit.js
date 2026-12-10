/* ============================================================
   Free editing on the preview (6.0). Click any part of the sign (logo,
   photo, name, price block, footer, arrow, date tag, or a text box or
   picture you added) to select it. A selected part gets a box with
   corner dots (resize), a round handle above it (turn), and a small
   toolbar (line up, bigger/smaller, turn, put back, remove). Drag the
   part itself to move it; arrow keys nudge it; Delete removes it.

   Parts of the sign store their change in spec.xf (render-custom.js
   draws it); added boxes keep theirs on the box itself (x, y, w, h, r).
   While dragging, only the part's own transform changes — no redraw —
   so it follows the hand exactly; toolbar changes ease over 180 ms.
   Everything here lives in the preview's DOM only: nothing prints.
   Classic script sharing globals; loaded after preview.js.
   ============================================================ */
"use strict";

const FE = {
  sel: null,     // {kind: "elem", key} | {kind: "extra", i}
  svg: null,
  drag: null,    // a move / resize / turn in progress
  tween: 0,      // rAF id of a toolbar change easing into place
  bar: null,     // the floating toolbar
  hover: null,
};
const FE_NS = "http://www.w3.org/2000/svg";
const FE_HIDE_ON_DELETE = { logo: "logo", image: "image", name: "name" }; // these re-flow the sign when removed
const FE_LABELS = { arrow: "Arrow", dates: "Date tag", detail: "Small line", footer: "SKU & footer", info: "Info boxes", logo: "Ace logo", image: "Photo", name: "Name", price: "Price" };

function feLabel(sel) {
  if (!sel) return "";
  if (sel.kind === "extra") {
    const x = App.spec.extras && App.spec.extras[sel.i];
    return x && x.kind === "image" ? "Picture" : "Text box";
  }
  const t = typeById(App.typeId);
  const d = t && scalablesForType(t).find((p) => p.key === sel.key);
  return (d && d.label) || FE_LABELS[sel.key] || "Part";
}

/* Drawing units per screen pixel, the cut inset and the sign's own size. */
function feGeom(svg) {
  const vb = svg.viewBox.baseVal;
  const shown = svg.getBoundingClientRect().width || 1;
  const cut = (sizeById(App.sizeId).cut || 0) * PPI;
  return { k: vb.width / shown, cut, W: vb.width - 2 * cut, H: vb.height - 2 * cut };
}

/* The parts that can be selected: top-level sign parts and added boxes
   (not the products inside a Multi Product sign — those swap by drag). */
function feParts(svg) {
  const all = [...svg.querySelectorAll("g[data-elem], g[data-extra]")].filter((g) => !g.closest("g[data-product]"));
  const set = new Set(all);
  return all.filter((g) => {
    for (let a = g.parentElement; a && a !== svg; a = a.parentElement) if (set.has(a)) return false;
    return true;
  });
}
function feSelOf(g) {
  return g.hasAttribute("data-extra") ? { kind: "extra", i: parseInt(g.dataset.extra, 10) } : { kind: "elem", key: g.dataset.elem };
}
function feSame(a, b) {
  return !!a && !!b && a.kind === b.kind && a.key === b.key && a.i === b.i;
}
function feNode(svg, sel) {
  if (!svg || !sel) return null;
  return feParts(svg).find((g) => feSame(feSelOf(g), sel)) || null;
}
function feVals(key) {
  return xfClean(App.spec.xf && App.spec.xf[key]);
}

/* A sign part's transform wrapper (made on the fly when it has none yet),
   with the part's untransformed center remembered on it. */
function feWrap(g) {
  let w = g.closest("g[data-xf]");
  if (!w || w === g) {
    w = document.createElementNS(FE_NS, "g");
    w.setAttribute("data-xf", g.dataset.elem);
    g.parentNode.insertBefore(w, g);
    w.appendChild(g);
  }
  if (!w._c) {
    // the part's own box, in the wrapper's units (a glide in progress
    // sits between the two and must not be counted)
    let bb = { x: 0, y: 0, width: 0, height: 0 };
    try {
      const b = g.getBBox();
      const m = g.transform.baseVal.numberOfItems ? g.transform.baseVal.consolidate().matrix : null;
      if (m) {
        const pts = [[b.x, b.y], [b.x + b.width, b.y], [b.x + b.width, b.y + b.height], [b.x, b.y + b.height]].map(([px, py]) => [m.a * px + m.c * py + m.e, m.b * px + m.d * py + m.f]);
        const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
        bb = { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
      } else bb = { x: b.x, y: b.y, width: b.width, height: b.height };
    } catch (e) { /* not laid out */ }
    w._bb = bb;
    w._c = { x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 };
  }
  return w;
}

/* ---------- selection box ---------- */
function feClearUI() {
  if (FE.svg) FE.svg.querySelectorAll(".fe-ui").forEach((n) => n.remove());
}
function feMk(tag, attrs, cls) {
  const n = document.createElementNS(FE_NS, tag);
  for (const k of Object.keys(attrs)) n.setAttribute(k, attrs[k]);
  if (cls) n.setAttribute("class", cls);
  return n;
}
/* Box, four corner dots and the turn handle around rect b, drawn in the
   coordinate system of `host`; `u` is one screen pixel in those units. */
function feBoxUI(host, b, u, o) {
  const ui = feMk("g", {}, "fe-ui");
  const pad = 5 * u;
  const x = b.x - pad, y = b.y - pad, w = b.width + 2 * pad, h = b.height + 2 * pad;
  ui.appendChild(feMk("rect", { x, y, width: w, height: h, rx: 3 * u, fill: "none", "stroke-width": 1.6 * u }, "fe-box"));
  if (!o || o.handles !== false) {
    // the turn handle sits above the box, or below it when the part is
    // right at the top of the sheet (where it would be cut off)
    // ("in": no room on either side, so it sits just inside the top edge)
    const stem = 22 * u, side = (o && o.below) || "";
    const y0 = side === "below" ? y + h : y, y1 = side === "below" ? y + h + stem : side === "in" ? y + stem : y - stem;
    ui.appendChild(feMk("line", { x1: x + w / 2, y1: y0, x2: x + w / 2, y2: y1, "stroke-width": 1.4 * u }, "fe-stem"));
    const rot = feMk("circle", { cx: x + w / 2, cy: y1, r: 7.5 * u, "stroke-width": 2 * u }, "fe-handle fe-rot");
    rot.dataset.h = "rot";
    rot.appendChild(feMk("title", {}));
    rot.firstChild.textContent = "Drag to turn it (hold Shift for even steps)";
    ui.appendChild(rot);
    for (const [hx, hy, id] of [[x, y, "nw"], [x + w, y, "ne"], [x + w, y + h, "se"], [x, y + h, "sw"]]) {
      const c = feMk("circle", { cx: hx, cy: hy, r: 6.5 * u, "stroke-width": 2 * u }, "fe-handle fe-corner fe-" + id);
      c.dataset.h = id;
      c.appendChild(feMk("title", {}));
      c.firstChild.textContent = "Drag to make it bigger or smaller";
      ui.appendChild(c);
    }
  }
  host.appendChild(ui);
  return ui;
}
function feExtraRect(x, g) {
  return { x: g.cut + (x.x == null ? 0.3 : x.x) * g.W, y: g.cut + (x.y == null ? 0.4 : x.y) * g.H, width: Math.max(0.04, x.w || 0.4) * g.W, height: Math.max(0.03, x.h || 0.14) * g.H };
}
function feDrawUI(live) {
  const svg = FE.svg;
  if (!svg || !svg.isConnected) return;
  feClearUI();
  const node = feNode(svg, FE.sel);
  if (!node) return;
  const g = feGeom(svg);
  // keep the handle's side steady through a drag
  if (!FE.drag || FE._below == null) {
    const nr = node.getBoundingClientRect(), sr = svg.getBoundingClientRect();
    FE._below = nr.top - sr.top >= 36 ? "" : sr.bottom - nr.bottom >= 36 ? "below" : "in";
  }
  const below = FE._below;
  if (FE.sel.kind === "elem") {
    const w = feWrap(node);
    const v = live || feVals(FE.sel.key);
    w.setAttribute("transform", xfTransform(v, w._c.x, w._c.y, g.W, g.H));
    // drawn on top of everything (a handle under a neighboring part could
    // not be grabbed), in the wrapper's own coordinates
    const ui = feBoxUI(svg, w._bb, g.k / v.s, { below });
    const a = svg.getScreenCTM(), b = w.getScreenCTM();
    if (a && b) {
      const m = a.inverse().multiply(b);
      ui.setAttribute("transform", `matrix(${m.a} ${m.b} ${m.c} ${m.d} ${m.e} ${m.f})`);
    }
  } else {
    const x = App.spec.extras && App.spec.extras[FE.sel.i];
    if (!x) return;
    if (x.dock) {
      let bb;
      try { bb = node.getBBox(); } catch (e) { return; }
      feBoxUI(svg, bb, g.k, { handles: false });
      return;
    }
    const r = feExtraRect(x, g);
    const ui = feBoxUI(svg, r, g.k, { below });
    if (x.r) ui.setAttribute("transform", `rotate(${x.r} ${r.x + r.width / 2} ${r.y + r.height / 2})`);
  }
  if (FE._fresh) {
    FE._fresh = false;
    if (previewMotionOK()) for (const u of svg.querySelectorAll(".fe-ui")) u.classList.add("fe-new");
  }
  if (FE.drag) FE.svg.classList.add("fe-dragging"); else FE.svg.classList.remove("fe-dragging");
  // a part being moved lifts off the sheet a little
  for (const w of svg.querySelectorAll("g[data-xf].fe-lift")) w.classList.remove("fe-lift");
  if (FE.drag && FE.drag.mode === "move" && FE.sel.kind === "elem") { const w = node.closest("g[data-xf]"); if (w) w.classList.add("fe-lift"); }
}

/* ---------- toolbar ---------- */
const FE_ICONS = {
  left: '<path d="M3 2v12M6 5h7v2.5H6zM6 9h4.5v2.5H6z"/>',
  center: '<path d="M8 2v12M3.5 5h9v2.5h-9zM5 9h6v2.5H5z"/>',
  right: '<path d="M13 2v12M3 5h7v2.5H3zM5.500 9H10v2.5H5.5z"/>',
  top: '<path d="M2 3h12M5 6h2.5v7H5zM9 6h2.5v4.500H9z"/>',
  middle: '<path d="M2 8h12M5 3.500h2.500v9H5zM9 5h2.500v6H9z"/>',
  bottom: '<path d="M2 13h12M5 3h2.500v7H5zM9 5.500h2.500V10H9z"/>',
  smaller: '<path d="M3.500 8h9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  bigger: '<path d="M3.500 8h9M8 3.500v9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  ccw: '<path d="M4 5.500A5 5 0 1 1 3 8" fill="none" stroke="currentColor" stroke-width="1.700" stroke-linecap="round"/><path d="M1.500 2.500v3.500H5z"/>',
  cw: '<path d="M12 5.500A5 5 0 1 0 13 8" fill="none" stroke="currentColor" stroke-width="1.700" stroke-linecap="round"/><path d="M14.500 2.500v3.500H11z"/>',
  reset: '<path d="M8 3a5 5 0 1 1-4.600 3" fill="none" stroke="currentColor" stroke-width="1.700" stroke-linecap="round"/><path d="M1.800 2.800l.4 4 3.800-1.300z"/>',
  edit: '<path d="M3 13l.600-3L10.500 3.100l2.400 2.400L6 12.400zM9.300 4.300l2.400 2.400" fill="none" stroke="currentColor" stroke-width="1.500" stroke-linejoin="round"/>',
  trash: '<path d="M3 4.500h10M6.500 4.500V3h3v1.500M4.500 4.500l.600 8.500h5.800l.600-8.500M7 7v4M9 7v4" fill="none" stroke="currentColor" stroke-width="1.500" stroke-linecap="round" stroke-linejoin="round"/>',
};
function feBarBtn(icon, title, fn, cls) {
  const b = el("button", "fe-btn" + (cls ? " " + cls : ""));
  b.type = "button";
  b.title = title;
  b.setAttribute("aria-label", title);
  b.dataset.act = icon;
  b.innerHTML = `<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true">${FE_ICONS[icon]}</svg>`;
  b.onclick = (e) => { e.stopPropagation(); fn(); };
  return b;
}
function feBuildBar() {
  const was = FE.bar ? FE.bar.getBoundingClientRect() : null;
  feRemoveBar();
  const sel = FE.sel;
  if (!sel) return;
  const x = sel.kind === "extra" ? App.spec.extras && App.spec.extras[sel.i] : null;
  const docked = !!(x && x.dock);
  const bar = el("div", "fe-bar");
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", `${feLabel(sel)}: move, size and turn`);
  bar.addEventListener("pointerdown", (e) => e.stopPropagation());
  bar.appendChild(el("span", "fe-name", feLabel(sel)));
  const sep = () => bar.appendChild(el("span", "fe-sep"));
  if (!docked) {
    sep();
    bar.appendChild(feBarBtn("left", "Line up with the left edge", () => feAlign("x", 0)));
    bar.appendChild(feBarBtn("center", "Center it left to right", () => feAlign("x", 0.5)));
    bar.appendChild(feBarBtn("right", "Line up with the right edge", () => feAlign("x", 1)));
    bar.appendChild(feBarBtn("top", "Line up with the top", () => feAlign("y", 0)));
    bar.appendChild(feBarBtn("middle", "Center it top to bottom", () => feAlign("y", 0.5)));
    bar.appendChild(feBarBtn("bottom", "Line up with the bottom", () => feAlign("y", 1)));
    sep();
    bar.appendChild(feBarBtn("smaller", "Smaller", () => feScaleBy(1 / 1.1)));
    bar.appendChild(feBarBtn("bigger", "Bigger", () => feScaleBy(1.1)));
    bar.appendChild(feBarBtn("ccw", "Turn left", () => feRotateBy(-15)));
    bar.appendChild(feBarBtn("cw", "Turn right", () => feRotateBy(15)));
    sep();
    bar.appendChild(feBarBtn("reset", sel.kind === "extra" ? "Set it straight again" : "Put it back where it was", feReset));
  } else sep();
  if (sel.kind === "extra") bar.appendChild(feBarBtn("edit", "Change its words, color or picture", () => { setEditorTab("look"); focusExtraCard(sel.i); }));
  bar.appendChild(feBarBtn("trash", "Remove it from the sign (Delete key)", feDelete, "fe-danger"));
  document.body.appendChild(bar);
  FE.bar = bar;
  if (was && previewMotionOK()) {
    // picking another part: the toolbar glides over instead of blinking
    bar.classList.add("fe-bar-move");
    bar.style.left = Math.round(was.left) + "px";
    bar.style.top = Math.round(was.top) + "px";
    void bar.offsetWidth;
  }
  fePlaceBar();
}
function feRemoveBar() {
  if (FE.bar) { FE.bar.remove(); FE.bar = null; }
}
function fePlaceBar() {
  const bar = FE.bar;
  if (!bar) return;
  const node = feNode(FE.svg, FE.sel);
  const stage = FE.svg && FE.svg.closest(".preview-stage");
  if (!node || !stage) { bar.style.display = "none"; return; }
  bar.style.display = FE.drag ? "none" : "";
  if (FE.drag) return;
  // "Put it back" only lights up once there is something to put back
  const rs = bar.querySelector('[data-act="reset"]');
  if (rs) {
    const x = FE.sel.kind === "extra" ? App.spec.extras[FE.sel.i] : null;
    rs.disabled = FE.sel.kind === "extra" ? !(x && x.r) : xfIsIdentity(App.spec.xf && App.spec.xf[FE.sel.key]);
  }
  const r = node.getBoundingClientRect();
  const sr = stage.getBoundingClientRect();
  const bw = bar.offsetWidth, bh = bar.offsetHeight;
  // above the part (clear of the turn handle); else below it; else pinned
  // to the top of the preview area, so it never covers Add to Queue
  let top = r.top - bh - (FE._below ? 12 : 44);
  if (top < sr.top - bh - 4) {
    top = r.bottom + (FE._below === "below" ? 44 : 14);
    if (top + bh > sr.bottom) top = sr.top + 6;
  }
  top = Math.max(8, top);
  // kept over the preview when it fits there, so it never covers the queue
  const fits = bw + 8 <= sr.width;
  const lo = fits ? sr.left + 4 : 8, hi = fits ? sr.right - bw - 4 : window.innerWidth - bw - 8;
  const left = Math.max(lo, Math.min(hi, r.left + r.width / 2 - bw / 2));
  bar.style.left = Math.round(left) + "px";
  bar.style.top = Math.round(top) + "px";
}

/* ---------- select / deselect ---------- */
function feSelect(sel) {
  if (feSame(FE.sel, sel)) return;
  FE.sel = sel;
  FE._fresh = true; // the box and its handles pop in once, not on every redraw
  feDrawUI();
  feBuildBar();
}
function feDeselect() {
  if (!FE.sel) return;
  FE.sel = null;
  feClearUI();
  feRemoveBar();
}

/* Called after every preview redraw. */
function feAttach(svg) {
  FE.svg = svg;
  for (const g of feParts(svg)) {
    const sel = feSelOf(g);
    const x = sel.kind === "extra" ? App.spec.extras && App.spec.extras[sel.i] : null;
    g.style.cursor = x && x.dock ? "pointer" : "move";
    if (!g.querySelector(":scope > title")) {
      const tip = document.createElementNS(FE_NS, "title");
      tip.textContent = `${feLabel(sel)}: click to select it, drag to move it`;
      g.insertBefore(tip, g.firstChild);
    }
    // wrapped up front: re-parenting a part between press and release
    // would swallow the click that opens its words for typing
    if (sel.kind === "elem") feWrap(g);
    g.addEventListener("pointerenter", () => { if (!FE.drag && !feSame(FE.sel, sel)) feHover(g); });
    g.addEventListener("pointerleave", feUnhover);
    g.addEventListener("pointerdown", (e) => feDown(e, g, sel));
    g.addEventListener("click", (e) => {
      if (_swallowClick) return;
      // a click that lands on the part itself (not on its words) must not
      // count as a click on the empty sign, which deselects
      e.stopPropagation();
    });
  }
  svg.addEventListener("pointerdown", (e) => {
    const h = e.target.closest && e.target.closest(".fe-handle");
    if (h) feHandleDown(e, h.dataset.h);
  });
  if (FE.sel && !feNode(svg, FE.sel)) { FE.sel = null; feRemoveBar(); }
  if (FE._settle && !FE.drag) {
    FE._settle = false;
    const n = FE.sel && feNode(svg, FE.sel);
    if (n && previewMotionOK()) {
      n.style.transformBox = "fill-box";
      n.style.transformOrigin = "50% 50%";
      n.animate([{ transform: "scale(1.045)" }, { transform: "scale(.99)", offset: 0.6 }, { transform: "scale(1)" }], { duration: 260, easing: "cubic-bezier(.22,.8,.24,1)" });
    }
  }
  if (FE.sel) { feDrawUI(); if (!FE.bar) feBuildBar(); else fePlaceBar(); }
}

function feHover(g) {
  feUnhover();
  try {
    const bb = g.getBBox();
    const m = g.transform.baseVal.numberOfItems ? g.transform.baseVal.consolidate().matrix : null;
    let x0 = bb.x, y0 = bb.y, x1 = bb.x + bb.width, y1 = bb.y + bb.height;
    if (m) {
      const pts = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([px, py]) => [m.a * px + m.c * py + m.e, m.b * px + m.d * py + m.f]);
      x0 = Math.min(...pts.map((p) => p[0])); x1 = Math.max(...pts.map((p) => p[0]));
      y0 = Math.min(...pts.map((p) => p[1])); y1 = Math.max(...pts.map((p) => p[1]));
    }
    const ctm = g.parentNode.getScreenCTM();
    const u = ctm && ctm.a ? 1 / Math.abs(ctm.a) : 1;
    const r = feMk("rect", { x: x0 - 5 * u, y: y0 - 5 * u, width: x1 - x0 + 10 * u, height: y1 - y0 + 10 * u, rx: 3 * u, fill: "none", "stroke-width": 1.4 * u, "stroke-dasharray": `${5 * u} ${4 * u}`, "pointer-events": "none" }, "fe-hover");
    g.parentNode.insertBefore(r, g.nextSibling);
    FE.hover = r;
  } catch (e) { /* not laid out: no outline */ }
}
function feUnhover() {
  if (FE.hover) { FE.hover.remove(); FE.hover = null; }
}

/* ---------- writing a change ---------- */
function feCommitElem(key, v) {
  const xf = Object.assign({}, App.spec.xf);
  if (xfIsIdentity(v)) delete xf[key];
  else {
    const c = xfClean(v);
    xf[key] = { x: Math.round(c.x * 10000) / 10000, y: Math.round(c.y * 10000) / 10000, s: Math.round(c.s * 1000) / 1000, r: Math.round(c.r * 10) / 10 };
  }
  if (Object.keys(xf).length) App.spec.xf = xf; else delete App.spec.xf;
  schedulePreview();
  feRefreshSection();
  const rb = $("#scaleResetBtn");
  if (rb && hasXf(App.spec)) rb.disabled = false;
}
function feRoundExtra(x) {
  for (const k of ["x", "y", "w", "h"]) x[k] = Math.round(x[k] * 1000) / 1000;
  if (x.r != null) { x.r = Math.round((((x.r % 360) + 360) % 360) * 10) / 10; if (!x.r) delete x.r; }
}

/* ---------- drag to move ---------- */
function feDown(e, g, sel) {
  if (e.button !== 0 || (e.target.closest && e.target.closest(".fe-handle"))) return;
  feCancelTween();
  feSelect(sel);
  feUnhover();
  const x = sel.kind === "extra" ? App.spec.extras[sel.i] : null;
  if (x && x.dock) return; // a docked band is placed by its edge, not by dragging
  const svg = FE.svg, geo = feGeom(svg);
  const sx = e.clientX, sy = e.clientY;
  const start = sel.kind === "elem" ? feVals(sel.key) : { x: x.x == null ? 0.3 : x.x, y: x.y == null ? 0.4 : x.y };
  const wrap = sel.kind === "elem" ? feWrap(g) : null;
  let moved = false, last = null;
  const move = (ev) => {
    if (!moved) {
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return;
      moved = true;
      FE.drag = { mode: "move" };
      closeInlineEdit();
      document.body.classList.add("fe-moving");
      fePlaceBar();
    }
    let nx = start.x + ((ev.clientX - sx) * geo.k) / geo.W, ny = start.y + ((ev.clientY - sy) * geo.k) / geo.H;
    // the part's center catches on the sign's center lines (Alt = free)
    const snap = (6 * geo.k);
    let gx = false, gy = false;
    if (!ev.altKey) {
      if (sel.kind === "elem") {
        if (Math.abs(wrap._c.x + nx * geo.W - geo.W / 2) < snap) { nx = (geo.W / 2 - wrap._c.x) / geo.W; gx = true; }
        if (Math.abs(wrap._c.y + ny * geo.H - geo.H / 2) < snap) { ny = (geo.H / 2 - wrap._c.y) / geo.H; gy = true; }
      } else {
        const w = Math.max(0.04, x.w || 0.4), h = Math.max(0.03, x.h || 0.14);
        if (Math.abs((nx + w / 2 - 0.5) * geo.W) < snap) { nx = 0.5 - w / 2; gx = true; }
        if (Math.abs((ny + h / 2 - 0.5) * geo.H) < snap) { ny = 0.5 - h / 2; gy = true; }
      }
    }
    if (sel.kind === "elem") {
      last = Object.assign({}, start, { x: nx, y: ny });
      feDrawUI(last);
    } else {
      x.x = Math.max(-0.3, Math.min(1.1, nx));
      x.y = Math.max(-0.3, Math.min(1.1, ny));
      feRoundExtra(x);
      App._extraDragging = true;
      schedulePreview();
    }
    feGuides(gx, gy, geo);
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    if (!moved) return;
    FE.drag = null;
    App._extraDragging = false;
    document.body.classList.remove("fe-moving");
    feGuides(false, false, geo);
    _swallowClick = true;
    setTimeout(() => { _swallowClick = false; }, 0);
    FE._settle = true; // the dropped part lands with a tiny bounce
    if (sel.kind === "elem" && last) feCommitElem(sel.key, last);
    else { schedulePreview(); feDrawUI(); }
    fePlaceBar();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
}
/* Thin center lines shown while a dragged part is caught on them. */
function feGuides(gx, gy, geo) {
  const svg = FE.svg;
  if (!svg) return;
  const key = (gx ? "x" : "") + (gy ? "y" : "");
  if (svg._feGuides === key && (!key || svg.querySelector(".fe-guide"))) return;
  svg._feGuides = key;
  svg.querySelectorAll(".fe-guide").forEach((n) => n.remove());
  const mk = (x1, y1, x2, y2) => svg.appendChild(feMk("line", { x1, y1, x2, y2, "stroke-width": 1.2 * geo.k, "pointer-events": "none" }, "fe-guide"));
  if (gx) mk(geo.cut + geo.W / 2, geo.cut, geo.cut + geo.W / 2, geo.cut + geo.H);
  if (gy) mk(geo.cut, geo.cut + geo.H / 2, geo.cut + geo.W, geo.cut + geo.H / 2);
}

/* ---------- corner dots (size) and the turn handle ---------- */
function feHandleDown(e, which) {
  if (e.button !== 0 || !FE.sel) return;
  e.preventDefault();
  e.stopPropagation();
  feCancelTween();
  const svg = FE.svg, sel = FE.sel, geo = feGeom(svg);
  const node = feNode(svg, sel);
  if (!node) return;
  const sx = e.clientX, sy = e.clientY;
  const sr = svg.getBoundingClientRect();
  let center, start, x = null, wrap = null;
  if (sel.kind === "elem") {
    wrap = feWrap(node);
    start = feVals(sel.key);
    const m = wrap.parentNode.getScreenCTM();
    const p = new DOMPoint(wrap._c.x + start.x * geo.W, wrap._c.y + start.y * geo.H).matrixTransform(m);
    center = { x: p.x, y: p.y };
  } else {
    x = App.spec.extras[sel.i];
    start = { x: x.x, y: x.y, w: x.w, h: x.h, r: x.r || 0 };
    center = { x: sr.left + (geo.cut + (x.x + x.w / 2) * geo.W) / geo.k, y: sr.top + (geo.cut + (x.y + x.h / 2) * geo.H) / geo.k };
  }
  const d0 = Math.max(4, Math.hypot(sx - center.x, sy - center.y));
  const a0 = Math.atan2(sy - center.y, sx - center.x);
  let last = null;
  FE.drag = { mode: which === "rot" ? "turn" : "size" };
  document.body.classList.add(which === "rot" ? "fe-turning" : "fe-sizing");
  closeInlineEdit();
  fePlaceBar();
  const badge = el("div", "drag-badge");
  document.body.appendChild(badge);
  const say = (ev, text) => { badge.textContent = text; badge.style.left = ev.clientX + 14 + "px"; badge.style.top = ev.clientY - 10 + "px"; };
  const move = (ev) => {
    if (which === "rot") {
      let r = (start.r || 0) + ((Math.atan2(ev.clientY - center.y, ev.clientX - center.x) - a0) * 180) / Math.PI;
      r = ((r % 360) + 360) % 360;
      if (ev.shiftKey) r = Math.round(r / 15) * 15;
      else { const near = Math.round(r / 45) * 45; if (Math.abs(r - near) < 3) r = near; } // straight and diagonal catch
      r = r % 360;
      if (sel.kind === "elem") { last = Object.assign({}, start, { r }); feDrawUI(last); }
      else { x.r = r; feRoundExtra(x); App._extraDragging = true; schedulePreview(); }
      say(ev, `${Math.round(r > 180 ? r - 360 : r)}°`);
    } else if (sel.kind === "elem") {
      const s = Math.max(XF_S_MIN, Math.min(XF_S_MAX, start.s * (Math.hypot(ev.clientX - center.x, ev.clientY - center.y) / d0)));
      last = Object.assign({}, start, { s });
      feDrawUI(last);
      say(ev, `${Math.round(s * 100)}%`);
    } else {
      // the opposite corner stays put, even when the box is turned
      const rad = (start.r * Math.PI) / 180, cos = Math.cos(rad), sin = Math.sin(rad);
      const dx = ((ev.clientX - sx) * geo.k), dy = ((ev.clientY - sy) * geo.k);
      const lx = dx * cos + dy * sin, ly = -dx * sin + dy * cos; // in the box's own axes
      const hx = which === "ne" || which === "se" ? 1 : -1, hy = which === "se" || which === "sw" ? 1 : -1;
      const w0 = start.w * geo.W, h0 = start.h * geo.H;
      const w1 = Math.max(0.05 * geo.W, Math.min(1.3 * geo.W, w0 + hx * lx)), h1 = Math.max(0.04 * geo.H, Math.min(1.3 * geo.H, h0 + hy * ly));
      const mx = (hx * (w1 - w0)) / 2, my = (hy * (h1 - h0)) / 2;
      const cx = (start.x + start.w / 2) * geo.W + mx * cos - my * sin, cy = (start.y + start.h / 2) * geo.H + mx * sin + my * cos;
      x.w = w1 / geo.W; x.h = h1 / geo.H; x.x = (cx - w1 / 2) / geo.W; x.y = (cy - h1 / 2) / geo.H;
      feRoundExtra(x);
      App._extraDragging = true;
      schedulePreview();
      say(ev, `${(x.w * sizeById(App.sizeId).w).toFixed(1)} × ${(x.h * sizeById(App.sizeId).h).toFixed(1)}″`);
    }
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    FE.drag = null;
    App._extraDragging = false;
    document.body.classList.remove("fe-turning", "fe-sizing");
    badge.remove();
    _swallowClick = true;
    setTimeout(() => { _swallowClick = false; }, 0);
    if (sel.kind === "elem") { if (last) feCommitElem(sel.key, last); }
    else schedulePreview();
    feDrawUI();
    fePlaceBar();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
}

/* ---------- toolbar changes, eased into place ---------- */
function feCancelTween() {
  if (FE.tween) { cancelAnimationFrame(FE.tween); FE.tween = 0; if (FE._tweenEnd) FE._tweenEnd(); }
  FE._tweenEnd = null;
}
/* Ease numeric fields from `from` to `to`; `apply(values)` draws a frame,
   `done()` saves the result. With motion turned off it lands at once. */
function feTween(from, to, apply, done) {
  feCancelTween();
  const finish = () => { FE.tween = 0; FE._tweenEnd = null; apply(to); done(); };
  if (!previewMotionOK()) { finish(); return; }
  // turn the short way round
  const f = Object.assign({}, from);
  if (f.r != null && to.r != null) { if (to.r - f.r > 180) f.r += 360; else if (f.r - to.r > 180) f.r -= 360; }
  const t0 = performance.now(), D = 300;
  FE._tweenEnd = finish;
  const step = (ts) => {
    // eases out with a small overshoot, so the part settles into place
    const p = Math.min(1, (ts - t0) / D), q = p - 1, e = 1 + 2.3 * q * q * q + 1.3 * q * q;
    if (p >= 1) { finish(); return; }
    const v = {};
    for (const k of Object.keys(to)) v[k] = typeof to[k] === "number" && typeof f[k] === "number" ? f[k] + (to[k] - f[k]) * e : to[k];
    apply(v);
    FE.tween = requestAnimationFrame(step);
  };
  FE.tween = requestAnimationFrame(step);
}
/* Change the selected part to new values (a function of its current ones). */
function feChange(fn) {
  const sel = FE.sel;
  if (!sel || !FE.svg) return;
  feCancelTween();
  if (sel.kind === "elem") {
    const from = feVals(sel.key), to = xfClean(fn(Object.assign({}, from)));
    feTween(from, to, (v) => feDrawUI(v), () => { feCommitElem(sel.key, to); fePlaceBar(); });
  } else {
    const x = App.spec.extras && App.spec.extras[sel.i];
    if (!x) return;
    const from = { x: x.x, y: x.y, w: x.w, h: x.h, r: x.r || 0 }, to = fn(Object.assign({}, from));
    App._extraDragging = true; // the box follows the easing itself: no extra glide
    feTween(from, to, (v) => { Object.assign(x, v); feRoundExtra(x); schedulePreview(); },
      () => { App._extraDragging = false; schedulePreview(); fePlaceBar(); });
  }
}
/* Line the part's outline up inside the sign's border: 0 = left/top,
   0.5 = centered, 1 = right/bottom. */
function feAlign(axis, at) {
  const sel = FE.sel, svg = FE.svg;
  const node = feNode(svg, sel);
  if (!node) return;
  const geo = feGeom(svg);
  const sr = svg.getBoundingClientRect();
  let r = node.getBoundingClientRect();
  if (sel.kind === "extra") {
    // the box itself, turned (its words' line box can reach past it and
    // would throw the measured outline off)
    const x = App.spec.extras && App.spec.extras[sel.i];
    if (!x || x.dock) return;
    const b = feExtraRect(x, geo), a = ((x.r || 0) * Math.PI) / 180;
    const hw = (Math.abs(b.width * Math.cos(a)) + Math.abs(b.height * Math.sin(a))) / 2, hh = (Math.abs(b.width * Math.sin(a)) + Math.abs(b.height * Math.cos(a))) / 2;
    const cx = sr.left + (b.x + b.width / 2) / geo.k, cy = sr.top + (b.y + b.height / 2) / geo.k;
    r = { left: cx - hw / geo.k, top: cy - hh / geo.k, width: (2 * hw) / geo.k, height: (2 * hh) / geo.k };
  }
  const inset = (geo.cut + frameMargin(geo.W, geo.H) + Math.max(8, Math.min(geo.W, geo.H) * 0.022)) / geo.k;
  const lo = (axis === "x" ? sr.left : sr.top) + inset, hi = (axis === "x" ? sr.right : sr.bottom) - inset;
  const size = axis === "x" ? r.width : r.height, cur = axis === "x" ? r.left : r.top;
  const d = ((lo + (hi - lo - size) * at - cur) * geo.k) / (axis === "x" ? geo.W : geo.H);
  feChange((v) => { v[axis] += d; return v; });
}
function feScaleBy(f) {
  feChange((v) => {
    if (FE.sel.kind === "elem") { v.s = Math.max(XF_S_MIN, Math.min(XF_S_MAX, v.s * f)); return v; }
    const w = Math.max(0.05, Math.min(1.3, v.w * f)), h = Math.max(0.04, Math.min(1.3, v.h * f));
    v.x += (v.w - w) / 2; v.y += (v.h - h) / 2; v.w = w; v.h = h;
    return v;
  });
}
function feRotateBy(deg) {
  feChange((v) => { v.r = (((Math.round((v.r + deg) / 15) * 15) % 360) + 360) % 360; return v; });
}
function feReset() {
  feChange((v) => (FE.sel.kind === "elem" ? { x: 0, y: 0, s: 1, r: 0 } : Object.assign(v, { r: 0 })));
}
function feNudge(dx, dy) {
  const sel = FE.sel, geo = FE.svg && feGeom(FE.svg);
  if (!sel || !geo) return;
  feCancelTween();
  if (sel.kind === "elem") {
    const v = feVals(sel.key);
    v.x += (dx * geo.k) / geo.W; v.y += (dy * geo.k) / geo.H;
    feDrawUI(v);
    feCommitElem(sel.key, v);
  } else {
    const x = App.spec.extras && App.spec.extras[sel.i];
    if (!x || x.dock) return;
    x.x += (dx * geo.k) / geo.W; x.y += (dy * geo.k) / geo.H;
    feRoundExtra(x);
    schedulePreview();
  }
}

/* Remove the selected part, with Undo. A logo, photo or name comes off
   the way its Look-tab switch does (the sign re-fits around the gap);
   anything else is simply lifted off. */
function feDelete() {
  const sel = FE.sel, t = typeById(App.typeId);
  if (!sel || !t) return;
  feCancelTween();
  const label = feLabel(sel);
  const before = JSON.parse(JSON.stringify(App.spec));
  const node = feNode(FE.svg, sel);
  const go = () => {
    if (sel.kind === "extra") {
      App.spec.extras.splice(sel.i, 1);
      if (!App.spec.extras.length) delete App.spec.extras;
    } else if (FE_HIDE_ON_DELETE[sel.key] && (t.hideable || []).includes(FE_HIDE_ON_DELETE[sel.key])) {
      App.spec.hide = Object.assign({}, App.spec.hide, { [FE_HIDE_ON_DELETE[sel.key]]: true });
      if (App.spec.xf) { delete App.spec.xf[sel.key]; if (!Object.keys(App.spec.xf).length) delete App.spec.xf; }
    } else {
      App.spec.xf = Object.assign({}, App.spec.xf, { [sel.key]: { off: true } });
    }
    feDeselect();
    const keep = captureEditorFocus();
    buildEditorFields(t);
    restoreEditorFocus(keep);
    schedulePreview();
    showToast(`Removed the ${label.toLowerCase()} from this sign.`, { undo: () => { App.spec = before; buildEditorFields(t); schedulePreview(); } });
  };
  if (node && previewMotionOK()) {
    feClearUI();
    feRemoveBar();
    node.style.transformBox = "fill-box";
    node.style.transformOrigin = "50% 50%";
    const a = node.animate([{ opacity: 1, transform: "scale(1) rotate(0deg)" }, { opacity: 1, transform: "scale(1.06) rotate(-2deg)", offset: 0.3 }, { opacity: 0, transform: "scale(.55) rotate(9deg)" }], { duration: 240, easing: "cubic-bezier(.4,0,.8,.4)", fill: "forwards" });
    a.onfinish = a.oncancel = go;
  } else go();
}

/* ---------- Look tab: what was moved or removed, and a way back ---------- */
function buildFreeEditSection(t, host) {
  const sec = el("section", "ed-group fe-section");
  sec.id = "secFree";
  host.appendChild(sec);
  feRefreshSection();
}
function feRefreshSection() {
  const sec = $("#secFree");
  const t = typeById(App.typeId);
  if (!sec || !t) return;
  sec.innerHTML = "";
  const xf = App.spec.xf || {};
  const keys = Object.keys(xf).filter((k) => xf[k] && !xfIsIdentity(xf[k]));
  sec.hidden = !keys.length;
  if (!keys.length) return;
  sec.appendChild(el("h3", "ed-group-title", "Moved or removed on the preview"));
  sec.appendChild(el("div", "f-help ed-group-help", "Parts you dragged, resized, turned or removed by hand."));
  const list = el("div", "fe-list");
  const back = (k) => {
    const next = Object.assign({}, App.spec.xf);
    delete next[k];
    if (Object.keys(next).length) App.spec.xf = next; else delete App.spec.xf;
    schedulePreview();
    feRefreshSection();
    updateLookDot();
  };
  for (const k of keys) {
    const row = el("div", "fe-row");
    const c = xfClean(xf[k]);
    const what = c.off ? "removed" : [Math.abs(c.x) > 1e-4 || Math.abs(c.y) > 1e-4 ? "moved" : "", Math.abs(c.s - 1) > 1e-4 ? `${Math.round(c.s * 100)}% size` : "", c.r ? `turned ${Math.round(c.r > 180 ? c.r - 360 : c.r)}°` : ""].filter(Boolean).join(", ");
    row.appendChild(el("span", "fe-row-name", feLabel({ kind: "elem", key: k })));
    row.appendChild(el("span", "fe-row-what", what));
    const b = el("button", "btn btn-ghost btn-sm", "↺ Put it back");
    b.type = "button";
    b.onclick = () => back(k);
    row.appendChild(b);
    list.appendChild(row);
  }
  sec.appendChild(list);
  if (keys.length > 1) {
    const all = el("button", "btn btn-ghost btn-sm fe-all", "Put everything back");
    all.type = "button";
    all.onclick = () => { delete App.spec.xf; schedulePreview(); feRefreshSection(); updateLookDot(); };
    sec.appendChild(all);
  }
}

/* ---------- page-level wiring (once) ---------- */
document.addEventListener("click", (e) => {
  if (!FE.sel || _swallowClick) return;
  const t = e.target;
  if (!t.closest) return;
  // clicks that belong to the selection keep it; a click on the empty
  // sign or anywhere else on the page lets go of it
  if (t.closest(".fe-bar, .fe-ui, .inline-edit, #toastHost")) return;
  if (t.closest("#signHolder svg") && t.closest("g[data-elem], g[data-extra]") && !t.closest("g[data-product]")) return;
  if (t.closest("#secFree, .extra-card")) return;
  feDeselect();
});
document.addEventListener("keydown", (e) => {
  if (!FE.sel || App.view !== "editor" || e.defaultPrevented) return;
  const ae = document.activeElement;
  const typing = ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.tagName === "SELECT" || ae.isContentEditable);
  if (typing || $(".modal-back.show") || e.ctrlKey || e.metaKey || e.altKey) return;
  const step = e.shiftKey ? 10 : 1;
  if (e.key === "Escape") { feDeselect(); e.preventDefault(); }
  else if (e.key === "Delete") { feDelete(); e.preventDefault(); } // not Backspace: too easy to hit by accident
  else if (e.key === "ArrowLeft") { feNudge(-step, 0); e.preventDefault(); }
  else if (e.key === "ArrowRight") { feNudge(step, 0); e.preventDefault(); }
  else if (e.key === "ArrowUp") { feNudge(0, -step); e.preventDefault(); }
  else if (e.key === "ArrowDown") { feNudge(0, step); e.preventDefault(); }
});
window.addEventListener("resize", () => fePlaceBar());
document.addEventListener("scroll", () => fePlaceBar(), true);
