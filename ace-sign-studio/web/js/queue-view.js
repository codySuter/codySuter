/* Print queue list, toasts, price refresh, queue menus.
   Split out of app.js in 5.5.0; shares its globals (classic script,
   loaded in order from index.html). */
"use strict";

/* Push spec.scale back into the Parts list (after a drag on the preview). */
function syncScaleSliders() {
  paintPartSizes();
  updateLookDot();
}

/* ---------------- queue rail ---------------- */
/* Days since a spec's price was looked up, or null when unknown. */
function priceAgeDays(spec) {
  if (!spec || !spec.lookedUpAt || !String(spec.sku || "").trim()) return null;
  const t = Date.parse(spec.lookedUpAt);
  if (isNaN(t)) return null;
  return Math.floor((Date.now() - t) / 86400000);
}

/* The sign "units" a lookup can re-price inside a queue/batch item: the
   item itself for a single sign, each product of a Multi Product sign.
   Units are live {typeId, spec} references — applyPriceResult rewrites
   them in place, and a product's typeId/spec are its own. */
function priceUnits(q) {
  if (!q || !q.spec) return [];
  const refreshable = (u) => u && u.spec && String(u.spec.sku || "").trim() && PRICE_REFRESH_TYPES[u.typeId];
  if (q.typeId === "multi") {
    return (Array.isArray(q.spec.products) ? q.spec.products : []).filter((p) => p && typeById(p.typeId) && refreshable(p));
  }
  return refreshable(q) ? [q] : [];
}

/* Every SKU an item carries — a multi sign has one per product. */
function itemSkus(q) {
  if (q.typeId === "multi") {
    return (Array.isArray(q.spec.products) ? q.spec.products : [])
      .map((p) => String((p && p.spec && p.spec.sku) || "").trim())
      .filter(Boolean);
  }
  const s = String(q.spec.sku || "").trim();
  return s ? [s] : [];
}

/* Identity of a sign for "queue it once" dedupe across batches. */
function itemSignKey(u) {
  return `${u.typeId}|${u.sizeId}|${itemSkus(u).join(",")}`;
}

/* Price-check state of an item: null when nothing on it is refreshable,
   else {age} — the oldest lookup in days, or null when any unit was never
   checked. A multi sign is only as fresh as its stalest product. */
function itemPriceAge(q) {
  const units = priceUnits(q);
  if (!units.length) return null;
  let worst = 0;
  for (const u of units) {
    const a = priceAgeDays(u.spec);
    if (a == null) return { age: null };
    if (a > worst) worst = a;
  }
  return { age: worst };
}

/* Coalesce the *expensive* half of a queue render. The rows themselves are
   cheap text/button DOM and stay synchronous, so the count badge and row
   order are correct the instant a mutation happens. Thumbnails and sheet
   previews are full sign renders plus a re-pack — during a 100-SKU bulk add
   that was thousands of redundant renders, since every add re-rendered
   everything already in the rail. Batching them to one pass per frame
   collapses a burst into a single pass. */
let _visualsPending = false;
function scheduleQueueVisuals() {
  if (_visualsPending) return;
  _visualsPending = true;
  requestAnimationFrame(() => {
    _visualsPending = false;
    renderQueueVisuals();
  });
}

let _queueSeq = 0;
function renderQueueVisuals() {
  const seq = ++_queueSeq;
  if (!Queue.items.length) { // emptied before this pass ran — nothing to draw
    $("#sheetPreviews").innerHTML = "";
    $("#queueStats").textContent = "";
    return;
  }
  renderSheetPreviews();
  ensureFontsLoaded().then(async () => {
    for (const q of Queue.items) {
      if (seq !== _queueSeq) return; // a newer render owns the rail now
      const holder = $(`.q-thumb[data-uid="${q.uid}"]`);
      if (!holder || holder.firstChild) continue;
      try {
        const size = sizeById(q.sizeId);
        const svg = await renderQueueItemSVG(q);
        if (seq !== _queueSeq) return;
        const scale = Math.min(62 / (size.w * PPI), 42 / (size.h * PPI));
        holder.innerHTML = svg.replace(/^<svg /, `<svg style="width:${size.w * PPI * scale}px;height:${size.h * PPI * scale}px" `);
      } catch (e) {}
    }
  });
}

/* Multi-select: tick signs in the queue to print/save just those. Lives
   only in memory — a reload or batch load starts unselected. */
const _qSel = new Set();
function selectedQueueItems() {
  return Queue.items.filter((q) => _qSel.has(q.uid));
}

/* Queue rows are rebuilt on every change, so motion is added back the
   same FLIP way as the preview: remember where each row (by its uid) sat,
   rebuild, then let each kept row glide from its old spot. Rows that
   weren't there before slide in. */
let _queueKnown = null; // uids drawn last time (null = first draw: no slide-ins)
const _qFlash = new Set(); // uids to flash green once on the next rail draw ("it worked")
let _qPrev = new Map();    // uid -> {copies, badge} as last drawn (pops only what changed)
let _lastEditUid = null;   // the ring tightens onto a row only when editing starts
let _dragFrom = -1;        // row index being dragged, for the drop line's side
function queueRowRects(host) {
  const m = new Map();
  for (const r of host.querySelectorAll(".q-item[data-uid]")) m.set(r.dataset.uid, r.getBoundingClientRect().top);
  return m;
}
function animateQueueRows(host, before) {
  const known = _queueKnown;
  _queueKnown = new Set(Queue.items.map((q) => q.uid));
  const motion = previewMotionOK();
  // a sign added below the fold of the rail scrolls into view, so staff
  // see it arrive (smoothly; instantly with motion off)
  if (known) {
    const firstNew = [...host.querySelectorAll(".q-item[data-uid]")].find((r) => !known.has(r.dataset.uid));
    if (firstNew) firstNew.scrollIntoView({ block: "nearest", behavior: motion ? "smooth" : "auto" });
    // 5.2: a just-added row is tinted for a moment so staff see where it
    // landed (a fade with motion on, a plain outline with it off)
    for (const r of host.querySelectorAll(".q-item[data-uid]")) {
      if (known.has(r.dataset.uid)) continue;
      r.classList.add("q-added");
      setTimeout(() => r.classList.remove("q-added"), 1800);
    }
  }
  if (!motion) return;
  for (const r of host.querySelectorAll(".q-item[data-uid]")) {
    const uid = r.dataset.uid;
    if (known && !known.has(uid)) { r.classList.add("q-new"); continue; }
    const was = before.get(uid);
    if (was == null) continue;
    const dy = was - r.getBoundingClientRect().top;
    if (Math.abs(dy) < 1) continue;
    r.style.transition = "none";
    r.style.transform = `translateY(${dy}px)`;
    requestAnimationFrame(() => {
      r.style.transition = "transform 200ms cubic-bezier(.22,.8,.24,1)";
      r.style.transform = "";
      setTimeout(() => { r.style.transition = ""; }, 220);
    });
  }
}

function renderQueue() {
  const host = $("#queueItems");
  const count = $("#queueCount");
  const before = queueRowRects(host);
  const total = String(Queue.totalSigns());
  // (a sign flying in from Add to Queue bumps the badge when it lands)
  if (count.textContent !== total && _queueKnown && previewMotionOK() && performance.now() > _bumpAt) {
    count.classList.remove("bump");
    void count.offsetWidth;
    count.classList.add("bump");
  }
  count.textContent = total;
  const qtn = $("#queueToggleBtn .qt-n");
  if (qtn) qtn.textContent = total;
  // selection can only reference rows that still exist
  for (const uid of [..._qSel]) if (!Queue.items.some((q) => q.uid === uid)) _qSel.delete(uid);
  if (!Queue.items.length) {
    _queueSeq++; // cancel any in-flight thumbnail pass for the old contents
    _queueKnown = new Set();
    _qFlash.clear();
    _qPrev = new Map();
    _lastEditUid = null;
    host.innerHTML = `<div class="queue-empty">Queue is empty.<br>Build a sign and hit <b>＋ Add to Queue</b> — mix any types and sizes, then print them all at once.</div>`;
    $("#sheetPreviews").innerHTML = "";
    $("#queueStats").textContent = "";
    $("#sheetBox").style.display = "none";
    updateQueueButtons();
    return;
  }
  $("#sheetBox").style.display = "";
  host.innerHTML = "";
  // bulk add and batch loads make silent doubles easy — badge any SKU
  // that appears more than once at the same size
  const dupCounts = {};
  for (const q of Queue.items) {
    for (const sku of itemSkus(q)) dupCounts[`${sku}|${q.sizeId}`] = (dupCounts[`${sku}|${q.sizeId}`] || 0) + 1;
  }
  const motion = previewMotionOK();
  const next = new Map();
  const editStart = !!App.editingUid && App.editingUid !== _lastEditUid && motion;
  _lastEditUid = App.editingUid;
  Queue.items.forEach((q, idx) => {
    const item = el("div", "q-item" + (q.uid === App.editingUid ? " editing" : ""));
    item.dataset.uid = q.uid;
    if (_qFlash.has(q.uid) && _queueKnown && motion) item.classList.add("q-flash");
    if (editStart && q.uid === App.editingUid) item.classList.add("q-edit-in");
    const prev = _qPrev.get(q.uid);
    item.title = "Click to edit this sign";
    const main = el("div", "q-main");
    const thumb = el("div", "q-thumb");
    thumb.dataset.uid = q.uid;
    const info = el("div", "q-info");
    const size = sizeById(q.sizeId);
    info.appendChild(el("div", "q-title", queueItemTitle(q)));
    const sub = el("div", "q-sub");
    sub.appendChild(document.createTextNode(`${typeById(q.typeId) ? typeById(q.typeId).label : q.typeId} · ${size.w}×${size.h}″`));
    // One badge slot per row, highest-priority wins — three stacked pills
    // on a 300px row read as noise, and "needs Now price" (can't print
    // right) always outranks "duplicate" (prints twice) outranks "stale
    // price" (worth re-checking).
    const pa = itemPriceAge(q);
    let badge = null;
    if (q.typeId === "was_now" && !String(q.spec.price || "").trim()) badge = ["q-warn", "needs Now price"];
    else if (itemSkus(q).some((sku) => dupCounts[`${sku}|${q.sizeId}`] > 1)) {
      // a calm grey note, not an alarm: doubles are often on purpose
      const same = Math.max(...itemSkus(q).map((sku) => dupCounts[`${sku}|${q.sizeId}`] || 0));
      badge = ["q-dup", `${same} the same`];
    }
    else if (pa && pa.age != null && pa.age > 3) badge = ["q-stale", `price ${pa.age}d old`];
    else if (pa && pa.age == null) {
      // pre-2.1 items carry no lookup timestamp — call that out rather
      // than silently skipping the badge on the stalest signs of all
      badge = ["q-stale", "price unchecked"];
    }
    if (badge) {
      const bEl = el("span", badge[0], badge[1]);
      if (motion && prev && prev.badge !== badge[1]) bEl.classList.add("badge-in"); // a new warning pops in once
      sub.appendChild(bEl);
    }
    next.set(q.uid, { copies: q.copies || 1, badge: badge ? badge[1] : "" });
    info.appendChild(sub);
    main.onclick = () => startEditQueueItem(q.uid);
    // keyboard: Tab reaches each row's edit area, Enter/Space opens it
    main.tabIndex = 0;
    main.setAttribute("aria-label", "Edit " + queueItemTitle(q));
    main.onkeydown = (e) => {
      if (e.target !== main || (e.key !== "Enter" && e.key !== " ")) return;
      e.preventDefault();
      startEditQueueItem(q.uid);
    };

    // One ⋯ menu instead of five icon buttons per row — eight interactive
    // targets per sign read as noise and the glyphs needed tooltips to
    // decode. Reordering is drag-and-drop (with menu entries as fallback).
    const actions = el("div", "q-actions");
    const more = el("button", "q-btn q-more", "⋯");
    more.title = "More actions";
    more.onclick = (e) => { e.stopPropagation(); showQueueItemMenu(more, q, idx); };
    actions.appendChild(more);
    const sel = el("input", "q-sel");
    sel.type = "checkbox";
    sel.checked = _qSel.has(q.uid);
    sel.title = "Select — print or save just the ticked signs";
    sel.onclick = (e) => {
      e.stopPropagation();
      if (sel.checked) _qSel.add(q.uid); else _qSel.delete(q.uid);
      updateQueueButtons();
    };
    main.appendChild(sel);
    main.appendChild(thumb);
    main.appendChild(info);
    main.appendChild(actions);
    item.appendChild(main);

    item.draggable = true;
    item.addEventListener("dragstart", (e) => {
      e.dataTransfer.setData("text/x-queue-uid", q.uid);
      e.dataTransfer.effectAllowed = "move";
      _dragFrom = idx;
      // after the browser takes its drag picture, so the picture stays solid
      requestAnimationFrame(() => item.classList.add("dragging"));
    });
    item.addEventListener("dragend", () => {
      _dragFrom = -1;
      item.classList.remove("dragging");
      host.querySelectorAll(".drag-over").forEach((r) => r.classList.remove("drag-over", "drag-below"));
    });
    item.addEventListener("dragover", (e) => {
      if (![...e.dataTransfer.types].includes("text/x-queue-uid")) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      if (_dragFrom === idx) return; // over itself: no line
      item.classList.add("drag-over");
      // a downward drag lands AFTER the target row, an upward one BEFORE it
      item.classList.toggle("drag-below", _dragFrom > -1 && _dragFrom < idx);
    });
    item.addEventListener("dragleave", (e) => {
      if (item.contains(e.relatedTarget)) return; // onto a child, not leaving
      item.classList.remove("drag-over", "drag-below");
    });
    item.addEventListener("drop", (e) => {
      const uid = e.dataTransfer.getData("text/x-queue-uid");
      item.classList.remove("drag-over", "drag-below");
      if (!uid || uid === q.uid) return;
      e.preventDefault();
      _qFlash.add(uid);
      Queue.moveTo(uid, idx);
      _qFlash.clear();
    });

    const copies = el("div", "q-copy-row");
    copies.onclick = (e) => e.stopPropagation();
    copies.appendChild(el("span", null, "Copies"));
    const minus = el("button", "q-step", "−");
    minus.title = "One less copy";
    minus.disabled = (q.copies || 1) <= 1;
    minus.onclick = () => Queue.setCopies(q.uid, (q.copies || 1) - 1);
    const n = el("b", "q-copies", `×${q.copies || 1}`);
    if (motion && prev && prev.copies !== (q.copies || 1)) n.classList.add("bump"); // the click visibly took
    const plus = el("button", "q-step", "＋");
    plus.title = "One more copy";
    plus.onclick = () => Queue.setCopies(q.uid, (q.copies || 1) + 1);
    copies.appendChild(minus);
    copies.appendChild(n);
    copies.appendChild(plus);
    item.appendChild(copies);
    host.appendChild(item);
  });
  _qPrev = next;
  animateQueueRows(host, before);
  updateQueueButtons();
  scheduleQueueVisuals(); // thumbnails + sheet previews, batched to one pass
}

function updateQueueButtons() {
  const has = Queue.items.length > 0;
  $("#printAllBtn").disabled = !has;
  $("#exportAllBtn").disabled = !has;
  $("#clearQueueBtn").disabled = !has;
  $("#refreshPricesBtn").disabled = !has || _refreshingPrices;
  // With a selection, the print buttons act on just the ticked signs.
  const selItems = selectedQueueItems();
  const nSel = selItems.reduce((a, q) => a + (q.copies || 1), 0);
  $("#printAllBtn").textContent = nSel ? `🖨 Print Selected (${nSel})` : "🖨 Print All";
  $("#exportAllBtn").textContent = nSel ? `Save PDF (${nSel})` : "Save PDF";
  const bar = $("#selBar");
  if (bar) {
    bar.style.display = nSel ? "" : "none";
    if (nSel) $("#selBarText").textContent = `${nSel} sign${nSel === 1 ? "" : "s"} selected —`;
  }
  const hint = $("#queueTickHint");
  if (hint) hint.hidden = !(Queue.items.length >= 2 && !nSel);
}

function clearQueueSelection() {
  _qSel.clear();
  renderQueue();
}

function clearQueueWithUndo() {
  if (!Queue.items.length) return;
  const snap = Queue.clear();
  const n = snap.reduce((a, q) => a + (q.copies || 1), 0);
  // prepend on undo: signs added during the toast window survive
  showToast(`Queue cleared — ${n} sign${n === 1 ? "" : "s"}.`, { undo: () => Queue.replaceAll(snap.concat(Queue.items)) });
}

/* ---------------- toasts ----------------
   opts: undo (adds an Undo button), ms (how long it stays), kind ("ok"
   or "warn": a small green ✓ / amber ! badge). A pointer resting on a
   toast keeps it up; Undo confirms with "↶ Undone". */
let _toastTimer = null;
function showToast(text, opts) {
  const o = opts || {};
  const host = $("#toastHost");
  if (!host) return;
  clearTimeout(_toastTimer);
  host.innerHTML = "";
  const t = el("div", "toast" + (o.kind && !o.undo ? " " + o.kind : ""));
  t.appendChild(el("span", "toast-text", text));
  // slide away, then remove (instantly when motion is turned off)
  const dismiss = () => {
    clearTimeout(_toastTimer);
    if (!t.isConnected || t.classList.contains("leaving")) return;
    t.classList.add("leaving");
    setTimeout(() => t.remove(), previewMotionOK() ? 170 : 0);
  };
  const arm = (ms) => { clearTimeout(_toastTimer); _toastTimer = setTimeout(dismiss, ms); };
  if (o.undo) {
    const u = el("button", "toast-undo", "Undo");
    u.onclick = () => {
      u.remove(); // one undo per toast, even if undo() throws
      arm(1500);
      o.undo();
      if (!t.isConnected) return; // undo() put up its own message
      t.querySelector(".toast-text").textContent = "↶ Undone";
      t.classList.add("undone");
    };
    t.appendChild(u);
  }
  const x = el("button", "toast-close", "✕");
  x.title = "Dismiss";
  x.onclick = dismiss;
  t.appendChild(x);
  // a pointer resting on the toast keeps it up; moving off gives a short grace period
  const held = () => t.isConnected && !t.classList.contains("leaving") && !t.classList.contains("undone");
  t.addEventListener("mouseenter", () => { if (held()) clearTimeout(_toastTimer); });
  t.addEventListener("mouseleave", () => { if (held()) arm(2500); });
  host.appendChild(t);
  arm(o.ms || (o.undo ? 10000 : 5000));
}

/* ---------------- price refresh ---------------- */
/* Types whose price fields map 1:1 onto lookup results. Everything else
   (percent/BOGO/savings…) is hand-entered and left alone. */
const PRICE_REFRESH_TYPES = {
  regular: true, sale: true, big_text: true, stihl_clearance: true, stihl_product: true,
  arrow_up: true, arrow_down: true, arrow_left: true, arrow_right: true,
};
let _refreshingPrices = false;

/* Apply a lookup result to a sign item ({typeId, spec}) — the shared rules
   behind the queue's ↻ Prices button and the launch batch scan. Returns
   null when the lookup carried no price data (the sign must never be
   rewritten from nothing — a Sale sign demoted that way would print its
   discount as the regular price), else whether type/prices changed. */
function applyPriceResult(q, res) {
  if (q.typeId === "stihl_product") return stihlApplyPriceResult(q, res);
  const si = res.ok ? saleInfo(res) : { onSale: false };
  const plain = res.ok ? (res.price || res.listPrice || "") : "";
  if (!res.ok || (!si.onSale && !plain)) return null;
  const before = `${q.typeId}|${q.spec.price || ""}|${q.spec.regPrice || ""}`;
  if (si.onSale) {
    if (q.typeId === "regular") q.typeId = "sale";
    if (q.typeId === "sale") { q.spec.price = si.sale; q.spec.regPrice = si.reg; }
    else q.spec.price = si.sale;
  } else {
    if (q.typeId === "sale") {
      q.typeId = "regular";
      q.spec.regPrice = "";
      // the sale's date pill has no field on a Regular sign — drop it
      q.spec.startDate = "";
      q.spec.endDate = "";
    }
    q.spec.price = plain;
  }
  // photos refresh only when the sign already shows one — a hidden
  // or never-fetched photo must not reappear
  if (res.imageUrl && q.spec.image && !q.spec._customImage) q.spec.image = res.imageUrl;
  if (res.productUrl) q.spec.productUrl = res.productUrl; // keep the QR target fresh
  q.spec.lookedUpAt = res.fetchedAt || new Date().toISOString();
  return before !== `${q.typeId}|${q.spec.price || ""}|${q.spec.regPrice || ""}`;
}

async function refreshQueuePrices() {
  if (_refreshingPrices) return;
  const refreshable = (q) => q.uid !== App.editingUid && priceUnits(q).length > 0;
  const targets = Queue.items.filter(refreshable);
  const manual = Queue.items.filter((q) => !refreshable(q)).length;
  if (!targets.length) {
    showToast("Nothing to refresh — no queued Standard/Sale/Big Text signs (or Multi Product cells) with a SKU.");
    return;
  }
  const btn = $("#refreshPricesBtn");
  const orig = btn.textContent;
  _refreshingPrices = true;
  btn.disabled = true;
  // the button fills like a progress bar; each row dims while it's checked
  btn.classList.add("busy");
  btn.setAttribute("aria-busy", "true");
  let fin = 0;
  let done = 0, changed = 0, failed = 0;
  const runOne = async (q) => {
    btn.textContent = `Checking ${++done}/${targets.length}`;
    const row = document.querySelector(`.q-item[data-uid="${CSS.escape(q.uid)}"]`);
    if (row) row.classList.add("q-checking");
    try {
      // one lookup per unit — a multi sign refreshes each of its products
      let gotData = false, moved = false;
      for (const u of priceUnits(q)) {
        const res = await fetch(`/api/lookup?q=${encodeURIComponent(u.spec.sku)}&refresh=1&store=${encodeURIComponent(Settings.get().storeCode)}`).then((r) => r.json());
        const r = applyPriceResult(u, res);
        if (r != null) { gotData = true; if (r) moved = true; }
      }
      if (!gotData) failed++;
      else {
        Queue._bumpRev(q); // spec mutated in place — drop its cached SVG
        if (moved) { changed++; _qFlash.add(q.uid); }
      }
    } catch (e) { failed++; }
    if (row) row.classList.remove("q-checking");
    btn.style.setProperty("--p", (++fin / targets.length * 100) + "%");
  };
  await runLimited(targets, 4, runOne);
  btn.textContent = orig;
  btn.classList.remove("busy");
  btn.removeAttribute("aria-busy");
  btn.style.removeProperty("--p");
  _refreshingPrices = false;
  persistState();
  renderQueue(); // the rows whose price changed flash green once
  _qFlash.clear();
  const okCount = targets.length - failed;
  let msg = `Refreshed ${okCount} sign${okCount === 1 ? "" : "s"} — ${changed} price change${changed === 1 ? "" : "s"}`;
  if (manual) msg += `, ${manual} sign${manual === 1 ? "" : "s"} left untouched`;
  if (failed) msg += `, ${failed} without price data (unchanged)`;
  showToast(msg + ".", { kind: failed ? "warn" : "ok" });
}

/* ---------------- batch pick menu ----------------
   Small anchored menu of saved batch names — used by the queue rail's 🗂
   button to drop a single sign into an existing batch. */
/* Per-row ⋯ menu on queued signs: duplicate / add-to-batch / reorder /
   remove, sharing the pick-menu chrome (and its one-at-a-time state). */
function showQueueItemMenu(anchor, q, idx) {
  closeBatchPickMenu();
  const menu = el("div", "pick-menu");
  markMenuAnchor(menu, anchor);
  const item = (label, fn, disabled) => {
    const b = el("button", "pick-item", label);
    b.disabled = !!disabled;
    b.onclick = (e) => { e.stopPropagation(); closeBatchPickMenu(); fn(); };
    menu.appendChild(b);
  };
  item("⧉ Duplicate", () => Queue.duplicate(q.uid));
  item("🗂 Add to a saved batch…", () => {
    showBatchPickMenu(anchor, (name) => {
      const ok = Batches.addItems(name, [q]);
      showToast(ok
        ? `Added “${queueItemTitle(q)}” to batch “${name}”.`
        : `Batch “${name}” no longer exists.`, { kind: ok ? "ok" : "warn" });
    });
  });
  item("▲ Move up", () => Queue.move(q.uid, -1), idx === 0);
  item("▼ Move down", () => Queue.move(q.uid, 1), idx === Queue.items.length - 1);
  item("✕ Remove", () => {
    const rem = Queue.remove(q.uid);
    if (rem) showToast(`Removed “${queueItemTitle(rem.item)}”.`, { undo: () => Queue.restore(rem.item, rem.index) });
  });
  document.body.appendChild(menu);
  _pickMenuEl = menu;
  const r = anchor.getBoundingClientRect();
  menu.style.top = Math.max(8, Math.min(window.innerHeight - menu.offsetHeight - 8, r.bottom + 4)) + "px";
  menu.style.left = Math.max(8, r.right - menu.offsetWidth) + "px";
  setTimeout(() => document.addEventListener("click", closeBatchPickMenu, { once: true }), 0);
}

let _pickMenuEl = null;
/* The button that opened a menu keeps a pressed look while it's open. */
function markMenuAnchor(menu, anchor) {
  if (!anchor || !anchor.classList) return;
  menu._anchor = anchor;
  anchor.classList.add("menu-open");
  anchor.setAttribute("aria-expanded", "true");
}
function closeBatchPickMenu() {
  if (_pickMenuEl) {
    const a = _pickMenuEl._anchor;
    if (a) { a.classList.remove("menu-open"); a.setAttribute("aria-expanded", "false"); }
    try { _pickMenuEl.remove(); } catch (e) {}
    _pickMenuEl = null;
  }
}
function showBatchPickMenu(anchor, onPick) {
  closeBatchPickMenu();
  const names = Batches.names();
  const menu = el("div", "pick-menu");
  markMenuAnchor(menu, anchor);
  menu.appendChild(el("div", "pick-head", "Add to batch"));
  if (!names.length) {
    menu.appendChild(el("div", "pick-empty", "No saved batches yet — use Batches → Save first."));
  }
  for (const n of names) {
    const b = el("button", "pick-item", n);
    b.onclick = () => { closeBatchPickMenu(); onPick(n); };
    menu.appendChild(b);
  }
  document.body.appendChild(menu);
  _pickMenuEl = menu;
  const r = anchor.getBoundingClientRect();
  menu.style.top = Math.max(8, Math.min(window.innerHeight - menu.offsetHeight - 8, r.bottom + 4)) + "px";
  menu.style.left = Math.max(8, r.right - menu.offsetWidth) + "px";
  // any outside click dismisses; deferred so this opening click doesn't
  setTimeout(() => document.addEventListener("click", closeBatchPickMenu, { once: true }), 0);
}

/* Dialog lists: rows rise in one after another as the dialog opens (not on
   every re-render). */
function staggerRows(host) {
  if (!host || !previewMotionOK()) return;
  [...host.children].forEach((r, i) => r.style.setProperty("--i", String(Math.min(i, 8))));
  host.classList.add("stagger");
  setTimeout(() => host.classList.remove("stagger"), 420);
}
/* "It worked": the batch row that was just saved or added to glows green. */
function flashBatchRow(name) {
  const row = $$("#batchList .batch-row").find((r) => r.dataset.name === name);
  if (!row) return;
  $("#batchList").classList.remove("stagger"); // a save right after opening: the flash wins
  row.scrollIntoView({ block: "nearest", behavior: previewMotionOK() ? "smooth" : "auto" });
  if (!previewMotionOK()) return;
  row.classList.add("just-saved");
  setTimeout(() => row.classList.remove("just-saved"), 1200);
}
