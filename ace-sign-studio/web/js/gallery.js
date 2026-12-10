/* Home gallery: sign-type cards and their thumbnails.
   Split out of app.js in 5.5.0; shares its globals (classic script,
   loaded in order from index.html). */
"use strict";

/* Small sample SVG thumbnails in nav + gallery. */
async function typeThumbSVG(t, boxW, boxH) {
  try {
    const spec = t.sample;
    const w = 11, h = 8.5;
    const svg = await t.render(Object.assign({}, spec), w, h);
    const scale = Math.min(boxW / (w * PPI), boxH / (h * PPI));
    return svg.replace(/^<svg /, `<svg style="width:${w * PPI * scale}px;height:${h * PPI * scale}px" `);
  } catch (e) {
    return "";
  }
}


/* Load the gallery template product (default SKU 81995): cached copy first,
   then a live lookup so previews show the real store photo and price. */
/* The gallery previews only need a plausible product; re-checking its price
   at every launch bought nothing but a headless-browser spawn during the
   startup burst. A cached template is trusted for a day. */
const TEMPLATE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

async function loadTemplateProduct() {
  const sku = (Settings.get().templateSku || "81995").trim();
  let cached = null;
  try { cached = JSON.parse(localStorage.getItem("acesignstudio.template.v1") || "null"); } catch (e) {}
  const cachedOK = cached && cached.sku === sku && cached.image;
  if (cachedOK) {
    applyTemplateProduct(cached);
    refreshTypeThumbs();
    const age = Date.now() - (Date.parse(cached.cachedAt) || 0);
    if (age >= 0 && age < TEMPLATE_MAX_AGE_MS) return; // still fresh — no lookup
  }
  try {
    const res = await fetch(`/api/lookup?q=${encodeURIComponent(sku)}&store=${encodeURIComponent(Settings.get().storeCode || "12180")}`).then((r) => r.json());
    if (res.ok && (res.name || res.imageUrl)) {
      let image = TEMPLATE_FALLBACK.image;
      if (res.imageUrl) {
        try { image = await toDataURI(res.imageUrl); } catch (e) {}
      }
      const t = {
        sku,
        name: res.name || TEMPLATE_FALLBACK.name,
        price: res.price || res.listPrice || TEMPLATE_FALLBACK.price,
        salePrice: res.salePrice || "",
        image,
        cachedAt: new Date().toISOString(),
      };
      // Re-rendering all 28 thumbnails is only worth it if something the
      // previews actually show has changed.
      const same = cachedOK && cached.name === t.name && cached.price === t.price &&
        cached.salePrice === t.salePrice && cached.image === t.image;
      try { localStorage.setItem("acesignstudio.template.v1", JSON.stringify(t)); } catch (e) {}
      if (!same) {
        applyTemplateProduct(t);
        refreshTypeThumbs();
      }
    }
  } catch (e) { /* offline — fallback/cached template stays */ }
}

/* Gallery thumbnails, kept so a trip back Home shows every sample at once
   instead of redrawing them one by one (gallery only, never printed). */
const _thumbCache = new Map(); // typeId -> thumbnail SVG markup
function refreshTypeThumbs() {
  _thumbCache.clear();
  if (typeof wizRefreshThumbs === "function") wizRefreshThumbs();
  ensureFontsLoaded().then(async () => {
    for (const t of SIGN_TYPES) {
      const g = $(`#g-prev-${t.id}`);
      if (!g) continue;
      const s = await typeThumbSVG(t, 190, 100);
      if (s) _thumbCache.set(t.id, s);
      if (g.isConnected) g.innerHTML = s;
    }
  });
}

/* ---------------- gallery ---------------- */
function showGallery() {
  const work = $("#work");
  // keyboard users land back on the sign type they just left; the gallery
  // comes back scrolled to where it was
  const cameFrom = App.view === "editor" ? typeById(App.typeId) : null;
  const keepScroll = App.view === "gallery" ? work.scrollTop : (App._galleryScroll || 0);
  const again = !!App._galleryShown;
  App._galleryShown = true;
  const allOpen = !!App._allTypesOpen;
  App.view = "gallery";
  App._fieldBaseline = null;
  if (App.editingUid) { App.editingUid = null; renderQueue(); }
  markActiveNav();
  applyNavMode();
  work.innerHTML = `
    <div class="work-inner work-gallery">
      <div id="homeSearch"></div>
      <div id="wizardHost"></div>
      <div id="favStrip"></div>
      <div class="all-types">
        <button class="btn btn-ghost all-types-btn" id="allTypesBtn" type="button" aria-expanded="${allOpen}" aria-controls="gallery"><span class="all-types-caret" aria-hidden="true">▸</span> All sign types</button>
        <span class="all-types-note">Know exactly which sign you want? The full list is here.</span>
      </div>
      <div class="gallery${again ? " again" : ""}" id="gallery"${allOpen ? "" : " hidden"}></div>
    </div>`;
  buildWizard($("#wizardHost"));
  $("#allTypesBtn").onclick = () => {
    App._allTypesOpen = !App._allTypesOpen;
    const gal = $("#gallery");
    gal.hidden = !App._allTypesOpen;
    $("#allTypesBtn").setAttribute("aria-expanded", String(App._allTypesOpen));
    if (App._allTypesOpen) {
      gal.classList.remove("again");
      buildGalleryThumbs();
      gal.scrollIntoView({ block: "nearest", behavior: previewMotionOK() ? "smooth" : "auto" });
    }
  };
  buildHomeSearch($("#homeSearch"));
  buildFavoritesStrip($("#favStrip"));
  if (window.HomeExtras) HomeExtras.renderHome($("#homeSearch")); // tips, recent signs, take-down list
  $("#favStrip").dataset.sig = favStripSig();
  const g = $("#gallery");
  homeOrderTypes().forEach((t, i) => {
    const card = el("button", "g-card");
    card.dataset.type = t.id;
    if (t.family) card.dataset.family = t.family;
    card.style.setProperty("--i", String(Math.min(i, 10)));
    card.innerHTML = `<div class="g-prev" id="g-prev-${t.id}"></div><div class="g-label">${esc(menuLabel(t))}</div><div class="g-note">${esc(menuNote(t) || "")}</div>`;
    const cached = _thumbCache.get(t.id);
    if (cached) card.querySelector(".g-prev").innerHTML = cached;
    card.onclick = (e) => {
      // the picked sample flies onto the editor's preview spot (overlay only)
      const th = card.querySelector(".g-prev svg");
      const r = th && th.getBoundingClientRect();
      App._flyer = r && r.width && previewMotionOK() ? { html: th.outerHTML, from: r, at: performance.now() } : null;
      showEditor(t.id);
      // Enter/Space on the card: carry on typing in the first box (the SKU)
      if (e.detail === 0) { const f = $("#editorFields input.f-input"); if (f) f.focus({ preventScroll: true }); }
    };
    g.appendChild(card);
    if (cameFrom && (t.id === cameFrom.id || (cameFrom.family && t.family === cameFrom.family))) card.focus({ preventScroll: true });
  });
  work.scrollTop = keepScroll; // card heights are fixed, so this lands exactly
  buildGalleryThumbs();
}

/* Home grid order (5.4): the signs the store makes most come first. */
const HOME_FIRST = ["regular", "sale", "was_now", "big_text", "stihl_product"];
function homeOrderTypes() {
  const all = menuTypes();
  const first = HOME_FIRST.map((id) => all.find((t) => t.id === id)).filter(Boolean);
  return first.concat(all.filter((t) => !first.includes(t)));
}

async function buildGalleryThumbs() {
  if (App.view !== "gallery") return;
  await ensureFontsLoaded();
  for (const t of SIGN_TYPES) {
    const holder = $(`#g-prev-${t.id}`);
    if (!holder || holder.firstChild) continue;
    const s = _thumbCache.get(t.id) || await typeThumbSVG(t, 190, 100);
    if (s) _thumbCache.set(t.id, s);
    if (holder.isConnected && !holder.firstChild) holder.innerHTML = s;
  }
}
