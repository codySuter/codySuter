/* ============================================================
   Step-by-step sign picker (6.0). Replaces the big grid of every sign
   type on Home with a short guided path:

     1  What is the sign for?      (5 choices)
     2  Which kind?                (the follow-up for that answer)
     3  Which product?             (skipped for signs with no product)
     4  What size?
     5  Finish in the editor

   Every choice is just a sign type plus a few starting values, so the
   editor, queue and saved signs are unchanged. The full grid is still one
   click away under "All sign types" (gallery.js).
   Classic script sharing globals; loaded after gallery.js.
   ============================================================ */
"use strict";

/* A choice: {id, label, note, type, spec?, preset?, product?}
   - spec: starting values merged into the new sign
   - preset: a Deal Builder preset (promo.js)
   - product: false skips the "which product" step */
const WIZ_PURPOSES = [
  { id: "price", label: "An everyday price", note: "The item's normal price, with its photo", thumb: { type: "regular" },
    ask: "What kind of price sign?",
    choices: [
      { id: "standard", label: "Standard", note: "Photo, name and price", type: "regular" },
      { id: "arrow", label: "Price with an arrow", note: "A big arrow points at the item", type: "arrow_down" },
      { id: "bigprice", label: "Big words and a price", note: "For items without a photo, like propane", type: "big_text", spec: { mode: "priced" } },
      { id: "multi", label: "Several items on one sign", note: "2 to 8 items on one 11×7 sign", type: "multi", product: false },
    ] },
  { id: "deal", label: "A sale or deal", note: "Sale price, percent off, buy one get one and more", thumb: { type: "sale" },
    ask: "What is the deal?",
    choices: [
      { id: "sale", label: "Sale price", note: "Was one price, now a lower one", type: "sale" },
      { id: "percent", label: "Percent off", note: "Like 25% off", type: "percent_off" },
      { id: "dollars", label: "Dollars off", note: "Like save $10", type: "promo", preset: "dollars_off" },
      { id: "bogo", label: "Buy one, get one", note: "Free, or a percent off the second", type: "promo", preset: "bogo" },
      { id: "buymore", label: "Buy more, get more", note: "Like buy 2, get 1 free", type: "promo", preset: "buy_x_get_y" },
      { id: "xfor", label: "2 for $10", note: "Several for one price", type: "two_for" },
      { id: "bundle", label: "Buy these, get that", note: "Buy items together, get another", type: "promo", preset: "bundle", product: false },
      { id: "gift", label: "Free gift", note: "A free item with a purchase", type: "promo", preset: "free_gift" },
      { id: "spend", label: "Spend and save", note: "Like spend $50, save $10", type: "promo", preset: "spend_save", product: false },
      { id: "choice", label: "Your Choice", note: "Any item in a group for one price", type: "your_choice" },
      { id: "under", label: "Under $10", note: "A whole group under one price", type: "under_amount", product: false },
      { id: "rewards", label: "Ace Rewards savings", note: "Instant savings for members", type: "instant_savings" },
    ] },
  { id: "clearance", label: "Clearance", note: "Marked down to sell", thumb: { type: "was_now" },
    ask: "What kind of clearance?",
    choices: [
      { id: "unit", label: "This unit only", note: "One marked-down item, was and now", type: "was_now" },
      { id: "final", label: "Final sale", note: "Last chance price, no returns", type: "final_sale" },
      { id: "stihlclr", label: "STIHL clearance", note: "A STIHL unit with the clearance terms", type: "stihl_clearance" },
    ] },
  { id: "message", label: "A message or direction", note: "Big words, with no product needed", thumb: { type: "big_text", spec: { mode: "message", name: "CLOSED\nSUNDAY", price: "", image: null, sku: "" } },
    ask: "What should it say?",
    choices: [
      { id: "msg", label: "A message", note: "Big words and an optional small line", type: "big_text", spec: { mode: "message" }, product: false,
        thumbSpec: { mode: "message", name: "KEYS CUT\nHERE", price: "", image: null, sku: "" } },
      { id: "point", label: "An arrow to an item", note: "A price with an arrow pointing at it", type: "arrow_down" },
      { id: "category", label: "A group under a price", note: "Like stocking stuffers under $10", type: "under_amount", product: false },
    ] },
  { id: "stihl", label: "STIHL", note: "STIHL machines, parts and clearance", thumb: { type: "stihl_product" },
    ask: "Which STIHL sign?",
    choices: [
      { id: "stihlprod", label: "STIHL product", note: "Prices, bar and chain, what it fits", type: "stihl_product" },
      { id: "stihlclr2", label: "STIHL clearance", note: "A STIHL unit on clearance", type: "stihl_clearance" },
    ] },
];

const Wizard = { step: 1, purpose: null, choice: null, query: "", sizeId: null, dir: 1 };

function wizReset() {
  Object.assign(Wizard, { step: 1, purpose: null, choice: null, query: "", sizeId: null, dir: 1 });
}
const wizPurpose = () => WIZ_PURPOSES.find((p) => p.id === Wizard.purpose) || null;
const wizChoice = () => { const p = wizPurpose(); return (p && p.choices.find((c) => c.id === Wizard.choice)) || null; };

function wizNeedsProduct(c) {
  const t = c && typeById(c.type);
  return !!t && c.product !== false && t.fields.some((f) => f.kind === "sku");
}
function wizNeedsSize(c) {
  const t = c && typeById(c.type);
  return !!t && sizesForType(t).length > 1;
}
/* The steps this path really has, e.g. [1, 2, 4] for a message sign. */
function wizSteps() {
  const c = wizChoice();
  const out = [1, 2];
  if (!c || wizNeedsProduct(c)) out.push(3);
  if (!c || wizNeedsSize(c)) out.push(4);
  return out;
}

/* The starting values a choice gives a new sign. */
function wizStartSpec(c) {
  const spec = Object.assign({ startDate: App.batchStart, endDate: App.batchEnd }, c.spec || {});
  if (c.preset) applyPromoPreset(spec, c.preset);
  return spec;
}

/* A small sample of the sign a choice makes (for its tile). */
const _wizThumbs = new Map();
async function wizThumb(key, typeId, extra) {
  if (_wizThumbs.has(key)) return _wizThumbs.get(key);
  const t = typeById(typeId);
  if (!t) return "";
  try {
    await ensureFontsLoaded();
    const spec = Object.assign({}, t.sample, extra || {});
    const w = 11, h = 8.5;
    const svg = await (t.id === "multi" ? t.render(spec, 11, 7) : t.render(spec, w, h));
    const out = svg.replace(/^<svg /, `<svg class="wiz-thumb" preserveAspectRatio="xMidYMid meet" `).replace(/ width="[\d.]+" height="[\d.]+"/, "");
    _wizThumbs.set(key, out);
    return out;
  } catch (e) { return ""; }
}
function wizChoiceThumbSpec(c) {
  if (c.thumbSpec) return c.thumbSpec;
  const s = Object.assign({}, c.spec || {});
  if (c.preset) {
    applyPromoPreset(s, c.preset);
    const img = (typeById("promo").sample || {}).image;
    Object.assign(s, { percent: "50", savings: "10", spend: "50" });
    if (s.mode === "spend") s.name = "";
    if (s.mode === "items") s.buyItems = [{ name: "Grill", image: img }, { name: "Cover", image: img }];
    if (s.getWhat === "other") s.getItems = [{ name: "Tool set", image: img }];
  }
  return s;
}
/* The template product changed (a fresh lookup at launch): redraw tiles. */
function wizRefreshThumbs() {
  _wizThumbs.clear();
  if (App.view === "gallery" && $("#wizard")) renderWizard({ keep: true });
}

function buildWizard(host) {
  host.innerHTML = `<section class="wiz" id="wizard" aria-label="Make a sign step by step"></section>`;
  renderWizard({ first: true });
}

function wizGo(step, dir) {
  Wizard.dir = dir == null ? (step >= Wizard.step ? 1 : -1) : dir;
  Wizard.step = step;
  renderWizard({});
}
function wizNext() {
  const steps = wizSteps();
  const i = steps.indexOf(Wizard.step);
  if (i >= 0 && i < steps.length - 1) wizGo(steps[i + 1], 1);
  else wizFinish();
}
function wizBack() {
  const steps = wizSteps();
  const i = steps.indexOf(Wizard.step);
  if (i > 0) wizGo(steps[i - 1], -1);
}

/* Open the editor on the sign the answers describe. */
function wizFinish() {
  const c = wizChoice();
  const t = c && typeById(c.type);
  if (!t) return;
  const query = wizNeedsProduct(c) ? Wizard.query.trim() : "";
  const sizeId = Wizard.sizeId;
  App.editingUid = null;
  App._multiParked = null;
  App.spec = wizStartSpec(c);
  if (sizeId && sizesForType(t).some((s) => s.id === sizeId)) App.sizeId = sizeId;
  // a family (the arrows) reopens the direction last used
  const typeId = t.family ? (App._familyLast && App._familyLast[t.family]) || t.id : t.id;
  if (sizeId) Settings.set({ lastSizes: Object.assign({}, Settings.get().lastSizes, { [typeId]: App.sizeId }) });
  showEditor(typeId, { keepSize: !!sizeId });
  wizReset();
  if (!query) return;
  const inp = $('#editorFields [data-field="sku"]');
  if (!inp) return;
  // the SKU box does the filling-in, exactly as if it were typed there
  inp.value = query;
  App.spec.sku = query;
  inp.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
}

function renderWizard(o) {
  const opts = o || {};
  const root = $("#wizard");
  if (!root) return;
  const steps = wizSteps();
  if (!steps.includes(Wizard.step)) Wizard.step = steps[steps.length - 1];
  const p = wizPurpose(), c = wizChoice();
  const names = { 1: "What it's for", 2: "Which kind", 3: "Product", 4: "Size" };
  // the path so far, as a row of numbered steps (earlier ones go back)
  const bar = el("ol", "wiz-steps");
  const all = steps.concat([5]);
  all.forEach((n, i) => {
    const li = el("li", "wiz-step" + (n === Wizard.step ? " current" : "") + (steps.indexOf(n) >= 0 && steps.indexOf(n) < steps.indexOf(Wizard.step) ? " done" : ""));
    if (n === Wizard.step && !opts.first && !opts.keep) li.classList.add(Wizard.dir < 0 ? "arrive-back" : "arrive");
    const label = n === 5 ? "Finish" : names[n];
    const picked = n === 1 && p && Wizard.step > 1 ? p.label : n === 2 && c && Wizard.step > 2 ? c.label : "";
    const inner = `<span class="wiz-num" aria-hidden="true">${i + 1}</span><span class="wiz-step-name">${esc(picked || label)}</span>`;
    if (li.classList.contains("done")) {
      const b = el("button", "wiz-step-btn");
      b.type = "button";
      b.innerHTML = inner;
      b.title = `Back to: ${label}`;
      b.onclick = () => wizGo(n, -1);
      li.appendChild(b);
    } else {
      li.innerHTML = `<span class="wiz-step-btn">${inner}</span>`;
      if (n === Wizard.step) li.setAttribute("aria-current", "step");
    }
    bar.appendChild(li);
  });

  const body = el("div", "wiz-body" + (opts.first || opts.keep ? "" : Wizard.dir < 0 ? " from-left" : " from-right"));
  const head = el("div", "wiz-head");
  const title = el("h2", "wiz-title");
  head.appendChild(title);
  if (Wizard.step > 1) {
    const back = el("button", "btn btn-ghost btn-sm wiz-back", "← Back");
    back.type = "button";
    back.id = "wizBack";
    back.onclick = wizBack;
    head.appendChild(back);
  }
  body.appendChild(head);

  const tiles = (list, onPick, thumbOf) => {
    const grid = el("div", "wiz-grid" + (list.length > 6 ? " many" : " few"));
    list.forEach((x, i) => {
      const b = el("button", "wiz-card");
      b.type = "button";
      b.dataset.choice = x.id;
      b.style.setProperty("--i", String(Math.min(i, 12)));
      b.innerHTML = `<span class="wiz-prev"></span><span class="wiz-text"><span class="wiz-label">${esc(x.label)}</span><span class="wiz-note">${esc(x.note || "")}</span></span>`;
      b.onclick = () => {
        // the picked tile pops and the others step back, then the next
        // question slides in (straight away when motion is turned off)
        if (grid.classList.contains("picking")) return;
        if (!previewMotionOK()) { onPick(x); return; }
        grid.classList.add("picking");
        b.classList.add("picked");
        setTimeout(() => onPick(x), 170);
      };
      grid.appendChild(b);
      const th = thumbOf(x);
      wizThumb(th.key, th.type, th.spec).then((svg) => { if (b.isConnected && svg) b.querySelector(".wiz-prev").innerHTML = svg; });
    });
    return grid;
  };

  if (Wizard.step === 1) {
    title.textContent = "What is the sign for?";
    body.appendChild(tiles(WIZ_PURPOSES, (x) => {
      Wizard.purpose = x.id; Wizard.choice = null;
      wizGo(2, 1);
    }, (x) => ({ key: "p:" + x.id, type: x.thumb.type, spec: x.thumb.spec })));
  } else if (Wizard.step === 2 && p) {
    title.textContent = p.ask;
    body.appendChild(tiles(p.choices, (x) => {
      Wizard.choice = x.id;
      Wizard.sizeId = null;
      wizNext();
    }, (x) => ({ key: "c:" + x.id, type: x.type, spec: wizChoiceThumbSpec(x) })));
  } else if (Wizard.step === 3 && c) {
    title.textContent = "Which product is it for?";
    const stihl = c.type === "stihl_product";
    const form = el("form", "wiz-product");
    form.innerHTML = `
      <label class="f-label" for="wizQuery">${stihl ? "SKU, STIHL part number or model" : "SKU or item number"}</label>
      <div class="wiz-product-row">
        <input class="f-input" id="wizQuery" autocomplete="off" placeholder="${stihl ? "Like MS 271, or an Ace SKU" : "Like 7135975, or paste the product's web address"}">
        <button class="btn btn-primary" type="submit" id="wizProductNext">Next →</button>
      </div>
      <div class="f-help">The name, price and photo fill in by themselves from ${stihl ? "STIHL and acehardware.com" : "acehardware.com"}.</div>
      <button class="link wiz-skip" type="button" id="wizSkip">Skip this, I'll type the details in myself</button>`;
    body.appendChild(form);
    const inp = form.querySelector("#wizQuery");
    inp.value = Wizard.query;
    inp.addEventListener("input", () => { Wizard.query = inp.value; });
    form.onsubmit = (e) => { e.preventDefault(); wizNext(); };
    form.querySelector("#wizSkip").onclick = () => { Wizard.query = ""; wizNext(); };
    if (!opts.keep) setTimeout(() => inp.focus({ preventScroll: true }), 0);
  } else if (Wizard.step === 4 && c) {
    title.textContent = "What size should it be?";
    const t = typeById(c.type);
    const sizes = sizesForType(t);
    if (!Wizard.sizeId) {
      const mem = (Settings.get().lastSizes || {})[t.id];
      Wizard.sizeId = mem && sizes.some((s) => s.id === mem) ? mem : (sizes.some((s) => s.id === App.sizeId) ? App.sizeId : sizes[0].id);
    }
    const wrap = el("div", "wiz-size");
    const picker = el("div");
    picker.id = "wizSizePicker";
    const draw = () => buildSizePicker(picker, sizes, Wizard.sizeId, (id) => { Wizard.sizeId = id; draw(); });
    draw();
    wrap.appendChild(picker);
    const go = el("button", "btn btn-primary wiz-go", "Make the sign →");
    go.type = "button";
    go.id = "wizMake";
    go.onclick = () => { burstSparks(go, 10); wizFinish(); };
    wrap.appendChild(go);
    wrap.appendChild(el("div", "f-help", "You can change the size later, right above the preview."));
    body.appendChild(wrap);
  }

  const hadFocus = root.contains(document.activeElement);
  const h0 = root.offsetHeight;
  root.innerHTML = "";
  root.appendChild(bar);
  root.appendChild(body);
  // the card grows or shrinks to the new step instead of jumping
  if (!opts.first && !opts.keep && h0 && previewMotionOK()) {
    const h1 = root.offsetHeight;
    if (Math.abs(h1 - h0) > 4) root.animate([{ height: h0 + "px" }, { height: h1 + "px" }], { duration: 280, easing: "cubic-bezier(.22,.8,.24,1)" });
  }
  // keyboard users stay inside the steps as they move through them
  if (hadFocus && !opts.keep && Wizard.step !== 3) {
    const f = body.querySelector(".wiz-card, #wizMake");
    if (f) f.focus({ preventScroll: true });
  }
}
