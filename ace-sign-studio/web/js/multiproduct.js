/* Multi Product editor: product cards, lookups, reordering.
   Split out of app.js in 5.5.0; shares its globals (classic script,
   loaded in order from index.html). */
"use strict";

function newMultiProduct(typeId) {
  return { typeId: typeId || "regular", spec: { startDate: App.batchStart || "", endDate: App.batchEnd || "" } };
}

function buildProductsEditor(t, host) {
  if (!Array.isArray(App.spec.products)) App.spec.products = [];
  const products = App.spec.products;
  while (products.length < MULTI_MIN_PRODUCTS) products.push(newMultiProduct("regular"));
  if (products.length > MULTI_MAX_PRODUCTS) products.length = MULTI_MAX_PRODUCTS;
  // Paste a list of SKUs to fill the sign in one go (empty slots first,
  // then new products up to the cap) — the multi answer to Bulk add.
  const paste = el("details", "mp-paste");
  paste.id = "mpPaste";
  paste.open = _mpPasteOpen;
  paste.addEventListener("toggle", () => { _mpPasteOpen = paste.open; });
  paste.appendChild(el("summary", null, "Paste SKUs to fill the sign"));
  const pb = el("div", "mp-paste-body");
  const ta = el("textarea", "f-textarea");
  ta.id = "mpPasteSkus";
  ta.rows = 4;
  ta.placeholder = `One SKU per line — up to ${MULTI_MAX_PRODUCTS}\n7135975\n2837301`;
  const pbtn = el("button", "btn btn-primary btn-sm", "Fill products from these SKUs");
  pbtn.id = "mpPasteBtn";
  const pstat = el("div", "lookup-status");
  pstat.id = "mpPasteStatus";
  pbtn.onclick = () => fillProductsFromSkus(t, ta.value, pstat, pbtn);
  pb.appendChild(ta);
  pb.appendChild(pbtn);
  pb.appendChild(pstat);
  paste.appendChild(pb);
  host.appendChild(paste);
  const wrap = el("div", "mp-list");
  wrap.id = "multiProducts";
  products.forEach((p, i) => wrap.appendChild(buildProductCard(t, p, i)));
  host.appendChild(wrap);
  if (products.length < MULTI_MAX_PRODUCTS) {
    const add = el("button", "btn btn-ghost mp-add", `＋ Add a product (${products.length} of ${MULTI_MAX_PRODUCTS})`);
    add.id = "mpAddBtn";
    add.onclick = () => {
      products.push(newMultiProduct("regular"));
      buildEditorFields(t);
      schedulePreview();
    };
    host.appendChild(add);
  }
  host.appendChild(el("div", "mp-help", "2 or 3 products stand side by side; 4 to 8 fill two rows under one Ace logo. Each product is its own sign — style, price, photo and all. Drag a product onto another in the preview to swap them, or use ▲▼."));
}

/* Fold state per product object (not saved with the sign): a filled-in
   product starts folded to one summary line so a 6-product sign stays
   scannable; an empty one starts open. Click the card's head to toggle. */
const _mpFold = new WeakMap();
function productFilled(p) {
  return !!String(p.spec.name || "").trim();
}
function productSummary(p) {
  const st = typeById(p.typeId);
  const bits = [st ? st.label : p.typeId];
  bits.push(String(p.spec.name || "").trim() || (p.spec.sku ? "SKU " + p.spec.sku : "Not filled in yet"));
  if (String(p.spec.price || "").trim()) bits.push(fmtMoney(p.spec.price));
  else if (String(p.spec.percent || "").trim()) bits.push(p.spec.percent + "% off");
  return bits.join(" · ");
}
function setCardFolded(card, p, folded) {
  _mpFold.set(p, folded);
  card.classList.toggle("folded", folded);
  const sum = card.querySelector(".mp-summary");
  if (sum) sum.textContent = productSummary(p);
  const tg = card.querySelector(".mp-fold");
  if (tg) { tg.textContent = folded ? "Edit ▾" : "Done ▴"; tg.title = folded ? "Show this product's fields" : "Fold this product to one line"; }
}

function buildProductCard(t, p, i) {
  const products = App.spec.products;
  if (!typeById(p.typeId) || p.typeId === "multi") p.typeId = "regular";
  if (!p.spec || typeof p.spec !== "object") p.spec = {};
  if (p.typeId === "stihl_product") Object.assign(p, stihlToMultiProduct(p.spec));
  const st = typeById(p.typeId);
  const card = el("div", "mp-card");
  card.dataset.product = String(i);
  const head = el("div", "mp-head");
  head.appendChild(el("span", "mp-title", `Product ${i + 1}`));
  const summary = el("div", "mp-summary", "");
  summary.onclick = () => setCardFolded(card, p, false);
  const sel = el("select", "f-select mp-type");
  sel.title = "Sign style for this product";
  const groups = {};
  for (const ct of multiChildTypes()) (groups[ct.group] = groups[ct.group] || []).push(ct);
  for (const g of Object.keys(groups)) {
    const og = el("optgroup");
    og.label = g;
    for (const ct of groups[g]) {
      const o = el("option", null, ct.label);
      o.value = ct.id;
      if (ct.id === p.typeId) o.selected = true;
      og.appendChild(o);
    }
    sel.appendChild(og);
  }
  sel.onchange = () => {
    p.typeId = sel.value;
    if (App._mpNote && App._mpNote.i === i) App._mpNote = null; // they picked a style themselves
    rebuildProductCard(t, p, i);
    schedulePreview();
  };
  head.appendChild(sel);
  const up = el("button", "q-btn mp-move mp-up", "▲");
  up.title = "Move this product earlier";
  up.disabled = i === 0;
  up.onclick = () => moveProduct(t, i, i - 1);
  const down = el("button", "q-btn mp-move mp-down", "▼");
  down.title = "Move this product later";
  down.disabled = i === products.length - 1;
  down.onclick = () => moveProduct(t, i, i + 1);
  head.appendChild(up);
  head.appendChild(down);
  if (products.length > MULTI_MIN_PRODUCTS) {
    const rm = el("button", "q-btn mp-remove", "✕");
    rm.title = "Remove this product";
    rm.onclick = () => { products.splice(i, 1); buildEditorFields(t); schedulePreview(); };
    head.appendChild(rm);
  }
  const fold = el("button", "btn btn-ghost btn-sm mp-fold", "");
  fold.onclick = () => { markUnfolding(card); setCardFolded(card, p, !card.classList.contains("folded")); };
  summary.onclick = () => { markUnfolding(card); setCardFolded(card, p, false); };
  head.appendChild(fold);
  card.appendChild(head);
  card.appendChild(summary);
  if (App._mpNote && App._mpNote.i === i) card.appendChild(el("div", "mp-note", App._mpNote.text));
  const body = el("div", "mp-body");
  // the single form's fine-tune extras (unit, barcode, QR) fold into a
  // small per-card disclosure so four cards stay scannable
  const extras = el("details", "mp-extras");
  extras.appendChild(el("summary", null, "Extras — unit, barcode, QR"));
  const extrasBody = el("div", "mp-extras-body");
  extras.appendChild(extrasBody);
  const FINE_KEYS = { unit: 1, barcode: 1, qr: 1 };
  for (const f of st.fields) {
    if (f.modes && !f.modes.includes(p.spec.mode)) continue;
    buildProductField(t, p, i, st, f, FINE_KEYS[f.key] ? extrasBody : body, card);
  }
  card.appendChild(body);
  if (extrasBody.childNodes.length) card.appendChild(extras);
  setCardFolded(card, p, _mpFold.has(p) ? _mpFold.get(p) : productFilled(p));
  return card;
}

/* Folding or unfolding a product card by a click eases its fields (or its
   one-line summary) in; a rebuild that arrives already open or already
   folded never animates, since it carries no .unfolding class. */
function markUnfolding(card) {
  if (!previewMotionOK()) return;
  card.classList.add("unfolding");
  setTimeout(() => card.classList.remove("unfolding"), 260);
}

/* ▲▼ and drag-to-swap: the cards glide to their new places instead of
   jumping, and the moved one gets a brief ring. Keyed on the product
   objects, which keep their identity through the reorder. */
function rebuildProductsFlip(t, mutate, focusSel) {
  const products = App.spec.products;
  const old = new Map();
  if (previewMotionOK()) {
    for (const c of $$("#multiProducts .mp-card")) {
      const p = products[+c.dataset.product];
      if (p) old.set(p, c.getBoundingClientRect().top);
    }
  }
  mutate();
  buildEditorFields(t);
  for (const c of $$("#multiProducts .mp-card")) {
    const top0 = old.get(products[+c.dataset.product]);
    if (top0 == null) continue;
    const dy = top0 - c.getBoundingClientRect().top;
    if (Math.abs(dy) < 1) continue;
    c.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 220, easing: "cubic-bezier(.22,.8,.24,1)" });
    c.classList.add("just-moved");
    c.addEventListener("animationend", (e) => { if (e.target === c) c.classList.remove("just-moved"); });
  }
  // keyboard users can press the same arrow again
  if (focusSel) { const f = $(focusSel); if (f && !f.disabled) f.focus({ preventScroll: true }); }
}

function rebuildProductCard(t, p, i) {
  const old = $(`#multiProducts .mp-card[data-product="${i}"]`);
  const fresh = buildProductCard(t, p, i);
  if (old) old.replaceWith(fresh);
  return fresh;
}

/* Apply a lookup result to a product — the one set of rules behind a
   card's SKU field and the paste-to-fill box. Returns whether the product
   switched Regular → Sale (an on-sale item gets the markdown shown, the
   same courtesy a single sign gets). */
function applyLookupToProduct(p, res, si) {
  const spec = p.spec;
  const st = typeById(p.typeId);
  if (res.sku) spec.sku = res.sku;
  if (res.productUrl) spec.productUrl = res.productUrl; // QR target
  spec.lookedUpAt = res.fetchedAt || new Date().toISOString();
  if (res.name) spec.name = res.name;
  let switched = false;
  if (si.onSale) {
    spec.price = si.sale;
    spec.regPrice = si.reg;
    if (p.typeId === "regular") { p.typeId = "sale"; switched = true; }
  } else {
    if (res.price) spec.price = res.price;
    else if (res.listPrice) spec.price = res.listPrice;
    // a fresh non-sale lookup means any earlier reg price is stale
    if (st && st.fields.some((x) => x.key === "regPrice") && p.typeId !== "was_now") spec.regPrice = "";
  }
  if (res.imageUrl) spec.image = res.imageUrl;
  return switched;
}

function moveProduct(t, from, to) {
  const products = App.spec.products;
  if (to < 0 || to >= products.length || from === to) return;
  const ae = document.activeElement;
  const wasFocused = ae && ae.classList && ae.classList.contains("mp-move");
  const dir = to < from ? ".mp-up" : ".mp-down";
  rebuildProductsFlip(t, () => {
    const [p] = products.splice(from, 1);
    products.splice(to, 0, p);
  }, wasFocused ? `#multiProducts .mp-card[data-product="${to}"] ${dir}` : null);
  schedulePreview();
}

function swapProducts(t, i, j) {
  const products = App.spec.products;
  if (i === j || !products[i] || !products[j]) return;
  rebuildProductsFlip(t, () => { [products[i], products[j]] = [products[j], products[i]]; });
  schedulePreview();
  showToast(`Swapped products ${i + 1} and ${j + 1}.`, { kind: "ok" });
}

/* Paste-to-fill: SKUs from the box (one per line; the same detection as
   Bulk add) go into empty slots first, then new products up to the cap.
   Each is looked up with the card rules; misses stay in the box to fix by
   hand, and anything past the cap is reported rather than dropped
   silently. */
let _mpPasteOpen = false;
async function fillProductsFromSkus(t, text, status, btn) {
  const skus = [...new Set(parseBulkSkus(text))];
  if (!skus.length) {
    status.className = "lookup-status err";
    status.textContent = "✗ No SKUs found — paste one per line.";
    return;
  }
  const products = App.spec.products;
  const isEmpty = (p) => !String(p.spec.sku || "").trim() && !String(p.spec.name || "").trim();
  const slots = [];
  for (let i = 0; i < products.length && slots.length < skus.length; i++) if (isEmpty(products[i])) slots.push(i);
  while (slots.length < skus.length && products.length < MULTI_MAX_PRODUCTS) {
    products.push(newMultiProduct("regular"));
    slots.push(products.length - 1);
  }
  const extra = skus.length - slots.length;
  const work = skus.slice(0, slots.length).map((sku, k) => ({ sku, p: products[slots[k]] }));
  btn.disabled = true;
  status.className = "lookup-status busy";
  status.innerHTML = `<span class="spin"></span> Looking up ${work.length} SKU${work.length === 1 ? "" : "s"}…`;
  lookupBusy(1);
  const failed = [];
  let done = 0;
  const runOne = async (w) => {
    w.p.spec.sku = w.sku;
    try {
      const res = await fetch(`/api/lookup?q=${encodeURIComponent(w.sku)}&store=${encodeURIComponent(Settings.get().storeCode || "12180")}`).then((r) => r.json());
      if (res.ok) applyLookupToProduct(w.p, res, saleInfo(res));
      else failed.push(w.sku);
    } catch (e) { failed.push(w.sku); }
    status.innerHTML = `<span class="spin"></span> Looking up ${++done}/${work.length}…`;
  };
  try { await runLimited(work, 3, runOne); }
  finally { lookupBusy(-1); }
  _mpPasteOpen = failed.length > 0 || extra > 0; // keep the box open when there's something to read
  buildEditorFields(t);
  App._lookupGlide = performance.now();
  schedulePreview();
  // each filled card glows green, one after another
  if (previewMotionOK()) {
    work.forEach((w, k) => {
      if (failed.includes(w.sku)) return;
      const c = $(`#multiProducts .mp-card[data-product="${slots[k]}"]`);
      if (c) setTimeout(() => flashCard(c), Math.min(k, 7) * 60);
    });
  }
  const st = $("#mpPasteStatus");
  const filled = work.length - failed.length;
  if (st) {
    const bits = [`✓ Filled ${filled} product${filled === 1 ? "" : "s"}`];
    if (failed.length) bits.push(`${failed.length} not found: ${failed.join(", ")} — fill by hand`);
    if (extra > 0) bits.push(`${extra} left off — the sign holds ${MULTI_MAX_PRODUCTS}`);
    st.className = "lookup-status " + (failed.length ? "err" : "ok");
    st.textContent = bits.join(" · ");
    const ta = $("#mpPasteSkus");
    if (ta) ta.value = failed.join("\n");
  }
  showToast(`Filled ${filled} product${filled === 1 ? "" : "s"} from SKUs${failed.length ? ` — ${failed.length} not found` : ""}.`, { kind: failed.length ? "warn" : "ok" });
}

/* A product card that a lookup just filled glows green for a moment. */
function flashCard(c) {
  if (!c || !c.isConnected || !previewMotionOK()) return;
  c.classList.remove("mp-filled");
  void c.offsetWidth;
  c.classList.add("mp-filled");
  setTimeout(() => c.classList.remove("mp-filled"), 420);
}

function refreshProductImage(host, spec) {
  const drop = host.classList && host.classList.contains("img-drop") ? host : host.querySelector(".img-drop");
  if (!drop) return;
  const prev = drop.querySelector("img"), note = drop.querySelector(".img-note"), clear = drop.querySelector(".img-clear");
  if (spec.image) {
    showThumb(prev, /^https?:\/\//.test(spec.image) ? `/api/img?u=${encodeURIComponent(spec.image)}` : spec.image);
    prev.style.display = "";
    clear.style.display = "";
    note.innerHTML = spec._customImage ? "Using your custom photo." : `Photo from ${/stihlusa\.com/.test(String(spec.image || "")) ? "stihlusa.com" : "acehardware.com"}.<br>Click to replace, or drag a new one here.`;
  } else {
    prev.style.display = "none";
    clear.style.display = "none";
    note.innerHTML = "Auto-fetched on SKU lookup.<br>Click to use your own photo, or drag one here.";
  }
}

function buildProductField(t, p, i, st, f, destOuter, card) {
  const spec = p.spec;
  // same per-field wrapper as the single form, so messages paint per card
  const dest = el("div", "f-field");
  dest.dataset.key = f.key;
  destOuter.appendChild(dest);
  const help = () => { if (f.help) dest.appendChild(el("div", "f-help", f.help)); };
  if (f.kind === "seg") {
    if (spec[f.key] == null) spec[f.key] = f.def;
    dest.appendChild(labelEl(f.label));
    const row = el("div", "seg");
    for (const opt of f.options) {
      const b = el("button", "seg-btn" + (spec[f.key] === opt.value ? " active" : ""), opt.label);
      b.onclick = () => {
        if (spec[f.key] === opt.value) return;
        spec[f.key] = opt.value;
        rebuildProductCard(t, p, i);
        schedulePreview();
      };
      row.appendChild(b);
    }
    dest.appendChild(row);
    return;
  }
  if (f.kind === "sku") {
    dest.appendChild(labelEl(f.label));
    const inp = inputEl("text", spec.sku || "", "e.g. 7135975 — or paste a product URL");
    inp.dataset.field = "sku";
    const status = el("div", "lookup-status");
    inp.addEventListener("input", () => { spec.sku = inp.value.trim(); });
    attachAutoLookup(inp, status, (res, si) => {
      const before = snapFields(card);
      const switched = applyLookupToProduct(p, res, si);
      // reflect what the lookup filled in without rebuilding the card
      for (const k of ["name", "price", "regPrice"]) {
        const x = card.querySelector(`[data-field="${k}"]`);
        if (x) x.value = spec[k] != null ? spec[k] : "";
      }
      refreshProductImage(card, spec);
      for (const k of applyDerived(typeById(p.typeId) || st, spec, "*")) {
        const x = card.querySelector(`[data-field="${k}"]`);
        if (x) x.value = spec[k];
      }
      let fresh = null;
      if (switched) {
        fresh = rebuildProductCard(t, p, i);
        const s2 = fresh.querySelector(".lookup-status");
        if (s2) {
          s2.className = "lookup-status ok";
          s2.innerHTML = `<span class="lk-ico">✓</span> ${esc(res.name || res.sku)} <span class="sale-flag">On Sale</span> — switched to a Sale style <button type="button" class="diag-link" onclick="showDiagnostics()">details</button>`;
        }
        const s3 = fresh.querySelector('[data-field="sku"]');
        if (s3) s3.dataset.lookup = "ok";
      }
      App._lookupGlide = performance.now();
      schedulePreview();
      const c = fresh || card;
      flashFilled(c, before);
      flashCard(c);
    });
    dest.appendChild(skuWrap(inp));
    dest.appendChild(status);
    return;
  }
  if (f.kind === "image") {
    dest.appendChild(labelEl(f.label));
    const drop = el("div", "img-drop mp-img");
    drop.innerHTML = `<img style="display:none"><div class="img-note"></div><button class="img-clear" title="Remove photo" style="display:none">✕</button>`;
    const file = el("input");
    file.type = "file";
    file.accept = "image/*";
    file.style.display = "none";
    drop.appendChild(file);
    drop.onclick = (e) => { if (!e.target.classList.contains("img-clear")) file.click(); };
    const accept = (fl) => {
      const r = new FileReader();
      r.onload = async () => {
        spec.image = await downscaleDataURL(r.result, CUSTOM_PHOTO_MAX_EDGE, 0.85);
        spec._customImage = true;
        refreshProductImage(drop, spec);
        schedulePreview();
      };
      r.readAsDataURL(fl);
    };
    file.onchange = () => {
      const fl = file.files && file.files[0];
      if (fl) accept(fl);
      file.value = "";
    };
    drop.addEventListener("dragover", (e) => { e.preventDefault(); });
    drop.addEventListener("drop", (e) => {
      e.preventDefault();
      const fl = e.dataTransfer.files && e.dataTransfer.files[0];
      if (fl && /^image\//.test(fl.type)) accept(fl);
    });
    wireDropZone(drop, file);
    drop.querySelector(".img-clear").onclick = () => { spec.image = null; spec._customImage = false; refreshProductImage(drop, spec); schedulePreview(); };
    dest.appendChild(drop);
    refreshProductImage(drop, spec);
    return;
  }
  if (f.kind === "dates") {
    dest.appendChild(labelEl(f.label));
    const row = el("div", "f-row");
    const s = inputEl("date", spec.startDate || "");
    const e2 = inputEl("date", spec.endDate || "");
    const clr = el("button", "btn btn-ghost btn-sm", "Clear");
    s.onchange = () => {
      spec.startDate = s.value;
      if (s.value && (!e2.value || e2.value < s.value)) { e2.value = plusDaysISO(s.value, 7); spec.endDate = e2.value; }
      schedulePreview();
    };
    e2.onchange = () => { spec.endDate = e2.value; schedulePreview(); };
    clr.onclick = () => { s.value = ""; e2.value = ""; spec.startDate = ""; spec.endDate = ""; schedulePreview(); };
    row.appendChild(s); row.appendChild(e2); row.appendChild(clr);
    dest.appendChild(row);
    addDatePicks(dest, s, e2);
    help();
    return;
  }
  if (f.kind === "check") {
    const lab = el("label", "f-check");
    const cb = el("input");
    cb.type = "checkbox";
    if (spec[f.key] == null && f.def != null) spec[f.key] = f.def;
    cb.checked = !!spec[f.key];
    cb.onchange = () => { spec[f.key] = cb.checked; schedulePreview(); };
    lab.appendChild(cb);
    lab.appendChild(document.createTextNode(f.label));
    dest.appendChild(lab);
    return;
  }
  dest.appendChild(labelEl(f.label));
  let wrap = null, inp;
  if (f.kind === "money") {
    wrap = el("div", "prefix-wrap");
    wrap.dataset.prefix = "$";
    inp = inputEl("text", spec[f.key] != null ? spec[f.key] : (f.def != null ? f.def : ""));
  } else if (f.kind === "percent") {
    wrap = el("div", "suffix-wrap");
    wrap.dataset.suffix = "%";
    inp = inputEl("text", spec[f.key] || "");
  } else if (f.kind === "int") {
    inp = inputEl("number", spec[f.key] != null ? spec[f.key] : f.def || 2);
    inp.min = "2"; inp.max = "9";
  } else if (f.kind === "textarea") {
    inp = el("textarea", "f-textarea");
    inp.value = spec[f.key] || "";
  } else if (f.multiline) {
    inp = multilineInput(spec[f.key] || "");
  } else {
    if (spec[f.key] == null && f.def != null) spec[f.key] = f.def;
    inp = inputEl("text", spec[f.key] || "");
  }
  inp.dataset.field = f.key;
  inp.addEventListener("input", () => {
    spec[f.key] = inp.value;
    for (const k of applyDerived(st, spec, f.key)) {
      const x = card.querySelector(`[data-field="${k}"]`);
      if (x && x !== document.activeElement) x.value = spec[k];
    }
    schedulePreview();
  });
  if (wrap) { wrap.appendChild(inp); dest.appendChild(wrap); }
  else dest.appendChild(inp);
  if (f.kind === "percent") addQuickChips(dest, inp, [10, 15, 20, 25, 30, 40, 50], "%");
  help();
}
