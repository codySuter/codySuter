/* ============================================================
   Promotion designer (6.0): one sign type, "promo", that builds any
   buy-this-get-that deal from three plain choices.

     spec.mode     what the customer buys
                   "item"  one kind of item (spec.buyQty of it; the
                           product is the sign's own sku/name/image)
                   "items" different items together (spec.buyItems)
                   "spend" a dollar amount (spec.spend)
     spec.getKind  what they get: "free" | "pct" | "off" | "price"
     spec.getWhat  on what: "deal" (the purchase itself), "same"
                   (another of the same item), "other" (a different
                   item: spec.getItems)
     spec.getQty, spec.percent, spec.savings, spec.price
     spec.limit, spec.note   optional limit line and fine print

   promoText() turns those into the words the sign prints; the sign
   lays itself out from them. Every printed word can be retyped
   (spec.words.line1 / line2 / hero / off — see wd()).
   Classic script sharing globals; loaded after render-ace.js.
   ============================================================ */
"use strict";

const PROMO_NUM = ["ZERO", "ONE", "TWO", "THREE", "FOUR", "FIVE", "SIX", "SEVEN", "EIGHT", "NINE", "TEN"];
const promoNum = (n) => PROMO_NUM[n] || String(n);
const PROMO_BUY_MAX = 4, PROMO_GET_MAX = 3;

/* Which "on what" choices make sense for a buy part + get part. */
function promoWhatChoices(mode, getKind) {
  if (mode === "spend") return getKind === "free" ? ["other"] : ["deal"];
  if (mode === "items") return getKind === "free" ? ["other"] : ["deal", "other"];
  if (getKind === "free") return ["same", "other"];
  if (getKind === "price") return ["deal", "other"];
  return ["deal", "same", "other"];
}

/* Fill in defaults and repair combinations that can't be (a "special
   price" on a spend-$N deal). Mutates and returns the spec. Cheap and
   idempotent: the form and the renderer both call it. */
function promoNormalize(spec) {
  if (!["item", "items", "spend"].includes(spec.mode)) spec.mode = "item";
  if (!["free", "pct", "off", "price"].includes(spec.getKind)) spec.getKind = "free";
  if (spec.mode === "spend" && spec.getKind === "price") spec.getKind = "off";
  const ok = promoWhatChoices(spec.mode, spec.getKind);
  if (!ok.includes(spec.getWhat)) spec.getWhat = ok[0];
  const clampInt = (v, lo, hi, d) => { const n = parseInt(v, 10); return isNaN(n) ? d : Math.max(lo, Math.min(hi, n)); };
  spec.buyQty = clampInt(spec.buyQty, 1, 99, 1);
  spec.getQty = clampInt(spec.getQty, 1, 99, 1);
  return spec;
}

const promoItems = (list) => (Array.isArray(list) ? list : []).filter((x) => x && (String(x.name || "").trim() || x.image));

/* Does this deal show a row of item pictures (several items, or a
   different item to get) instead of one product photo? */
function promoUsesStrip(spec) {
  return spec.mode === "items" || spec.getWhat === "other";
}

function promoAmount(v) {
  const s = String(v == null ? "" : v).replace(/[^0-9.]/g, "");
  if (!s) return null;
  const n = parseFloat(s);
  if (isNaN(n)) return null;
  // never round an offer: $7.50 stays $7.50, whole dollars stay bare
  return "$" + (Number.isInteger(n) ? String(n) : n.toFixed(2));
}

/* The words a deal prints, before any retyping:
   { lines: [first, second?], hero: {kind:"word", text} |
     {kind:"block", big, small, field} | {kind:"price"}, summary } */
function promoText(specIn) {
  const s = promoNormalize(Object.assign({}, specIn));
  const pct = String(s.percent || "").trim() ? String(parseInt(s.percent, 10) || 0) + "%" : "__%";
  const off = promoAmount(s.savings) || "$__";
  const spend = promoAmount(s.spend) || "$__";
  const price = String(s.price || "").trim() ? fmtMoney(s.price) : "$__";
  const nBuy = s.mode === "items" ? Math.max(2, promoItems(s.buyItems).length) : s.buyQty;
  const together = nBuy === 2 ? "BOTH" : "ALL " + promoNum(nBuy);
  const buyLine = s.mode === "spend" ? `SPEND ${spend}` : s.mode === "items" ? `BUY ${together}` : `BUY ${s.buyQty === 1 && s.getWhat === "other" ? "THIS" : promoNum(s.buyQty)}`;
  const buySay = s.mode === "spend" ? `Spend ${spend}` : s.mode === "items" ? `Buy ${together.toLowerCase()}` : `Buy ${s.buyQty}`;
  const getN = s.getWhat === "other" ? (s.getQty === 1 ? "THIS" : promoNum(s.getQty)) : promoNum(s.getQty);
  const getSay = s.getWhat === "other" ? (s.getQty === 1 ? "this" : `${s.getQty} of these`) : String(s.getQty);
  let lines, hero, summary;
  if (s.getKind === "free") {
    lines = [buyLine, `GET ${getN}`];
    hero = { kind: "word", text: "FREE" };
    summary = `${buySay}, get ${getSay} free.`;
  } else if (s.getWhat === "deal") {
    const single = s.mode === "item" && s.buyQty === 1;
    if (s.getKind === "price") {
      lines = [single ? "SPECIAL PRICE" : `${buyLine} FOR`];
      hero = { kind: "price" };
      summary = single ? `Special price ${price}.` : `${buySay} for ${price}.`;
    } else if (s.getKind === "pct") {
      lines = single ? [] : s.mode === "item" ? [`${buyLine} GET`] : [buyLine, "GET"];
      hero = { kind: "block", big: pct, small: "OFF", field: "percent" };
      summary = single ? `${pct} off.` : `${buySay}, get ${pct} off.`;
    } else {
      lines = single ? ["SAVE"] : s.mode === "item" ? [`${buyLine} GET`] : [buyLine, "SAVE"];
      hero = { kind: "block", big: off, small: single || s.mode !== "item" ? "" : "OFF", field: "savings" };
      summary = single ? `Save ${off}.` : `${buySay}, save ${off}.`;
    }
  } else {
    // a discount on another one ("same") or on a different item ("other")
    if (s.getKind === "price") {
      lines = [buyLine, `GET ${getN} FOR`];
      hero = { kind: "price" };
      summary = `${buySay}, get ${getSay} for ${price}.`;
    } else {
      lines = [buyLine, `GET ${getN}`];
      hero = s.getKind === "pct" ? { kind: "block", big: pct, small: "OFF", field: "percent" } : { kind: "block", big: off, small: "OFF", field: "savings" };
      summary = `${buySay}, get ${getSay} ${s.getKind === "pct" ? pct : off} off.`;
    }
  }
  return { lines, hero, summary: summary.replace(/__%|\$__/g, "…") };
}

/* The retypable words of a deal sign, for the editor (see signWords). */
function promoWords(spec) {
  const t = promoText(spec);
  const out = [];
  if (t.lines[0] != null) out.push(["line1", "First line", t.lines[0]]);
  if (t.lines[1] != null) out.push(["line2", "Second line", t.lines[1]]);
  if (t.hero.kind === "word") out.push(["hero", "Big word", t.hero.text]);
  if (t.hero.kind === "block" && t.hero.small) out.push(["off", "After the amount", t.hero.small]);
  return out;
}

/* A short name for queue rows and file names. */
function promoTitle(spec) {
  const names = spec.mode === "items" ? promoItems(spec.buyItems).map((x) => x.name).filter(Boolean) : [spec.name].filter(Boolean);
  const what = names.length ? names.join(" + ") + " · " : "";
  return what + promoText(spec).summary.replace(/\.$/, "");
}

/* The tag a "get" item wears in the picture row. */
function promoGetTag(spec) {
  const s = promoNormalize(Object.assign({}, spec));
  if (s.getKind === "free") return wd(spec, "hero", "FREE");
  if (s.getKind === "pct") return (String(s.percent || "").trim() ? (parseInt(s.percent, 10) || 0) + "%" : "__%") + " OFF";
  if (s.getKind === "off") return (promoAmount(s.savings) || "$__") + " OFF";
  return String(s.price || "").trim() ? fmtMoney(s.price) : "$__";
}

/* ---------- drawing ---------- */

/* The headline stack — up to two lines, the hero (giant word, red block
   or price block), then the limit line and fine print — centered in a
   box. Text never goes under 7 pt: a line that can't fit is left off. */
function promoHeadline(cx, top, availW, availH, spec) {
  const T = promoText(spec);
  const l1 = T.lines[0] != null ? wd(spec, "line1", T.lines[0]) : "";
  const l2 = T.lines[1] != null ? wd(spec, "line2", T.lines[1]) : "";
  const lines = [[l1, "line1"], [l2, "line2"]].filter((x) => x[0]);
  const limit = String(spec.limit || "").trim();
  const note = String(spec.note || "").trim();
  const tracked = (t, size) => textWidth(t, "RobotoBlack", size) + (t.length - 1) * size * 0.02;
  // sizes as shares of the box height
  let lineSize = availH * (lines.length === 2 ? 0.15 : 0.17);
  for (const [t] of lines) lineSize = Math.min(lineSize, (availW * 0.96) / (tracked(t, 100) / 100));
  lineSize = Math.max(MIN_TEXT, lineSize);
  let limSize = limit ? Math.max(MIN_TEXT, Math.min(availH * 0.075, fitTextSize(limit, "RobotoBold", availH * 0.075, availW * 0.96, 1))) : 0;
  let noteSize = note ? Math.max(MIN_TEXT, Math.min(availH * 0.06, fitTextSize(note, "RobotoMedium", availH * 0.06, availW * 0.96, 1))) : 0;
  if (limit && textWidth(limit, "RobotoBold", limSize) > availW) limSize = 0;
  if (note && textWidth(note, "RobotoMedium", noteSize) > availW) noteSize = 0;
  const gap = Math.max(4, availH * 0.035);
  const fixed = lines.length * lineSize * 1.16 + (limSize ? limSize * 1.5 : 0) + (noteSize ? noteSize * 1.5 : 0);
  const nParts = lines.length + 1 + (limSize ? 1 : 0) + (noteSize ? 1 : 0);
  let heroH = Math.max(20, availH - fixed - gap * (nParts - 1));

  // the hero, measured first so a width-limited one gives its height back
  let hero;
  if (T.hero.kind === "price") {
    const blk = priceBlockMarkup(cx, 0, spec.price, heroH, availW, {});
    hero = { h: blk.h, draw: (y) => priceBlockMarkup(cx, y, spec.price, heroH, availW, {}).markup };
  } else if (T.hero.kind === "word") {
    const word = wd(spec, "hero", T.hero.text);
    const size = Math.min(heroH, ((availW * 0.96) / (textWidth(word, "RobotoBlack", 100) + 2 * (word.length - 1))) * 100);
    hero = { h: size * 0.92, draw: (y) => svgText(cx, y + size * 0.8, word, "RobotoBlack", size, ACE_RED, { letterSpacing: "2", word: "hero" }) };
  } else {
    const small = T.hero.small ? wd(spec, "off", T.hero.small) : "";
    let S = heroH / 1.24;
    const compute = (sz) => {
      const bW = textWidth(T.hero.big, "RobotoBlack", sz);
      const sW = small ? textWidth(small, "RobotoBlack", sz * 0.4) + sz * 0.12 : 0;
      return { w: sz * 0.4 + bW + sW, bW };
    };
    let mtr = compute(S);
    if (mtr.w > availW) { S *= availW / mtr.w; mtr = compute(S); }
    const bh = S * 1.24;
    hero = {
      h: bh,
      draw: (y) => {
        const bx = cx - mtr.w / 2;
        let m = roundRect(bx, y, mtr.w, bh, 0, ACE_RED);
        m += svgText(bx + S * 0.2, y + bh / 2 + S * 0.36, T.hero.big, "RobotoBlack", S, "#fff", { anchor: "start", field: T.hero.field });
        if (small) m += svgText(bx + S * 0.2 + mtr.bW + S * 0.12, y + bh / 2 + S * 0.36, small, "RobotoBlack", S * 0.4, "#fff", { anchor: "start", word: "off" });
        return m;
      },
    };
  }
  const total = fixed + hero.h + gap * (nParts - 1);
  let y = top + Math.max(0, (availH - total) / 2);
  let m = "";
  // like the brand BOGO stack: with a giant red word the second line is
  // red too; over a red block both lines stay black
  lines.forEach(([t, key], i) => {
    const color = T.hero.kind === "word" && i === lines.length - 1 && lines.length === 2 ? ACE_RED : INK;
    m += svgText(cx, y + lineSize * 0.9, t, "RobotoBlack", lineSize, color, { letterSpacing: (lineSize * 0.02).toFixed(2), word: key });
    y += lineSize * 1.16 + gap;
  });
  m += hero.draw(y);
  y += hero.h + gap;
  if (limSize) {
    m += svgText(cx, y + limSize, limit, "RobotoBold", limSize, INK, { field: "limit" });
    y += limSize * 1.5 + gap;
  }
  if (noteSize) m += svgText(cx, y + noteSize, note, "RobotoMedium", noteSize, GRAY11, { field: "note" });
  const leftOff = [];
  if (limit && !limSize) leftOff.push("Limit line");
  if (note && !noteSize) leftOff.push("Fine print");
  return { markup: m, h: availH, leftOff };
}

/* One item in the picture row: its photo with the name underneath. */
async function promoItemTile(item, x, y, w, h, o) {
  const opts = o || {};
  let m = "";
  const name = String(item.name || "").trim();
  let nameFit = null;
  if (name) {
    // with no photo the name is all there is to see: let it be bigger
    const big = !item.image;
    nameFit = fitName(name, Math.max(MIN_TEXT, Math.min(h * (big ? 0.24 : 0.14), w * (big ? 0.2 : 0.13))), w, big ? 3 : 2);
    if (nameFit.lines.length > 3) nameFit.lines = nameFit.lines.slice(0, 3);
  }
  const nameH = nameFit ? nameFit.lines.length * nameFit.size * 1.16 : 0;
  const gap = nameH ? Math.max(3, h * 0.035) : 0;
  const maxImgH = h - nameH - gap;
  let uri = null, iw = 0, ih = 0;
  if (item.image && maxImgH > 14) {
    try {
      uri = await toDataURI(item.image, "jpeg");
      const nat = await imageSize(uri);
      const k = Math.min(w / nat.w, maxImgH / nat.h);
      iw = nat.w * k; ih = nat.h * k;
    } catch (e) { uri = null; iw = ih = 0; } // unreadable photo: the name stands alone
  }
  // the photo and its name sit together, centered in the tile
  const blockH = ih + (ih ? gap : 0) + nameH;
  const y0 = y + Math.max(0, (h - blockH) / 2);
  const box = uri ? { x: x + (w - iw) / 2, y: y0, w: iw, h: ih } : { x, y: y0, w, h: Math.max(nameH, 1) };
  if (uri) m += `<image x="${box.x.toFixed(2)}" y="${box.y.toFixed(2)}" width="${iw.toFixed(2)}" height="${ih.toFixed(2)}" href="${uri}"/>`;
  if (nameFit) {
    let ty = y0 + (ih ? ih + gap : 0) + nameFit.size * 0.86;
    for (const line of nameFit.lines) {
      m += svgText(x + w / 2, ty, line, "RobotoBold", nameFit.size, INK);
      ty += nameFit.size * 1.16;
    }
  }
  const badge = Math.max(MIN_TEXT, Math.min(h * 0.15, w * 0.17));
  if (opts.qty > 1) {
    // "×2" on the photo's top-left corner
    const t = "×" + opts.qty;
    const cw = textWidth(t, "RobotoBlack", badge) + badge * 0.7;
    const bx = Math.max(x, box.x - cw * 0.35), by = uri ? box.y : Math.max(y, box.y - badge * 1.7);
    m += roundRect(bx, by, cw, badge * 1.5, badge * 0.3, INK) + svgText(bx + cw / 2, by + badge * 1.1, t, "RobotoBlack", badge, "#fff");
  }
  if (opts.tag) {
    let ts = badge;
    const tw0 = textWidth(opts.tag, "RobotoBlack", ts) + ts * 0.9;
    if (tw0 > w * 0.7) ts = Math.max(MIN_TEXT, ts * ((w * 0.7) / tw0));
    const cw = textWidth(opts.tag, "RobotoBlack", ts) + ts * 0.9;
    const bx = Math.min(x + w - cw, box.x + box.w - cw * 0.65), by = uri ? box.y : Math.max(y, box.y - ts * 1.8);
    m += roundRect(bx, by, cw, ts * 1.6, ts * 0.3, ACE_RED) + svgText(bx + cw / 2, by + ts * 1.15, opts.tag, "RobotoBlack", ts, "#fff");
  }
  return m;
}

/* The picture row(s): what they buy on top, what they get underneath,
   with a small BUY / GET label on each row and a + between items. */
async function promoStrip(spec, x, y, w, h) {
  const s = promoNormalize(Object.assign({}, spec));
  const main = { name: s.name, image: s.image };
  const buy = s.mode === "items" ? promoItems(s.buyItems).slice(0, PROMO_BUY_MAX) : s.mode === "item" ? [main] : [];
  const get = s.getWhat === "other" ? promoItems(s.getItems).slice(0, PROMO_GET_MAX) : [];
  const rows = [];
  if (buy.length) rows.push({ label: "BUY", items: buy, qty: s.mode === "item" ? s.buyQty : 1, color: INK });
  if (get.length) rows.push({ label: "GET", items: get, qty: s.getQty, color: ACE_RED, tag: promoGetTag(spec) });
  if (!rows.length) return "";
  const gapY = h * 0.05;
  const rowH = (h - gapY * (rows.length - 1)) / rows.length;
  let m = "";
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    const ry = y + r * (rowH + gapY);
    const ls = Math.max(MIN_TEXT, Math.min(rowH * 0.15, w * 0.055));
    const labW = textWidth(row.label, "RobotoBlack", ls) + ls * 0.9;
    m += roundRect(x, ry, labW, ls * 1.55, 0, row.color) + svgText(x + labW / 2, ry + ls * 1.12, row.label, "RobotoBlack", ls, "#fff");
    const n = row.items.length;
    // the tiles get the row's whole height when they clear the label
    // beside them; otherwise they start under it
    const fit = (th) => {
      const plus = n > 1 ? Math.min(th * 0.3, w * 0.07) : 0;
      const tw = Math.min((w - plus * 1.4 * (n - 1)) / n, th * 1.25);
      return { th, plus, tw, used: tw * n + plus * 1.4 * (n - 1) };
    };
    let f = fit(rowH);
    let top = ry;
    if ((w - f.used) / 2 < labW + ls * 0.5) { f = fit(rowH - ls * 1.9); top = ry + ls * 1.9; }
    const { th, plus, tw, used } = f;
    let tx = x + (w - used) / 2;
    for (let i = 0; i < n; i++) {
      m += await promoItemTile(row.items[i], tx, top, tw, th, { qty: row.qty, tag: row.tag });
      tx += tw;
      if (i < n - 1) {
        m += svgText(tx + plus * 0.7, top + th * 0.45 + plus * 0.36, "+", "RobotoBlack", plus, GRAY11);
        tx += plus * 1.4;
      }
    }
  }
  return m;
}

/* The deal sign. One product: the shared product layout (photo, name,
   then the headline where a price would be). Several items, or a
   different item to get: the headline beside (wide) or above (tall) the
   picture rows. */
AceRenderers.promo = async (specIn, Win, Hin) => {
  const spec = promoNormalize(Object.assign({}, specIn));
  if (!promoUsesStrip(spec)) {
    const one = Object.assign({}, spec);
    if (spec.mode === "spend") { one.image = null; one.sku = ""; one.detail = ""; }
    return productSignTemplate(one, Win, Hin, 0.5, (cx, top, availW, availH) => promoHeadline(cx, top, availW, availH, spec));
  }
  const W = Win * PPI, H = Hin * PPI;
  const frame = signFrame(W, H);
  const noLogo = spec.showLogo === false;
  const logoURI = noLogo ? null : await getLogoURI();
  const dates = formatSaleDates(spec.startDate, spec.endDate);
  const header = signHeader(W, H, frame, logoURI, dates, Math.min(Win, Hin) <= 5.6, noLogo, elemScale(spec, "logo"));
  // a one-product deal keeps its SKU line; a set of items has no single SKU
  const footer = skuFooter(W, H, frame, spec.mode === "item" ? spec.sku : "", "", spec.storeLine, spec.mode === "item" && spec.barcode, elemScale(spec, "footer"), spec.mode === "item" ? qrURLFor(spec) : null);
  const cx = W / 2;
  const maxW = W - 2 * frame.margin - 2 * Math.max(10, W * 0.03);
  const left = cx - maxW / 2;
  const top = header.contentTop, bottom = H - frame.margin - footer.reserved;
  const ch = bottom - top;
  const scP = elemScale(spec, "price"), scI = elemScale(spec, "image");
  let mk = frame.markup + header.markup;
  const twoRows = spec.mode !== "spend" && spec.getWhat === "other" && promoItems(spec.getItems).length > 0;
  if (W > H * 1.15 && twoRows) {
    // wide, with a buy row and a get row: pictures on the left, the
    // offer on the right (one row of pictures reads better full width)
    const gap = Math.max(10, maxW * 0.035);
    const stripW = Math.max(maxW * 0.3, Math.min(maxW * 0.62, maxW * 0.46 * scI));
    const headW = maxW - stripW - gap;
    const headH = scP < 1 ? ch * Math.max(0.4, scP) : ch;
    mk += `<g data-elem="image">${await promoStrip(spec, left, top, stripW, ch)}</g>`;
    mk += `<g data-elem="price">${promoHeadline(left + stripW + gap + headW / 2, top + (ch - headH) / 2, headW, headH, spec).markup}</g>`;
  } else {
    const gap = Math.max(8, ch * 0.03);
    let headH = ch * 0.42 * scP, stripH = ch * 0.55 * scI;
    const k = (ch - gap) / (headH + stripH);
    if (k < 1) { headH *= k; stripH *= k; }
    const y0 = top + Math.max(0, (ch - gap - headH - stripH) / 2);
    mk += `<g data-elem="price">${promoHeadline(cx, y0, maxW, headH, spec).markup}</g>`;
    mk += `<g data-elem="image">${await promoStrip(spec, left, y0 + headH + gap, maxW, stripH)}</g>`;
  }
  mk += footer.markup;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${mk}</svg>`;
};

/* ---------- validation helpers (used by editor-assist.js) ---------- */

/* Is field `key` part of this deal as it is set up right now? */
function promoFieldActive(specIn, key) {
  const s = promoNormalize(Object.assign({}, specIn));
  switch (key) {
    case "sku": case "detail": case "image": case "buyQty": return s.mode === "item";
    case "name": return s.mode !== "items";
    case "buyItems": return s.mode === "items";
    case "spend": return s.mode === "spend";
    case "getWhat": return promoWhatChoices(s.mode, s.getKind).length > 1;
    case "getQty": return s.getWhat !== "deal";
    case "getItems": return s.getWhat === "other";
    case "percent": return s.getKind === "pct";
    case "savings": return s.getKind === "off";
    case "price": return s.getKind === "price";
    default: return true;
  }
}

function promoProblems(specIn) {
  const s = promoNormalize(Object.assign({}, specIn));
  const out = [];
  const blank = (k) => !String(s[k] == null ? "" : s[k]).trim();
  if (s.mode === "item" && blank("name")) out.push({ key: "name", msg: "Enter a product name (or look up a SKU)." });
  if (s.mode === "items" && promoItems(s.buyItems).length < 2) out.push({ key: "buyItems", msg: "Add at least two items they buy together." });
  if (s.mode === "spend" && blank("spend")) out.push({ key: "spend", msg: "Enter how much they spend." });
  if (s.getKind === "pct" && blank("percent")) out.push({ key: "percent", msg: "Enter the percent off." });
  if (s.getKind === "off" && blank("savings")) out.push({ key: "savings", msg: "Enter the dollars off." });
  if (s.getKind === "price" && blank("price")) out.push({ key: "price", msg: "Enter the special price." });
  if (s.getWhat === "other" && !promoItems(s.getItems).length) out.push({ key: "getItems", msg: "Add the item they get." });
  return out;
}

/* ---------- the form's own pieces (used by editor-fields.js) ---------- */

/* "This sign says: Buy 2, get 1 free." — kept current as they type. */
function buildDealSummary(host) {
  const box = el("div", "deal-summary");
  box.id = "dealSummary";
  box.setAttribute("aria-live", "polite");
  host.appendChild(box);
  paintDealSummary();
}
let _dealSaid = null; // the last sentence shown, across form rebuilds
function paintDealSummary() {
  const box = $("#dealSummary");
  if (!box) return;
  const say = promoText(App.spec).summary;
  const changed = _dealSaid != null && _dealSaid !== say;
  _dealSaid = say;
  box.innerHTML = `<span class="deal-summary-k">This sign says</span><span class="deal-summary-v">${esc(say)}</span>`;
  // the sentence rolls over when the deal changes, so the eye catches it
  if (changed && previewMotionOK()) { box.classList.remove("said"); void box.offsetWidth; box.classList.add("said"); }
}

/* A list of items, each with its own SKU lookup, name and photo. */
function buildDealItems(f, box, t) {
  const max = f.max || 3, min = f.min || 1;
  if (!Array.isArray(App.spec[f.key])) App.spec[f.key] = [];
  const list = App.spec[f.key];
  while (list.length < min) list.push({ sku: "", name: "", image: null });
  box.appendChild(labelEl(f.label));
  const wrap = el("div", "deal-items");
  wrap.dataset.items = f.key;
  list.forEach((item, i) => {
    const card = el("div", "deal-item");
    card.dataset.item = String(i);
    const thumb = el("button", "deal-item-thumb");
    thumb.type = "button";
    thumb.title = "Click to use your own photo";
    const img = el("img");
    img.alt = "";
    const paintThumb = () => {
      if (item.image) { img.src = item.image; img.style.display = ""; thumb.classList.remove("empty"); }
      else { img.removeAttribute("src"); img.style.display = "none"; thumb.classList.add("empty"); }
    };
    thumb.appendChild(img);
    thumb.appendChild(el("span", "deal-item-ph", "Photo"));
    const file = el("input");
    file.type = "file"; file.accept = "image/*"; file.hidden = true;
    thumb.onclick = () => file.click();
    file.onchange = () => {
      const fl = file.files && file.files[0];
      file.value = "";
      if (!fl) return;
      const r = new FileReader();
      r.onload = async () => { item.image = await downscaleDataURL(r.result, 900, 0.85); paintThumb(); schedulePreview(); };
      r.readAsDataURL(fl);
    };
    paintThumb();
    const col = el("div", "deal-item-fields");
    const sku = inputEl("text", item.sku || "", "SKU (optional) — fills in the name and photo");
    sku.setAttribute("aria-label", `Item ${i + 1} SKU`);
    sku.dataset.itemField = "sku";
    const status = el("div", "lookup-status");
    const name = inputEl("text", item.name || "", "Item name");
    name.setAttribute("aria-label", `Item ${i + 1} name`);
    name.dataset.itemField = "name";
    sku.addEventListener("input", () => { item.sku = sku.value.trim(); });
    attachAutoLookup(sku, status, (res) => {
      item.sku = res.sku || sku.value.trim();
      if (res.name) { item.name = res.name; name.value = res.name; }
      if (res.imageUrl) { item.image = res.imageUrl; paintThumb(); }
      App._lookupGlide = performance.now();
      schedulePreview();
      paintAllFieldMessages();
      flashEls([name], "neutral");
    });
    name.addEventListener("input", () => { item.name = name.value; schedulePreview(); });
    col.appendChild(skuWrap(sku));
    col.appendChild(status);
    col.appendChild(name);
    card.appendChild(thumb);
    card.appendChild(file);
    card.appendChild(col);
    if (list.length > min) {
      const rm = el("button", "q-btn deal-item-rm", "✕");
      rm.type = "button";
      rm.title = "Remove this item";
      rm.setAttribute("aria-label", `Remove item ${i + 1}`);
      rm.onclick = () => { list.splice(i, 1); buildEditorFields(t); schedulePreview(); };
      card.appendChild(rm);
    }
    wrap.appendChild(card);
  });
  box.appendChild(wrap);
  if (list.length < max) {
    const add = el("button", "btn btn-ghost btn-sm deal-item-add", "＋ Add another item");
    add.type = "button";
    add.onclick = () => {
      list.push({ sku: "", name: "", image: null });
      buildEditorFields(t);
      const inp = $(`.deal-items[data-items="${f.key}"] .deal-item:last-child input`);
      if (inp) { inp.focus(); inp.closest(".deal-item").classList.add("field-in"); }
      schedulePreview();
    };
    box.appendChild(add);
  }
}

/* Ready-made deals: the step-by-step picker and the "Start from" row in
   the designer open the same sign with one of these filled in. */
const PROMO_PRESETS = [
  { id: "bogo", label: "Buy one, get one free", set: { mode: "item", buyQty: 1, getKind: "free", getWhat: "same", getQty: 1 } },
  { id: "bogo_pct", label: "Buy one, get one % off", set: { mode: "item", buyQty: 1, getKind: "pct", getWhat: "same", getQty: 1, percent: "50" } },
  { id: "buy_x_get_y", label: "Buy 2, get 1 free", set: { mode: "item", buyQty: 2, getKind: "free", getWhat: "same", getQty: 1 } },
  { id: "dollars_off", label: "Dollars off", set: { mode: "item", buyQty: 1, getKind: "off", getWhat: "deal" } },
  { id: "buy_more_save", label: "Buy 2, get $ off", set: { mode: "item", buyQty: 2, getKind: "off", getWhat: "deal" } },
  { id: "free_gift", label: "Free gift with purchase", set: { mode: "item", buyQty: 1, getKind: "free", getWhat: "other", getQty: 1 } },
  { id: "bundle", label: "Buy these together, get this", set: { mode: "items", getKind: "free", getWhat: "other", getQty: 1 } },
  { id: "spend_save", label: "Spend $, save $", set: { mode: "spend", getKind: "off", getWhat: "deal" } },
];
function applyPromoPreset(spec, id) {
  const p = PROMO_PRESETS.find((x) => x.id === id);
  if (!p) return spec;
  for (const k of ["mode", "buyQty", "getKind", "getWhat", "getQty"]) delete spec[k];
  Object.assign(spec, p.set);
  if (spec.words) for (const k of ["line1", "line2", "hero", "off"]) delete spec.words[k];
  return promoNormalize(spec);
}
