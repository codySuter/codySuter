/* The sign editor: opening a sign, problems, undo, the spec the preview draws.
   Split out of app.js in 5.5.0; shares its globals (classic script,
   loaded in order from index.html). */
"use strict";

/* ---------------- Ace editor ---------------- */
function showEditor(typeId, opts) {
  const o = opts || {};
  const t = typeById(typeId);
  if (!t) return;
  const prevTypeId = App.typeId;
  const wasEditor = App.view === "editor"; // editor -> editor: same screen, new sign
  if (!wasEditor) {
    App._galleryScroll = $("#work").scrollTop;
    App._msgMemo = {}; // a fresh sign's first notes still ease in
  }
  // a sign opened from the menu, search or queue starts on its fields;
  // a switch from inside the form (Sale auto-switch, arrow direction) stays put
  if (!o.keepPlace) App._edTab = "details";
  App.view = "editor";
  App.typeId = typeId;
  App.userPickedType = true;
  if (!t.sizes && !SIZES.some((s) => s.id === App.sizeId)) App.sizeId = "letter-l";
  if (t.sizes && !t.sizes.includes(App.sizeId)) App.sizeId = t.defaultSize;
  // 5.2: each sign type opens at the size last picked for it on this computer
  if (!App.editingUid && typeId !== prevTypeId && !o.keepSize) {
    const mem = (Settings.get().lastSizes || {})[typeId];
    if (mem && sizesForType(t).some((s) => s.id === mem)) App.sizeId = mem;
  }
  // keep shared fields (sku/name/image/price) when switching types;
  // while editing a queued sign the spec is taken verbatim (no batch dates)
  const keep = App.spec || {};
  App.spec = App.editingUid ? keep : Object.assign({ startDate: App.batchStart, endDate: App.batchEnd }, keep);
  if (!App.editingUid) {
    if (t.id === "multi") {
      // A multi spec holds only its products. Arriving from a single sign
      // with something typed in it, that sign becomes product 1 — the same
      // "keep your work when switching types" courtesy the shared fields
      // get. Products parked when the user last left the Multi editor come
      // back too.
      let products = Array.isArray(keep.products) && keep.products.length ? keep.products : null;
      if (!products && Array.isArray(App._multiParked) && App._multiParked.length) products = App._multiParked;
      if (!products) {
        const single = Object.assign({}, keep);
        delete single.products;
        const carried = prevTypeId && prevTypeId !== "multi" && typeById(prevTypeId) &&
          (String(single.sku || "").trim() || String(single.name || "").trim());
        products = carried ? [{ typeId: prevTypeId, spec: single }] : [];
        if (carried && prevTypeId === "stihl_product") {
          products = [stihlToMultiProduct(single)];
          const to = products[0].typeId === "sale" ? "Sale" : "Standard";
          App._mpNote = { i: 0, text: `Switched to ${to} — STIHL signs can't go on a Multi Product sign.` };
        }
      }
      App._multiParked = null;
      App.spec = { products };
    } else if (App.spec.products) {
      // leaving Multi: park the products so coming back restores them, and
      // keep that payload (photos included) off every single sign built
      // in between
      App._multiParked = App.spec.products;
      delete App.spec.products;
    }
  }
  if (t.id !== "multi") App._mpNote = null;
  if (t.family) (App._familyLast || (App._familyLast = {}))[t.family] = t.id;
  markActiveNav();
  applyNavMode();

  const work = $("#work");
  // Editor -> editor keeps the old drawing on screen until the new one
  // lands (it cross-fades, see setPreviewSVG), so the preview never blanks.
  const oldHolder = wasEditor ? $("#signHolder") : null;
  const carrySvg = oldHolder && oldHolder.querySelector("svg");
  const carryKey = oldHolder && oldHolder._signKey;
  const stay = wasEditor ? (typeId !== prevTypeId ? " stay retype" : " stay") : "";
  work.innerHTML = `
    <div class="work-inner work-editor${stay}">
      <div class="edit-banner" id="editBanner" style="display:none">✏️ Editing a queued sign — <b>&nbsp;Update Sign&nbsp;</b> saves your changes to it.<span class="link" id="cancelEditBtn">Cancel</span></div>
      <div class="editor-grid">
        <div class="card editor-card">
          <div class="card-head editor-head">
            <div class="editor-title"><h2>${esc(menuLabel(t))}</h2><span class="hint">${esc(menuNote(t) || "")}</span></div>
            <div class="editor-tools">
              <button class="btn btn-ghost btn-sm tool-btn tool-icon" id="undoBtn" title="Undo (Ctrl+Z)" aria-label="Undo" disabled>↶</button>
              <button class="btn btn-ghost btn-sm tool-btn tool-icon" id="redoBtn" title="Redo (Ctrl+Y)" aria-label="Redo" disabled>↷</button>
              <span class="tool-sep" aria-hidden="true"></span>
              <button class="btn btn-ghost btn-sm tool-btn" id="favBtn" title="Save this sign's look, or use a saved one">★ Favorites</button>
              <button class="btn btn-ghost btn-sm tool-btn" id="startOverBtn" title="Clear this sign and start a new one">New sign</button>
            </div>
          </div>
          <div class="card-body" id="editorFields"></div>
        </div>
        <div class="card preview-card">
          <div id="sizeChips"></div>
          <div class="preview-stage"><div class="sign-holder" id="signHolder"></div></div>
          <div class="preview-meta" id="previewMeta"></div>
          <div class="preview-actions">
            <div class="actions">
              <button class="btn btn-primary" id="addQueueBtn" title="Ctrl+Enter">＋ Add to Queue</button>
              <button class="btn btn-ghost" id="editorMoreBtn" title="Print or save just this sign">⋯</button>
            </div>
            <div class="msg" id="editorMsg"></div>
          </div>
        </div>
      </div>
    </div>`;
  if (carrySvg) {
    const h = $("#signHolder");
    carrySvg.style.pointerEvents = "none"; // its click handlers belong to the old sign
    h.appendChild(carrySvg);
    h._signKey = carryKey; // _markup stays unset, so the next render always swaps
  }
  // a new sign opens at its first field (a type switch mid-form keeps its place)
  if (!o.keepPlace) work.scrollTop = 0;
  buildSizeChips(t);
  buildEditorFields(t);
  // 5.2: a sign missing its essentials (price, Big Text words, Multi
  // products) is not added — the fields are marked and the reason shows
  // by the button. Anything softer (no name, no photo) is still added as
  // the preview shows it, with a heads-up.
  $("#addQueueBtn").onclick = () => {
    const note = markProblems(t);
    const block = essentialProblem(t, App.spec);
    if (block) {
      showMsg("editorMsg", "err", `Not added yet: ${block.replace(/\.$/, "")}. Fill in the field marked in red, then try again.`);
      return;
    }
    if (App.editingUid) {
      const uid = App.editingUid;
      // the updated row flashes once on the final redraw (after edit mode ends)
      _qFlash.add(uid);
      const updated = Queue.update(uid, t.id, App.sizeId, App.spec);
      App.editingUid = null;
      updateEditMode();
      _qFlash.clear();
      pulseDone($("#addQueueBtn"));
      if (updated) {
        showMsg("editorMsg", note ? "warn" : "ok", "Sign updated in the queue." + note);
        showToast("Sign updated.", { kind: "ok" });
      } else {
        // the row was deleted while editing — keep the work, add as new
        flyToQueue();
        Queue.add(t.id, App.sizeId, App.spec);
        showMsg("editorMsg", note ? "warn" : "ok", "That sign was no longer in the queue — added it as a new one." + note);
      }
      return;
    }
    flyToQueue(); // decoration only: the sign is queued right here, at once
    Queue.add(t.id, App.sizeId, App.spec);
    pulseDone($("#addQueueBtn"));
    burstSparks($("#addQueueBtn"));
    const n = Queue.totalSigns();
    showMsg("editorMsg", note ? "warn" : "ok", `Added to queue — ${n} sign${n === 1 ? "" : "s"} queued.` + note);
  };
  $("#cancelEditBtn").onclick = () => {
    App.editingUid = null;
    updateEditMode();
    showMsg("editorMsg", "ok", "Edit cancelled — the button adds a new sign again.");
  };
  // Printing lives in the queue — one pathway, one primary action per
  // panel. The single-sign shortcuts stay reachable behind ⋯ for the
  // "just this one, right now" case.
  // while a print or PDF is being built: a neutral busy line with a
  // spinner, and a progress cursor on ⋯ (it stays clickable)
  const busyMore = (on) => {
    const more = $("#editorMoreBtn");
    if (!more) return;
    if (on) more.setAttribute("aria-busy", "true");
    else more.removeAttribute("aria-busy");
  };
  // ⋯ Print / Save PDF of just this sign: unfinished → the same
  // Fix / Print anyway box as the queue
  const unfinishedGate = (go, label) => {
    if (!validateSpec(t, App.spec)) return go();
    promptUnfinished([{ typeId: t.id, spec: App.spec }], go, () => markProblems(t), label);
  };
  const printOne = async () => {
    markProblems(t);
    showMsg("editorMsg", "busy", "Preparing print…");
    busyMore(true);
    try {
      const doc = await signToPdf({ typeId: t.id, sizeId: App.sizeId, spec: currentRenderSpec() });
      printPdfDoc(doc);
      History.record("print", [editorHistoryItem(t)]);
      showMsg("editorMsg", "ok", "Sent to the print dialog.");
    } catch (e) { showMsg("editorMsg", "err", "Print failed: " + friendlyError(e) + "."); }
    finally { busyMore(false); }
  };
  const pdfOne = async () => {
    markProblems(t);
    showMsg("editorMsg", "busy", "Building PDF…");
    busyMore(true);
    try {
      const doc = await signToPdf({ typeId: t.id, sizeId: App.sizeId, spec: currentRenderSpec() });
      downloadPdfDoc(doc, sanitizeFilename(queueItemTitle({ typeId: t.id, spec: App.spec })) + ".pdf");
      History.record("pdf", [editorHistoryItem(t)]);
      showMsg("editorMsg", "ok", "PDF saved.");
    } catch (e) { showMsg("editorMsg", "err", "PDF failed: " + friendlyError(e) + "."); }
    finally { busyMore(false); }
  };
  $("#editorMoreBtn").onclick = (e) => {
    e.stopPropagation();
    const anchor = $("#editorMoreBtn");
    // a second click on ⋯ closes its menu instead of rebuilding it
    if (_pickMenuEl && _pickMenuEl.isConnected && _pickMenuEl._anchor === anchor) { closeBatchPickMenu(); return; }
    closeBatchPickMenu();
    const menu = el("div", "pick-menu");
    const entry = (label, fn) => {
      const b = el("button", "pick-item", label);
      b.onclick = (ev) => { ev.stopPropagation(); closeBatchPickMenu(); fn(); };
      menu.appendChild(b);
    };
    entry("🖨 Print just this sign", () => unfinishedGate(printOne, "Print anyway"));
    entry("Save this sign as a PDF", () => unfinishedGate(pdfOne, "Save PDF anyway"));
    document.body.appendChild(menu);
    _pickMenuEl = menu;
    markMenuAnchor(menu, anchor);
    const r = anchor.getBoundingClientRect();
    menu.style.top = Math.max(8, Math.min(window.innerHeight - menu.offsetHeight - 8, r.bottom + 4)) + "px";
    menu.style.left = Math.max(8, r.right - menu.offsetWidth) + "px";
    // opened from the keyboard: land on the first choice
    if (e.detail === 0) { const first = menu.querySelector(".pick-item"); if (first) first.focus(); }
    setTimeout(() => document.addEventListener("click", closeBatchPickMenu, { once: true }), 0);
  };
  $("#undoBtn").onclick = () => editorUndo(-1);
  $("#redoBtn").onclick = () => editorUndo(1);
  $("#startOverBtn").onclick = () => startOverSign(t);
  $("#favBtn").onclick = (e) => { e.stopPropagation(); showFavoritesMenu($("#favBtn")); };
  App._showErrors = false;
  updateEditMode();
  EditorHistory.reset();
  schedulePreview();
}

/* On Add/Print: mark every field that looks unfinished in red with its
   own note (the marks clear live as they're filled in). Never blocks —
   returns a short heads-up to append to the confirmation, or "". */
function markProblems(t) {
  const err = validateSpec(t, App.spec);
  App._showErrors = !!err;
  if (err && App._edTab === "look") setEditorTab("details"); // the marks are on the Details tab
  paintAllFieldMessages();
  if (!err) return "";
  // draw the eye to the first unfinished field (brought into view if it
  // is off-screen) with one short red pulse
  const firstBad = $("#editorFields .f-field.has-error");
  if (firstBad && previewMotionOK()) {
    firstBad.scrollIntoView({ block: "nearest", behavior: "smooth" });
    firstBad.classList.remove("just-flagged");
    void firstBad.offsetWidth;
    firstBad.classList.add("just-flagged");
    setTimeout(() => firstBad.classList.remove("just-flagged"), 340);
  }
  const n = $$("#editorFields .f-field.has-error").length;
  return n > 1
    ? ` Heads-up: ${n} fields look unfinished (marked in red) — it was added just as the preview shows.`
    : ` Heads-up: ${err.replace(/\.$/, "")} — it was added just as the preview shows.`;
}

function paintAllFieldMessages() {
  if (App.view !== "editor") return;
  const t = typeById(App.typeId);
  if (!t) return;
  const host = $("#editorFields");
  if (!host) return;
  if (t.id === "multi") {
    for (const card of $$("#multiProducts .mp-card")) {
      const p = App.spec.products && App.spec.products[+card.dataset.product];
      const st = p && typeById(p.typeId);
      if (st) paintFieldMessages(card, st, p.spec, App._showErrors);
      const sum = card.querySelector(".mp-summary");
      if (sum && p) sum.textContent = productSummary(p);
      // a product with a problem never hides it behind a fold
      if (p && card.querySelector(".f-field.has-error") && card.classList.contains("folded")) setCardFolded(card, p, false);
    }
  } else {
    paintFieldMessages(host, t, App.spec, App._showErrors);
  }
  if (App._showErrors && !validateSpec(t, App.spec)) {
    App._showErrors = false;
    const m = $("#editorMsg");
    if (m && m.classList.contains("warn")) m.className = "msg";
  }
}

/* Undo/redo: restore the snapshot, then rebuild the form around it,
   keeping the cursor in the field it was in. */
function editorUndo(delta) {
  const t = typeById(App.typeId);
  if (!t || App.view !== "editor") return;
  closeInlineEdit();
  const ae = document.activeElement;
  const focusKey = ae && ae.dataset ? ae.dataset.field : null;
  const prev = JSON.parse(JSON.stringify(App.spec));
  if (!EditorHistory.go(delta)) return;
  buildSizeChips(t);
  buildEditorFields(t);
  schedulePreview();
  if (focusKey) {
    const inp = $(`#editorFields [data-field="${focusKey}"]`);
    if (inp) inp.focus({ preventScroll: true });
  }
  flashUndone(prev);
}

/* After Undo/Redo: the fields that came back get a short neutral flash,
   so staff can see what changed. Things that aren't a text box flash
   their section instead. */
function flashUndone(prev) {
  const host = $("#editorFields");
  if (!host || !previewMotionOK() || App.typeId === "multi") return;
  const SECTION = { scale: "#secParts", hide: "#secParts", nudge: "#secParts", xf: "#secFree", arrange: "#secLayout", style: "#secLayout", extras: "#secExtras", barcode: "#secCodes", qr: "#secCodes", image: ".img-drop" };
  const hits = [];
  for (const k of new Set([...Object.keys(prev), ...Object.keys(App.spec)])) {
    if (k.startsWith("_") || JSON.stringify(prev[k]) === JSON.stringify(App.spec[k])) continue;
    const x = host.querySelector(SECTION[k] || `[data-field="${k}"]`);
    if (x && !hits.includes(x)) hits.push(x);
  }
  flashEls(hits.slice(0, 6), "neutral");
}

/* New sign: wipe the form (the sale dates stay, they're usually the same
   for the whole batch), with Undo in the toast. */
function startOverSign(t) {
  const before = JSON.parse(JSON.stringify(App.spec));
  App.spec = t.id === "multi" ? { products: [] } : { startDate: App.batchStart, endDate: App.batchEnd };
  App._showErrors = false;
  App._crossfadeNext = true; // the filled sign fades to the empty one
  buildEditorFields(t);
  schedulePreview();
  const f = $("#editorFields");
  if (f && previewMotionOK()) { f.classList.remove("form-in"); void f.offsetWidth; f.classList.add("form-in"); }
  const m = $("#editorMsg");
  if (m) m.className = "msg";
  const first = $("#editorFields input.f-input");
  if (first) first.focus();
  showToast("Started a new sign.", { undo: () => { App.spec = before; App._crossfadeNext = true; buildEditorFields(t); schedulePreview(); } });
}

/* A history row for a sign printed straight from the editor: the raw spec
   (hides intact) so a restore is fully editable. */
function editorHistoryItem(t) {
  return {
    uid: "hist-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
    typeId: t.id,
    sizeId: App.sizeId,
    spec: App.spec,
    copies: 1,
  };
}

/* Reflect edit mode in the editor chrome + queue highlight. */
function updateEditMode() {
  const banner = $("#editBanner");
  if (banner) banner.style.display = App.editingUid ? "flex" : "none";
  const btn = $("#addQueueBtn");
  if (btn) btn.textContent = App.editingUid ? "✓ Update Sign" : "＋ Add to Queue";
  // re-render the rail only when the highlighted row is out of sync
  const current = $(".q-item.editing .q-thumb");
  const inSync = App.editingUid ? (current && current.dataset.uid === App.editingUid) : !current;
  if (!inSync) renderQueue();
}

/* Open a queued sign back up in the editor. */
function startEditQueueItem(uid) {
  const item = Queue.items.find((q) => q.uid === uid);
  if (!item) return;
  App.editingUid = uid;
  App.sizeId = item.sizeId;
  App.spec = JSON.parse(JSON.stringify(item.spec));
  App._crossfadeNext = true; // a different product cross-fades instead of gliding
  showEditor(item.typeId);
}

/* 5.4: an empty sign shows faded sample words and a sample price, so the
   preview isn't a blank sheet — on screen only. Print, PDF and the queue
   always use the real spec (they never call this). */
const GHOST_KEYS = ["sku", "name", "price", "percent", "savings", "regPrice", "detail", "image"];
function previewGhostSpec(t, spec, hide) {
  const off = { spec, on: false };
  if (!t || t.id === "multi" || t.id.startsWith("stihl")) return off;
  if (GHOST_KEYS.some((k) => String(App.spec[k] == null ? "" : App.spec[k]).trim())) return off;
  // 6.0: a deal on several items or on a dollar amount has no single
  // product to stand in for; it draws exactly what has been filled in
  if (t.id === "promo" && App.spec.mode !== "item") return off;
  const has = (k) => t.fields.some((f) => f.key === k) && !(hide && hide[k]);
  const g = Object.assign({}, spec);
  if (has("name")) g.name = t.id === "big_text" ? "Your message here" : "Product name";
  const smp = t.sample || {};
  if (has("price")) g.price = t.family === "arrow" && smp.price ? smp.price : "19.99";
  for (const k of ["percent", "savings", "regPrice"]) if (has(k) && smp[k]) g[k] = smp[k];
  return { spec: g, on: true };
}

function currentRenderSpec() {
  const spec = Object.assign({}, App.spec);
  const hide = spec.hide;
  delete spec.hide;
  return applyHiddenFields(spec, hide);
}

function validateSpec(t, spec) {
  // required fields, in form order (see specProblems in editor-assist.js)
  const problems = specProblems(t, spec);
  if (problems.length) return problems[0].msg;
  if (t.id === "multi") {
    // every product is validated by its own type's rules, named by slot
    // so the message points at the card to fix
    const products = Array.isArray(spec.products) ? spec.products : [];
    if (products.length < MULTI_MIN_PRODUCTS) return `Add at least ${MULTI_MIN_PRODUCTS} products.`;
    if (products.length > MULTI_MAX_PRODUCTS) return `A Multi Product sign holds at most ${MULTI_MAX_PRODUCTS} products.`;
    for (let i = 0; i < products.length; i++) {
      const p = products[i] || {};
      const st = typeById(p.typeId);
      if (!st || st.id === "multi") return `Product ${i + 1}: pick a sign style.`;
      const err = validateSpec(st, p.spec || {});
      if (err) return `Product ${i + 1}: ${err}`;
    }
  }
  return null;
}

/* Size picker: a Landscape/Portrait toggle, a Cut lines toggle and one
   tile per physical size, each drawn to scale on a sheet of paper so the
   choice is visual. The toggles and tiles are just a friendlier way to
   pick one of SIZES — App.sizeId stays the single source of truth, and
   the picker redraws from it. */
