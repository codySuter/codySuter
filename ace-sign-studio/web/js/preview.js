/* Live preview: drawing, part glides, inline text edit, drag to move.
   Split out of app.js in 5.5.0; shares its globals (classic script,
   loaded in order from index.html). */
"use strict";

function showMsg(id, cls, text) {
  const m = $("#" + id);
  if (!m) return;
  m.className = "msg";
  void m.offsetWidth; // replay the rise-in, so a second "Added…" is noticed too
  m.className = `msg show ${cls}`;
  m.textContent = text;
  if (cls === "busy") m.insertBefore(el("span", "spin"), m.firstChild);
  // 5.2: the editor's note sits over the sign, right above Add to Queue,
  // so it clears itself (a success quickly, a problem after a read)
  clearTimeout(m._hide);
  if (id === "editorMsg" && cls !== "busy") {
    m._hide = setTimeout(() => m.classList.remove("show"), cls === "ok" ? 4000 : 9000);
  }
}

/* "It worked" on a button: one ring spreads out from it. */
function pulseDone(btn, cls) {
  const c = cls || "did-ok";
  if (!btn || !previewMotionOK()) return;
  btn.classList.remove(c);
  void btn.offsetWidth;
  btn.classList.add(c);
  setTimeout(() => btn.classList.remove(c), 320);
}

/* Add to Queue: a small copy of the sign glides into the queue count,
   which bumps as it lands. Decoration only — the sign is already queued,
   and the copy never takes clicks. */
let _bumpAt = 0; // while a sign is flying in, the badge bumps when it lands
function flyToQueue() {
  if (!previewMotionOK()) return; // WAAPI ignores the CSS reduce-motion rule
  // (under 1200px the queue is a closed drawer: fly to its top-bar button)
  const src = $("#signHolder svg");
  const dst = queueDrawerMode() && !document.body.classList.contains("queue-open") ? $("#queueToggleBtn") : $("#queueCount");
  if (!src || !dst) return;
  const a = src.getBoundingClientRect(), b = dst.getBoundingClientRect();
  if (!a.width || !b.width || a.bottom < 0 || a.top > innerHeight) return;
  const c = src.cloneNode(true);
  c.removeAttribute("id");
  for (const n of c.querySelectorAll("*")) {
    n.removeAttribute("id");
    for (const at of [...n.attributes]) if (at.name.startsWith("data-")) n.removeAttribute(at.name);
  }
  const ghost = el("div", "fly-ghost");
  ghost.setAttribute("aria-hidden", "true");
  ghost.appendChild(c);
  Object.assign(ghost.style, { left: a.left + "px", top: a.top + "px", width: a.width + "px", height: a.height + "px" });
  document.body.appendChild(ghost);
  const dx = b.left + b.width / 2 - (a.left + a.width / 2), dy = b.top + b.height / 2 - (a.top + a.height / 2);
  const s = Math.max(0.04, 26 / Math.max(a.width, a.height));
  _bumpAt = performance.now() + 300;
  const land = () => {
    if (!ghost.isConnected) return;
    ghost.remove();
    const q = $("#queueCount");
    if (q) { q.classList.remove("bump"); void q.offsetWidth; q.classList.add("bump"); }
  };
  const anim = ghost.animate([
    { transform: "none", opacity: 0.95 },
    { transform: `translate(${dx}px,${dy}px) scale(${s})`, opacity: 0.3 },
  ], { duration: 300, easing: "cubic-bezier(.22,.8,.24,1)" });
  anim.onfinish = land;
  anim.oncancel = () => ghost.remove();
  setTimeout(land, 450); // safety net: never leave a copy behind
}

/* live preview
   A render costs a millisecond or two, so the preview redraws on the very
   next animation frame instead of after a fixed delay: sliders, drags and
   typing all follow the hand. Many calls inside one frame collapse into a
   single render; one already in flight is followed by exactly one more. */
let _previewFrame = 0;
let _previewBusy = false;
let _previewAgain = false;
function schedulePreview() {
  if (_previewFrame) return;
  _previewFrame = requestAnimationFrame(() => { _previewFrame = 0; updateLookDot(); runPreview(); });
}
async function runPreview() {
  if (_previewBusy) { _previewAgain = true; return; }
  if (App.view !== "editor") return;
  const t = typeById(App.typeId);
  if (!t) return;
  _previewBusy = true;
  try {
    paintAllFieldMessages();
    recordEditorHistory();
    const seq = ++App._previewSeq;
    await ensureFontsLoaded();
    const size = sizeById(App.sizeId);
    const ghost = previewGhostSpec(t, currentRenderSpec(), App.spec.hide);
    const svg = await renderSignSVG(App.typeId, ghost.spec, App.sizeId);
    if (seq === App._previewSeq) {
      setPreviewSVG(svg, size);
      const h = $("#signHolder");
      if (h) h.classList.toggle("ghost-sample", ghost.on);
    }
  } catch (e) {
    console.error(e);
  } finally {
    _previewBusy = false;
    if (_previewAgain) { _previewAgain = false; schedulePreview(); }
  }
}

/* ---------------- smooth preview motion ----------------
   Each redraw replaces the whole SVG, which on its own makes a resized
   part jump straight to its new size. To make it glide, the parts of the
   old drawing are measured just before the swap, and each matching part
   of the new drawing starts out transformed back onto its old spot, then
   eases to where it belongs (the "FLIP" technique: First, Last, Invert,
   Play). Measuring the on-screen box catches a part mid-glide, so a fast
   drag keeps flowing instead of restarting. It only touches the preview
   on screen — print, PDF and thumbnails are rendered separately. */
const PREVIEW_GLIDE_MS = 190;
let _glides = [];
function previewMotionOK() {
  return !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
function previewPartKey(g) {
  const cell = g.parentElement && g.parentElement.closest("g[data-product]");
  const pre = cell ? "p" + cell.dataset.product + ":" : "";
  if (g.hasAttribute("data-extra")) return pre + "x" + g.dataset.extra;
  if (g.hasAttribute("data-elem")) return pre + "e" + g.dataset.elem;
  return "o";
}
function previewParts(svg) {
  const all = [...svg.querySelectorAll("g[data-elem], g[data-extra]")];
  const set = new Set(all);
  // outermost parts only: a part inside a moving part rides along with it
  return all.filter((g) => {
    for (let a = g.parentElement; a && a !== svg; a = a.parentElement) {
      if (set.has(a)) return false;
    }
    return true;
  });
}
function measureParts(svg) {
  const out = new Map();
  if (!svg) return out;
  for (const g of previewParts(svg)) {
    const r = g.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) out.set(previewPartKey(g), r);
  }
  return out;
}
function stopGlides() {
  for (const gl of _glides) cancelAnimationFrame(gl.raf);
  _glides = [];
}
function glideParts(svg, before) {
  stopGlides();
  const ease = (p) => 1 - Math.pow(1 - p, 3);
  for (const g of previewParts(svg)) {
    const key = previewPartKey(g);
    const was = before.get(key);
    const now = g.getBoundingClientRect();
    if (!now.width || !now.height) continue;
    // a brand-new part (just switched on, or a photo a lookup brought)
    // fades in instead; the photo also grows in slightly
    if (!was) {
      if (before.size) {
        const photo = /^(p\d+:)?eimage$/.test(key);
        if (photo) { g.style.transformBox = "fill-box"; g.style.transformOrigin = "50% 50%"; }
        g.animate(photo ? [{ opacity: 0, transform: "scale(.94)" }, { opacity: 1, transform: "none" }] : [{ opacity: 0 }, { opacity: 1 }],
          { duration: photo ? 260 : PREVIEW_GLIDE_MS, easing: "cubic-bezier(.22,.8,.24,1)" });
      }
      continue;
    }
    if (Math.abs(was.left - now.left) < 0.5 && Math.abs(was.top - now.top) < 0.5 &&
        Math.abs(was.width - now.width) < 0.5 && Math.abs(was.height - now.height) < 0.5) continue;
    const ctm = g.parentNode.getScreenCTM && g.parentNode.getScreenCTM();
    if (!ctm || !ctm.a || !ctm.d) continue;
    // screen px -> the part's own drawing units
    const ux = (x) => (x - ctm.e) / ctm.a, uy = (y) => (y - ctm.f) / ctm.d;
    const nx = ux(now.left), ny = uy(now.top);
    const ox = ux(was.left), oy = uy(was.top);
    const kx = was.width / now.width, ky = was.height / now.height;
    // wrap the part so its own transform (if any) stays untouched
    const wrap = document.createElementNS("http://www.w3.org/2000/svg", "g");
    wrap.setAttribute("class", "glide");
    g.parentNode.insertBefore(wrap, g);
    wrap.appendChild(g);
    const set = (q) => {
      const tx = nx + (ox - nx) * q, ty = ny + (oy - ny) * q;
      const sx = 1 + (kx - 1) * q, sy = 1 + (ky - 1) * q;
      wrap.setAttribute("transform", `translate(${tx} ${ty}) scale(${sx} ${sy}) translate(${-nx} ${-ny})`);
    };
    set(1);
    const gl = { raf: 0 };
    const t0 = performance.now();
    const step = (ts) => {
      const p = Math.min(1, (ts - t0) / PREVIEW_GLIDE_MS);
      if (p >= 1) { wrap.removeAttribute("transform"); return; }
      set(1 - ease(p));
      gl.raf = requestAnimationFrame(step);
    };
    gl.raf = requestAnimationFrame(step);
    _glides.push(gl);
  }
}

function setPreviewSVG(svg, size) {
  const holder = $("#signHolder");
  if (!holder) return;
  const stage = holder.parentElement;
  const availW = stage.clientWidth - 44;
  // The preview card sticks to the top of the work area while the form
  // scrolls, so it may use the window's full height minus the card's own
  // header, notes and buttons (measured, not guessed).
  const card = stage.closest(".preview-card");
  const chrome = card ? card.offsetHeight - stage.offsetHeight : 240;
  const stacked = window.matchMedia("(max-width: 900px)").matches;
  const availH = Math.max(260, (stacked ? window.innerHeight * 0.55 : window.innerHeight - 56 - 36) - chrome - 28);
  const scale = Math.min(availW / (size.w * PPI), availH / (size.h * PPI), 1.6);
  const markup = svg.replace(/^<svg /, `<svg style="width:${size.w * PPI * scale}px;height:${size.h * PPI * scale}px" `);
  // one-shot flags: a fresh start / queued sign cross-fades; a SKU lookup
  // that just landed glides even though the SKU box still has focus. Read
  // and cleared before the "nothing changed" check, so a flag whose redraw
  // turned out identical never leaks onto a later, unrelated redraw.
  const fade = !!App._crossfadeNext;
  App._crossfadeNext = false;
  const lookupFill = !!App._lookupGlide && performance.now() - App._lookupGlide < 4000;
  App._lookupGlide = 0;
  if (markup === holder._markup && holder.firstElementChild) return; // nothing changed
  // Glide parts to their new size when the same sign is redrawn at the
  // same size — but not while typing (text reflows on every key) or while
  // a picture/text box is being dragged (it already follows the pointer).
  const oldSvg = holder.querySelector("svg");
  const oldRect = oldSvg ? oldSvg.getBoundingClientRect() : null;
  const sameSign = oldSvg && holder._signKey === App.typeId + "|" + App.sizeId &&
    Math.abs(oldRect.width - size.w * PPI * scale) < 1;
  const act = document.activeElement;
  const typing = act && (act.tagName === "TEXTAREA" || (act.tagName === "INPUT" && !/^(range|checkbox|radio|button|color|file)$/.test(act.type)));
  const glide = sameSign && !fade && (!typing || lookupFill) && !App._extraDragging && previewMotionOK();
  const before = glide ? measureParts(oldSvg) : null;
  stopGlides();
  holder.innerHTML = markup;
  holder._markup = markup;
  const newSign = holder._signKey !== App.typeId + "|" + App.sizeId;
  holder._signKey = App.typeId + "|" + App.sizeId;
  if (before && before.size) glideParts(holder.querySelector("svg"), before);
  else if ((newSign || fade) && oldSvg && oldRect.width && previewMotionOK()) crossfadePreview(holder, oldSvg, oldRect);
  else if (!oldSvg) flyThumbIntoPreview(holder);
  if (lookupFill && oldSvg && previewMotionOK()) {
    // the sign just filled itself in: one soft ring spreads from it
    holder.classList.remove("lk-landed");
    void holder.offsetWidth;
    holder.classList.add("lk-landed");
    setTimeout(() => holder.classList.remove("lk-landed"), 340);
  }
  attachPreviewDrag(holder);
  const meta = $("#previewMeta");
  if (meta) {
    // 5.2: plain sentences, no percentages or jargon
    const full = !size.cut && Math.max(size.w, size.h) >= 11 && Math.min(size.w, size.h) >= 8.5;
    let txt = full ? "Prints on a full sheet." : `Prints ${size.w}×${size.h}″.`;
    if (size.cut) txt += " Cut on the dashed line, then laminate.";
    if (!_elemDrag) {
      txt += App.typeId === "multi"
        ? " Click any words on the sign to change them. Drag a product onto another to swap them."
        : " Click any words on the sign to change them.";
    }
    meta.textContent = txt;
    // 5.3: parts that can't print at a readable size are left off small signs
    let leftOff = [];
    try { if (typeof signLeftOff === "function") leftOff = signLeftOff(App.typeId, App.sizeId, App.spec) || []; } catch (e) { leftOff = []; }
    if (leftOff.length) {
      const note = el("span", "left-off-note", ` Left off at this size: ${leftOff.join(", ")}. Pick a bigger size to include it.`);
      meta.appendChild(note);
    }
    meta.title = `Shown at ${(scale * 100).toFixed(0)}% of the printed size`;
  }
}

/* Different sign, size or a fresh start: the old drawing stays where it
   was and fades out over the new one, so the preview never blanks or
   jumps in height. Preview only: never printed. */
function crossfadePreview(holder, oldSvg, oldRect) {
  const stage = holder.parentElement;
  stage.querySelectorAll(".preview-ghost").forEach((g) => g.remove());
  const sr = stage.getBoundingClientRect();
  const layer = el("div", "preview-ghost");
  layer.setAttribute("aria-hidden", "true");
  const sheet = el("div", "preview-ghost-sign");
  sheet.style.left = (oldRect.left - sr.left + stage.scrollLeft) + "px";
  sheet.style.top = (oldRect.top - sr.top + stage.scrollTop) + "px";
  sheet.appendChild(oldSvg);
  layer.appendChild(sheet);
  stage.appendChild(layer); // after #signHolder: its clip-path ids never shadow the new sign's
  // The old sign leaves first (quick, easing in, shrinking a touch) and the
  // new one comes in just behind it, so two readable layouts barely
  // overlap: the eye reads "old out, new in", not one double exposure.
  const out = sheet.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(.985)" }], { duration: 100, easing: "ease-in", fill: "forwards" });
  out.onfinish = out.oncancel = () => layer.remove();
  setTimeout(() => layer.remove(), 400);
  holder.animate([{ opacity: 0 }, { opacity: 0, offset: 0.3, easing: "cubic-bezier(.22,.8,.24,1)" }, { opacity: 1 }], { duration: 200 });
}

/* Gallery -> editor: the picked card's sample flies onto the preview spot
   and hands over to the real sign. An overlay only (no pointer events). */
function flyThumbIntoPreview(holder) {
  const f = App._flyer;
  App._flyer = null;
  if (!f || performance.now() - f.at > 800 || !previewMotionOK()) return;
  const to = holder.getBoundingClientRect();
  if (!to.width || !to.height) return;
  const fly = el("div", "thumb-flyer");
  fly.setAttribute("aria-hidden", "true");
  fly.innerHTML = f.html;
  Object.assign(fly.style, { left: f.from.left + "px", top: f.from.top + "px", width: f.from.width + "px", height: f.from.height + "px" });
  document.body.appendChild(fly);
  // The sample shows the template product, which the new sign does not
  // have: its drawing fades out early in the flight, so what lands on the
  // preview is a plain sheet that dissolves into the real (empty) sign.
  const ink = fly.firstElementChild;
  if (ink) ink.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 70, easing: "cubic-bezier(.22,.8,.24,1)", fill: "forwards" });
  const s = Math.min(to.width / f.from.width, to.height / f.from.height);
  const dx = to.left + (to.width - f.from.width * s) / 2 - f.from.left;
  const dy = to.top + (to.height - f.from.height * s) / 2 - f.from.top;
  const a = fly.animate([
    { transform: "none", opacity: 1 },
    { opacity: 1, offset: 0.55 },
    { transform: `translate(${dx}px,${dy}px) scale(${s})`, opacity: 0 },
  ], { duration: 240, easing: "cubic-bezier(.22,.8,.24,1)", fill: "forwards" });
  a.onfinish = a.oncancel = () => fly.remove();
  setTimeout(() => fly.remove(), 600);
  holder.animate([{ opacity: 0 }, { opacity: 0, offset: 0.35 }, { opacity: 1 }], { duration: 240, easing: "ease-out" });
}

/* ---------------- drag-to-resize in the preview ----------------
   Every scalable element renders inside a g[data-elem] group. Dragging
   one up/down feeds the same spec.scale factor as its slider (snapped to
   the slider's 5% steps), and the auto-fit layout re-balances live. The
   preview re-renders during the drag (replacing the SVG), so the drag
   listens on the window, not on the group being replaced. */
/* ---------------- click-to-edit in the preview ----------------
   Renderers tag every text drawn from a spec field with data-field. A
   click on one opens a small editor right over the preview, bound to that
   field — on a Multi Product sign, to that product's field. The editor
   drives the matching form input (value + input event), so the form's own
   listeners keep the spec, the preview and any SKU lookup in step. */
let _inlineEdit = null;
let _swallowClick = false; // set by a drag that moved, so its click is ignored
const INLINE_EDIT_KINDS = { text: 1, money: 1, percent: 1, int: 1, textarea: 1, sku: 1 };

function inlineTargetFor(textEl) {
  const key = textEl.dataset.field;
  const cellG = textEl.closest("g[data-product]");
  if (cellG) {
    const pi = parseInt(cellG.dataset.product, 10);
    const p = App.spec.products && App.spec.products[pi];
    const st = p && typeById(p.typeId);
    if (!st) return null;
    return { key, pi, spec: p.spec, type: st, input: $(`#multiProducts .mp-card[data-product="${pi}"] [data-field="${key}"]`) };
  }
  const t = typeById(App.typeId);
  if (!t) return null;
  return { key, pi: -1, spec: App.spec, type: t, input: $(`#editorFields [data-field="${key}"]`) };
}

function openInlineEdit(textEl) {
  const tgt = inlineTargetFor(textEl);
  if (!tgt) return;
  const f = tgt.type.fields.find((x) => x.key === tgt.key);
  if (!f || !INLINE_EDIT_KINDS[f.kind]) return;
  closeInlineEdit();
  const rect = textEl.getBoundingClientRect();
  const box = el("div", "inline-edit");
  box.appendChild(el("div", "inline-edit-label", (tgt.pi >= 0 ? `Product ${tgt.pi + 1} · ` : "") + f.label));
  let inp;
  const multi = f.kind === "textarea" || f.multiline;
  if (multi) inp = el("textarea", "f-textarea");
  else { inp = el("input", "f-input"); inp.type = f.kind === "int" ? "number" : "text"; }
  inp.value = tgt.spec[tgt.key] != null ? tgt.spec[tgt.key] : "";
  const original = inp.value;
  let wrap = inp;
  if (f.kind === "money") { wrap = el("div", "prefix-wrap"); wrap.dataset.prefix = "$"; wrap.appendChild(inp); }
  else if (f.kind === "percent") { wrap = el("div", "suffix-wrap"); wrap.dataset.suffix = "%"; wrap.appendChild(inp); }
  box.appendChild(wrap);
  box.appendChild(el("div", "inline-edit-hint", f.kind === "sku" ? "Enter to look it up · Esc to undo" : multi ? "Enter for a new line · click away when done · Esc to undo" : "Enter to save · Esc to undo"));
  const push = (v) => {
    if (tgt.input) {
      // the form input's own listener writes the spec, re-renders, and
      // (for a SKU) arms the lookup — one code path for both ways in
      tgt.input.value = v;
      tgt.input.dispatchEvent(new Event("input", { bubbles: true }));
    } else {
      tgt.spec[tgt.key] = f.kind === "sku" ? v.trim() : v;
      schedulePreview();
    }
  };
  inp.addEventListener("input", () => push(inp.value));
  inp.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !multi) {
      e.preventDefault();
      if (f.kind === "sku" && tgt.input) tgt.input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      closeInlineEdit();
    } else if (e.key === "Escape") {
      e.preventDefault();
      push(original);
      closeInlineEdit();
    }
  });
  inp.addEventListener("blur", () => setTimeout(() => { if (_inlineEdit && _inlineEdit.inp === inp) closeInlineEdit(); }, 120));
  document.body.appendChild(box);
  // sit just under the clicked text, kept on screen
  box.style.left = Math.max(8, Math.min(window.innerWidth - box.offsetWidth - 8, rect.left)) + "px";
  box.style.top = Math.max(8, Math.min(window.innerHeight - box.offsetHeight - 8, rect.bottom + 8)) + "px";
  _inlineEdit = { box, inp, key: tgt.key, pi: tgt.pi };
  inp.focus();
  inp.select();
  if (tgt.input) {
    // point to the form field: a short neutral flash, timed to land once
    // the smooth scroll has brought it into view
    const r = tgt.input.getBoundingClientRect();
    const onScreen = r.top >= 0 && r.bottom <= window.innerHeight;
    tgt.input.scrollIntoView({ block: "nearest", behavior: "smooth" });
    const input = tgt.input;
    let fired = false;
    const go = () => { if (!fired) { fired = true; flashEls([input], "neutral"); } };
    if (onScreen) go();
    else setTimeout(go, 320);
  }
}

function closeInlineEdit() {
  if (_inlineEdit) { _inlineEdit.box.remove(); _inlineEdit = null; }
}

/* ---------------- Multi Product: position by dragging ----------------
   In the editor every product cell shows its slot number and can be
   dragged onto another cell to swap the two (▲▼ on the cards reorder).
   Badges, ghost and target hint live only in the preview DOM — never in
   the rendered SVG — so nothing prints. */
const SVG_NS = "http://www.w3.org/2000/svg";
function cellRectOf(g) {
  const [x, y, w, h] = (g.dataset.cell || "0,0,0,0").split(",").map(Number);
  return { x, y, w, h };
}

function attachProductDrag(svg) {
  const cells = Array.from(svg.querySelectorAll("g[data-product]"));
  const vb = svg.viewBox.baseVal;
  const shown = svg.getBoundingClientRect().width || 1;
  const k = vb && vb.width ? vb.width / shown : 1; // svg units per screen px
  for (const g of cells) {
    const i = parseInt(g.dataset.product, 10);
    const r = cellRectOf(g);
    const badge = document.createElementNS(SVG_NS, "g");
    badge.setAttribute("class", "mp-slot");
    badge.setAttribute("pointer-events", "none");
    const rad = 11 * k;
    const cxb = r.x + 14 * k, cyb = r.y + 14 * k;
    const c = document.createElementNS(SVG_NS, "circle");
    c.setAttribute("cx", cxb); c.setAttribute("cy", cyb); c.setAttribute("r", rad);
    c.setAttribute("fill", "#D40029"); c.setAttribute("stroke", "#fff"); c.setAttribute("stroke-width", 2 * k);
    const tx = document.createElementNS(SVG_NS, "text");
    tx.setAttribute("x", cxb); tx.setAttribute("y", cyb + 4.5 * k);
    tx.setAttribute("text-anchor", "middle"); tx.setAttribute("font-size", 13 * k);
    tx.setAttribute("font-family", "Roboto, sans-serif"); tx.setAttribute("font-weight", "900"); tx.setAttribute("fill", "#fff");
    tx.textContent = String(i + 1);
    badge.appendChild(c); badge.appendChild(tx);
    svg.appendChild(badge);
    g.style.cursor = "grab";
    g.addEventListener("pointerdown", (e) => startProductDrag(e, svg, g, i));
  }
}

function startProductDrag(e, svg, g, i) {
  if (e.button !== 0) return;
  // a text click must still open its editor — only a real move drags
  const start = { x: e.clientX, y: e.clientY };
  const cells = Array.from(svg.querySelectorAll("g[data-product]"));
  const r = cellRectOf(g);
  let ghost = null, hint = null, target = -1, moved = false;
  const toSvg = (cx, cy) => {
    const m = svg.getScreenCTM();
    const pt = new DOMPoint(cx, cy);
    return m ? pt.matrixTransform(m.inverse()) : { x: 0, y: 0 };
  };
  const cellAt = (p) => cells.findIndex((c) => {
    const cr = cellRectOf(c);
    return p.x >= cr.x && p.x <= cr.x + cr.w && p.y >= cr.y && p.y <= cr.y + cr.h;
  });
  const move = (ev) => {
    if (!moved) {
      if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 6) return;
      moved = true;
      ghost = g.cloneNode(true);
      ghost.removeAttribute("data-product");
      ghost.setAttribute("opacity", "0.55");
      ghost.setAttribute("pointer-events", "none");
      svg.appendChild(ghost);
      hint = document.createElementNS(SVG_NS, "rect");
      hint.setAttribute("fill", "rgba(212,0,41,0.08)");
      hint.setAttribute("stroke", "#D40029");
      hint.setAttribute("stroke-width", "3");
      hint.setAttribute("stroke-dasharray", "10 6");
      hint.setAttribute("pointer-events", "none");
      hint.style.display = "none";
      svg.appendChild(hint);
      g.setAttribute("opacity", "0.35");
      document.body.style.cursor = "grabbing";
    }
    const p0 = toSvg(start.x, start.y), p1 = toSvg(ev.clientX, ev.clientY);
    ghost.setAttribute("transform", `translate(${(r.x + p1.x - p0.x).toFixed(1)},${(r.y + p1.y - p0.y).toFixed(1)})`);
    target = cellAt(p1);
    if (target >= 0 && target !== i) {
      const tr = cellRectOf(cells[target]);
      hint.setAttribute("x", tr.x); hint.setAttribute("y", tr.y);
      hint.setAttribute("width", tr.w); hint.setAttribute("height", tr.h);
      hint.style.display = "";
    } else {
      hint.style.display = "none";
    }
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    document.body.style.cursor = "";
    if (!moved) return;
    _swallowClick = true;
    setTimeout(() => { _swallowClick = false; }, 0);
    if (ghost) ghost.remove();
    if (hint) hint.remove();
    g.removeAttribute("opacity");
    const t = typeById(App.typeId);
    if (t && t.id === "multi" && target >= 0 && target !== i) swapProducts(t, i, target);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up, { once: true });
  window.addEventListener("pointercancel", up, { once: true });
}

let _elemDrag = null; // {key, label, startY, start} while dragging

function attachPreviewDrag(holder) {
  const svg = holder.querySelector("svg");
  if (!svg || App.view !== "editor") return;
  const t = typeById(App.typeId);
  if (!t) return;
  const defs = scalablesForType(t);
  const byKey = Object.fromEntries(defs.map((d) => [d.key, d]));
  // click-to-edit: every text a renderer drew from a spec field
  for (const tx of svg.querySelectorAll("text[data-field]")) {
    tx.style.cursor = "text";
    tx.addEventListener("click", (e) => {
      if (_swallowClick) { _swallowClick = false; return; }
      e.stopPropagation();
      openInlineEdit(tx);
    });
  }
  // 6.0: the fixed printed words (SALE, BUY ONE…) retype the same way
  for (const tx of svg.querySelectorAll("text[data-word]:not([data-field])")) {
    tx.style.cursor = "text";
    tx.addEventListener("click", (e) => {
      if (_swallowClick) { _swallowClick = false; return; }
      e.stopPropagation();
      openWordEdit(tx);
    });
  }
  if (t.id === "multi") attachProductDrag(svg);
  attachExtrasDrag(svg);
  for (const g of svg.querySelectorAll("g[data-elem]")) {
    const d = byKey[g.dataset.elem];
    if (!d) continue;
    g.style.cursor = "ns-resize";
    if (!g.querySelector(":scope > title")) {
      const tip = document.createElementNS("http://www.w3.org/2000/svg", "title");
      tip.textContent = `${d.label}: drag up to make it bigger, down to make it smaller`;
      g.insertBefore(tip, g.firstChild);
    }
    g.addEventListener("pointerenter", () => { if (!_elemDrag) showDragHint(svg, g, d.label); });
    g.addEventListener("pointerleave", () => { if (!_elemDrag) hideDragHint(); });
    g.addEventListener("pointerdown", (e) => startElemDrag(e, d));
  }
  // mid-drag re-render: keep the hint on the (new) group being dragged
  if (_elemDrag) {
    const g = svg.querySelector(`g[data-elem="${_elemDrag.key}"]`);
    if (g) showDragHint(svg, g, _elemDrag.label);
  }
}

let _dragHintEl = null;
function showDragHint(svg, g, label) {
  hideDragHint();
  try {
    const bb = g.getBBox();
    const r = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    const pad = 5;
    r.setAttribute("x", bb.x - pad);
    r.setAttribute("y", bb.y - pad);
    r.setAttribute("width", bb.width + 2 * pad);
    r.setAttribute("height", bb.height + 2 * pad);
    r.setAttribute("rx", "4");
    r.setAttribute("fill", "none");
    r.setAttribute("stroke", "#D40029");
    r.setAttribute("stroke-width", "1.6");
    r.setAttribute("stroke-dasharray", "6 4");
    r.setAttribute("pointer-events", "none");
    // eases in on hover; solid with a faint tint while dragging (no replay
    // on the redraws a drag causes)
    r.setAttribute("class", "drag-hint " + (_elemDrag ? "live" : "enter"));
    svg.appendChild(r);
    _dragHintEl = r;
  } catch (e) { /* getBBox on a detached/empty group — no hint */ }
}
function hideDragHint() {
  if (_dragHintEl) { try { _dragHintEl.remove(); } catch (e) {} _dragHintEl = null; }
}

function startElemDrag(e, d) {
  if (e.button !== 0) return;
  e.preventDefault();
  if (!App.spec.scale) App.spec.scale = {};
  _elemDrag = { key: d.key, label: d.label, startY: e.clientY, start: App.spec.scale[d.key] || 1 };
  document.body.classList.add("elem-dragging");
  if (_dragHintEl) _dragHintEl.setAttribute("class", "drag-hint live");
  const badge = el("div", "drag-badge");
  const place = (ev) => {
    const v = App.spec.scale[d.key] || 1;
    // at the limit the badge says why the part stopped growing
    const lim = v >= SCALE_MAX ? " (max)" : v <= SCALE_MIN ? " (min)" : "";
    badge.textContent = `${d.label} ${Math.round(v * 100)}%${lim}`;
    badge.classList.toggle("at-limit", !!lim);
    badge.style.left = ev.clientX + 14 + "px";
    badge.style.top = ev.clientY - 10 + "px";
  };
  place(e);
  document.body.appendChild(badge);
  const move = (ev) => {
    if (Math.abs(ev.clientY - _elemDrag.startY) > 3) _elemDrag.moved = true;
    // 220px of drag spans roughly 110% of size
    const raw = _elemDrag.start + (_elemDrag.startY - ev.clientY) / 220;
    const snapped = Math.round(Math.min(SCALE_MAX, Math.max(SCALE_MIN, raw)) * 20) / 20;
    if (App.spec.scale[_elemDrag.key] !== snapped) {
      App.spec.scale[_elemDrag.key] = snapped;
      App.spec._scaleSku = String(App.spec.sku || "");
      syncScaleSliders();
      schedulePreview();
    }
    place(ev);
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    // a drag that moved must not also count as a click on the text under it
    _swallowClick = !!_elemDrag.moved;
    setTimeout(() => { _swallowClick = false; }, 0);
    _elemDrag = null;
    document.body.classList.remove("elem-dragging");
    badge.remove();
    hideDragHint();
  };
  window.addEventListener("pointermove", move);
  // pointercancel too: a touch/pen interruption never delivers pointerup,
  // which would leave the badge stuck and this pointermove handler attached
  // (still resizing elements on every cursor move) forever.
  window.addEventListener("pointerup", up, { once: true });
  window.addEventListener("pointercancel", up, { once: true });
}
