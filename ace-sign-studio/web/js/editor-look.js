/* Look tab: tabs, Bar & Chain rows editor, Parts list, presets.
   Split out of app.js in 5.5.0; shares its globals (classic script,
   loaded in order from index.html). */
"use strict";

/* Switch the editor between its Details and Look tabs. */
function setEditorTab(tab) {
  App._edTab = tab === "look" ? "look" : "details";
  const look = App._edTab === "look";
  const pd = $("#paneDetails"), pl = $("#paneLook");
  if (!pd || !pl) return;
  pd.hidden = look;
  pl.hidden = !look;
  for (const b of $$("#editorFields .ed-tab")) {
    const on = b.dataset.tab === App._edTab;
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", String(on));
  }
  const pane = look ? pl : pd;
  if (previewMotionOK()) { pane.classList.remove("pane-in"); void pane.offsetWidth; pane.classList.add("pane-in"); }
}

/* A red dot on the Look tab when this sign's look was changed from the
   standard one, so nobody wonders why a sign looks different. */
function lookChanged(spec) {
  if (!spec) return false;
  const sc = spec.scale || {};
  const hide = spec.hide || {};
  return !!(spec.arrange || (spec.style && Object.keys(spec.style).length) || hasNudges(spec) || hasXf(spec) ||
    Object.keys(sc).some((k) => sc[k] && sc[k] !== 1) || Object.keys(hide).some((k) => hide[k]) ||
    (Array.isArray(spec.extras) && spec.extras.length) || spec.barcode || spec.qr);
}
function updateLookDot() {
  const b = $("#edTab-look");
  if (b) {
    const on = lookChanged(App.spec);
    b.classList.toggle("changed", on);
    b.title = on ? "This sign's look has been changed from the standard one" : "";
  }
}

/* A titled group on the Look tab (always open — the tab itself is the
   "more options" fold). */
function lookGroup(id, title, help) {
  const d = el("section", "ed-group");
  d.id = id;
  d.appendChild(el("h3", "ed-group-title", title));
  if (help) d.appendChild(el("div", "f-help ed-group-help", help));
  const body = el("div", "ed-body");
  d.appendChild(body);
  return { d, body };
}

/* ---------- STIHL Bar & Chain table (5.3) ----------
   A small table (Item · Price · Ace SKU · STIHL #) instead of typing
   "18" bar · $58.99 · SKU 7027332 · MFG 3003 812 3317" lines by hand. It
   reads and writes the same stored text, one line per row, so the sign,
   saved batches and older queues are unchanged. Text the table can't
   show as rows opens as plain text instead (with a way back). */
function barChainRows(text) {
  const rows = [];
  for (const raw of String(text || "").split(/\n+/)) {
    const l = raw.trim();
    if (!l) continue;
    const r = { name: "", price: "", sku: "", mfg: "" };
    const rest = [];
    for (const part of l.split(/\s+·\s+/)) {
      let m;
      if (!r.price && (m = /^\$\s?(\d[\d,]*(?:\.\d{1,2})?)$/.exec(part))) r.price = m[1];
      else if (!r.sku && (m = /^SKU\s+(\S+)$/i.exec(part))) r.sku = m[1];
      else if (!r.mfg && (m = /^MFG\s+(.+)$/i.exec(part))) r.mfg = m[1];
      else rest.push(part);
    }
    if (rest.length > 1) return null; // not one item per line: keep it as text
    r.name = rest[0] || "";
    rows.push(r);
  }
  return rows;
}
function barChainText(rows) {
  return rows
    .map((r) => {
      const price = String(r.price || "").trim().replace(/^\$/, "");
      return [String(r.name || "").trim(), price ? "$" + price : "", String(r.sku || "").trim() ? "SKU " + r.sku.trim() : "",
        String(r.mfg || "").trim() ? "MFG " + r.mfg.trim() : ""].filter(Boolean).join(" · ");
    })
    .filter(Boolean)
    .join("\n");
}
function buildBarChainEditor(f, box) {
  box.innerHTML = "";
  box.appendChild(labelEl(f.label));
  // rows being typed (blank ones too) survive a redraw of this box
  const cur = String(App.spec.barChain || "");
  const kept = App._bcState && App._bcState.text === cur ? App._bcState.rows : null;
  const parsed = kept || barChainRows(cur);
  const save = (txt) => { App.spec.barChain = txt; App._bcState = { rows: parsed, text: txt }; schedulePreview(); };
  if (!parsed || App._barChainAsText) {
    // plain text (what older versions used)
    const ta = el("textarea", "f-textarea");
    ta.value = App.spec.barChain || "";
    ta.dataset.field = "barChain";
    ta.addEventListener("input", () => save(ta.value));
    box.appendChild(ta);
    box.appendChild(el("div", "f-help", "One line each. Leave blank for no box."));
    const back = el("button", "link bc-mode", "Edit as a table");
    back.type = "button";
    back.onclick = () => {
      if (!barChainRows(App.spec.barChain)) { back.textContent = "Put one item on each line first"; return; }
      App._barChainAsText = false;
      buildBarChainEditor(f, box);
    };
    box.appendChild(back);
    return;
  }
  const rows = parsed;
  if (!rows.length) rows.push({ name: "", price: "", sku: "", mfg: "" });
  App._bcState = { rows, text: cur };
  const tbl = el("div", "bc-table");
  tbl.setAttribute("role", "table");
  const head = el("div", "bc-row bc-head");
  head.setAttribute("role", "row");
  for (const h of ["Item", "Price", "Ace SKU", "STIHL #", ""]) head.appendChild(el("span", null, h));
  tbl.appendChild(head);
  const commit = () => save(barChainText(rows));
  rows.forEach((r, i) => {
    const row = el("div", "bc-row");
    row.setAttribute("role", "row");
    row.dataset.row = String(i);
    for (const [k, ph, mode] of [["name", "Item, like 18\" bar", "text"], ["price", "Price", "decimal"], ["sku", "Ace SKU", "numeric"], ["mfg", "STIHL #", "text"]]) {
      const inp = inputEl("text", r[k] || "", ph);
      inp.className = "f-input bc-" + k;
      inp.inputMode = mode;
      inp.setAttribute("aria-label", { name: "Item", price: "Price", sku: "Ace SKU", mfg: "STIHL part number" }[k] + ` (row ${i + 1})`);
      inp.addEventListener("input", () => { r[k] = inp.value; commit(); });
      row.appendChild(inp);
    }
    const rm = el("button", "q-btn bc-remove", "✕");
    rm.type = "button";
    rm.title = "Remove this row";
    rm.setAttribute("aria-label", `Remove row ${i + 1}`);
    rm.onclick = () => { rows.splice(i, 1); commit(); buildBarChainEditor(f, box); };
    row.appendChild(rm);
    tbl.appendChild(row);
  });
  box.appendChild(tbl);
  const foot = el("div", "bc-foot");
  const add = el("button", "btn btn-ghost btn-sm bc-add", "＋ Add a row");
  add.type = "button";
  add.onclick = () => {
    rows.push({ name: "", price: "", sku: "", mfg: "" });
    // an empty row isn't saved to the sign until something is typed in it
    buildBarChainEditor(f, box);
    const last = box.querySelector(".bc-row:last-child .bc-name");
    if (last) last.focus();
  };
  foot.appendChild(add);
  const asText = el("button", "link bc-mode", "Edit as text");
  asText.type = "button";
  asText.onclick = () => { App._barChainAsText = true; buildBarChainEditor(f, box); };
  foot.appendChild(asText);
  box.appendChild(foot);
  box.appendChild(el("div", "f-help", "Leave the table empty for no box."));
}

/* ---------- Parts of the sign ----------
   One row per part: show/hide, smaller/bigger, and a Move pad that folds
   out. Replaces three separate lists (show-on-sign chips, size sliders,
   move-a-part arrows) that all named the same parts.
   Sizes write spec.scale.{key} (1 = automatic); the renderers re-balance
   the layout around whatever is boosted. Hide writes spec.hide.{key};
   moves write spec.nudge.{key}. */
const SIZE_STEP = 0.1;
const _partMoveOpen = new Set();
function buildPartsSection(t, host) {
  const scal = scalablesForType(t);
  const hides = togglesForType(t);
  if (!scal.length && !hides.length) return;
  const { d, body } = lookGroup("secParts", "Parts of the sign",
    "Hide a part, make it bigger or smaller, or move it a little. The rest of the sign re-fits around it. You can also drag a part on the preview.");
  body.id = "partsWrap";
  host.appendChild(d);
  renderParts(t);
}

function partRows(t) {
  const hideable = new Set((t.hideable || []));
  // 5.2: one row per part — the "SKU & footer" size row also carries the
  // SKU's show/hide switch (they were two rows naming the same thing)
  const HIDE_ALIAS = { footer: "sku" };
  const hideFor = (k) => (hideable.has(k) ? k : hideable.has(HIDE_ALIAS[k]) ? HIDE_ALIAS[k] : null);
  const rows = scalablesForType(t).map((p) => ({ label: p.label, scaleKey: p.key, hideKey: hideFor(p.key) }));
  const used = new Set(rows.map((r) => r.hideKey).filter(Boolean));
  for (const h of togglesForType(t)) if (!used.has(h.key)) rows.push({ label: h.label, scaleKey: null, hideKey: h.key });
  // top-to-bottom, the way the parts sit on a sign
  const ORDER = ["logo", "image", "name", "detail", "price", "regPrice", "info", "barChain", "fits", "footer", "sku"];
  const rank = (r) => { const i = ORDER.indexOf(r.scaleKey || r.hideKey); return i < 0 ? 50 : i; };
  return rows.map((r, i) => [r, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map((x) => x[0]);
}

function renderParts(t) {
  const wrap = $("#partsWrap");
  if (!wrap) return;
  wrap.innerHTML = "";
  const spec = App.spec;
  const sc = spec.scale || (spec.scale = {});
  if (!spec.hide) spec.hide = {};
  const canMove = t.id !== "multi";
  const changed = () => { updateLookDot(); schedulePreview(); };
  for (const r of partRows(t)) {
    const hidden = !!(r.hideKey && spec.hide[r.hideKey]);
    const row = el("div", "part-row" + (hidden ? " off" : ""));
    row.dataset.part = r.scaleKey || r.hideKey;
    // show / hide switch
    if (r.hideKey) {
      const sw = el("label", "part-show");
      sw.title = hidden ? `Show the ${r.label.toLowerCase()} on the sign` : `Hide the ${r.label.toLowerCase()}`;
      const cb = el("input");
      cb.type = "checkbox";
      cb.className = "switch";
      cb.checked = !hidden;
      cb.dataset.hideKey = r.hideKey;
      cb.setAttribute("aria-label", "Show " + r.label);
      cb.onchange = () => { spec.hide[r.hideKey] = !cb.checked; renderParts(t); changed(); };
      sw.appendChild(cb);
      row.appendChild(sw);
    } else {
      row.appendChild(el("span", "part-show part-show-fixed"));
    }
    row.appendChild(el("span", "part-name", r.label));
    if (r.scaleKey) {
      const key = r.scaleKey;
      const step = el("div", "part-size");
      const set = (v) => {
        sc[key] = Math.round(Math.min(SCALE_MAX, Math.max(SCALE_MIN, v)) * 100) / 100;
        spec._scaleSku = String(spec.sku || "");
        syncScaleSliders();
        changed();
      };
      const minus = el("button", "part-btn part-minus", "−");
      minus.type = "button";
      minus.title = `Make the ${r.label.toLowerCase()} smaller`;
      minus.disabled = hidden;
      minus.onclick = () => set((sc[key] || 1) - SIZE_STEP);
      const val = el("button", "part-pct scale-val");
      val.type = "button";
      val.dataset.scaleKey = key;
      val.disabled = hidden;
      val.onclick = () => set(1);
      const plus = el("button", "part-btn part-plus", "+");
      plus.type = "button";
      plus.title = `Make the ${r.label.toLowerCase()} bigger`;
      plus.disabled = hidden;
      plus.onclick = () => set((sc[key] || 1) + SIZE_STEP);
      step.appendChild(minus); step.appendChild(val); step.appendChild(plus);
      row.appendChild(step);
      if (canMove) {
        const n = (spec.nudge || {})[key];
        const moved = !!(n && (n.x || n.y));
        const mv = el("button", "part-move-btn" + (_partMoveOpen.has(key) ? " open" : "") + (moved ? " moved" : ""), moved ? "Moved" : "Move");
        mv.type = "button";
        mv.disabled = hidden;
        mv.title = `Nudge the ${r.label.toLowerCase()} left, right, up or down`;
        mv.setAttribute("aria-expanded", String(_partMoveOpen.has(key)));
        mv.onclick = () => { if (_partMoveOpen.has(key)) _partMoveOpen.delete(key); else _partMoveOpen.add(key); renderParts(t); };
        row.appendChild(mv);
      }
    }
    wrap.appendChild(row);
    if (r.scaleKey && canMove && _partMoveOpen.has(r.scaleKey) && !hidden) wrap.appendChild(movePad(t, r));
  }
  paintPartSizes();
  // footer: presets, reset, keep-on-new-SKU
  const foot = el("div", "parts-foot");
  if (scalablesForType(t).length) {
    const presets = el("button", "btn btn-ghost btn-sm", "Saved layouts ▾");
    presets.title = "Save these part sizes, or use a saved set";
    presets.onclick = (e) => { e.stopPropagation(); showPresetMenu(presets, t); };
    foot.appendChild(presets);
  }
  const reset = el("button", "btn btn-ghost btn-sm", "Reset all parts");
  reset.id = "scaleResetBtn";
  reset.title = "Show every part at its automatic size and place";
  const anyHidden = Object.keys(spec.hide).some((k) => spec.hide[k]);
  reset.disabled = !(anyHidden || hasNudges(spec) || hasXf(spec) || Object.keys(sc).some((k) => sc[k] && sc[k] !== 1));
  reset.onclick = () => { spec.scale = {}; spec.hide = {}; delete spec.nudge; delete spec.xf; _partMoveOpen.clear(); renderParts(t); changed(); feRefreshSection(); };
  foot.appendChild(reset);
  wrap.appendChild(foot);
  if (!t.fields.some((f) => f.kind === "sku") || !scalablesForType(t).length) return;
  const keep = el("label", "f-check parts-keep");
  const cb = el("input");
  cb.type = "checkbox";
  cb.checked = !!Settings.get().keepScaleOnLookup;
  cb.onchange = () => Settings.set({ keepScaleOnLookup: cb.checked });
  keep.appendChild(cb);
  keep.appendChild(document.createTextNode("Keep these sizes when I look up a new SKU"));
  keep.title = "Off: a new product goes back to the automatic layout. On: your sizes carry over.";
  wrap.appendChild(keep);
}

/* The fold-out arrows under a part's row. */
function movePad(t, r) {
  const spec = App.spec;
  const key = r.scaleKey;
  const pad = el("div", "part-movepad");
  const cur = (spec.nudge || {})[key] || { x: 0, y: 0 };
  const push = (dx, dy) => {
    const nn = Object.assign({}, spec.nudge);
    const c = Object.assign({ x: 0, y: 0 }, nn[key]);
    c.x = Math.max(-NUDGE_MAX, Math.min(NUDGE_MAX, Math.round((c.x + dx) * 100) / 100));
    c.y = Math.max(-NUDGE_MAX, Math.min(NUDGE_MAX, Math.round((c.y + dy) * 100) / 100));
    if (!c.x && !c.y) delete nn[key]; else nn[key] = c;
    if (Object.keys(nn).length) spec.nudge = nn; else delete spec.nudge;
    renderParts(t);
    updateLookDot();
    schedulePreview();
    const again = $(`#partsWrap .part-movepad [data-dir="${dx < 0 ? "left" : dx > 0 ? "right" : dy < 0 ? "up" : "down"}"]`);
    if (again) again.focus({ preventScroll: true });
  };
  for (const [lbl, dx, dy, dir] of [["←", -NUDGE_STEP, 0, "left"], ["↑", 0, -NUDGE_STEP, "up"], ["↓", 0, NUDGE_STEP, "down"], ["→", NUDGE_STEP, 0, "right"]]) {
    const b = el("button", "nudge-btn", lbl);
    b.type = "button";
    b.dataset.dir = dir;
    b.title = `Move the ${r.label.toLowerCase()} ${dir}`;
    b.onclick = () => push(dx, dy);
    pad.appendChild(b);
  }
  const moved = cur.x || cur.y;
  const rs = el("button", "btn btn-ghost btn-sm nudge-reset", "↺ Put it back");
  rs.type = "button";
  rs.disabled = !moved;
  rs.onclick = () => push(-cur.x, -cur.y);
  pad.appendChild(rs);
  return pad;
}

/* Paint each part's size (100% = automatic; a changed size reads red). */
function paintPartSizes() {
  const sc = App.spec.scale || {};
  for (const v of $$("#partsWrap .part-pct")) {
    const pct = Math.round((sc[v.dataset.scaleKey] || 1) * 100);
    v.textContent = pct + "%";
    v.classList.toggle("tuned", pct !== 100);
    v.title = pct === 100 ? "Automatic size" : "Click to go back to the automatic size";
  }
  const reset = $("#scaleResetBtn");
  if (reset) {
    const spec = App.spec;
    const anyHidden = Object.keys(spec.hide || {}).some((k) => spec.hide[k]);
    reset.disabled = !(anyHidden || hasNudges(spec) || hasXf(spec) || Object.keys(sc).some((k) => sc[k] && sc[k] !== 1));
  }
}

/* Layout presets: named Element-sizes arrangements ("big photo layout"),
   saved in Settings and applicable to any sign. The menu lists saved
   presets (click to apply, ✕ to delete) with a save row at the bottom. */
function showPresetMenu(anchor, t) {
  closeBatchPickMenu(); // shares the pick-menu chrome and singleton
  const menu = el("div", "pick-menu");
  menu.onclick = (e) => e.stopPropagation();
  menu.appendChild(el("div", "pick-head", "Saved layouts"));
  const names = Object.keys(Settings.get().sizePresets || {}).sort();
  if (!names.length) menu.appendChild(el("div", "pick-empty", "Nothing saved yet. Set the part sizes, then save them below."));
  for (const n of names) {
    const row = el("div", "pick-row");
    const b = el("button", "pick-item", n);
    b.onclick = () => {
      App.spec.scale = Object.assign({}, Settings.get().sizePresets[n]);
      App.spec._scaleSku = String(App.spec.sku || "");
      closeBatchPickMenu();
      renderParts(t);
      updateLookDot();
      schedulePreview();
      showToast(`Applied layout “${n}”.`, { kind: "ok" });
    };
    const del = el("button", "q-btn", "✕");
    del.title = "Delete this preset";
    del.onclick = () => {
      const presets = Object.assign({}, Settings.get().sizePresets);
      delete presets[n];
      Settings.set({ sizePresets: presets });
      showPresetMenu(anchor, t);
    };
    row.appendChild(b);
    row.appendChild(del);
    menu.appendChild(row);
  }
  const saveRow = el("div", "pick-save");
  const inp = el("input", "f-input");
  inp.placeholder = "Save current as…";
  const save = el("button", "btn btn-primary btn-sm", "Save");
  save.onclick = () => {
    const n = inp.value.trim();
    if (!n) return;
    const presets = Object.assign({}, Settings.get().sizePresets);
    presets[n] = Object.assign({}, App.spec.scale || {});
    Settings.set({ sizePresets: presets });
    closeBatchPickMenu();
    showToast(`Layout “${n}” saved. Use it on any sign from Saved layouts.`, { kind: "ok" });
  };
  inp.addEventListener("keydown", (e) => { if (e.key === "Enter") save.onclick(); });
  saveRow.appendChild(inp);
  saveRow.appendChild(save);
  menu.appendChild(saveRow);
  document.body.appendChild(menu);
  _pickMenuEl = menu;
  const r = anchor.getBoundingClientRect();
  menu.style.top = Math.max(8, Math.min(window.innerHeight - menu.offsetHeight - 8, r.bottom + 4)) + "px";
  menu.style.left = Math.max(8, r.right - menu.offsetWidth) + "px";
  setTimeout(() => document.addEventListener("click", closeBatchPickMenu, { once: true }), 0);
}

/* A different product usually wants the automatic layout back: unless the
   keep toggle is on, slider adjustments tuned for a previous SKU are
   cleared when a new SKU's lookup lands. Re-looking-up the same SKU
   (blur, price refresh) never clears them. */
function maybeResetScaleForNewSku(newSku, t, host) {
  const sc = App.spec.scale;
  const tuned = sc && Object.keys(sc).some((k) => sc[k] && sc[k] !== 1);
  if (!tuned || Settings.get().keepScaleOnLookup) return;
  if (App.spec._scaleSku != null && String(newSku) === App.spec._scaleSku) return;
  App.spec.scale = {};
  delete App.spec._scaleSku;
  renderParts(t);
}
