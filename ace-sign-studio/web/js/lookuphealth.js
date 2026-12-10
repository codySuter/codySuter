/* ============================================================
   Lookup health dot (beside the home search box).
   Asks /api/lookup-health how lookups are going — the hidden background
   browser, or the slower direct backup, or nothing reaching
   acehardware.com — and shows it as a coloured dot. Clicking it shows the
   one-line reason and a "Copy diagnostics" button.
   Refreshed when the home view is built and after lookups finish
   (lookupBusy back to 0), never on a timer.
   ============================================================ */
"use strict";

const LookupHealth = (() => {
  const LABELS = {
    ok: "Prices and photos are working",
    fallback: "Using the backup method (slower)",
    down: "Can't reach acehardware.com right now",
    idle: "Not checked yet",
  };
  let last = null;
  let seq = 0;

  const dot = () => document.getElementById("lookupHealthDot");

  async function fetchHealth() {
    const r = await fetch("/api/lookup-health", { cache: "no-store" });
    return r.json();
  }

  function paint(h) {
    const d = dot();
    if (!d) return;
    const state = (h && LABELS[h.state]) ? h.state : "idle";
    d.dataset.state = state;
    d.title = LABELS[state];
    d.setAttribute("aria-label", "Lookup status: " + LABELS[state]);
    const pop = document.getElementById("lookupHealthPop");
    if (pop && !pop.hidden) fillPop(pop, h);
  }

  function fillPop(pop, h) {
    const state = (h && LABELS[h.state]) ? h.state : "idle";
    pop.dataset.state = state;
    pop.innerHTML = "";
    const head = el("div", "lh-head");
    head.appendChild(el("span", "lh-swatch"));
    head.appendChild(el("b", "", LABELS[state]));
    pop.appendChild(head);
    pop.appendChild(el("div", "lh-reason", h ? (h.reason || "") : "Couldn't ask the app for its lookup status."));
    const btn = el("button", "btn lh-copy", "Copy diagnostics");
    btn.type = "button";
    btn.onclick = () => { const c = document.getElementById("copyDiagBtn"); if (c) c.click(); };
    pop.appendChild(btn);
  }

  function close() {
    const pop = document.getElementById("lookupHealthPop");
    const d = dot();
    if (pop) pop.hidden = true;
    if (d) d.setAttribute("aria-expanded", "false");
  }

  async function toggle() {
    const d = dot();
    const pop = document.getElementById("lookupHealthPop");
    if (!d || !pop) return;
    if (!pop.hidden) { close(); return; }
    fillPop(pop, last);
    pop.hidden = false;
    d.setAttribute("aria-expanded", "true");
    refresh(); // show the freshest reason
  }

  /* Re-ask the server, but only while the dot is on screen. */
  async function refresh() {
    if (!dot()) return;
    const mine = ++seq;
    let h = null;
    try { h = await fetchHealth(); } catch (_) { h = null; }
    if (mine !== seq) return;
    last = h;
    paint(h);
  }

  /* Called by the home search after it builds its form. */
  function mount(d) {
    if (!d) return;
    const pop = el("div", "lh-pop");
    pop.id = "lookupHealthPop";
    pop.hidden = true;
    pop.setAttribute("role", "dialog");
    pop.setAttribute("aria-label", "Lookup status");
    d.insertAdjacentElement("afterend", pop);
    d.setAttribute("aria-haspopup", "dialog");
    d.setAttribute("aria-expanded", "false");
    d.setAttribute("aria-controls", "lookupHealthPop");
    d.onclick = (e) => { e.preventDefault(); toggle(); };
    paint(last);
    refresh();
  }

  document.addEventListener("click", (e) => {
    const pop = document.getElementById("lookupHealthPop");
    if (pop && !pop.hidden && !e.target.closest("#lookupHealthPop, #lookupHealthDot")) close();
  });
  document.addEventListener("keydown", (e) => {
    const pop = document.getElementById("lookupHealthPop");
    if (e.key === "Escape" && pop && !pop.hidden) { close(); const d = dot(); if (d) d.focus(); }
  });

  /* One line for "Copy diagnostics". */
  async function diagLine() {
    let h;
    try { h = await fetchHealth(); } catch (e) { return "Lookup health: unavailable (" + (e && e.message || e) + ")"; }
    const tried = h.browsersTried && h.browsersTried.length ? ` · tried: ${h.browsersTried.join(", ")}` : "";
    const lastL = h.lastLookupOK == null ? "no live lookup yet" : `last lookup ${h.lastLookupOK ? "OK" : "FAILED"}${h.lastLookupVia ? " via " + h.lastLookupVia : ""} at ${h.lastLookupAt}`;
    return `Lookup health: ${h.state} since ${h.since} — ${h.reason} · browser: ${h.browser || "none"}${tried} · ${lastL}`;
  }

  return { mount, refresh, diagLine };
})();
