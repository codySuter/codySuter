/* Diagnostics, Bulk add, Settings, backup and restore.
   Split out of app.js in 5.5.0; shares its globals (classic script,
   loaded in order from index.html). */
"use strict";

const _recentErrors = [];
function initDiagnostics() {
  const note = (kind, msg) => {
    _recentErrors.push(`${new Date().toISOString()} ${kind}: ${String(msg).slice(0, 300)}`);
    if (_recentErrors.length > 20) _recentErrors.shift();
  };
  window.addEventListener("error", (e) => note("error", e.message || e.type));
  window.addEventListener("unhandledrejection", (e) => note("rejection", (e.reason && (e.reason.message || e.reason)) || "unknown"));
  $("#copyDiagBtn").onclick = async () => {
    const s = Object.assign({}, Settings.get());
    const lines = [
      `Ace Sign Studio ${window.__appVersion || "?"} on ${window.__appHost || "?"}`,
      `Generated ${new Date().toISOString()}`,
      `Queue: ${Queue.totalSigns()} sign(s) in ${Queue.items.length} row(s) · Batches: ${Batches.names().length} · History: ${History.data.length}`,
      `Sync: ${Sync.enabled() ? "on" : "off"}${Sync.lastSync ? ` · last synced ${Sync.lastSync.toISOString()}` : ""}${Sync.lastError ? ` · last error: ${Sync.lastError}` : ""}`,
      ...(typeof LookupHealth !== "undefined" ? [await LookupHealth.diagLine()] : []),
      "",
      "Settings: " + JSON.stringify(s),
      "",
      "Last lookup log:",
      ...(typeof lastDiagnostics !== "undefined" && lastDiagnostics.length ? lastDiagnostics.map((d, i) => `  ${i + 1}. ${d}`) : ["  (no lookup this session)"]),
      "",
      "Recent errors:",
      ...(_recentErrors.length ? _recentErrors.map((e) => "  " + e) : ["  (none)"]),
    ];
    const text = lines.join("\n");
    try {
      await navigator.clipboard.writeText(text);
      showToast("Diagnostics copied — paste into a message to Cody.", { kind: "ok" });
    } catch (e) {
      const ta = el("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); showToast("Diagnostics copied.", { kind: "ok" }); }
      catch (_) { showToast("Couldn't copy automatically.", { kind: "warn" }); }
      ta.remove();
    }
  };
}

let _bulkProgHide = 0;
function initBulk() {
  $("#bulkOpenBtn").onclick = () => $("#bulkModal").classList.add("show");
  const ta = $("#bulkSkus");
  const badge = $("#bulkCount");
  ta.addEventListener("input", () => {
    badge.classList.remove("ok");
    const n = parseBulkSkus(ta.value).length;
    badge.textContent = n ? `${n} SKU${n === 1 ? "" : "s"} detected` : "";
  });
  // every sign type that works from a SKU is bulk-addable, grouped like
  // the nav; sizes come from the registry so new ones appear on their own
  const typeSel = $("#bulkType");
  for (const g of [...new Set(SIGN_TYPES.map((t) => t.group))]) {
    const grp = SIGN_TYPES.filter((t) => t.group === g && t.fields.some((f) => f.kind === "sku"));
    if (!grp.length) continue;
    const og = el("optgroup");
    og.label = g;
    for (const t of grp) {
      const o = el("option", null, t.label);
      o.value = t.id;
      og.appendChild(o);
    }
    typeSel.appendChild(og);
  }
  typeSel.onchange = renderBulkExtras;
  // same picker as the editor; the choice lives on the hidden #bulkSize
  const sizeVal = $("#bulkSize");
  sizeVal.value = SIZES[0].id;
  const drawBulkSizes = () => buildSizePicker($("#bulkSizePicker"), SIZES, sizeVal.value, (id) => { sizeVal.value = id; drawBulkSizes(); });
  drawBulkSizes();
  renderBulkExtras();
  $("#bulkAddBtn").onclick = async () => {
    const btn = $("#bulkAddBtn");
    if (btn.disabled) return; // a run is in flight — a second click would add everything twice
    const skus = parseBulkSkus(ta.value);
    if (!skus.length) return;
    const idle = btn.textContent;
    btn.disabled = true;
    try {
    const typeId = $("#bulkType").value;
    const sizeId = $("#bulkSize").value;
    const copies = clampCopies($("#bulkCopies").value);
    // shared promo details must be filled before anything hits the queue —
    // a blank one would bulk-add signs that can't print
    const extras = {};
    for (const d of BULK_EXTRAS[typeId] || []) {
      const v = String($(`#bulkExtras [data-bx="${d.key}"]`).value || "").trim();
      if (!v) {
        $("#bulkReport").innerHTML = "";
        $("#bulkReport").appendChild(el("div", "bulk-warn", `⚠ Fill in “${d.label}” first — it applies to every sign in this batch.`));
        return;
      }
      extras[d.key] = d.int ? String(Math.max(2, Math.min(9, parseInt(v, 10) || 2))) : v;
    }
    const prog = $("#bulkProgress");
    const fill = prog.querySelector("i");
    clearTimeout(_bulkProgHide);
    prog.classList.remove("done", "has-fails");
    fill.style.width = "0";
    prog.classList.add("show");
    // the button keeps its color with a spinner, and a live count ticks
    // as each SKU comes back
    btn.classList.add("busy");
    btn.innerHTML = `<span class="spin spin-light"></span> Looking up ${skus.length} SKU${skus.length === 1 ? "" : "s"}…`;
    badge.classList.remove("ok");
    badge.textContent = `0 of ${skus.length} looked up`;
    $("#bulkReport").innerHTML = "";
    const failed = [];   // {sku, reason}
    const needsNow = []; // Was/Now signs added without a Now price
    let done = 0, ok = 0;
    const CONCURRENCY = 5;
    // Lookups run in parallel, but signs land in the queue in the order
    // the SKUs were pasted — not the order the site happened to answer.
    const results = new Array(skus.length);
    const runOne = async (sku, i) => {
      try {
        const res = await fetch(`/api/lookup?q=${encodeURIComponent(sku)}&store=${encodeURIComponent(Settings.get().storeCode)}`).then((r) => r.json());
        if (res.ok) {
          const si = saleInfo(res);
          const spec = {
            sku: res.sku || sku,
            name: res.name || "",
            image: res.imageUrl || null,
            price: si.onSale ? si.sale : (res.price || res.listPrice || ""),
            regPrice: si.onSale ? si.reg : "",
            startDate: App.batchStart, endDate: App.batchEnd,
            productUrl: res.productUrl || undefined,
            lookedUpAt: res.fetchedAt || new Date().toISOString(),
          };
          let addType = typeId;
          if (typeId === "regular" && si.onSale) addType = "sale";
          if (typeId === "stihl_product") stihlFillSpec(spec, res);
          if (typeId === "was_now") {
            // clearance: today's shelf price is the WAS; the NOW comes from
            // the sale price, or gets set by hand (click the queued sign)
            spec.regPrice = si.onSale ? si.reg : (res.price || res.listPrice || "");
            spec.price = si.onSale ? si.sale : "";
            if (!spec.price) needsNow.push(spec.sku);
          }
          // shared promo details (percent/savings/qty — and for 2-for /
          // Your Choice, the promo price replaces the looked-up price)
          Object.assign(spec, extras);
          results[i] = { addType, spec };
          ok++;
        } else {
          failed.push({ sku, reason: res.error || "no product data" });
        }
      } catch (e) {
        failed.push({ sku, reason: "connection failed" });
      }
      done++;
      fill.style.width = `${(done / skus.length) * 100}%`;
      badge.textContent = `${done} of ${skus.length} looked up`;
    };
    await runLimited(skus, CONCURRENCY, runOne);
    for (const r of results) if (r) Queue.add(r.addType, sizeId, r.spec, copies);
    // the bar reaches the end and shows how it went (green, or amber when
    // some failed), then fades — it never holds anything up
    prog.classList.add("done");
    prog.classList.toggle("has-fails", failed.length > 0);
    _bulkProgHide = setTimeout(() => { prog.classList.remove("show"); fill.style.width = "0"; }, previewMotionOK() ? 600 : 0);
    badge.textContent = `Added ${ok} of ${skus.length}`;
    badge.classList.toggle("ok", ok > 0 && !failed.length);
    if (ok) ta.value = "";
    renderBulkReport(failed, needsNow);
    } finally {
      btn.disabled = false;
      btn.classList.remove("busy");
      btn.textContent = idle;
    }
  };
}

/* Per-SKU failure list + retry, and Was/Now signs still needing a price. */
function renderBulkReport(failed, needsNow) {
  const host = $("#bulkReport");
  host.innerHTML = "";
  if (failed.length) {
    const box = el("div", "bulk-fails");
    box.appendChild(el("div", "bulk-fail-head", `✗ ${failed.length} SKU${failed.length === 1 ? "" : "s"} failed`));
    for (const f of failed.slice(0, 12)) box.appendChild(el("div", "bulk-fail-row", `${f.sku} — ${f.reason}`));
    if (failed.length > 12) box.appendChild(el("div", "bulk-fail-row", `…and ${failed.length - 12} more`));
    const retry = el("button", "btn btn-secondary btn-sm", "Retry failed");
    retry.onclick = () => {
      const ta = $("#bulkSkus");
      ta.value = failed.map((f) => f.sku).join("\n");
      ta.dispatchEvent(new Event("input"));
      host.innerHTML = "";
    };
    box.appendChild(retry);
    host.appendChild(box);
  }
  if (needsNow.length) {
    host.appendChild(el("div", "bulk-warn",
      `⚠ ${needsNow.length} This Unit Only Clearance sign${needsNow.length === 1 ? "" : "s"} added without a Now price — click them in the queue to set it.`));
  }
}

/* ---------------- settings ---------------- */
function openSettings() {
  const s = Settings.get();
  $("#setStore").value = s.storeCode;
  $("#setStoreLine").value = s.storeLine;
  $("#setPrintStoreLine").checked = !!s.printStoreLine;
  $("#setCutGuides").checked = !!s.cutGuides;
  $("#setBatchPriceCheck").checked = !!s.batchPriceCheck;
  $("#setSyncOn").checked = !!s.syncOn;
  $("#setSyncName").value = s.syncName || "";
  if (window.__appHost) $("#setSyncName").placeholder = `This computer's name (e.g. ${window.__appHost})`;
  syncStatusUI();
  $("#setMargin").value = String(s.margin);
  $("#setTemplateSku").value = s.templateSku || "81995";
  initSettingsUpdates();
  initStihlSettings();
  if (window.HomeExtras) HomeExtras.mountSettings($("#settingsModal .modal-body")); // text size + tips
  $("#settingsModal").classList.add("show");
  initSettingsAutosave();
}

/* 5.2: Settings save themselves. Each box saves the moment it changes
   (text boxes when you leave them or press Enter) and a small "Saved"
   tick appears beside it — no Save button to miss, and closing with ✕ or
   Esc never throws a change away. Bound once; reads the boxes each time. */
let _settingsAutosaveBound = false;
function initSettingsAutosave() {
  if (_settingsAutosaveBound) return;
  _settingsAutosaveBound = true;
  const read = {
    setStore: () => ({ storeCode: $("#setStore").value.trim() || "12180" }),
    setStoreLine: () => ({ storeLine: $("#setStoreLine").value.trim() }),
    setPrintStoreLine: () => ({ printStoreLine: $("#setPrintStoreLine").checked }),
    setCutGuides: () => ({ cutGuides: $("#setCutGuides").checked }),
    setBatchPriceCheck: () => ({ batchPriceCheck: $("#setBatchPriceCheck").checked }),
    setSyncOn: () => ({ syncOn: $("#setSyncOn").checked }),
    setSyncName: () => ({ syncName: $("#setSyncName").value.trim() }),
    setMargin: () => ({ margin: Math.min(0.6, Math.max(0.25, parseFloat($("#setMargin").value) || 0.375)) }),
    setTemplateSku: () => ({ templateSku: $("#setTemplateSku").value.trim() || "81995" }),
  };
  const save = (id) => {
    const patch = read[id]();
    const before = Settings.get();
    const changed = Object.keys(patch).some((k) => before[k] !== patch[k]);
    if (!changed) return;
    const prevTemplate = before.templateSku || "81995";
    Settings.set(patch);
    if ("storeLine" in patch) $("#storeLineTop").textContent = Settings.get().storeLine || "Snyder's Ace Hardware";
    if ("templateSku" in patch && Settings.get().templateSku !== prevTemplate) {
      try { localStorage.removeItem("acesignstudio.template.v1"); } catch (e) {}
      loadTemplateProduct();
    }
    if ("syncOn" in patch || "syncName" in patch) { Sync.start(); syncStatusUI(); }
    if ("margin" in patch || "cutGuides" in patch || "printStoreLine" in patch) renderQueue();
    settingSavedTick($("#" + id));
  };
  for (const id of Object.keys(read)) {
    const box = $("#" + id);
    if (!box) continue;
    box.addEventListener("change", () => save(id));
    if (box.type !== "checkbox") box.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); save(id); } });
  }
}
/* A small green "✓ Saved" beside the box that was just saved. */
function settingSavedTick(box) {
  if (!box) return;
  const host = box.closest(".f-check") || box.closest(".f-row") || box;
  let tick = host.parentElement && host.parentElement.querySelector(`.saved-tick[data-for="${box.id}"]`);
  if (!tick) {
    tick = el("span", "saved-tick", "✓ Saved");
    tick.dataset.for = box.id;
    tick.setAttribute("role", "status");
    host.insertAdjacentElement(host.classList.contains("f-check") ? "beforeend" : "afterend", tick);
  }
  tick.classList.remove("show");
  void tick.offsetWidth;
  tick.classList.add("show");
  clearTimeout(tick._t);
  tick._t = setTimeout(() => tick.classList.remove("show"), 2200);
}

/* ---------------- backup export / import ----------------
   Everything worth keeping — queue, batches, history, settings — to a
   plain JSON file and back. The sync token lives only inside the exe, so
   it is never in a backup; an old backup that still carries a pasted
   token from pre-3.12.2 has it dropped on import. */
function buildBackupJSON() {
  const settings = Object.assign({}, Settings.get());
  return JSON.stringify({
    app: "AceSignStudio",
    backupVersion: 1,
    appVersion: window.__appVersion || "",
    exportedAt: new Date().toISOString(),
    settings,
    queue: Queue.items,
    batches: Batches.data,
    history: History.data,
    favorites: Favorites.data,
  });
}

function exportBackup() {
  const d = new Date();
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([buildBackupJSON()], { type: "application/json" }));
  a.download = `ace-sign-studio-backup-${stamp}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  showToast("Backup exported.", { kind: "ok" });
}

/* Returns an error string, or null on success (with an undo toast). */
function applyBackup(data) {
  if (!data || typeof data !== "object" || data.app !== "AceSignStudio") {
    return "that file isn't an Ace Sign Studio backup";
  }
  const prev = {
    settings: JSON.parse(JSON.stringify(Settings.data)),
    queue: Queue.items,
    batches: Batches.data,
    history: History.data,
    favorites: Favorites.data,
  };
  if (data.settings && typeof data.settings === "object") {
    Object.assign(Settings.data, data.settings);
    delete Settings.data.syncToken; // pre-3.12.2 backups may carry these
    delete Settings.data.syncRepo;
  }
  Batches.data = data.batches && typeof data.batches === "object" ? data.batches : {};
  History.data = Array.isArray(data.history) ? data.history : [];
  // older backups have no favorites: keep this computer's rather than wipe them
  if (data.favorites && typeof data.favorites === "object") Favorites.data = data.favorites;
  Queue.replaceAll(Array.isArray(data.queue) ? data.queue : []); // persists + re-renders
  Sync.start();
  showToast(`Backup restored${data.exportedAt ? ` (saved ${fmtBatchDate(data.exportedAt)})` : ""} — queue, batches, history & settings replaced.`, {
    undo: () => {
      Object.assign(Settings.data, prev.settings);
      Batches.data = prev.batches;
      History.data = prev.history;
      Favorites.data = prev.favorites;
      Queue.replaceAll(prev.queue);
      Sync.start();
    },
  });
  return null;
}

function initBackup() {
  $("#backupExportBtn").onclick = exportBackup;
  $("#backupImportBtn").onclick = () => $("#backupFile").click();
  $("#backupFile").onchange = () => {
    const f = $("#backupFile").files && $("#backupFile").files[0];
    $("#backupFile").value = "";
    if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      let err;
      try { err = applyBackup(JSON.parse(r.result)); }
      catch (e) { err = "couldn't read that file as JSON"; }
      if (err) showToast(`Import failed — ${err}.`, { kind: "warn" });
      else $("#settingsModal").classList.remove("show");
    };
    r.readAsText(f);
  };
}

/* Settings → Updates: on-demand update check + the version history. */
function initSettingsUpdates() {
  const status = $("#settingsUpdateStatus");
  const btn = $("#settingsUpdateBtn");
  if (!status || !btn) return;
  status.classList.remove("ok");
  status.textContent = window.__appVersion ? `You have v${window.__appVersion}.` : "";
  btn.disabled = false;
  btn.onclick = async () => {
    btn.disabled = true;
    status.classList.remove("ok");
    status.innerHTML = '<span class="spin"></span> Checking…';
    try {
      const st = await fetch("/api/update/check", { cache: "no-store" }).then((r) => r.json());
      if (st.available) {
        status.textContent = `v${st.latest} is available — close Settings and use the “${st.canApply ? "Update & Restart" : "Download"}” banner at the top.`;
      } else if (st.error) {
        status.textContent = `Couldn't check for updates: ${st.error}. Are you online?`;
      } else {
        status.textContent = `✓ You're up to date — v${st.current} is the latest.`;
        status.classList.add("ok");
      }
      if (!st.error) renderUpdateBar(st); // also hides a stale banner on "up to date"
    } catch (e) {
      status.textContent = "Couldn't check for updates: " + friendlyError(e) + ".";
    } finally {
      btn.disabled = false;
    }
  };

  // Version history (rebuilt each open: the current-version tag depends on
  // __appVersion, which arrives async at boot).
  const list = $("#changelogList");
  if (!list || typeof CHANGELOG === "undefined") return;
  list.innerHTML = "";
  for (const entry of CHANGELOG) {
    const head = el("div", "cl-head");
    head.appendChild(el("span", "cl-version", "v" + entry.version));
    if (entry.version === window.__appVersion) head.appendChild(el("span", "cl-current", "installed"));
    if (entry.date) head.appendChild(el("span", "cl-date", entry.date));
    list.appendChild(head);
    const ul = el("ul", "cl-notes");
    for (const n of entry.notes) ul.appendChild(el("li", null, n));
    list.appendChild(ul);
  }
}
