/* ============================================================
   Ace Sign Studio — UI controller: App state, start-up, update banner,
   navigation and drawers. The rest of the UI lives in gallery.js,
   editor*.js, sizepicker.js, multiproduct.js, preview.js, queue-view.js,
   batches.js, export.js and settings.js (all classic scripts sharing
   globals; index.html loads them right after this file).
   ============================================================ */
"use strict";

const App = {
  view: "gallery",       // gallery | editor
  typeId: null,
  sizeId: "letter-l",
  spec: {},              // editor working spec
  editingUid: null,      // queue item being edited, or null
  userPickedType: false,
  batchStart: "",
  batchEnd: "",
  _previewSeq: 0,
};

/* ---------------- boot ---------------- */
window.addEventListener("DOMContentLoaded", async () => {
  startHeartbeat();
  // Paint the shell before waiting on state: only the queue rail depends on
  // it, and state.json can be sizeable once custom photos are in play.
  buildNav();
  showGallery();
  await restoreState();
  renderQueue();
  refreshFavStrip(); // favorites arrive with the saved state, after first paint
  if (window.HomeExtras) HomeExtras.afterRestore(); // text size, tips, recent/take-down on Home
  ensureFontsLoaded().then(() => {
    buildGalleryThumbs();
  });
  // Warm the PDF font cache and libraries once the startup burst is over —
  // neither is needed until the user prints or exports.
  whenIdle(() => {
    prefetchPdfFonts().catch(() => {});
    ensurePdfLibs().catch(() => {});
  });
  loadTemplateProduct();
  checkForUpdate();
  scanBatchPricesAtLaunch();
  $("#settingsBtn").onclick = openSettings;
  $("#homeBtn").onclick = showGallery;
  initNavDrawer();
  $("#clearQueueBtn").onclick = clearQueueWithUndo;
  $("#refreshPricesBtn").onclick = refreshQueuePrices;
  $("#batchesBtn").onclick = openBatches;
  $("#historyBtn").onclick = openHistory;
  $("#priceCheckBtn").onclick = runPriceCheckReport;
  initDiagnostics();
  $("#printAllBtn").onclick = () => exportQueue(true);
  $("#exportAllBtn").onclick = () => exportQueue(false);
  $("#sheetBox").addEventListener("toggle", () => { if ($("#sheetBox").open) renderSheetPreviews(); });
  $("#selClearBtn").onclick = clearQueueSelection;
  $("#storeLineTop").textContent = Settings.get().storeLine || "Snyder's Ace Hardware";
  initBulk();
  initBackup();
  window.addEventListener("resize", () => schedulePreview()); // re-scale preview to the new window
  document.addEventListener("keydown", editorShortcuts);
  // fold-out sections animate only when someone opens one, not every
  // time the editor rebuilds them already open
  document.addEventListener("click", (e) => {
    const sum = e.target.closest && e.target.closest("summary");
    const box = sum && sum.parentElement;
    if (!box || box.open || !box.matches(".sheet-box, .mp-extras, .mp-paste")) return;
    box.classList.add("opening");
    setTimeout(() => box.classList.remove("opening"), 260);
  }, true);
  fetch("/api/health", { cache: "no-store" }).then((r) => r.json()).then((h) => {
    window.__appVersion = h.version;
    window.__appHost = h.host;
    window.__builtinSync = !!h.builtinSync;
    maybeOfferSync();
  }).catch(() => {});
  Sync.start();
  $$(".modal-back").forEach((mb) => {
    mb.addEventListener("click", (e) => { if (e.target === mb) mb.classList.remove("show"); });
  });
  $$(".modal-close").forEach((b) => (b.onclick = () => b.closest(".modal-back").classList.remove("show")));
  initModalKeys();
  initPickFeedback();
});

/* Dialogs: Esc closes the one on top; focus moves into a dialog when it
   opens ([data-autofocus] field, else the dialog box) and back to whatever
   opened it when it closes. One observer per dialog covers every place
   that opens or closes one, without touching them. */
function initModalKeys() {
  const openers = new Map();
  for (const mb of $$(".modal-back")) {
    const box = mb.querySelector(".modal");
    if (box && !box.hasAttribute("tabindex")) box.tabIndex = -1;
    new MutationObserver(() => {
      const open = mb.classList.contains("show");
      if (open && !openers.has(mb)) {
        openers.set(mb, document.activeElement);
        if (mb.contains(document.activeElement)) return; // the dialog focused its own field
        const f = mb.querySelector("[data-autofocus]") || box;
        if (f) f.focus({ preventScroll: true });
      } else if (!open && openers.has(mb)) {
        const back = openers.get(mb);
        openers.delete(mb);
        const ae = document.activeElement;
        const lost = !ae || ae === document.body || mb.contains(ae);
        if (back && back !== document.body && back.isConnected && lost) back.focus({ preventScroll: true });
      }
    }).observe(mb, { attributes: true, attributeFilter: ["class"] });
  }
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.defaultPrevented) return;
    const open = $$(".modal-back.show");
    if (open.length) {
      // the topmost dialog closes (Price check sits over Saved batches)
      const z = (m) => parseInt(getComputedStyle(m).zIndex, 10) || 0;
      open.reduce((a, b) => (z(b) >= z(a) ? b : a)).classList.remove("show");
      e.preventDefault();
    } else if (document.body.classList.contains("queue-open")) {
      setQueueOpen(false);
      $("#queueToggleBtn").focus({ preventScroll: true });
    } else if (document.body.classList.contains("nav-open")) {
      setNavOpen(false);
      $("#navToggleBtn").focus({ preventScroll: true });
    }
  });
}

/* "It took": most picks in the form (style buttons, show-on-sign chips,
   color swatches) rebuild the form, so the clicked button is replaced
   and CSS can't ease it. After the click, find the button that took its
   place, keep keyboard focus on it and give it a short settle. */
function initPickFeedback() {
  const PICK_SEL = ".seg-btn, .size-chip, .swatch:not(.swatch-custom), .quick-chip";
  const scoped = PICK_SEL.split(", ").map((x) => "#editorFields " + x).join(", ");
  const pickLabel = (b) => (b.title || b.textContent).replace(/^[✓✕] /, "");
  let pick = null;
  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest(PICK_SEL);
    const host = b && b.closest("#editorFields");
    pick = host ? { b, i: $$(scoped).indexOf(b), label: pickLabel(b), wasFocused: document.activeElement === b } : null;
  }, true);
  document.addEventListener("click", () => { // after the button's own handler (and its rebuild)
    const p = pick;
    pick = null;
    if (!p) return;
    let nb = p.b.isConnected ? p.b : null;
    if (!nb) {
      const c = $$(scoped)[p.i];
      if (c && pickLabel(c) === p.label) nb = c;
    }
    if (!nb) return;
    if (p.wasFocused && nb !== document.activeElement) nb.focus({ preventScroll: true });
    if (!previewMotionOK()) return;
    nb.classList.remove("just-picked");
    void nb.offsetWidth;
    nb.classList.add("just-picked");
    nb.addEventListener("animationend", () => nb.classList.remove("just-picked"), { once: true });
  });
}

/* Editor keyboard shortcuts: Ctrl+Z / Ctrl+Y (or Ctrl+Shift+Z) undo and
   redo, Ctrl+Enter adds the sign to the queue. Off while a dialog or
   menu is open so they never act on something hidden behind it. */
function editorShortcuts(e) {
  if (App.view !== "editor" || !(e.ctrlKey || e.metaKey) || e.altKey) return;
  if ($(".modal-back.show") || (typeof _pickMenuEl !== "undefined" && _pickMenuEl && _pickMenuEl.isConnected)) return;
  const k = e.key.toLowerCase();
  if (k === "enter") {
    e.preventDefault();
    const b = $("#addQueueBtn");
    if (b) b.click();
  } else if (k === "z" && !e.shiftKey) {
    e.preventDefault();
    editorUndo(-1);
  } else if (k === "y" || (k === "z" && e.shiftKey)) {
    e.preventDefault();
    editorUndo(1);
  }
}

/* Heartbeat: tells the backend the window is still open. Chrome throttles
   main-thread timers in minimized/hidden windows to as little as once per
   minute — long enough that the backend's watchdog would conclude the window
   was closed and exit, leaving every later click failing with "Failed to
   fetch". Worker timers are exempt from that throttling, so the ping loop
   runs in a tiny inline worker (main-thread interval only as a fallback).
   Repeated ping failures surface a "relaunch the app" banner instead of
   letting the user discover the dead backend through cryptic errors. */
let _connFails = 0;
function reportPing(ok) {
  _connFails = ok ? 0 : _connFails + 1;
  const bar = $("#connBar");
  if (!bar) return;
  if (ok) bar.classList.remove("show");
  else if (_connFails >= 3) bar.classList.add("show");
}

function startHeartbeat() {
  // The watchdog exits after 90s of total silence, so a 20s beat leaves room
  // for several missed pings while costing a thirtieth of the old 2s loop
  // (~2,900 round trips a day instead of ~43,000). A failed ping retries
  // quickly so the "lost connection" banner still appears within seconds.
  const PING_MS = 20000;
  const RETRY_MS = 2000;
  const pingURL = location.origin + "/__ping";
  const pingNow = () => fetch(pingURL, { cache: "no-store" }).then(() => reportPing(true)).catch(() => reportPing(false));
  try {
    // Self-rescheduling rather than setInterval so a failure can retry
    // sooner; every path must re-arm or the app loses its liveness signal.
    const src = `const PING_MS = ${PING_MS}, RETRY_MS = ${RETRY_MS};
      let timer = null;
      const schedule = (ms) => { clearTimeout(timer); timer = setTimeout(beat, ms); };
      function beat() {
        try {
          fetch(${JSON.stringify(pingURL)}, { cache: "no-store" })
            .then(() => { postMessage(true); schedule(PING_MS); })
            .catch(() => { postMessage(false); schedule(RETRY_MS); });
        } catch (e) { postMessage(false); schedule(RETRY_MS); }
      }
      beat();`;
    const w = new Worker(URL.createObjectURL(new Blob([src], { type: "text/javascript" })));
    w.onmessage = (e) => reportPing(!!e.data);
    w.onerror = () => { try { w.terminate(); } catch (_) {} setInterval(pingNow, PING_MS); };
  } catch (e) {
    setInterval(pingNow, PING_MS);
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden) pingNow(); });
}

/* ---------------- self-update ---------------- */
async function checkForUpdate() {
  let st;
  try {
    st = await fetch("/api/update/check").then((r) => r.json());
  } catch (e) { return; }
  renderUpdateBar(st);
}

/* Show/hide the top "Update available" banner for a /api/update/check
   result. Shared by the launch check and Settings → Check for updates. */
function renderUpdateBar(st) {
  const bar = $("#updateBar");
  if (!st || !st.available) { if (bar) bar.classList.remove("show"); return; }
  bar.querySelector("#updateText").innerHTML =
    `<b>Update available</b> — v${esc(st.latest)} is ready (you have v${esc(st.current)}).` +
    (st.notes ? ` <span class="upd-notes">${esc(st.notes)}</span>` : "");
  const btn = bar.querySelector("#updateBtn");
  if (!st.canApply) {
    btn.textContent = "Download";
    btn.onclick = () => window.open("https://github.com/codysuter/codysuter/releases/download/ace-sign-studio-windows/AceSignStudio.exe", "_blank");
  } else {
    btn.textContent = "Update & Restart";
    btn.onclick = () => applyUpdate(btn, bar);
  }
  bar.querySelector("#updateDismiss").onclick = () => bar.classList.remove("show");
  bar.classList.add("show");
}

async function applyUpdate(btn, bar) {
  btn.disabled = true;
  btn.classList.add("busy");
  btn.innerHTML = '<span class="spin"></span> Downloading…';
  bar.querySelector("#updateDismiss").style.display = "none";
  try {
    const res = await fetch("/api/update/apply", { method: "POST" }).then((r) => r.json());
    if (!res.ok) throw new Error(res.error || "update failed");
    bar.querySelector("#updateText").innerHTML = `<b>Updating to v${esc(res.version)}…</b> The app will reopen in a moment. You can close this window.`;
    btn.style.display = "none";
    // The backend relaunches and exits; poll until the new instance answers.
    let tries = 0;
    const poll = setInterval(async () => {
      tries++;
      try {
        const h = await fetch("/api/health", { cache: "no-store" }).then((r) => r.json());
        if (h && h.version === res.version) { clearInterval(poll); location.reload(); }
      } catch (e) { /* server restarting */ }
      if (tries > 40) clearInterval(poll);
    }, 1000);
  } catch (e) {
    btn.disabled = false;
    btn.classList.remove("busy");
    btn.textContent = "Retry";
    bar.querySelector("#updateText").innerHTML = `<b>Update failed:</b> ${esc(e.message)}. You can download it manually instead.`;
  }
}

/* ---------------- nav ----------------
   Compact text list. The home gallery is the illustrated menu (big cards
   with live previews); repeating thumbnails and descriptions here just
   duplicated it in miniature and ate a third of the window's width. */
function buildNav() {
  const nav = $("#nav");
  nav.innerHTML = "";
  const groups = [...new Set(menuTypes().map((t) => t.group))];
  const sec = (title) => {
    const s = el("div", "nav-section");
    s.appendChild(el("div", "nav-head", title));
    nav.appendChild(s);
    return s;
  };
  // (5.4) no "All sign types" entry: the top bar's Home button does that,
  // and on Home this list is hidden (the grid shows every sign)
  for (const g of groups) {
    const s = sec(g);
    for (const t of menuTypes().filter((x) => x.group === g)) {
      const b = el("button", "nav-item", menuLabel(t));
      b.dataset.type = t.id;
      if (t.family) b.dataset.family = t.family;
      b.title = menuNote(t) || "";
      // a family entry reopens the member last used this session
      b.onclick = () => showEditor(t.family ? (App._familyLast && App._familyLast[t.family]) || t.id : t.id);
      s.appendChild(b);
    }
  }
}

function markActiveNav() {
  $$(".nav-item").forEach((b) => b.classList.remove("active"));
  if (App.view === "gallery") $("#nav-home") && $("#nav-home").classList.add("active");
  else if (App.typeId) {
    const cur = typeById(App.typeId);
    const b = cur && cur.family ? $(`.nav-item[data-family="${cur.family}"]`) : $(`.nav-item[data-type="${App.typeId}"]`);
    b && b.classList.add("active");
  }
  moveNavIndicator();
}

/* One red "you are here" bar for the whole list that glides to the picked
   sign type instead of blinking from row to row. Purely visual: it never
   takes clicks. Jumps (no glide) on first draw and with motion turned off. */
function moveNavIndicator() {
  const nav = $("#nav");
  if (!nav) return;
  let ind = nav.querySelector(":scope > .nav-indicator");
  const fresh = !ind;
  if (fresh) {
    ind = el("div", "nav-indicator");
    ind.setAttribute("aria-hidden", "true");
    nav.prepend(ind);
    nav.classList.add("has-indicator");
  }
  const a = nav.querySelector(".nav-item.active");
  if (!a || !a.offsetHeight) { ind.style.opacity = "0"; return; }
  const jump = fresh || ind.style.opacity !== "1" || !previewMotionOK();
  if (jump) ind.style.transition = "none";
  ind.style.transform = `translateY(${a.offsetTop + 5}px)`;
  ind.style.height = Math.max(8, a.offsetHeight - 10) + "px";
  ind.style.opacity = "1";
  if (jump) { void ind.offsetWidth; ind.style.transition = ""; }
}

/* Narrow windows (under 1400px): while a sign is open, the sign-type list
   folds away so the preview gets its width, and comes back as a drawer
   from the "☰ Sign types" button. Picking a type closes the drawer. */
function navCompact() {
  return App.view === "editor" && window.innerWidth < 1400;
}
function applyNavMode() {
  document.body.classList.toggle("home-view", App.view === "gallery");
  const was = document.body.classList.contains("nav-compact");
  const now = navCompact();
  document.body.classList.toggle("nav-compact", now);
  if (!now) setNavOpen(false);
  // leaving drawer mode (editor -> gallery on a narrow screen): the rail
  // slides back in instead of popping
  if (was && !now && previewMotionOK()) {
    const nav = $("#nav");
    nav.classList.remove("nav-return");
    void nav.offsetWidth;
    nav.classList.add("nav-return");
    setTimeout(() => nav.classList.remove("nav-return"), 260);
  }
  if (was !== now) moveNavIndicator(); // the rail changed width
}
/* The drawer's open state lives on <body>; the toggle mirrors it for
   screen readers (and looks pressed while the drawer is out). */
function setNavOpen(open) {
  document.body.classList.toggle("nav-open", open);
  const b = $("#navToggleBtn");
  if (b) b.setAttribute("aria-expanded", String(open));
}
function initNavDrawer() {
  $("#navToggleBtn").onclick = (e) => {
    e.stopPropagation();
    const open = !document.body.classList.contains("nav-open");
    setNavOpen(open);
    if (open) setQueueOpen(false);
    if (!open) return;
    // the current sign type is in view when the drawer opens
    const nav = $("#nav");
    const a = $("#nav .nav-item.active") || $("#nav .nav-item[data-type]");
    if (!a) return;
    if (a.offsetTop < nav.scrollTop || a.offsetTop + a.offsetHeight > nav.scrollTop + nav.clientHeight)
      nav.scrollTop = Math.max(0, a.offsetTop - nav.clientHeight / 3);
    if (e.detail === 0) a.focus({ preventScroll: true }); // opened from the keyboard
  };
  $("#nav").addEventListener("click", (e) => {
    if (e.target.closest(".nav-item")) setNavOpen(false);
  });
  document.addEventListener("click", (e) => {
    if (document.body.classList.contains("nav-open") && !e.target.closest("#nav")) setNavOpen(false);
  });
  window.addEventListener("resize", applyNavMode);
  initQueueDrawer();
}

/* 5.4: under 1200px wide the print queue becomes a drawer from the
   right, opened by "Queue (n)" in the top bar (Esc or the shaded
   backdrop closes it). Print All / Save PDF live inside it. */
function queueDrawerMode() { return window.innerWidth < 1200; }
function setQueueOpen(open) {
  const on = !!open && queueDrawerMode();
  document.body.classList.toggle("queue-open", on);
  const b = $("#queueToggleBtn");
  if (b) b.setAttribute("aria-expanded", String(on));
}
function initQueueDrawer() {
  const b = $("#queueToggleBtn");
  if (!b) return;
  b.onclick = (e) => {
    e.stopPropagation();
    setNavOpen(false);
    setQueueOpen(!document.body.classList.contains("queue-open"));
  };
  $("#queueBackdrop").onclick = () => setQueueOpen(false);
  // opening a queued sign to edit it closes the drawer, so the editor shows
  $("#queueItems").addEventListener("click", (e) => {
    if (e.target.closest(".q-main") && !e.target.closest(".q-sel, .q-actions")) setQueueOpen(false);
  });
  window.addEventListener("resize", () => { if (!queueDrawerMode()) setQueueOpen(false); });
}
