/* ============================================================
   Sign type registry: field schemas drive the editor, renderers
   draw the SVG, samples feed the gallery/nav thumbnails.
   Sizes are physical inches (width × height as printed).
   ============================================================ */
"use strict";

/* SEAL_CUT: every cut-and-laminate size is cut 1/8" inside its nominal
   size, all the way around. Print, cut on the dashed line, laminate; the
   1/8" laminate seal border around the cut piece brings the finished sign
   back to exactly its nominal size — so it fits its holder/sleeve and the
   sealed edge never gets trimmed open. (Replaces the legacy 22pt
   CUT_MARGIN the holder sizes used; the artwork renders natively at the
   cut dimensions instead of being squeezed into them.) The two Full Page
   sizes are the exception: they print edge-to-edge as a whole sheet and
   are never cut, so they carry no cut guide. */
const SEAL_CUT = 0.125;

/* Picker order. `fam` groups the landscape/portrait and cut/no-cut
   variants of one physical size into a single tile in the size picker
   (buildSizeChips); every family has a landscape version. Ids are what
   the queue, favorites and sync store, so they never change — only the
   labels do. Full Page is first: sizeById falls back to SIZES[0]. */
const SIZES = [
  { id: "letter-l",  fam: "full", w: 11,  h: 8.5, label: "Full Page Landscape" },
  { id: "letter-p",  fam: "full", w: 8.5, h: 11,  label: "Full Page Portrait" },
  { id: "pallet-l",  fam: "full", w: 11,  h: 8.5, cut: SEAL_CUT, label: "Full Page Landscape (cut lines)" },
  { id: "pallet-p",  fam: "full", w: 8.5, h: 11,  cut: SEAL_CUT, label: "Full Page Portrait (cut lines)" },
  { id: "holder-11x7", fam: "metal", w: 11, h: 7, cut: SEAL_CUT, label: 'Metal Pallet Sign 11×7"' },
  { id: "shelf-55x35", fam: "magnet", w: 5.5, h: 3.5, cut: SEAL_CUT, label: 'Magnet Sleeve 5.5×3.5"' },
  { id: "shelf-35x55", fam: "magnet", w: 3.5, h: 5.5, cut: SEAL_CUT, label: 'Magnet Sleeve 3.5×5.5"' },
  { id: "counter-7x5", fam: "7x5", w: 7,  h: 5,   cut: SEAL_CUT, label: '7×5"' },
  { id: "counter-5x7", fam: "7x5", w: 5,  h: 7,   cut: SEAL_CUT, label: '5×7"' },
  { id: "card-6x4",  fam: "6x4", w: 6,   h: 4,   cut: SEAL_CUT, label: '6×4"' },
  { id: "card-4x6",  fam: "6x4", w: 4,   h: 6,   cut: SEAL_CUT, label: '4×6"' },
  { id: "shelf-5x3", fam: "5x3", w: 5,   h: 3,   cut: SEAL_CUT, label: '5×3"' },
  { id: "shelf-3x5", fam: "5x3", w: 3,   h: 5,   cut: SEAL_CUT, label: '3×5"' },
];
const sizeById = (id) => SIZES.find((s) => s.id === id) || SIZES[0];
const isPortrait = (s) => s.h > s.w;
/* The size picker's families, in tile order, with the name a tile shows
   (Full Page drops its dimensions: everyone knows a sheet of paper). */
const SIZE_FAMILIES = [
  { fam: "full", name: "Full Page" },
  { fam: "metal", name: "Metal Pallet Sign" },
  { fam: "magnet", name: "Magnet Sleeve" },
  { fam: "7x5", name: "" },
  { fam: "6x4", name: "" },
  { fam: "5x3", name: "" },
];
/* The variant of a family for an orientation + cut choice, or null when
   that family doesn't come that way. Families that are always cut out of
   the sheet ignore `cut`. */
function findSize(fam, portrait, cut, allowed) {
  const pool = (allowed || SIZES).filter((s) => s.fam === fam && isPortrait(s) === !!portrait);
  return pool.find((s) => !!s.cut === !!cut) || pool[0] || null;
}

/* Field kinds: sku (with auto-lookup), text, money, percent, int, image,
   dates, check, textarea. `show` may hide a field per spec state. */
const F = {
  sku:    { key: "sku", kind: "sku", label: "SKU / item number", help: "Type or paste — price, name & photo auto-fill from acehardware.com" },
  name:   { key: "name", kind: "text", label: "Product name", multiline: true },
  detail: { key: "detail", kind: "text", label: "Detail line (brand · size · model)", optional: true },
  price:  { key: "price", kind: "money", label: "Price" },
  regPrice: { key: "regPrice", kind: "money", label: "Regular price", optional: true },
  savings:  { key: "savings", kind: "money", label: "Savings amount" },
  percent:  { key: "percent", kind: "percent", label: "Percent off" },
  qty2:   { key: "qty", kind: "int", label: "How many", def: 2 },
  unit:   { key: "unit", kind: "text", label: "Unit (optional — each, /ft, /gal)", optional: true },
  image:  { key: "image", kind: "image", label: "Product photo" },
  dates:  { key: "dates", kind: "dates", label: "Sale dates", help: "Prints as a red pill in the corner. Leave blank for none." },
  upTo:   { key: "upTo", kind: "check", label: "Show “UP TO” above the percent" },
  category: { key: "category", kind: "text", label: "Category name (e.g. HAND TOOLS)", multiline: true },
  message:  { key: "message", kind: "textarea", label: "Message" },
  barcode:  { key: "barcode", kind: "check", label: "Print a scannable SKU barcode (Code 128)" },
  qr:       { key: "qr", kind: "check", label: "Print a QR code to this product on acehardware.com" },
};

const SIGN_TYPES = [
  {
    id: "regular", hideable: ["logo", "image", "name", "detail", "price", "sku"], group: "Price & Promo", label: "Standard",
    note: "The everyday price, with a photo",
    fields: [F.sku, F.name, F.detail, F.price, F.unit, F.image],
    render: (spec, w, h) => AceRenderers.regular(spec, w, h),
    sample: { name: "DeWalt 20V MAX Drill/Driver Kit", price: "129.00", sku: "2837301" },
  },
  {
    id: "sale", hideable: ["logo", "image", "name", "detail", "price", "regPrice", "sku"], group: "Price & Promo", label: "Sale",
    note: "The item is on sale (shows the regular price crossed out)",
    fields: [F.sku, F.name, F.detail, Object.assign({}, F.price, { label: "Sale price" }), F.regPrice, F.unit, F.image, F.dates],
    scaleLabels: { price: "Prices" },
    render: (spec, w, h) => AceRenderers.sale(spec, w, h),
    sample: { name: "Scotts Turf Builder 5M", price: "19.99", regPrice: "24.99", sku: "7135975" },
  },
  {
    id: "percent_off", hideable: ["logo", "image", "name", "detail", "sku"], group: "Price & Promo", label: "Percent Off",
    note: "Take a percent off, like 25% off",
    fields: [F.sku, F.name, F.detail, F.percent, F.upTo, F.image, F.dates],
    scaleLabels: { price: "Percent block" },
    render: (spec, w, h) => AceRenderers.percent_off(spec, w, h),
    sample: { name: "All Weber Grill Accessories", percent: "25" },
  },
  {
    id: "bogo_free", hideable: ["logo", "image", "name", "detail", "sku"], group: "Price & Promo", label: "BOGO Free",
    note: "Buy one, get one free",
    fields: [F.sku, F.name, F.detail, F.image, F.dates],
    scaleLabels: { price: "BOGO block" },
    render: (spec, w, h) => AceRenderers.bogo_free(spec, w, h),
    sample: { name: "Ace Wild Bird Food 20 lb." },
  },
  {
    id: "bogo_percent", hideable: ["logo", "image", "name", "detail", "sku"], group: "Price & Promo", label: "BOGO % Off",
    note: "Buy one, get a second one at a percent off",
    fields: [F.sku, F.name, F.detail, F.percent, F.image, F.dates],
    scaleLabels: { price: "BOGO block" },
    render: (spec, w, h) => AceRenderers.bogo_percent(spec, w, h),
    sample: { name: "Milwaukee Hand Tools", percent: "50" },
  },
  {
    id: "two_for", hideable: ["logo", "image", "name", "detail", "sku"], group: "Price & Promo", label: "2 for $X",
    note: "Buy several for one price, like 2 for $10",
    fields: [F.sku, F.name, F.detail, F.qty2, Object.assign({}, F.price, { label: "Price for the group", help: "The total for all of them, e.g. 2 for $9.00." }), F.image, F.dates],
    scaleLabels: { price: "2-for price" },
    render: (spec, w, h) => AceRenderers.two_for(spec, w, h),
    sample: { name: "Rust-Oleum 2X Spray Paint", price: "9.00", qty: 2 },
  },
  {
    id: "instant_savings", hideable: ["logo", "image", "name", "detail", "price", "regPrice", "sku"], group: "Price & Promo", label: "Instant Savings",
    note: "Savings for Ace Rewards members",
    fields: [
      F.sku, F.name, F.detail,
      Object.assign({}, F.price, { label: "Sale price" }),
      F.regPrice,
      Object.assign({}, F.savings, { help: "Fills in by itself from the two prices. Type over it to use your own amount." }),
      F.image, F.dates,
    ],
    scaleLabels: { price: "Savings block" },
    render: (spec, w, h) => AceRenderers.instant_savings(spec, w, h),
    sample: { name: "Craftsman 230-pc Mechanics Set", price: "99.00", regPrice: "129.00", savings: "30" },
  },
  {
    id: "buy_get_off", hideable: ["logo", "image", "name", "detail", "sku"], group: "Price & Promo", label: "Buy 2 Get $X Off",
    note: "Buy two (or more) and get dollars off",
    fields: [F.sku, F.name, F.detail, F.qty2, Object.assign({}, F.savings, { label: "Dollars off", help: "Taken off when they buy that many." }), F.image, F.dates],
    scaleLabels: { price: "Offer block" },
    render: (spec, w, h) => AceRenderers.buy_get_off(spec, w, h),
    sample: { name: "Clark+Kensington Paint Gallons", qty: 2, savings: "10" },
  },
  {
    // 6.0 promotion designer: any buy-this-get-that deal from three plain
    // choices (see promo.js). `when` shows a field only while the deal
    // uses it; the form rebuilds when a choice changes.
    id: "promo", hideable: ["logo", "image", "name", "detail", "sku"], group: "Price & Promo", label: "Deal Builder",
    note: "Buy this, get that: build any promotion",
    fields: [
      { key: "summary", kind: "dealSummary" },
      { key: "mode", kind: "seg", label: "1 · The customer buys", def: "item", options: [
        { value: "item", label: "One kind of item" },
        { value: "items", label: "Different items together" },
        { value: "spend", label: "A dollar amount" },
      ] },
      Object.assign({}, F.sku, { when: (s) => s.mode === "item" }),
      Object.assign({}, F.name, { when: (s) => s.mode === "item" }),
      { key: "buyQty", kind: "int", label: "How many they buy", def: 1, min: 1, max: 99, when: (s) => s.mode === "item" },
      { key: "buyItems", kind: "dealItems", label: "The items they buy together", min: 2, max: 4, when: (s) => s.mode === "items" },
      { key: "spend", kind: "money", label: "They spend at least", when: (s) => s.mode === "spend" },
      Object.assign({}, F.name, { label: "On what? (optional, like All Weber grills)", multiline: false, optional: true, when: (s) => s.mode === "spend" }),
      { key: "getKind", kind: "seg", label: "2 · They get", def: "free", options: (s) => [
        { value: "free", label: "Something free" },
        { value: "pct", label: "A percent off" },
        { value: "off", label: "Dollars off" },
      ].concat(s.mode === "spend" ? [] : [{ value: "price", label: "A special price" }]) },
      { key: "getWhat", kind: "seg", label: "On what?", when: (s) => promoWhatChoices(s.mode, s.getKind).length > 1, options: (s) => promoWhatChoices(s.mode, s.getKind).map((v) => ({
        value: v,
        label: v === "deal" ? (s.mode === "items" ? "These items" : s.buyQty > 1 ? "Those items" : "This item") : v === "same" ? "Another one of it" : "A different item",
      })) },
      { key: "getQty", kind: "int", label: "How many they get", def: 1, min: 1, max: 99, when: (s) => s.getWhat !== "deal" },
      Object.assign({}, F.percent, { when: (s) => s.getKind === "pct" }),
      Object.assign({}, F.savings, { label: "Dollars off", when: (s) => s.getKind === "off" }),
      Object.assign({}, F.price, { label: "Special price", when: (s) => s.getKind === "price" }),
      { key: "getItems", kind: "dealItems", label: "The item they get", min: 1, max: 3, when: (s) => s.getWhat === "other" },
      { key: "limit", kind: "text", label: "3 · Limit (optional)", optional: true, placeholder: "Like: Limit 2 per customer", chips: ["Limit 1 per customer", "Limit 2 per customer", "While supplies last"] },
      { key: "note", kind: "text", label: "Fine print (optional)", optional: true, placeholder: "Like: Of equal or lesser value" },
      Object.assign({}, F.detail, { when: (s) => s.mode === "item" }),
      Object.assign({}, F.image, { when: (s) => s.mode === "item" }),
      F.dates,
    ],
    scaleLabels: { price: "The offer", image: "Photos" },
    render: (spec, w, h) => AceRenderers.promo(spec, w, h),
    sample: { name: "Ace Wild Bird Food 20 lb.", mode: "item", buyQty: 2, getKind: "free", getWhat: "same", getQty: 1 },
  },
  {
    id: "was_now", hideable: ["logo", "image", "name", "detail", "sku"], group: "Price & Promo", label: "This Unit Only Clearance",
    note: "One marked-down unit, with was and now prices",
    fields: [
      F.sku, F.name, F.detail,
      Object.assign({}, F.regPrice, { label: "Was price", optional: false }),
      Object.assign({}, F.price, { label: "Now price" }),
      { key: "unitOnly", kind: "check", label: "Show “THIS UNIT ONLY”", def: true },
      F.image, F.dates,
    ],
    scaleLabels: { price: "Was / now prices" },
    render: (spec, w, h) => AceRenderers.was_now(spec, w, h),
    sample: { name: "Weber Spirit E-325 Gas Grill", regPrice: "549.00", price: "399.00", unitOnly: true },
  },
  {
    id: "final_sale", hideable: ["logo", "image", "name", "detail", "price", "sku"], group: "Price & Promo", label: "Final Sale",
    note: "Last chance price, no returns",
    fields: [
      F.sku, F.name, F.detail,
      Object.assign({}, F.price, { label: "Final price" }),
      { key: "note", kind: "text", label: "Fine print (small line)", def: "*No returns" },
      F.image, F.dates,
    ],
    render: (spec, w, h) => AceRenderers.final_sale(spec, w, h),
    sample: { name: "Char-Broil Performance 4-Burner Grill", price: "249.00", note: "*No returns" },
  },
  {
    id: "your_choice", hideable: ["logo", "image", "name", "detail", "sku"], group: "Price & Promo", label: "Your Choice",
    note: "Pick any item from a group for one price",
    fields: [F.sku, F.name, F.detail, F.price, F.image, F.dates],
    scaleLabels: { price: "Price circle" },
    render: (spec, w, h) => AceRenderers.your_choice(spec, w, h),
    sample: { name: "Assorted Hand Trowels & Cultivators", price: "5.00" },
  },
  {
    id: "under_amount", hideable: ["logo"], group: "Price & Promo", label: "Under $X",
    note: "A whole group of items under a price, like under $10",
    fields: [F.category, Object.assign({}, F.price, { label: "Under this amount" }), F.dates],
    scaleLabels: { price: "Under $ block" },
    render: (spec, w, h) => AceRenderers.under_amount(spec, w, h),
    sample: { category: "STOCKING STUFFERS", price: "10" },
  },
  {
    // Merged Large Text + Text Only: one big-text sign with a style
    // selector. "priced" = giant name with a price (and optional photo);
    // "message" = a message sign with an optional small line, no price.
    // Fields tagged with `modes` show only in the matching style.
    id: "big_text", hideable: ["logo", "image", "price", "sku"], group: "Specialty", label: "Big Text",
    note: "Big words, with or without a price",
    fields: [
      { key: "mode", kind: "seg", label: "Style", def: "priced", options: [
        { value: "priced", label: "Text + price" },
        { value: "message", label: "Message only" },
      ] },
      Object.assign({}, F.sku, { modes: ["priced"] }),
      Object.assign({}, F.name, { label: "Big text", modes: ["priced", "message"] }),
      Object.assign({}, F.price, { modes: ["priced"] }),
      Object.assign({}, F.image, { modes: ["priced"] }),
      Object.assign({}, F.detail, { label: "Small line underneath", modes: ["message"] }),
      Object.assign({}, F.dates, { label: "Dates", modes: ["priced", "message"] }),
    ],
    render: (spec, w, h) => AceRenderers.big_text(spec, w, h),
    sample: { name: "PROPANE REFILLS", price: "17.99", mode: "priced" },
  },
  {
    id: "stihl_clearance", noLogo: true, hideable: ["image", "sku"], group: "Specialty", label: "STIHL Clearance",
    note: "A STIHL unit on clearance",
    fields: [
      { key: "mode", kind: "seg", label: "Pricing", def: "now", options: [
        { value: "now", label: "Clearance price" },
        { value: "wasnow", label: "Was / Now" },
      ] },
      F.sku,
      Object.assign({}, F.name, { label: "Machine / model" }),
      Object.assign({}, F.regPrice, { label: "Was price", modes: ["wasnow"] }),
      Object.assign({}, F.price, { label: "Clearance price" }),
      F.image, F.dates,
    ],
    scaleLabels: { price: "Clearance price" },
    render: (spec, w, h) => AceRenderers.stihl_clearance(spec, w, h),
    sample: { name: "STIHL MS 271 Farm Boss", price: "399.00", regPrice: "479.00", mode: "wasnow" },
  },
  {
    // STIHL Product: everything a STIHL machine or part needs on one sign —
    // a price per setup (bar length, kit), the bar & chain it runs, and what
    // it fits / works with. A STIHL lookup fills it all (stihl.js).
    id: "stihl_product", noLogo: true, hideable: ["image", "barChain", "fits", "sku"], group: "Specialty", label: "STIHL Product",
    note: "A STIHL item with its prices, bar and chain",
    fields: [
      Object.assign({}, F.sku, { label: "SKU, STIHL part # or model", help: "Ace SKU, STIHL part number, UPC or a model like MS 271 — prices, bar & chain and what fits fill in from STIHL" }),
      Object.assign({}, F.name, { label: "Machine / product name" }),
      { key: "setups", kind: "setups", label: "Prices on this sign" },
      Object.assign({}, F.detail, { label: "Features line (power · weight · run time)" }),
      { key: "barChain", kind: "textarea", label: "Bar & chain box", optional: true, help: "One line each. Leave blank for no box." },
      { key: "fitsTitle", kind: "seg", label: "Second box title", def: "fits", options: [
        { value: "fits", label: "Fits" },
        { value: "works", label: "Works with" },
        { value: "comes", label: "Comes with" },
      ] },
      { key: "fits", kind: "textarea", label: "Fits / works with box", optional: true, help: "Models it fits, or accessories that go with it. Leave blank for no box." },
      F.image, F.dates,
    ],
    scaleLabels: { price: "Prices" },
    extraScales: [["detail", "Features line"], ["info", "Bar, chain & fits boxes"]],
    render: (spec, w, h) => AceRenderers.stihl_product(spec, w, h),
    sample: {
      name: "STIHL MS 271 FARM BOSS®", sku: "",
      detail: "3.5 bhp · 50.2 cc · 12.3 lbs.",
      setups: [{ on: true, label: '18" bar', price: "529.99", sale: "" }, { on: true, label: '20" bar', price: "539.99", sale: "" }],
      barChain: '18" bar $58.99 · 23 RM3 74 chain $36.99\n20" bar $64.99 · 23 RM3 81 chain $39.99',
      fitsTitle: "works",
      fits: 'Also takes 16", 18", 20" bars\nBar & Chain Kit 16" $89.99',
    },
  },
  {
    id: "arrow_up", family: "arrow", dir: "up", hideable: ["logo", "image", "name", "detail", "price", "sku"], group: "Product Pointers", label: "Arrow Up",
    note: "Standard price + big arrow up to the product",
    fields: [F.sku, F.name, F.detail, F.price, F.unit, F.image],
    render: (spec, w, h) => AceRenderers.arrow_up(spec, w, h),
    sample: { name: "DeWalt 20V MAX Drill/Driver Kit", price: "129.00", sku: "2837301" },
  },
  {
    id: "arrow_down", family: "arrow", dir: "down", hideable: ["logo", "image", "name", "detail", "price", "sku"], group: "Product Pointers", label: "Arrow Down",
    note: "Standard price + big arrow down to the product",
    fields: [F.sku, F.name, F.detail, F.price, F.unit, F.image],
    render: (spec, w, h) => AceRenderers.arrow_down(spec, w, h),
    sample: { name: "DeWalt 20V MAX Drill/Driver Kit", price: "129.00", sku: "2837301" },
  },
  {
    id: "arrow_left", family: "arrow", dir: "left", hideable: ["logo", "image", "name", "detail", "price", "sku"], group: "Product Pointers", label: "Arrow Left",
    note: "Standard price + big arrow left to the product",
    fields: [F.sku, F.name, F.detail, F.price, F.unit, F.image],
    render: (spec, w, h) => AceRenderers.arrow_left(spec, w, h),
    sample: { name: "DeWalt 20V MAX Drill/Driver Kit", price: "129.00", sku: "2837301" },
  },
  {
    id: "arrow_right", family: "arrow", dir: "right", hideable: ["logo", "image", "name", "detail", "price", "sku"], group: "Product Pointers", label: "Arrow Right",
    note: "Standard price + big arrow right to the product",
    fields: [F.sku, F.name, F.detail, F.price, F.unit, F.image],
    render: (spec, w, h) => AceRenderers.arrow_right(spec, w, h),
    sample: { name: "DeWalt 20V MAX Drill/Driver Kit", price: "129.00", sku: "2837301" },
  },
  {
    // Multi Product: 2–8 standard signs tiled on one Sign Holder 11×7
    // sheet under a single Ace logo. spec.products = [{typeId, spec}] — every product is a complete
    // sign of its own type (SKU, photo, dates, hides, element sizes) drawn
    // by that type's own renderer inside its cell, so a 2-for, a regular
    // price, a sale and a percent-off can share one holder. Pinned to the
    // 11×7 holder: the cell layout is designed for that sheet.
    id: "multi", hideable: ["logo"], group: "Specialty", label: "Multi Product",
    note: "2 to 8 items on one 11×7 sign",
    sizes: ["holder-11x7"], defaultSize: "holder-11x7",
    fields: [{ key: "products", kind: "products", label: "Products" }],
    render: (spec, w, h) => AceRenderers.multi(spec, w, h),
    sample: { products: [] }, // filled in by applyTemplateProduct
  },
];

const typeById = (id) => SIGN_TYPES.find((t) => t.id === id) || null;

/* Sign families: types that are one sign to the user but stay separate
   ids in saved data (so queues, batches, history and store sync from
   older versions keep working). The four pointer arrows are one "Arrow"
   sign with a direction picker. The nav and gallery show one entry per
   family — its first member — and the editor switches members in place. */
/* 6.0: these three still open, print, bulk-add and sit in Multi Product
   signs exactly as before, but the menus offer the Deal Builder instead
   (it makes the same signs and every variation of them). */
const LEGACY_MENU_TYPES = new Set(["bogo_free", "bogo_percent", "buy_get_off"]);
const SIGN_FAMILIES = {
  arrow: { label: "Arrow Sign", note: "A price with a big arrow pointing at the item", pick: "Arrow points",
    members: [["arrow_up", "↑ Up"], ["arrow_down", "↓ Down"], ["arrow_left", "← Left"], ["arrow_right", "→ Right"]] },
};
/* The types to list in the nav/gallery: one per family. */
function menuTypes() {
  const seen = new Set();
  return SIGN_TYPES.filter((t) => {
    if (LEGACY_MENU_TYPES.has(t.id)) return false;
    if (!t.family) return true;
    if (seen.has(t.family)) return false;
    seen.add(t.family);
    return true;
  });
}
const menuLabel = (t) => (t.family ? SIGN_FAMILIES[t.family].label : t.label);
const menuNote = (t) => (t.family ? SIGN_FAMILIES[t.family].note : t.note);

/* ---------- Multi Product helpers ----------
   Shared by the editor (cards), the validator, and the renderer so the
   three can never disagree about what a product list looks like. */
const MULTI_MIN_PRODUCTS = 2, MULTI_MAX_PRODUCTS = 8;

/* Sign types a Multi Product cell may use: every standard type. */
function multiChildTypes() {
  // the STIHL sign's price table and info boxes need a sign of their own,
  // and so do the Deal Builder's item rows
  return SIGN_TYPES.filter((t) => t.id !== "multi" && t.id !== "stihl_product" && t.id !== "promo");
}

/* 5.2: a STIHL Product sign can't sit in a Multi Product cell (its price
   table and boxes need a whole sign). Carried into Multi, it becomes a
   Regular Price product — or a Sale one when its first price row has a
   promo — keeping the SKU, name, features line and photo. */
function stihlToMultiProduct(spec) {
  const s = Object.assign({}, spec || {});
  const rows = Array.isArray(s.setups) ? s.setups : [];
  const row = rows.find((r) => r && r.on !== false && String(r.price || "").trim());
  const reg = row ? String(row.price).trim() : String(s.price || "").trim();
  const promo = row ? String(row.sale || "").trim() : "";
  for (const k of ["setups", "barChain", "fits", "fitsTitle"]) delete s[k];
  if (promo && reg) return { typeId: "sale", spec: Object.assign(s, { price: promo, regPrice: reg }) };
  return { typeId: "regular", spec: Object.assign(s, { price: reg }) };
}

/* The renderable products of a multi spec: {typeId, spec} pairs with a
   registered (non-multi) type, capped at the sheet's maximum. Unknown
   types fall back to Regular Price rather than dropping the product. */
function normalizeMultiProducts(spec) {
  const list = spec && Array.isArray(spec.products) ? spec.products : [];
  return list
    .filter((p) => p && typeof p === "object")
    .slice(0, MULTI_MAX_PRODUCTS)
    .map((p) => {
      const spec = p.spec && typeof p.spec === "object" ? p.spec : {};
      if (p.typeId === "stihl_product") return stihlToMultiProduct(spec);
      return { typeId: typeById(p.typeId) && p.typeId !== "multi" ? p.typeId : "regular", spec };
    });
}

/* Every sign type that shows a SKU can also print it as a barcode, and a
   QR code linking customers to the product page (reviews, online order). */
for (const t of SIGN_TYPES) {
  if (t.fields.some((f) => f.kind === "sku")) t.fields.push(F.barcode, F.qr);
}

/* ---------- gallery template product ----------
   Gallery/nav thumbnails render with a real product so previews show an
   actual photo. Default template SKU 81995 (Ace Premium Wild Bird Food
   20 lb); a live lookup at launch swaps in the real store photo/price and
   caches it. This fallback keeps thumbnails working offline. */
const TEMPLATE_FALLBACK = {
  sku: "81995",
  name: "Ace Premium Wild Bird Food 20 lb",
  price: "12.99",
  salePrice: "",
  image: "img/template_product.png",
};

function applyTemplateProduct(p) {
  const price = parseFloat(p.price) || 12.99;
  const sale = parseFloat(p.salePrice) || null;
  const onSale = sale != null && sale < price;
  const now = (onSale ? sale : price).toFixed(2);
  const was = (onSale ? price : Math.max(price + 1, price * 1.25)).toFixed(2);
  const base = { name: p.name, image: p.image, sku: p.sku };
  const set = (id, extra) => {
    const t = typeById(id);
    if (t) t.sample = Object.assign({}, base, extra);
  };
  set("regular", { price: price.toFixed(2) });
  set("sale", { price: now, regPrice: was });
  set("percent_off", { percent: "25" });
  set("bogo_free", {});
  set("promo", { mode: "item", buyQty: 2, getKind: "free", getWhat: "same", getQty: 1 });
  set("bogo_percent", { percent: "50" });
  set("two_for", { qty: 2, price: Math.max(1, Math.round(price * 0.8)) + ".00" });
  set("instant_savings", { price: now, regPrice: was, savings: String(Math.max(1, Math.round(was - now))) });
  set("buy_get_off", { qty: 2, savings: "10" });
  set("your_choice", { price: price.toFixed(2) });
  set("was_now", { price: now, regPrice: was, unitOnly: true });
  set("final_sale", { price: now, note: "*No returns" });
  set("big_text", { price: price.toFixed(2), mode: "priced" });
  for (const d of ["up", "down", "left", "right"]) set("arrow_" + d, { price: price.toFixed(2) });
  // the gallery's multi sample is the canonical mix: 2-for, regular, sale,
  // percent-off — four styles on one holder
  const sub = (extra) => Object.assign({}, base, extra);
  set("multi", {
    products: [
      { typeId: "two_for", spec: sub({ qty: 2, price: Math.max(1, Math.round(price * 0.8)) + ".00" }) },
      { typeId: "regular", spec: sub({ price: price.toFixed(2) }) },
      { typeId: "sale", spec: sub({ price: now, regPrice: was }) },
      { typeId: "percent_off", spec: sub({ percent: "25" }) },
    ],
  });
}

applyTemplateProduct(TEMPLATE_FALLBACK);

/* Per-type allowed sizes (a type may restrict SIZES via t.sizes). */
function sizesForType(t) {
  if (t.sizes) return t.sizes.map(sizeById);
  return SIZES;
}

/* ---------- retypable printed words (6.0) ----------
   The fixed words each premade sign prints, as [key, label, original].
   The original may be a function of the spec (BUY TWO GET follows "How
   many"). spec.words[key] replaces one; blank puts the original back.
   `long: true` words are several lines (one per line in a text box). */
const SIGN_WORDS = {
  sale: [["sale", "Black tag", "SALE"], ["each", "Word under the cents", "each"], ["reg", "Before the regular price", "REG."]],
  percent_off: [["upTo", "Line above the percent", "UP TO"], ["off", "After the percent", "OFF"]],
  bogo_free: [["buy", "First line", "BUY ONE"], ["get", "Second line", "GET ONE"], ["free", "Big word", "FREE"]],
  bogo_percent: [["buy", "First line", "BUY ONE"], ["get", "Second line", "GET ONE"], ["off", "After the percent", "OFF"]],
  two_for: [["sale", "Black tag", "SALE"]],
  instant_savings: [["rewards", "Top line", "ACE REWARDS EXCLUSIVE*"], ["save", "Save word", "SAVE"], ["instantly", "Under the save word", "INSTANTLY"],
    ["each", "Word under the cents", "each"], ["reg", "Before the regular price", "REG."]],
  buy_get_off: [["buyGet", "Top line", (s) => `BUY ${({ 2: "TWO", 3: "THREE", 4: "FOUR", 5: "FIVE" })[parseInt(s.qty, 10)] || String(s.qty || "TWO")} GET`], ["off", "After the amount", "OFF"]],
  was_now: [["unitOnly", "Black tag", "THIS UNIT ONLY"], ["was", "Before the old price", "WAS"], ["now", "Before the new price", "NOW"], ["noReturns", "Small line at the bottom", "No returns"]],
  final_sale: [["final", "First big word", "FINAL"], ["sale", "Second big word", "SALE"], ["each", "Word under the cents", "each"]],
  your_choice: [["your", "First line in the circle", "YOUR"], ["choice", "Second line in the circle", "CHOICE"]],
  under_amount: [["under", "Middle word in the circle", "UNDER"]],
  stihl_clearance: [["banner", "Red banner", "STIHL CLEARANCE"], ["was", "Before the old price", "WAS"], ["now", "Before the new price", "NOW"],
    ["policy", "Small print at the bottom (one line each)", () => STIHL_POLICY.join("\n"), { long: true }]],
  stihl_product: [["brand", "Orange band", "STIHL"], ["barChainTitle", "First box title", "BAR & CHAIN"],
    ["fitsBoxTitle", "Second box title", (s) => STIHL_FITS_TITLES[s.fitsTitle] || "FITS"]],
};
function signWords(typeId, spec) {
  const list = SIGN_WORDS[typeId] || (typeof promoWords === "function" && typeId === "promo" ? promoWords(spec || {}) : []);
  return list.map(([key, label, def, o]) => ({ key, label, def: typeof def === "function" ? def(spec || {}) : def, long: !!(o && o.long) }));
}
/* Set or clear one retyped word on a spec (blank or the original = clear). */
function setSignWord(typeId, spec, key, value) {
  const w = signWords(typeId, spec).find((x) => x.key === key);
  const v = String(value == null ? "" : value).trim();
  const words = Object.assign({}, spec.words);
  if (!v || (w && v === w.def)) delete words[key]; else words[key] = v;
  if (Object.keys(words).length) spec.words = words; else delete spec.words;
}

/* ---------- per-field visibility toggles ----------
   Each sign type lists its hideable elements; hiding one blanks the
   matching field on the render spec so the layout reflows around it. */
const TOGGLE_DEFS = {
  logo: { label: "Ace logo", apply: (s) => { s.showLogo = false; } },
  image: { label: "Photo", apply: (s) => { s.image = null; } },
  name: { label: "Name", apply: (s) => { s.name = ""; } },
  detail: { label: "Detail line", apply: (s) => { s.detail = ""; } },
  price: { label: "Price", apply: (s) => { s.price = ""; } },
  regPrice: { label: "Reg price", apply: (s) => { s.regPrice = ""; } },
  sku: { label: "SKU", apply: (s) => { s.sku = ""; } },
  barChain: { label: "Bar & chain box", apply: (s) => { s.barChain = ""; } },
  fits: { label: "Fits box", apply: (s) => { s.fits = ""; } },
};

function togglesForType(t) {
  return (t.hideable || []).map((k) => ({ key: k, label: TOGGLE_DEFS[k].label }));
}

/* ---------- per-element size sliders ----------
   Each sign type exposes a size slider per major element. The factors
   live on the spec (spec.scale = {key: 0.5–1.6}, 1 = automatic); the
   renderers treat them as preferences and re-balance the layout so a
   boosted element squeezes its neighbors instead of overlapping them. */
const SCALE_DEFS = {
  logo: "Ace logo",
  image: "Photo",
  name: "Name",
  price: "Price / promo",
  detail: "Small line",
  footer: "SKU & footer",
  info: "Info boxes",
};

function scalablesForType(t) {
  // a Multi Product sign's only element of its own is the one sheet logo —
  // each product keeps its own layout on its own sign type
  if (t.id === "multi") return [{ key: "logo", label: SCALE_DEFS.logo }];
  const has = (k) => t.fields.some((f) => f.key === k);
  const keys = t.noLogo ? [] : ["logo"];
  if (has("image")) keys.push("image");
  if (has("name")) keys.push("name");
  keys.push("price"); // every type draws a price/promo block
  if (has("sku")) keys.push("footer");
  const own = t.scaleLabels || {};
  const out = keys.map((k) => ({ key: k, label: own[k] || (k === "price" ? "Price" : SCALE_DEFS[k]) }));
  for (const [k, label] of t.extraScales || []) out.push({ key: k, label });
  return out;
}

function applyHiddenFields(spec, hide) {
  for (const k of Object.keys(hide || {})) {
    if (hide[k] && TOGGLE_DEFS[k]) TOGGLE_DEFS[k].apply(spec);
  }
  return spec;
}
