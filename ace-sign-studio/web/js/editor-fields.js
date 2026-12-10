/* Details tab: builds the fields for a sign type.
   Split out of app.js in 5.5.0; shares its globals (classic script,
   loaded in order from index.html). */
"use strict";

function fieldKeys(host) {
  return new Set($$(".f-field[data-key]", host).map((b) => b.dataset.key));
}
function markNewFields(host, baseline) {
  if (baseline && baseline.size && previewMotionOK()) {
    for (const b of $$(".f-field[data-key]", host)) if (!baseline.has(b.dataset.key)) b.classList.add("f-new");
  }
  if (!App._baselineArmed) {
    App._baselineArmed = true;
    requestAnimationFrame(() => {
      App._baselineArmed = false;
      const h = $("#editorFields");
      App._fieldBaseline = h && App.view === "editor" ? fieldKeys(h) : null;
    });
  }
}

/* What had focus in the editor, described so it can be found again after
   the form (or the whole editor) is rebuilt. */
function captureEditorFocus() {
  const ae = document.activeElement;
  if (!ae || !ae.closest || !ae.closest("#work")) return null;
  const box = ae.closest(".f-field");
  const card = ae.closest(".mp-card");
  return {
    id: ae.id || null,
    field: (ae.dataset && ae.dataset.field) || null,
    key: box ? box.dataset.key : null,
    product: card ? card.dataset.product : null,
    idx: ae.classList.contains("seg-btn") ? [...ae.parentElement.children].indexOf(ae) : -1,
    sel: typeof ae.selectionStart === "number" ? [ae.selectionStart, ae.selectionEnd] : null,
  };
}
function restoreEditorFocus(f) {
  if (!f) return;
  // never back into a rebuilt SKU box: its fresh lookup would re-run on
  // blur and put the looked-up name/price back over later edits
  if (f.field === "sku") return;
  const scope = f.product != null ? $(`#multiProducts .mp-card[data-product="${f.product}"]`) : $("#editorFields");
  let n = null;
  if (f.field && scope) n = scope.querySelector(`[data-field="${f.field}"]`);
  else if (f.key && f.idx >= 0 && scope) { const row = scope.querySelector(`.f-field[data-key="${f.key}"] .seg`); n = row && row.children[f.idx]; }
  else if (f.id) n = document.getElementById(f.id);
  if (!n || n === document.activeElement) return;
  n.focus({ preventScroll: true });
  if (f.sel && n.setSelectionRange) { try { n.setSelectionRange(f.sel[0], f.sel[1]); } catch (e) {} }
}

function buildEditorFields(t) {
  const root = $("#editorFields");
  if (t.id === "promo") promoNormalize(App.spec);
  const baseline = App._fieldBaseline;
  // 6.0 motion: remember what was showing, so a rebuild (a deal choice
  // changed) can ease in only the boxes that are new
  const sameForm = root._formType === t.id && root.childElementCount > 0;
  const prevKeys = sameForm ? new Set($$("#paneDetails [data-key]").map((b) => b.dataset.key)) : null;
  const prevSeg = sameForm ? root._segVals || {} : null;
  root._formType = t.id;
  root.innerHTML = "";
  // Two tabs. Details holds only what goes ON the sign (SKU, name, prices,
  // photo, dates) — the daily flow is SKU → price fills in → Add to Queue.
  // Look holds everything about how it looks: layout & color, one list of
  // the sign's parts (show, size, move), extras, barcode & QR.
  const tab = App._edTab === "look" ? "look" : "details";
  const bar = el("div", "ed-tabs");
  bar.setAttribute("role", "tablist");
  for (const [id, label, sub] of [["details", "Details", "What the sign says"], ["look", "Look", "Layout, sizes & extras"]]) {
    const b = el("button", "ed-tab" + (tab === id ? " active" : ""));
    b.type = "button";
    b.id = "edTab-" + id;
    b.dataset.tab = id;
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", String(tab === id));
    b.setAttribute("aria-controls", id === "look" ? "paneLook" : "paneDetails");
    b.innerHTML = `<span class="ed-tab-name">${label}<i class="ed-tab-dot" aria-hidden="true"></i></span><span class="ed-tab-sub">${sub}</span>`;
    b.onclick = () => setEditorTab(id);
    bar.appendChild(b);
  }
  root.appendChild(bar);
  const host = el("div", "ed-pane");
  host.id = "paneDetails";
  host.setAttribute("role", "tabpanel");
  host.hidden = tab !== "details";
  const look = el("div", "ed-pane ed-look");
  look.id = "paneLook";
  look.setAttribute("role", "tabpanel");
  look.hidden = tab !== "look";
  root.appendChild(host);
  root.appendChild(look);
  // barcode / QR are about how the sign looks, not what it says
  const codes = lookGroup("secCodes", "Barcode & QR code", null);
  const fineBody = codes.body;
  const FINE_KEYS = { barcode: 1, qr: 1 };
  // One wrapper per field: its label, input(s), help and the live
  // message line (problem / check / info) painted by paintFieldMessages.
  const fieldBox = (f, dest) => {
    const box = el("div", "f-field");
    box.dataset.key = f.key;
    dest.appendChild(box);
    return box;
  };
  const help = (box, f) => { if (f.help) box.appendChild(el("div", "f-help", f.help)); };
  // Every typed change goes through here: derived values (Instant
  // Savings) follow, then the preview.
  const edited = (key) => {
    for (const k of applyDerived(t, App.spec, key)) {
      const x = $(`#editorFields [data-field="${k}"]`);
      if (x && x !== document.activeElement) x.value = App.spec[k];
    }
    if (t.id === "promo") {
      // the summary line and the "original word" hints follow the deal
      paintDealSummary();
      for (const w of signWords(t.id, App.spec)) {
        const wi = $(`#secWords [data-word="${w.key}"]`);
        if (wi) wi.placeholder = w.def;
      }
    }
    schedulePreview();
  };
  if (t.family) {
    // One sign, several types underneath (the arrows): a picker that
    // switches type and keeps everything typed so far.
    const fam = SIGN_FAMILIES[t.family];
    const box = el("div", "f-field");
    box.dataset.key = "_family";
    box.appendChild(labelEl(fam.pick));
    const row = el("div", "seg");
    for (const [id, label] of fam.members) {
      const b = el("button", "seg-btn" + (id === t.id ? " active" : ""), label);
      b.dataset.member = id;
      b.onclick = () => { if (id !== t.id) switchTypeKeepingSpec(id); };
      row.appendChild(b);
    }
    box.appendChild(row);
    host.appendChild(box);
  }
  for (const f of t.fields) {
    // Fields tagged with `modes` only appear in the matching style (see the
    // Big Text sign's "mode" selector).
    if (f.modes && !f.modes.includes(App.spec.mode)) continue;
    // 6.0: `when(spec)` shows a field only while the deal uses it
    if (f.when && !f.when(App.spec)) continue;
    if (f.kind === "dealSummary") { buildDealSummary(host); continue; }
    if (f.kind === "dealItems") { buildDealItems(f, fieldBox(f, host), t); continue; }
    if (f.kind === "products") { buildProductsEditor(t, host); continue; }
    if (f.kind === "setups") {
      buildStihlSetupsEditor(host, () => { edited("setups"); paintAllFieldMessages(); });
      continue;
    }
    const dest = FINE_KEYS[f.key] ? fineBody : host;
    if (f.kind === "seg") {
      // Segmented style picker; changing it re-filters the fields above.
      if (App.spec[f.key] == null) App.spec[f.key] = f.def;
      const box = fieldBox(f, host);
      box.appendChild(labelEl(f.label));
      const row = el("div", "seg");
      for (const opt of (typeof f.options === "function" ? f.options(App.spec) : f.options)) {
        const b = el("button", "seg-btn" + (App.spec[f.key] === opt.value ? " active" : ""), opt.label);
        b.dataset.value = opt.value;
        b.onclick = () => {
          if (App.spec[f.key] === opt.value) return;
          App.spec[f.key] = opt.value;
          const rf = captureEditorFocus();
          buildEditorFields(t);
          restoreEditorFocus(rf);
          schedulePreview();
        };
        row.appendChild(b);
      }
      box.appendChild(row);
      continue;
    }
    if (f.kind === "sku") {
      const box = fieldBox(f, host);
      box.appendChild(labelEl(f.label));
      const inp = inputEl("text", App.spec.sku || "", "e.g. 7135975 — or paste a product URL");
      inp.dataset.field = "sku";
      const status = el("div", "lookup-status");
      inp.addEventListener("input", () => { App.spec.sku = inp.value.trim(); });
      attachAutoLookup(inp, status, (res, si) => {
        const before = snapFields($("#editorFields"));
        App.spec.sku = res.sku || inp.value.trim();
        maybeResetScaleForNewSku(App.spec.sku, t, host);
        if (res.productUrl) App.spec.productUrl = res.productUrl; // QR target
        // prefer the server's fetch time — cached results carry the
        // ORIGINAL lookup time, so the stale badge stays honest
        App.spec.lookedUpAt = res.fetchedAt || new Date().toISOString();
        if (res.name) setField("name", res.name);
        if (t.id === "promo") {
          // a deal sign has no price of its own: "price" is the deal's
          // special price, so the store price is only remembered
          App.spec.itemPrice = si.onSale ? si.sale : (res.price || res.listPrice || "");
        } else if (si.onSale) {
          setField("price", si.sale);
          setField("regPrice", si.reg);
          if (t.id === "regular") {
            switchTypeKeepingSpec("sale", { fromLookup: true });
            const st = $("#editorFields .lookup-status");
            if (st) {
              st.className = "lookup-status ok";
              st.innerHTML = `<span class="lk-ico">✓</span> ${esc(res.name || res.sku)} <span class="sale-flag">On Sale</span> — switched to a Sale sign <button type="button" class="diag-link" onclick="showDiagnostics()">details</button>`;
              const si2 = $("#editorFields [data-field=\"sku\"]");
              if (si2) si2.dataset.lookup = "ok";
            }
          } else if (!t.fields.some((x) => x.key === "regPrice") && t.id !== "stihl_product") {
            // a sign with no regular-price spot: say so, offer the Sale sign
            const hint = el("div", "sale-hint");
            hint.innerHTML = `This item is on sale: <b>$${esc(si.sale)}</b> (reg. $${esc(si.reg)}). The sale price is filled in above.`;
            const sw = el("button", "btn btn-ghost btn-sm", "Use a Sale sign instead");
            sw.onclick = () => switchTypeKeepingSpec("sale");
            hint.appendChild(sw);
            status.appendChild(hint);
          }
        } else {
          if (res.price) setField("price", res.price);
          else if (res.listPrice) setField("price", res.listPrice);
          // a fresh non-sale lookup means any earlier reg price is stale
          if (t.fields.some((x) => x.key === "regPrice") && t.id !== "was_now") setField("regPrice", "");
        }
        if (res.imageUrl) { App.spec.image = res.imageUrl; refreshImageDrop(); }
        if (stihlAfterLookup(typeById(App.typeId) || t, res, status)) {
          // the STIHL sign gained prices, boxes and a features line: redraw
          // the form and keep the lookup's check mark on the new SKU box
          const keepCls = status.className, keepHtml = status.innerHTML;
          buildEditorFields(typeById(App.typeId) || t);
          const st2 = $("#editorFields .lookup-status");
          if (st2) { st2.className = keepCls; st2.innerHTML = keepHtml; }
          const si3 = $("#editorFields [data-field=\"sku\"]");
          if (si3) si3.dataset.lookup = "ok";
        }
        const cur = typeById(App.typeId) || t;
        for (const k of applyDerived(cur, App.spec, "*")) setField(k, App.spec[k]);
        App._lookupGlide = performance.now(); // the next redraw glides the sign into its filled-in state
        schedulePreview();
        // re-queried: a switch to a Sale sign rebuilt the form
        flashFilled($("#editorFields"), before);
      });
      box.appendChild(skuWrap(inp));
      box.appendChild(status);
      continue;
    }
    if (f.kind === "image") {
      const box = fieldBox(f, host);
      box.appendChild(labelEl(f.label));
      const drop = el("div", "img-drop");
      drop.id = "imgDrop";
      drop.innerHTML = `<img id="imgPrev" style="display:none"><div class="img-note" id="imgNote">Auto-fetched on SKU lookup.<br>Click to use your own photo, or drag one here.</div><button class="img-clear" id="imgClear" title="Remove photo" style="display:none">✕</button>`;
      const file = el("input");
      file.type = "file";
      file.accept = "image/*";
      file.style.display = "none";
      drop.appendChild(file);
      drop.onclick = (e) => { if (e.target.id !== "imgClear") file.click(); };
      file.onchange = () => {
        const fl = file.files && file.files[0];
        if (!fl) return;
        acceptCustomPhoto(fl);
        file.value = "";
      };
      drop.addEventListener("dragover", (e) => { e.preventDefault(); });
      drop.addEventListener("drop", (e) => {
        e.preventDefault();
        const fl = e.dataTransfer.files && e.dataTransfer.files[0];
        if (!fl || !/^image\//.test(fl.type)) return;
        acceptCustomPhoto(fl);
      });
      wireDropZone(drop, file);
      box.appendChild(drop);
      setTimeout(refreshImageDrop, 0);
      $("#imgDrop").querySelector("#imgClear").onclick = () => { App.spec.image = null; App.spec._customImage = false; refreshImageDrop(); schedulePreview(); };
      continue;
    }
    if (f.kind === "dates") {
      const box = fieldBox(f, host);
      box.appendChild(labelEl(f.label));
      const row = el("div", "f-row");
      const s = inputEl("date", App.spec.startDate || "");
      const e2 = inputEl("date", App.spec.endDate || "");
      s.title = "First day";
      e2.title = "Last day";
      const clr = el("button", "btn btn-ghost btn-sm", "Clear");
      s.onchange = () => {
        App.spec.startDate = s.value;
        if (s.value && (!e2.value || e2.value < s.value)) { e2.value = plusDaysISO(s.value, 7); App.spec.endDate = e2.value; }
        App.batchStart = s.value; App.batchEnd = e2.value;
        schedulePreview();
      };
      e2.onchange = () => { App.spec.endDate = e2.value; App.batchEnd = e2.value; schedulePreview(); };
      clr.onclick = () => { s.value = ""; e2.value = ""; App.spec.startDate = ""; App.spec.endDate = ""; App.batchStart = ""; App.batchEnd = ""; schedulePreview(); };
      row.appendChild(s); row.appendChild(e2); row.appendChild(clr);
      box.appendChild(row);
      addDatePicks(box, s, e2);
      help(box, f);
      continue;
    }
    if (f.kind === "check") {
      const box = fieldBox(f, dest);
      const lab = el("label", "f-check");
      const cb = el("input");
      cb.type = "checkbox";
      if (App.spec[f.key] == null && f.def != null) App.spec[f.key] = f.def;
      cb.checked = !!App.spec[f.key];
      cb.onchange = () => { App.spec[f.key] = cb.checked; schedulePreview(); };
      lab.appendChild(cb);
      lab.appendChild(document.createTextNode(f.label));
      box.appendChild(lab);
      continue;
    }
    if (f.key === "barChain" && t.id === "stihl_product") {
      buildBarChainEditor(f, fieldBox(f, dest));
      continue;
    }
    const box = fieldBox(f, dest);
    box.appendChild(labelEl(f.label));
    let wrap = null, inp;
    if (f.kind === "money") {
      wrap = el("div", "prefix-wrap");
      wrap.dataset.prefix = "$";
      inp = inputEl("text", App.spec[f.key] != null ? App.spec[f.key] : (f.def != null ? f.def : ""));
      inp.inputMode = "decimal";
    } else if (f.kind === "percent") {
      wrap = el("div", "suffix-wrap");
      wrap.dataset.suffix = "%";
      inp = inputEl("text", App.spec[f.key] || "");
      inp.inputMode = "numeric";
    } else if (f.kind === "int") {
      inp = inputEl("number", App.spec[f.key] != null ? App.spec[f.key] : f.def || 2);
      inp.min = String(f.min != null ? f.min : 2); inp.max = String(f.max != null ? f.max : 9);
    } else if (f.kind === "textarea") {
      inp = el("textarea", "f-textarea");
      inp.value = App.spec[f.key] || "";
    } else if (f.multiline) {
      inp = multilineInput(App.spec[f.key] || "");
    } else {
      if (App.spec[f.key] == null && f.def != null) App.spec[f.key] = f.def;
      inp = inputEl("text", App.spec[f.key] || "", f.placeholder);
    }
    inp.dataset.field = f.key;
    inp.addEventListener("input", () => { App.spec[f.key] = inp.value; edited(f.key); });
    if (wrap) { wrap.appendChild(inp); box.appendChild(wrap); }
    else box.appendChild(inp);
    if (f.kind === "percent") addQuickChips(box, inp, [10, 15, 20, 25, 30, 40, 50], "%");
    if (f.chips) addQuickChips(box, inp, f.chips, "");
    if (f.multiline && !f.help) box.appendChild(el("div", "f-help", "Press Enter to start a new line on the sign."));
    help(box, f);
  }
  buildWordsSection(t, host);
  buildLayoutSection(t, look);
  buildPartsSection(t, look);
  buildFreeEditSection(t, look);
  buildExtrasSection(t, look);
  if (fineBody.childNodes.length) look.appendChild(codes.d);
  markNewFields(root, baseline);
  updateLookDot();
  paintAllFieldMessages();
  const segVals = {};
  for (const f of t.fields) if (f.kind === "seg") segVals[f.key] = App.spec[f.key];
  root._segVals = segVals;
  if (prevKeys && previewMotionOK()) {
    let n = 0;
    for (const b of $$("#paneDetails [data-key]")) {
      if (prevKeys.has(b.dataset.key)) continue;
      b.classList.add("field-in");
      b.style.setProperty("--i", String(Math.min(n++, 6)));
    }
    for (const k of Object.keys(segVals)) {
      if (prevSeg[k] === segVals[k]) continue;
      const on = $(`#paneDetails [data-key="${k}"] .seg-btn.active`);
      if (on) on.classList.add("seg-just");
    }
  }
}
