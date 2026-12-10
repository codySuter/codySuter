/* Saved batches, sync offer, batch price checks, print history.
   Split out of app.js in 5.5.0; shares its globals (classic script,
   loaded in order from index.html). */
"use strict";

/* ---------------- named batches ---------------- */
function openBatches() {
  const inp = $("#batchName");
  const hint = $("#batchSaveHint");
  const n = Queue.totalSigns();
  hint.textContent = Queue.items.length
    ? `Saves the ${n} sign${n === 1 ? "" : "s"} currently in the queue under this name.`
    : "The queue is empty — build it first, then save it as a batch.";
  $("#batchSaveBtn").disabled = !Queue.items.length;
  $("#batchSaveBtn").onclick = () => {
    const name = inp.value.trim();
    if (!name || !Queue.items.length) return;
    const existed = !!Batches.data[name];
    Batches.save(name);
    inp.value = "";
    renderBatchList();
    flashBatchRow(name);
    showToast(existed ? `Batch “${name}” updated.` : `Batch “${name}” saved.`, { kind: "ok" });
  };
  renderBatchList();
  staggerRows($("#batchList"));
  $("#batchModal").classList.add("show");
}

function fmtBatchDate(iso) {
  const t = Date.parse(iso);
  if (isNaN(t)) return "—";
  const d = new Date(t);
  return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
}

function renderBatchList() {
  const host = $("#batchList");
  host.innerHTML = "";
  const names = Batches.names();
  if (!names.length) {
    host.appendChild(el("div", "queue-empty", "No saved batches yet."));
    return;
  }
  for (const name of names) {
    const b = Batches.data[name];
    const row = el("div", "batch-row");
    row.dataset.name = name;
    const info = el("div", "batch-info");
    info.appendChild(el("div", "batch-name", name));
    const n = (b.items || []).reduce((a, q) => a + (q.copies || 1), 0);
    info.appendChild(el("div", "batch-sub", `${n} sign${n === 1 ? "" : "s"} · saved ${fmtBatchDate(b.savedAt)}`));
    const load = el("button", "btn btn-secondary btn-sm", "Load");
    load.onclick = () => {
      const prev = Queue.items;
      Queue.replaceAll(b.items || []);
      const gen = Queue._gen;
      $("#batchModal").classList.remove("show");
      showToast(`Loaded batch “${name}” — replaced the queue.`, {
        undo: () => {
          // the snapshot is only safe while the queue hasn't diverged
          if (Queue._gen !== gen) return showToast("The queue changed since the batch loaded — undo unavailable.", { kind: "warn" });
          Queue.replaceAll(prev);
        },
      });
    };
    const addQ = el("button", "btn btn-secondary btn-sm", "＋ Queue");
    addQ.title = "Add every sign currently in the queue to this batch";
    addQ.disabled = !Queue.items.length;
    addQ.onclick = () => {
      const count = Queue.totalSigns();
      if (!Batches.addItems(name, Queue.items)) return;
      renderBatchList();
      flashBatchRow(name);
      showToast(`Added ${count} sign${count === 1 ? "" : "s"} from the queue to batch “${name}”.`, { kind: "ok" });
    };
    const del = el("button", "q-btn", "✕");
    del.title = "Delete batch";
    del.onclick = () => {
      Batches.remove(name);
      renderBatchList();
      showToast(`Batch “${name}” deleted.`, { undo: () => {
        // fresh savedAt so the undo outranks the delete's tombstone when
        // another computer merges — else sync would re-delete it
        Batches.data[name] = Object.assign({}, b, { savedAt: new Date().toISOString() });
        persistState();
        renderBatchList();
      } });
    };
    row.appendChild(info);
    row.appendChild(load);
    row.appendChild(addQ);
    row.appendChild(del);
    host.appendChild(row);
  }
}

/* ---------------- one-click sync opt-in ----------------
   Release builds carry the store's sync connection, so a PC that hasn't
   decided yet gets a launch banner: Turn on (named after the computer)
   or dismiss for good on this PC. Settings can change either later. */
function maybeOfferSync() {
  const s = Settings.get();
  if (!window.__builtinSync || s.syncOn || s.syncOfferDismissed) return;
  const bar = $("#syncOfferBar");
  if (!bar) return;
  $("#syncOfferOn").onclick = () => {
    Settings.set({ syncOn: true, syncName: String(s.syncName || window.__appHost || "").trim() });
    bar.classList.remove("show");
    Sync.start();
    showToast("Sync is on — saved batches and print history are now shared with the store.", { kind: "ok" });
  };
  $("#syncOfferDismiss").onclick = () => {
    Settings.set({ syncOfferDismissed: true });
    bar.classList.remove("show");
  };
  bar.classList.add("show");
}

/* ---------------- launch batch scan: prices + ended sales ----------------
   At launch, every saved batch is checked two ways:
   1. Price changes on Regular/Sale/Large Text signs with a SKU (the same
      set the queue's ↻ Prices button refreshes). Accepting the offer
      queues replacements AND writes the new prices back into the batch.
   2. Ended promos — any sign whose sale end date has passed. Promo signs
      with a SKU (percent off, BOGO, …) get a regular-price replacement
      built from the current shelf price; the batch itself is left alone
      (it still describes the promo) but the item is stamped so the same
      offer doesn't repeat after it's accepted. Ended promos without a
      SKU can't be rebuilt automatically and are only mentioned. */
const BATCH_SCAN_KEY = "acesignstudio.batchscan.v1";

function todayISO() {
  const d = new Date();
  const p = (x) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

async function scanBatchPricesAtLaunch() {
  if (!Settings.get().batchPriceCheck) return;
  // a crash-loop / quick relaunch shouldn't hammer acehardware.com —
  // skip only if a scan finished within the last 30 minutes
  try {
    const last = Date.parse(localStorage.getItem(BATCH_SCAN_KEY) || "");
    if (!isNaN(last) && Date.now() - last < 30 * 60000) return;
  } catch (e) {}
  const r = await scanBatchPrices();
  if (r && (r.changed.length || r.ended.length)) showBatchPriceBar(r.changed, r.ended, r.endedNoSku.length);
}

/* Check every saved batch's signs against today's store prices. Shared by
   the launch banner and the on-demand Price check report. Returns
   {changed, ended, endedNoSku, checked} — or null when there was nothing
   to check or no lookup answered (offline). */
async function scanBatchPrices() {
  const today = todayISO();
  // ended = the sale ran out before today; a sale ending today still counts
  const isEnded = (q) =>
    /^\d{4}-\d{2}-\d{2}$/.test(String(q.spec.endDate || "")) &&
    q.spec.endDate < today && !q.spec._endedOffered;
  const priceTargets = [], endedTargets = [], endedNoSku = [];
  for (const name of Batches.names()) {
    for (const q of Batches.data[name].items || []) {
      if (!q.spec) continue;
      if (priceUnits(q).length) priceTargets.push({ name, q });
      else if (isEnded(q)) (String(q.spec.sku || "").trim() ? endedTargets : endedNoSku).push({ name, q });
    }
  }
  if (!priceTargets.length && !endedTargets.length) return null;

  // one lookup per distinct SKU — a multi sign contributes one per product
  const skus = [...new Set(
    priceTargets.flatMap((t) => priceUnits(t.q).map((u) => String(u.spec.sku).trim()))
      .concat(endedTargets.map((t) => String(t.q.spec.sku).trim()))
  )];
  const bySku = new Map();
  const runOne = async (sku) => {
    try {
      const res = await fetch(`/api/lookup?q=${encodeURIComponent(sku)}&refresh=1&store=${encodeURIComponent(Settings.get().storeCode)}`).then((r) => r.json());
      if (res.ok) bySku.set(sku, res);
    } catch (e) { /* offline / backend gone — just no offer this launch */ }
  };
  await runLimited(skus, 3, runOne);
  if (!bySku.size) return null;
  try { localStorage.setItem(BATCH_SCAN_KEY, new Date().toISOString()); } catch (e) {}

  // apply to copies first — the stored batches only change if the user accepts
  const changed = []; // {name, stored, updated} — price moved, batch gets the update
  const ended = [];   // {name, stored, updated} — promo over, replacement queued only
  for (const t of priceTargets) {
    const updated = JSON.parse(JSON.stringify(t.q));
    // the copy yields the same units in the same order as the stored item
    let answered = false, moved = false;
    for (const u of priceUnits(updated)) {
      const res = bySku.get(String(u.spec.sku).trim());
      if (!res) continue;
      answered = true;
      if (applyPriceResult(u, res)) moved = true;
    }
    if (!answered) continue;
    if (moved) {
      changed.push({ name: t.name, stored: t.q, updated });
    } else if (isEnded(t.q)) {
      // price still right, but the sign shows a sale-date pill that's over
      updated.spec.startDate = "";
      updated.spec.endDate = "";
      ended.push({ name: t.name, stored: t.q, updated });
    }
  }
  for (const t of endedTargets) {
    const res = bySku.get(String(t.q.spec.sku).trim());
    const si = res ? saleInfo(res) : { onSale: false };
    const price = res ? (si.onSale ? si.sale : (res.price || res.listPrice || "")) : "";
    if (!price) { endedNoSku.push(t); continue; } // no price data — mention only
    const src = t.q.spec;
    const spec = {
      sku: src.sku,
      name: src.name || res.name || "",
      detail: src.detail || "",
      image: src.image || res.imageUrl || null,
      price,
      regPrice: si.onSale ? si.reg : "",
      barcode: src.barcode,
      qr: src.qr,
      scale: src.scale, // element-size sliders carry over
      hide: src.hide && src.hide.logo ? { logo: true } : {}, // promo hides don't map to a price sign
      lookedUpAt: (res && res.fetchedAt) || new Date().toISOString(),
    };
    if (res && res.productUrl) spec.productUrl = res.productUrl;
    ended.push({
      name: t.name,
      stored: t.q,
      updated: { typeId: si.onSale ? "sale" : "regular", sizeId: t.q.sizeId, spec, copies: t.q.copies },
    });
  }
  return { changed, ended, endedNoSku, checked: bySku.size };
}

function showBatchPriceBar(changed, ended, endedNoSkuCount) {
  const bar = $("#batchPriceBar");
  if (!bar) return;
  ended = ended || [];
  const all = changed.concat(ended);
  const batches = [...new Set(all.map((c) => c.name))];
  // esc() matters: batch names are free text and arrive from other computers
  // via sync — this string lands in innerHTML below.
  const bList = batches.slice(0, 3).map((b) => `“${esc(b)}”`).join(", ") + (batches.length > 3 ? ` +${batches.length - 3} more` : "");
  // a sign saved in several batches counts (and prints) once
  const uniq = (list) => new Set(list.map((c) => itemSignKey(c.updated))).size;
  const nChanged = uniq(changed), nEnded = uniq(ended);
  const parts = [];
  if (nChanged) parts.push(`${nChanged} sign${nChanged === 1 ? "" : "s"} no longer match${nChanged === 1 ? "es" : ""} the shelf price`);
  if (nEnded) parts.push(`${nEnded} sale${nEnded === 1 ? " has" : "s have"} ended and can go back to regular price`);
  let txt = `<b>Saved batches need attention</b> — in ${bList}: ${parts.join(", and ")}. ` +
    `Queue them to print replacements${nChanged ? " — price changes update the batches too" : ""}.`;
  if (endedNoSkuCount) {
    txt += ` ${endedNoSkuCount} more ended promo${endedNoSkuCount === 1 ? " has" : "s have"} no SKU — open their batch to rebuild by hand.`;
  }
  $("#batchPriceText").innerHTML = txt;
  $("#batchPriceQueueBtn").onclick = () => {
    applyBatchPriceChanges(changed, ended);
    bar.classList.remove("show");
  };
  $("#batchPriceDismiss").onclick = () => bar.classList.remove("show");
  bar.classList.add("show");
}

/* Accept a price scan's findings: queue one replacement per unique sign,
   write new prices/types into the stored batches, and stamp ended promos
   so they aren't re-offered. Shared by the launch banner and the Price
   check report. */
function applyBatchPriceChanges(changed, ended) {
  const seen = new Set();
  let added = 0;
  const queueOnce = (u) => {
    const key = itemSignKey(u);
    if (seen.has(key)) return;
    seen.add(key);
    Queue.add(u.typeId, u.sizeId, u.spec, u.copies || 1);
    added++;
  };
  // The banner/report can sit unclicked while a sync merge (or backup
  // import) replaces Batches.data — mutating the object references
  // captured at scan time would then write into orphaned copies and
  // silently change nothing. Re-resolve each row by batch name + item uid
  // at click time, and bump savedAt on every touched batch so the accepted
  // updates win the newest-wins merge on the other computers.
  const resolveStored = (c) => {
    const b = Batches.data[c.name];
    if (!b || !b.items) return null;
    return b.items.find((q) => q && q.uid === c.stored.uid) || null;
  };
  const touched = new Set();
  for (const c of changed) {
    // write the new price/type into the stored batch item; the rev bump
    // keeps a later "Load batch" from serving the old price out of the
    // rendered-SVG cache (batch items keep their uid when reloaded)
    const stored = resolveStored(c);
    if (stored) {
      stored.typeId = c.updated.typeId;
      stored.spec = c.updated.spec;
      Queue._bumpRev(stored);
      touched.add(c.name);
    }
    queueOnce(c.updated);
  }
  for (const c of ended) {
    // the batch keeps the promo sign (it may run again) — just remember
    // the offer was taken so it doesn't repeat every launch
    const stored = resolveStored(c);
    if (stored) {
      stored.spec._endedOffered = todayISO();
      touched.add(c.name);
    }
    queueOnce(c.updated);
  }
  const at = new Date().toISOString();
  for (const name of touched) Batches.data[name].savedAt = at;
  persistState();
  const notes = [];
  if (changed.length) notes.push("the batches now carry the new prices");
  if (ended.length) notes.push("ended promos stay in their batches for next time");
  showToast(`Queued ${added} replacement sign${added === 1 ? "" : "s"} — ${notes.join("; ")}.`, { kind: "ok" });
  return added;
}

/* On-demand price check across all saved batches — the launch banner as a
   deliberate, reviewable report. Opened from the Batches modal. */
async function runPriceCheckReport() {
  const modal = $("#priceCheckModal");
  const body = $("#priceCheckBody");
  const queueBtn = $("#priceCheckQueueBtn");
  queueBtn.style.display = "none";
  body.innerHTML = `<div class="f-help" style="font-size:12.5px"><span class="spin"></span> Checking saved batches against today's store prices…</div>`;
  modal.classList.add("show");
  const r = await scanBatchPrices();
  if (!modal.classList.contains("show")) return; // closed while checking
  if (!r) {
    body.innerHTML = `<div class="f-help" style="font-size:12.5px">Nothing to check — no saved batch has signs with a SKU (or the store site didn't answer; try again in a minute).</div>`;
    return;
  }
  const { changed, ended, endedNoSku, checked } = r;
  if (!changed.length && !ended.length) {
    body.innerHTML = `<div class="pc-allgood">✓ All ${checked} checked sign${checked === 1 ? "" : "s"} match today's store prices.</div>` +
      (endedNoSku.length ? `<div class="f-help">${endedNoSku.length} ended promo${endedNoSku.length === 1 ? " has" : "s have"} no SKU — open their batch to rebuild by hand.</div>` : "");
    return;
  }
  const money = (v) => (String(v || "").trim() ? "$" + String(v).trim() : "—");
  const byBatch = new Map();
  for (const c of changed) { if (!byBatch.has(c.name)) byBatch.set(c.name, []); byBatch.get(c.name).push({ c, kind: "changed" }); }
  for (const c of ended) { if (!byBatch.has(c.name)) byBatch.set(c.name, []); byBatch.get(c.name).push({ c, kind: "ended" }); }
  let html = `<div class="f-help" style="margin-bottom:8px">${checked} SKU${checked === 1 ? "" : "s"} checked. Queue the replacements below — price changes update the batches too.</div>`;
  for (const [name, rows] of byBatch) {
    html += `<div class="pc-group"><div class="pc-batch">🗂 ${esc(name)}</div>`;
    for (const { c, kind } of rows) {
      const title = esc(queueItemTitle(c.updated));
      if (kind === "changed") {
        const flip = c.stored.typeId !== c.updated.typeId
          ? (c.updated.typeId === "sale" ? " · now on sale" : " · sale over")
          : "";
        html += `<div class="pc-row">${title} <span class="pc-price">${esc(money(c.stored.spec.price))} → <b>${esc(money(c.updated.spec.price))}</b>${flip}</span></div>`;
      } else {
        html += `<div class="pc-row">${title} <span class="pc-price">promo ended — back to <b>${esc(money(c.updated.spec.price))}</b></span></div>`;
      }
    }
    html += `</div>`;
  }
  if (endedNoSku.length) {
    html += `<div class="f-help">${endedNoSku.length} more ended promo${endedNoSku.length === 1 ? " has" : "s have"} no SKU — open their batch to rebuild by hand.</div>`;
  }
  body.innerHTML = html;
  queueBtn.style.display = "";
  queueBtn.onclick = () => {
    applyBatchPriceChanges(changed, ended);
    modal.classList.remove("show");
  };
}

/* ---------------- print history ---------------- */
function fmtHistDate(iso) {
  const t = Date.parse(iso);
  if (isNaN(t)) return "—";
  const d = new Date(t);
  const hh = d.getHours() % 12 || 12;
  return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()} ${hh}:${String(d.getMinutes()).padStart(2, "0")}${d.getHours() < 12 ? "am" : "pm"}`;
}

function openHistory() {
  renderHistoryList();
  staggerRows($("#historyList"));
  $("#historyModal").classList.add("show");
}

function renderHistoryList() {
  const host = $("#historyList");
  host.innerHTML = "";
  if (!History.data.length) {
    host.appendChild(el("div", "queue-empty", "Nothing printed yet — Print All, Save PDF, and single-sign prints will appear here."));
    return;
  }
  for (const h of History.data) {
    const row = el("div", "batch-row");
    const info = el("div", "batch-info");
    const names = (h.items || []).map((q) => queueItemTitle(q)).filter(Boolean);
    info.appendChild(el("div", "batch-name", `${h.kind === "pdf" ? "PDF" : "🖨 Print"} · ${fmtHistDate(h.at)}${h.by ? ` · ${h.by}` : ""}`));
    info.appendChild(el("div", "batch-sub",
      `${h.signs} sign${h.signs === 1 ? "" : "s"} — ${names.slice(0, 3).join(", ")}${names.length > 3 ? `, +${names.length - 3} more` : ""}`));
    const load = el("button", "btn btn-secondary btn-sm", "Restore");
    load.title = "Put this exact set back in the print queue";
    load.onclick = () => {
      const prev = Queue.items;
      Queue.replaceAll(h.items || []);
      const gen = Queue._gen;
      $("#historyModal").classList.remove("show");
      showToast(`Restored ${h.signs} sign${h.signs === 1 ? "" : "s"} from ${fmtHistDate(h.at)} — replaced the queue.`, {
        undo: () => {
          // the snapshot is only safe while the queue hasn't diverged
          if (Queue._gen !== gen) return showToast("The queue changed since the restore — undo unavailable.", { kind: "warn" });
          Queue.replaceAll(prev);
        },
      });
    };
    row.appendChild(info);
    row.appendChild(load);
    host.appendChild(row);
  }
}
