/* Sheet previews, stale-price and unfinished prompts, PDF export.
   Split out of app.js in 5.5.0; shares its globals (classic script,
   loaded in order from index.html). */
"use strict";

let _sheetSeq = 0;
async function renderSheetPreviews() {
  const seq = ++_sheetSeq;
  const host = $("#sheetPreviews");
  host.innerHTML = "";
  const packed = packQueue(Queue.packable(), { margin: Settings.get().margin });
  const stats = $("#queueStats");
  const nSigns = Queue.totalSigns();
  const nKinds = Queue.items.length;
  const kindsNote = nSigns !== nKinds ? ` (${nKinds} unique)` : "";
  stats.textContent = `${nSigns} sign${nSigns === 1 ? "" : "s"}${kindsNote} → ${packed.pages.length} sheet${packed.pages.length === 1 ? "" : "s"} (optimized layout, straight cuts)`;
  // The summary line above carries the decision-making info; composing the
  // page thumbnails is only worth it while the section is open (a toggle
  // listener re-runs this when it opens).
  const box = $("#sheetBox");
  if (box && !box.open) return packed;
  await ensureFontsLoaded();
  for (let i = 0; i < packed.pages.length && i < 8; i++) {
    const page = packed.pages[i];
    const box = el("div", "sheet-thumb");
    const { svg, pw, ph } = await composeSheetSVG(page, Settings.get().cutGuides);
    if (seq !== _sheetSeq) return packed; // a newer run owns the host now
    const scale = Math.min(84 / (pw * PPI), 106 / (ph * PPI));
    box.innerHTML = svg.replace(/^<svg /, `<svg style="width:${pw * PPI * scale}px;height:${ph * PPI * scale}px" `);
    box.appendChild(el("span", "pg", String(i + 1)));
    host.appendChild(box);
  }
  if (packed.pages.length > 8) {
    host.appendChild(el("div", "queue-stats", `+${packed.pages.length - 8} more sheets`));
  }
  return packed;
}

/* Price age past which a queued sign is worth re-checking before it goes on
   a shelf — same threshold as the amber badge on the queue row. */
const STALE_PRICE_DAYS = 3;

/* Queued signs whose price is stale or was never checked. Limited to the
   types "↻ Prices" can refresh; everything else is hand-entered and has no
   SKU to look up. */
function stalePricedItems(items) {
  return (items || Queue.items).filter((q) => {
    const pa = itemPriceAge(q);
    return !!pa && (pa.age == null || pa.age > STALE_PRICE_DAYS);
  });
}

/* Last stop before an out-of-date price reaches a shelf. The queue persists
   for weeks and batches get reloaded months later, so "load last spring's
   sale, hit Print All" is one distracted click — and a wrong shelf price is
   the most expensive mistake this app can make. Offers the fix (refresh
   first) rather than just blocking. */
function promptStalePrices(stale, print) {
  const modal = $("#stalePriceModal");
  const never = stale.filter((q) => itemPriceAge(q).age == null).length;
  const ages = stale.map((q) => itemPriceAge(q).age).filter((d) => d != null);
  const oldest = ages.length ? Math.max(...ages) : null;

  const bits = [`<b>${stale.length} sign${stale.length === 1 ? "" : "s"}</b> in this queue `
    + `${stale.length === 1 ? "has a price" : "have prices"} that ${stale.length === 1 ? "hasn't" : "haven't"} been checked recently`];
  if (oldest != null) bits.push(`the oldest is <b>${oldest} days</b> old`);
  if (never) bits.push(`${never} ${never === 1 ? "has" : "have"} never been checked`);
  $("#staleIntro").innerHTML = bits.join(" — ") + ".";

  const list = $("#staleList");
  list.innerHTML = "";
  for (const q of stale.slice(0, 12)) {
    const row = el("div", "stale-row");
    row.appendChild(el("span", "sr-name", queueItemTitle(q)));
    const age = itemPriceAge(q).age;
    row.appendChild(el("span", "q-stale sr-age", age == null ? "never checked" : `${age}d old`));
    list.appendChild(row);
  }
  if (stale.length > 12) list.appendChild(el("div", "stale-row", `…and ${stale.length - 12} more`));

  $("#staleRefreshBtn").onclick = async () => {
    modal.classList.remove("show");
    await refreshQueuePrices();
    exportQueue(print, { skipStaleCheck: true, skipUnfinishedCheck: true });
  };
  $("#staleProceedBtn").onclick = () => {
    modal.classList.remove("show");
    exportQueue(print, { skipStaleCheck: true, skipUnfinishedCheck: true });
  };
  modal.classList.add("show");
}

/* 5.2: "These signs look unfinished" — one row per sign with what's
   missing and a Fix button that opens it in the editor; Print anyway
   carries on exactly as the previews show. items: queue items (with uid)
   or, for the single-sign ⋯ menu, {typeId, spec} without a uid (Fix just
   closes the box and marks the fields). */
function promptUnfinished(items, onProceed, onFix, proceedLabel) {
  const modal = $("#unfinishedModal");
  $("#unfinishedProceedBtn").textContent = proceedLabel || "Print anyway";
  $("#unfinishedIntro").textContent = items.length === 1
    ? "This sign looks unfinished. Fix it first, or print it just as the preview shows."
    : `${items.length} signs look unfinished. Fix them first, or print them just as the previews show.`;
  const list = $("#unfinishedList");
  list.innerHTML = "";
  for (const q of items.slice(0, 12)) {
    const t = typeById(q.typeId);
    const row = el("div", "stale-row unf-row");
    const txt = el("span", "sr-name");
    txt.appendChild(el("b", null, queueItemTitle(q)));
    txt.appendChild(el("span", "unf-why", validateSpec(t, q.spec) || ""));
    row.appendChild(txt);
    const fix = el("button", "btn btn-secondary btn-sm", "Fix");
    fix.type = "button";
    fix.onclick = () => {
      modal.classList.remove("show");
      setQueueOpen(false);
      if (q.uid) startEditQueueItem(q.uid);
      if (onFix) onFix(q);
      setTimeout(() => { const tt = typeById(App.typeId); if (tt && App.view === "editor") markProblems(tt); }, 60);
    };
    row.appendChild(fix);
    list.appendChild(row);
  }
  if (items.length > 12) list.appendChild(el("div", "stale-row", `…and ${items.length - 12} more`));
  $("#unfinishedProceedBtn").onclick = () => { modal.classList.remove("show"); onProceed(); };
  modal.classList.add("show");
  setTimeout(() => { const b = $("#unfinishedProceedBtn"); if (b) b.focus(); }, 30);
}

async function exportQueue(print, opts) {
  if (!Queue.items.length) return;
  // With a selection, everything below acts on just the ticked signs.
  const selItems = selectedQueueItems();
  const source = selItems.length ? selItems : Queue.items;
  // 5.2: unfinished signs (no price, no name…) stop here with a list:
  // Fix opens one in the editor, Print anyway goes ahead as shown.
  if (!(opts && opts.skipUnfinishedCheck)) {
    const bad = source.filter((q) => {
      const t = typeById(q.typeId);
      return t && validateSpec(t, q.spec);
    });
    if (bad.length) {
      promptUnfinished(bad, () => exportQueue(print, Object.assign({}, opts, { skipUnfinishedCheck: true })), null,
        print ? "Print anyway" : "Save PDF anyway");
      return;
    }
  }
  if (!(opts && opts.skipStaleCheck)) {
    const stale = stalePricedItems(source);
    if (stale.length) {
      promptStalePrices(stale, print);
      return;
    }
  }
  const btn = print ? $("#printAllBtn") : $("#exportAllBtn");
  const orig = btn.textContent;
  let okDone = false;
  btn.disabled = true;
  btn.classList.add("busy"); // stays in full color and fills as sheets render
  try {
    const packed = packQueue(Queue.packable(source), { margin: Settings.get().margin });
    btn.textContent = "Rendering…";
    const doc = await pagesToPdf(packed.pages, Settings.get().cutGuides, (i, n) => {
      btn.textContent = `Sheet ${i}/${n}…`;
      btn.style.setProperty("--p", (i / n * 100) + "%");
    });
    if (print) printPdfDoc(doc);
    else {
      const d = new Date();
      const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      downloadPdfDoc(doc, `ace-signs-${stamp}.pdf`);
    }
    History.record(print ? "print" : "pdf", source);
    okDone = true;
  } catch (e) {
    alert("Export failed: " + friendlyError(e) + ".");
    console.error(e);
  } finally {
    btn.textContent = orig;
    btn.disabled = false;
    btn.classList.remove("busy");
    btn.style.removeProperty("--p");
    // handed to the print dialog / download: a green ring, once (after the
    // button is already usable again)
    if (okDone) pulseDone(btn, "did-it");
  }
}

/* ---------------- bulk add ---------------- */
/* Promo details the lookup can't supply — shown as small shared inputs
   when the picked type needs them, applied to every SKU in the batch
   ("everything in the list is 25% off"). */
const BULK_EXTRAS = {
  percent_off: [{ key: "percent", label: "% off", ph: "25" }],
  bogo_percent: [{ key: "percent", label: "% off", ph: "50" }],
  two_for: [{ key: "qty", label: "Qty", ph: "2", int: true }, { key: "price", label: "Bundle $", ph: "9.00" }],
  instant_savings: [{ key: "savings", label: "Save $", ph: "10" }],
  buy_get_off: [{ key: "qty", label: "Buy", ph: "2", int: true }, { key: "savings", label: "$ off", ph: "10" }],
  your_choice: [{ key: "price", label: "Choice $", ph: "5.00" }],
};

function renderBulkExtras() {
  const host = $("#bulkExtras");
  const defs = BULK_EXTRAS[$("#bulkType").value] || [];
  host.innerHTML = "";
  host.style.display = defs.length ? "" : "none";
  for (const d of defs) {
    const lab = el("label", "bulk-extra-label", d.label);
    const inp = el("input", "f-input bulk-extra-input");
    inp.type = d.int ? "number" : "text";
    if (d.int) { inp.min = "2"; inp.max = "9"; }
    inp.placeholder = d.ph;
    inp.dataset.bx = d.key;
    lab.appendChild(inp);
    host.appendChild(lab);
  }
}

/* Copy-diagnostics: with the Support feature gone, this is the one way to
   pull version/settings/lookup state off a store PC when something's off.
   Clipboard only — no email, no files, no tokens. */
