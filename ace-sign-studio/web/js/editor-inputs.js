/* Small input helpers, photo drop zone, switching sign types.
   Split out of app.js in 5.5.0; shares its globals (classic script,
   loaded in order from index.html). */
"use strict";

function labelEl(text) { return el("label", "f-label", text); }

/* A text box that looks like a one-line input but takes Enter as a line
   break on the sign, growing as lines are added. */
function multilineInput(value) {
  const ta = el("textarea", "f-input f-autogrow");
  ta.rows = 1;
  ta.value = value;
  const grow = () => { ta.style.height = "auto"; ta.style.height = Math.min(160, ta.scrollHeight + 3) + "px"; };
  ta.addEventListener("input", grow);
  setTimeout(grow, 0);
  return ta;
}
function inputEl(type, value, placeholder) {
  const i = el("input", "f-input");
  i.type = type;
  if (value != null) i.value = value;
  if (placeholder) i.placeholder = placeholder;
  return i;
}
function setField(key, value) {
  App.spec[key] = value;
  const inp = $(`#editorFields [data-field="${key}"]`);
  if (inp) inp.value = value;
}

/* The SKU box sits in a small wrapper that draws the lookup's spinner,
   then its check mark, at the right edge (CSS, from data-lookup). */
function skuWrap(inp) {
  const w = el("div", "sku-wrap");
  w.appendChild(inp);
  return w;
}

/* "It filled in": after a SKU lookup, each box it changed lights up pale
   green one after another (name, then price, then reg. price…) so the eye
   follows the sign filling in. Cosmetic only — values are already set. */
function snapFields(root) {
  const m = {};
  if (!root) return m;
  for (const x of root.querySelectorAll("[data-field]")) m[x.dataset.field] = x.value;
  const img = root.querySelector(".img-drop img");
  m._img = img ? img.getAttribute("src") || "" : "";
  return m;
}
function flashFilled(root, before) {
  if (!root || !before || !previewMotionOK()) return;
  const hits = [];
  for (const x of root.querySelectorAll("[data-field]")) {
    const k = x.dataset.field;
    if (k === "sku" || !x.value || x.value === before[k]) continue;
    if (x.closest(".mp-card") !== root.closest(".mp-card") && !root.matches(".mp-card")) continue;
    hits.push(x);
  }
  const drop = root.querySelector(".img-drop");
  const img = drop && drop.querySelector("img");
  if (img && img.getAttribute("src") && img.getAttribute("src") !== before._img) hits.push(drop);
  flashEls(hits);
}
function flashEls(els, tone) {
  if (!previewMotionOK()) return;
  let i = 0;
  for (const x of els) {
    if (!x || !x.isConnected) continue;
    x.classList.remove("just-filled", "just-changed");
    x.style.setProperty("--fill-i", String(Math.min(i++, 5)));
    void x.offsetWidth; // restart if it was mid-flash
    x.classList.add(tone === "neutral" ? "just-changed" : "just-filled");
    const done = (e) => {
      if (e.target !== x) return; // a child's own animation bubbling up
      x.removeEventListener("animationend", done);
      x.classList.remove("just-filled", "just-changed");
    };
    x.addEventListener("animationend", done);
  }
}

/* Photo boxes: keyboard-reachable (Enter/Space picks a file) and light up
   while a photo is dragged over them. */
function wireDropZone(drop, file) {
  drop.tabIndex = 0;
  drop.setAttribute("role", "button");
  drop.setAttribute("aria-label", "Choose a photo");
  drop.addEventListener("keydown", (e) => {
    if (e.target !== drop || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    file.click();
  });
  const on = () => drop.classList.add("drag-over");
  const off = () => drop.classList.remove("drag-over");
  drop.addEventListener("dragenter", (e) => { e.preventDefault(); on(); });
  drop.addEventListener("dragover", on);
  drop.addEventListener("dragleave", (e) => { if (!drop.contains(e.relatedTarget)) off(); });
  drop.addEventListener("drop", off);
}

/* A photo thumbnail fades in once it has actually loaded (a repeat of
   the same photo doesn't replay). */
function showThumb(prev, src) {
  if (prev.getAttribute("src") === src) return;
  prev.classList.remove("img-in");
  if (previewMotionOK()) prev.classList.add("img-wait");
  prev.onload = () => {
    prev.classList.remove("img-wait");
    if (previewMotionOK()) { void prev.offsetWidth; prev.classList.add("img-in"); }
  };
  prev.onerror = () => prev.classList.remove("img-wait");
  prev.src = src;
}
/* Take a user-supplied photo into the editor spec. A phone photo is often
   3-5 MB, and spec.image is persisted verbatim into state.json AND into
   every saved batch snapshot — so it is bounded here, at the one point it
   enters the app, rather than everywhere it is later copied. 1600px is far
   beyond what a full-page sign photo needs at print resolution. */
const CUSTOM_PHOTO_MAX_EDGE = 1600;
function acceptCustomPhoto(fileObj) {
  const r = new FileReader();
  r.onload = async () => {
    App.spec.image = await downscaleDataURL(r.result, CUSTOM_PHOTO_MAX_EDGE, 0.85);
    App.spec._customImage = true;
    refreshImageDrop();
    schedulePreview();
  };
  r.readAsDataURL(fileObj);
}

function refreshImageDrop() {
  const prev = $("#imgPrev"), note = $("#imgNote"), clear = $("#imgClear");
  if (!prev) return;
  if (App.spec.image) {
    const src = /^https?:\/\//.test(App.spec.image) ? `/api/img?u=${encodeURIComponent(App.spec.image)}` : App.spec.image;
    showThumb(prev, src);
    prev.style.display = "";
    clear.style.display = "";
    note.innerHTML = App.spec._customImage ? "Using your custom photo." : `Photo from ${/stihlusa\.com/.test(String(App.spec.image || "")) ? "stihlusa.com" : "acehardware.com"}.<br>Click to replace, or drag a new one here.`;
  } else {
    prev.style.display = "none";
    clear.style.display = "none";
    note.innerHTML = "Auto-fetched on SKU lookup.<br>Click to use your own photo, or drag one here.";
  }
}
/* Same screen, different sign style (arrow direction, the lookup's switch
   to a Sale sign): the page stays put and keeps its place and focus; only
   the title, the preview and any new fields move. */
function switchTypeKeepingSpec(newType, opts) {
  const o = opts || {};
  const keep = App.spec;
  const refocus = captureEditorFocus();
  showEditor(newType, { keepPlace: true });
  App.spec = Object.assign(App.spec, keep);
  buildEditorFields(typeById(newType));
  restoreEditorFocus(refocus);
  if (o.fromLookup) App._lookupGlide = performance.now();
  schedulePreview();
  EditorHistory.reset();
}

/* ---------------- Multi Product editor ----------------
   spec.products = [{typeId, spec}] — each product is a complete standard
   sign edited in its own card: a style picker plus that style's own fields
   (SKU lookup included). Cards write straight into their product's spec
   and the preview re-renders the whole sheet. The field kinds mirror the
   single-sign form, but every DOM lookup is scoped to the card — four
   products mean four "price" inputs on one form. */
