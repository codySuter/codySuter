/* ============================================================
   Home page search: one box for anything staff type.
   - A SKU, UPC, STIHL part # or model, or an acehardware.com link names
     one product: the best sign for it opens in the editor, filled in
     (STIHL item -> STIHL sign, on sale -> Sale sign, else Regular).
   - Plain words ("cordless drill") list matching products from
     acehardware.com, plus the STIHL catalog when the search is about
     STIHL. Clicking one makes its sign.
   - A pasted list of several SKUs opens Bulk add with the list in it.
   Clearance is never picked automatically.
   ============================================================ */
"use strict";

const HOME_SEARCH_PLACEHOLDER = "What can I help you find today?";

function homeSearchStore() {
  return encodeURIComponent(Settings.get().storeCode || "12180");
}

/* several item numbers pasted at once (a column, or a comma list) */
function looksLikeSkuList(q) {
  const runs = parseBulkSkus(q);
  if (runs.length < 2) return false;
  if (/[\n\r\t,;]/.test(q)) return true;
  // "7027304 7019556" — nothing but numbers and spaces
  return /^[\d\s]+$/.test(q.trim());
}

function buildHomeSearch(host) {
  host.innerHTML = `
    <form class="home-search" id="homeSearchForm" autocomplete="off" role="search">
      <span class="hs-ico" aria-hidden="true">⌕</span>
      <textarea class="hs-input" id="homeSearchInput" rows="1" aria-label="Search for a product" placeholder="${esc(HOME_SEARCH_PLACEHOLDER)}"></textarea>
      <button class="btn btn-primary hs-go" id="homeSearchGo" type="submit">Search</button>
      <button type="button" class="lh-dot" id="lookupHealthDot" data-state="idle"></button>
    </form>
    <div class="hs-help">Type a SKU, UPC, STIHL part number or model, or describe the item (like “cordless drill”). Paste a list of SKUs to add them all.</div>
    <div class="hs-status" id="homeSearchStatus"></div>
    <div class="hs-results" id="homeSearchResults"></div>`;
  const form = $("#homeSearchForm");
  const inp = $("#homeSearchInput");
  if (typeof LookupHealth !== "undefined") LookupHealth.mount($("#lookupHealthDot"));
  if (App._homeSearch) {
    inp.value = App._homeSearch.q || "";
    if (App._homeSearch.ans) renderHomeResults(App._homeSearch.ans);
  }
  const grow = () => { inp.style.height = "auto"; inp.style.height = Math.min(inp.scrollHeight, 140) + "px"; };
  inp.addEventListener("input", grow);
  // Enter searches; Shift+Enter (or a paste) can still make a list
  inp.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); }
  });
  form.addEventListener("submit", (e) => { e.preventDefault(); runHomeSearch(inp.value); });
  grow();
  // land in the box, unless someone is already typing elsewhere
  if (!document.activeElement || document.activeElement === document.body) inp.focus({ preventScroll: true });
}

let _homeSearchSeq = 0;
async function runHomeSearch(raw) {
  const q = String(raw || "").trim();
  const status = $("#homeSearchStatus");
  const list = $("#homeSearchResults");
  if (!q || !status) return;
  App._homeSearch = { q };
  if (looksLikeSkuList(q)) {
    status.className = "hs-status";
    status.textContent = "";
    openBulkWith(q);
    return;
  }
  const mine = ++_homeSearchSeq;
  status.className = "hs-status busy";
  status.textContent = `Looking for ${q}…`;
  list.innerHTML = "";
  lookupBusy(1);
  let ans;
  try {
    ans = await fetch(`/api/search?q=${encodeURIComponent(q)}&store=${homeSearchStore()}`).then((r) => r.json());
  } catch (e) {
    ans = { ok: false, kind: "none", error: friendlyError(e) };
  } finally {
    lookupBusy(-1);
  }
  if (mine !== _homeSearchSeq || !status.isConnected) return;
  lastDiagnostics = ans.diagnostics || [];
  if (ans.kind === "product" && ans.product) {
    status.className = "hs-status";
    status.textContent = "";
    openBestSign(q, ans.product);
    return;
  }
  App._homeSearch = { q, ans };
  renderHomeResults(ans);
}

function renderHomeResults(ans) {
  const status = $("#homeSearchStatus");
  const list = $("#homeSearchResults");
  if (!status || !list) return;
  list.innerHTML = "";
  if (ans.kind !== "results" || !(ans.results || []).length) {
    // 5.4: not an error — offer the two ways forward instead
    const q = String((App._homeSearch && App._homeSearch.q) || ans.query || "").trim();
    status.className = "hs-status none";
    status.innerHTML = `<div class="hs-none-msg">Nothing came up for “${esc(q)}”.</div>
      <div class="hs-none-acts">
        <button type="button" class="btn btn-primary btn-sm" id="hsMakeWords">Make a sign with these words</button>
        <button type="button" class="btn btn-secondary btn-sm" id="hsTypeIn">Type it in myself</button>
      </div>
      <div class="hs-none-why">${ans.error && !/^nothing found/i.test(ans.error) ? esc(ans.error) + " " : "Try fewer words, or type the SKU. "}<button type="button" class="diag-link" onclick="showDiagnostics()">details</button></div>`;
    const fresh = (typeId, spec) => {
      App.editingUid = null;
      App._multiParked = null;
      App.spec = Object.assign({ startDate: App.batchStart, endDate: App.batchEnd }, spec);
      showEditor(typeId);
    };
    $("#hsMakeWords").onclick = () => fresh("big_text", { name: q, mode: "message" });
    $("#hsTypeIn").onclick = () => fresh("regular", {});
    return;
  }
  const n = ans.results.length;
  status.className = "hs-status ok";
  status.textContent = `${n} match${n === 1 ? "" : "es"} for “${ans.query}”. Click one to make its sign.`;
  if (ans.note) {
    // a looser search was used, or a site didn't answer
    const note = el("div", "hs-note");
    note.textContent = ans.note;
    status.appendChild(note);
  }
  ans.results.forEach((h, i) => {
    const card = el("button", "hs-card" + (h.source === "stihl" ? " stihl" : ""));
    card.type = "button";
    card.style.setProperty("--i", String(Math.min(i, 12)));
    const img = h.image ? `<img alt="" loading="lazy" src="${esc(/^https?:\/\//.test(h.image) ? `/api/img?u=${encodeURIComponent(h.image)}` : h.image)}">` : `<span class="hs-noimg">${h.source === "stihl" ? "STIHL" : "No photo"}</span>`;
    const price = h.price ? (h.sale
      ? `<span class="hs-sale">$${esc(h.sale)}</span> <s>$${esc(h.price)}</s>`
      : `${h.from ? "from " : ""}$${esc(h.price)}`) : "";
    const src = h.source === "stihl" ? (h.note || "STIHL") : "acehardware.com";
    card.innerHTML = `<div class="hs-img">${img}</div>
      <div class="hs-name">${esc(h.name)}</div>
      <div class="hs-meta"><span class="hs-src">${esc(src)}</span>${h.sku ? ` · ${esc(h.sku)}` : ""}</div>
      <div class="hs-price">${price}</div>`;
    const im = card.querySelector("img");
    if (im) im.onerror = () => { im.replaceWith(Object.assign(el("span", "hs-noimg"), { textContent: "No photo" })); };
    card.onclick = () => pickHomeResult(h, card);
    list.appendChild(card);
  });
}

async function pickHomeResult(h, card) {
  const status = $("#homeSearchStatus");
  card.classList.add("busy");
  status.className = "hs-status busy";
  status.textContent = `Getting ${h.name}…`;
  lookupBusy(1);
  let res;
  try {
    res = await fetch(`/api/lookup?q=${encodeURIComponent(h.query)}&store=${homeSearchStore()}`).then((r) => r.json());
  } catch (e) {
    res = { ok: false, error: friendlyError(e) };
  } finally {
    lookupBusy(-1);
    card.classList.remove("busy");
  }
  if (!status.isConnected) return;
  lastDiagnostics = res.diagnostics || [];
  if (!res.ok) {
    status.className = "hs-status err";
    status.innerHTML = `${esc(res.error || "Couldn't look that up")} <button type="button" class="diag-link" onclick="showDiagnostics()">details</button>`;
    return;
  }
  openBestSign(h.query, res);
}

/* STIHL -> STIHL sign; everything else opens as Regular, and the SKU box's
   own lookup switches it to a Sale sign when the item is on sale. */
function bestSignTypeFor(res) {
  if (res && res.stihl) return "stihl_product";
  if (res && saleInfo(res).onSale) return "sale";
  return "regular";
}

function openBestSign(query, res) {
  const typeId = bestSignTypeFor(res);
  // a brand-new sign, not the leftovers of the last one
  App.editingUid = null;
  App.spec = { startDate: App.batchStart, endDate: App.batchEnd };
  App._multiParked = null;
  showEditor(typeId === "sale" ? "regular" : typeId);
  const inp = $('#editorFields [data-field="sku"]');
  if (!inp) return;
  // the SKU box does the filling-in (same as typing it there): the answer
  // is cached, so this is instant, and Regular switches itself to Sale
  inp.value = query;
  App.spec.sku = query;
  inp.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
}

function openBulkWith(text) {
  const ta = $("#bulkSkus");
  if (!ta) return;
  ta.value = text;
  ta.dispatchEvent(new Event("input", { bubbles: true }));
  $("#bulkOpenBtn").click();
}
