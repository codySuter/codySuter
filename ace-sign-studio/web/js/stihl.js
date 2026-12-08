/* ============================================================
   STIHL Product sign + STIHL lookup helpers.

   A STIHL lookup (Ace SKU, STIHL part number, UPC or a model like
   "MS 271") answers with res.stihl: a price per setup (bar length, kit),
   the bar and chain each setup ships with, accessories that fit, and for
   a bar / chain / attachment the machines it fits. Prices are STIHL MSRP;
   a lower price on stihlusa.com is a STIHL promotion and fills in as the
   setup's sale price.

   The STIHL Product sign shows all of that: a price per setup, a
   BAR & CHAIN box, and a FITS / WORKS WITH box. Everything fills in from
   the lookup and stays editable.
   ============================================================ */
"use strict";

const STIHL_ORANGE = "#F37A1F";
const STIHL_MAX_SETUPS = 6;

/* "18\"" / "C-BE 16\"" / "set with AK 20 Battery and AL 101 charger" ->
   a short row label for the sign. */
function stihlSetupLabel(s) {
  let l = String(s.label || "").trim();
  if (!l || l === "Standard") l = s.barLen ? `${s.barLen} bar` : "Standard";
  else if (/^\d{1,2}"$/.test(l)) l = `${l} bar`;
  l = l.replace(/\bset with\b/i, "Kit with").replace(/\bSET\b/, "Kit").replace(/\bUnit Only\b/i, "Tool only");
  return l.charAt(0).toUpperCase() + l.slice(1);
}

function stihlMoney(v) {
  const n = parseFloat(v);
  return isNaN(n) || n <= 0 ? "" : `$${n.toFixed(2)}`;
}

/* Spec lines -> one short features line: "28.4 cc · 1.27 bhp · 12.8 lbs." */
function stihlFeatureLine(specs) {
  const want = ["Displacement", "Engine Power", "Run time", "Run Time", "Cutting Width", "Weight", "Blade Length", "Air Volume"];
  const out = [];
  for (const key of want) {
    const line = (specs || []).find((s) => s.toLowerCase().startsWith(key.toLowerCase()));
    if (!line) continue;
    let v = line.slice(line.indexOf(":") + 1).trim();
    // prefer the US unit in parentheses: "5.5 kg (12.1 lbs.)" -> "12.1 lbs."
    const paren = v.match(/\(([^)]*(?:lbs|in|"|cu\. in|bhp|CFM|mph)[^)]*)\)/i);
    if (/kg|cm|kW/.test(v) && paren) v = paren[1];
    v = v.replace(/\s*\([^)]*\)/g, "").trim();
    if (/^Weight/i.test(key)) v = `${v}`;
    if (/^Run/i.test(key)) v = v.replace(/^Up to /i, "up to ") + " run time";
    if (/^Cutting/i.test(key)) v = `${v} cut`;
    if (v && !out.includes(v)) out.push(v);
    if (out.length >= 3) break;
  }
  return out.join(" · ");
}

/* Fill a STIHL Product spec from a lookup answer. Pure: the editor and the
   Multi Product cards share it. */
function stihlFillSpec(spec, res) {
  const st = res.stihl;
  if (!st) return spec;
  const setups = (st.setups || []).map((s) => ({
    on: true,
    label: stihlSetupLabel(s),
    price: s.msrp ? Number(s.msrp).toFixed(2) : "",
    sale: s.promo ? Number(s.promo).toFixed(2) : "",
    ace: s.ace || "",
  }));
  if (!setups.length) {
    setups.push({ on: true, label: "", price: st.msrp ? Number(st.msrp).toFixed(2) : (res.price || ""), sale: st.promo ? Number(st.promo).toFixed(2) : (res.salePrice || ""), ace: /^\d{4,9}$/.test(res.sku || "") ? res.sku : "" });
  }
  // a looked-up part number picks its own setup when the model has several
  if (st.pn && (st.setups || []).length > 1) {
    const i = st.setups.findIndex((s) => s.pn === st.pn);
    if (i >= 0) setups.forEach((s, j) => { s.on = j === i || setups.length <= 4; });
  }
  spec.setups = setups.slice(0, STIHL_MAX_SETUPS).map((s, i) => Object.assign(s, { on: s.on && i < 4 }));

  // BAR & CHAIN: one line per bar and per chain, with its price, Ace SKU
  // and STIHL part number so staff can pull the right one off the wall
  const bc = [];
  const ids = (p) => [p.ace ? `SKU ${p.ace}` : "", p.pn ? `MFG ${p.pn}` : ""].filter(Boolean).join(" · ");
  for (const s of st.setups || []) {
    const lines = [];
    if (s.bar) lines.push([`${s.barLen || ""} bar`.trim(), stihlMoney(s.bar.msrp), ids(s.bar)].filter(Boolean).join(" · "));
    if (s.chain) lines.push([`${(s.chain.label || "").replace(/^(\d+)([A-Z])/, "$1 $2")} chain`.trim(), stihlMoney(s.chain.msrp), ids(s.chain)].filter(Boolean).join(" · "));
    for (const l of lines) if (!bc.includes(l)) bc.push(l);
  }
  spec.barChain = bc.join("\n");

  // FITS for a part (a bar, chain or attachment lists its saws/machines).
  // A machine's sign shows only its bar & chain (Cody, 2026-12-07).
  if (st.fits && st.fits.length) {
    spec.fitsTitle = "fits";
    spec.fits = st.fits.join(", ");
  } else {
    spec.fits = "";
  }
  if (st.includes && !spec.barChain) spec.barChain = "Comes with: " + st.includes;
  // the features line belongs to this product: a blank one clears the last
  spec.detail = stihlFeatureLine(st.specs);
  return spec;
}

const STIHL_FITS_TITLES = { fits: "FITS", works: "WORKS WITH", comes: "COMES WITH" };

/* ---------- renderer ---------- */

/* One info box: orange heading + lines, shrunk to fit its rect. Lines that
   still don't fit at the smallest readable size are left off. */
function stihlInfoBox(x, y, w, h, title, text, field) {
  const lines = String(text || "").split(/\n+/).map((s) => s.trim()).filter(Boolean);
  if (!lines.length || h < 18 || w < 40) return "";
  const pad = Math.max(5, Math.min(w, h) * 0.07);
  let m = roundRect(x, y, w, h, Math.min(8, h * 0.08), "#F4F4F5");
  let head = Math.min(h * 0.2, Math.max(8, w * 0.06), 22);
  head = Math.min(head, fitTextSize(title, "RobotoBlack", head, w - 2 * pad));
  m += svgText(x + pad, y + pad + head * 0.8, title, "RobotoBlack", head, STIHL_ORANGE, { anchor: "start", letterSpacing: (head * 0.06).toFixed(2) });
  const bodyTop = y + pad + head * 1.25;
  const bodyH = y + h - pad - bodyTop;
  // a wide, short box (landscape) splits its lines into two columns so the
  // text stays readable: bar & chain for one setup on the left, the next on
  // the right
  const cols = lines.length >= 2 && w > h * 2.6 ? 2 : 1;
  const colGap = pad * 1.5;
  const colW = (w - 2 * pad - (cols - 1) * colGap) / cols;
  const per = Math.ceil(lines.length / cols);
  const groups = [];
  for (let c = 0; c < cols; c++) groups.push(lines.slice(c * per, (c + 1) * per));
  // wrap every line into its column, then fit the block's height
  let size = Math.min(head * 0.95, bodyH / Math.max(1, per) / 1.3);
  let wrapped = [];
  for (let tries = 0; tries < 8; tries++) {
    wrapped = groups.map((g) => {
      const out = [];
      for (const l of g) {
        // one line per bar or chain (shrunk to fit) reads better than a wrap
        const fit = balancedLines(l, "RobotoMedium", size, colW, 1);
        for (const wl of fit.lines) out.push({ text: wl, size: Math.min(size, fit.size) });
      }
      return out;
    });
    const tallest = Math.max(...wrapped.map((g) => g.length));
    if (tallest * size * 1.3 <= bodyH || size <= 7) break;
    size = Math.max(7, size * 0.88);
  }
  m += `<g data-field="${field}">`;
  wrapped.forEach((g, c) => {
    const x0 = x + pad + c * (colW + colGap);
    let ly = bodyTop + size;
    for (const wl of g) {
      if (ly > y + h - pad * 0.5) break;
      m += svgText(x0, ly, wl.text, "RobotoMedium", wl.size, INK, { anchor: "start", field });
      ly += size * 1.3;
    }
  });
  return m + `</g>`;
}

/* The price table: one big price for a single setup, else a row per setup
   (label left, price right; a promo shows its sale price in red with the
   regular price struck through). */
const STIHL_SKU_RE = /^\d{4,9}$/;

/* An Ace SKU with its Code 128 barcode for the register, centred on cx.
   Returns { markup, h }; nothing when there's no room to scan it. */
function stihlSkuBarcode(cx, y, sku, maxW, maxH) {
  if (!STIHL_SKU_RE.test(String(sku || "")) || typeof code128Rects !== "function") return { markup: "", h: 0 };
  const ts = Math.max(7, Math.min(maxH * 0.26, 13));
  const barsH = Math.min(maxH - ts * 1.25, 44);
  const bw = Math.min(maxW, 190);
  if (barsH < 9 || bw < 70) {
    // too small to scan: the number alone
    return { markup: svgText(cx, y + ts * 0.9, `SKU ${sku}`, "RobotoMedium", ts, GRAY11, { field: "setups" }), h: ts * 1.2 };
  }
  const bc = code128Rects(String(sku), cx - bw / 2, y, bw, barsH, INK);
  if (!bc) return { markup: "", h: 0 };
  let m = bc.rects;
  m += svgText(cx, y + barsH + ts * 1.05, `SKU ${sku}`, "RobotoMedium", ts, GRAY11, { letterSpacing: (ts * 0.12).toFixed(2), field: "setups" });
  return { markup: m, h: barsH + ts * 1.3 };
}

function stihlPriceTable(x, top, w, h, setups) {
  const rows = setups.filter((s) => s.on !== false && (s.price || s.sale));
  if (!rows.length) return "";
  const anySale = rows.some((r) => parseFloat(r.sale) > 0 && parseFloat(r.sale) < parseFloat(r.price || Infinity));
  const anySku = rows.some((r) => STIHL_SKU_RE.test(String(r.ace || "")));
  let m = "";
  let y = top;
  if (anySale) {
    const chipSize = Math.max(10, Math.min(h * 0.09, w * 0.08));
    const chip = blackChip(x + w / 2, y, "STIHL PROMO", chipFitSize("STIHL PROMO", chipSize, w), "setups");
    m += chip.markup;
    y += chip.h + Math.max(4, h * 0.03);
  }
  const availH = top + h - y;
  if (rows.length === 1) {
    const r = rows[0];
    const sale = parseFloat(r.sale) > 0 && parseFloat(r.sale) < parseFloat(r.price || Infinity);
    const labelSize = r.label ? Math.max(9, Math.min(availH * 0.12, w * 0.08)) : 0;
    if (r.label) {
      const ls = Math.min(labelSize, fitTextSize(r.label, "RobotoBold", labelSize, w));
      m += svgText(x + w / 2, y + ls * 0.9, r.label, "RobotoBold", ls, INK, { field: "setups" });
      y += labelSize * 1.3;
    }
    const skuH = STIHL_SKU_RE.test(String(r.ace || "")) ? Math.min(availH * 0.22, 52) : 0;
    const regSize = sale ? Math.max(9, Math.min(availH * 0.11, w * 0.07)) : 0;
    const blockH = Math.max(20, top + h - y - (sale ? regSize * 1.6 : 0) - skuH);
    const blk = priceBlockMarkup(x + w / 2, y, sale ? r.sale : r.price, blockH, w, { field: "setups" });
    m += blk.markup;
    let by = y + blk.h;
    if (sale) {
      const reg = `REG. ${stihlMoney(r.price)}`;
      m += svgText(x + w / 2, by + regSize * 1.25, reg, "RobotoBold", Math.min(regSize, fitTextSize(reg, "RobotoBold", regSize, w)), GRAY11, { field: "setups" });
      by += regSize * 1.6;
    }
    if (skuH) m += stihlSkuBarcode(x + w / 2, by + 4, r.ace, w * 0.6, skuH - 4).markup;
    return m;
  }
  const rowH = availH / rows.length;
  const size = Math.max(9, Math.min(rowH * 0.62, w * 0.11));
  const priceW = textWidth("$0000.00", "RobotoBlack", size);
  // the barcode column sits between the label and the price
  const bcW = anySku ? Math.min(w * 0.26, 160, Math.max(80, rowH * 2.4)) : 0;
  const gap = size * 0.4;
  const labelW = Math.max(20, w - priceW - size * 0.6 - (bcW ? bcW + gap : 0));
  rows.forEach((r, i) => {
    const cy = y + rowH * i + rowH / 2;
    const sale = parseFloat(r.sale) > 0 && parseFloat(r.sale) < parseFloat(r.price || Infinity);
    if (i > 0) m += `<line x1="${x.toFixed(2)}" y1="${(y + rowH * i).toFixed(2)}" x2="${(x + w).toFixed(2)}" y2="${(y + rowH * i).toFixed(2)}" stroke="${GRAY5}" stroke-width="1"/>`;
    const lab = r.label || "";
    // one line when it fits nearly full size ("18\" bar"), else two
    const one = balancedLines(lab, "RobotoBold", size * 0.72, labelW, 1);
    const fit = one.size >= size * 0.72 * 0.8 ? one : balancedLines(lab, "RobotoBold", size * 0.72, labelW, 2);
    const lh = fit.size * 1.12;
    let ly = cy - (fit.lines.length * lh) / 2 + fit.size * 0.8;
    for (const line of fit.lines) {
      m += svgText(x, ly, line, "RobotoBold", fit.size, INK, { anchor: "start", field: "setups" });
      ly += lh;
    }
    if (bcW && STIHL_SKU_RE.test(String(r.ace || ""))) {
      const bh = Math.min(rowH * 0.8, 60);
      const bc = stihlSkuBarcode(x + labelW + gap + bcW / 2, cy - bh / 2, r.ace, bcW, bh);
      m += bc.markup;
    }
    const price = stihlMoney(sale ? r.sale : r.price);
    const ps = Math.min(size, fitTextSize(price, "RobotoBlack", size, priceW + size * 0.4));
    if (sale) {
      const reg = stihlMoney(r.price);
      const rs = ps * 0.42;
      m += svgText(x + w, cy - ps * 0.38, price, "RobotoBlack", ps, ACE_RED, { anchor: "end", field: "setups" });
      const rw = textWidth(reg, "RobotoBold", rs);
      m += svgText(x + w, cy + ps * 0.42, reg, "RobotoBold", rs, GRAY11, { anchor: "end", field: "setups" });
      m += `<line x1="${(x + w - rw).toFixed(2)}" y1="${(cy + ps * 0.42 - rs * 0.33).toFixed(2)}" x2="${(x + w).toFixed(2)}" y2="${(cy + ps * 0.42 - rs * 0.33).toFixed(2)}" stroke="${ACE_RED}" stroke-width="${Math.max(1, rs * 0.1).toFixed(2)}"/>`;
    } else {
      m += svgText(x + w, cy + ps * 0.36, price, "RobotoBlack", ps, ACE_RED, { anchor: "end", field: "setups" });
    }
  });
  return m;
}

AceRenderers.stihl_product = async (spec, W_in, H_in) => {
  const W = W_in * PPI, H = H_in * PPI;
  const small = Math.min(W_in, H_in) <= 5.6;
  const frame = signFrame(W, H);
  // STIHL signs carry the STIHL band, not the Ace logo (Cody, 2026-12-08)
  const noLogo = true;
  const logoURI = null;
  const dates = formatSaleDates(spec.startDate, spec.endDate);
  const header = signHeader(W, H, frame, logoURI, dates, small, noLogo, elemScale(spec, "logo"));
  const footer = skuFooter(W, H, frame, spec.sku, "", spec.storeLine, spec.barcode, elemScale(spec, "footer"), qrURLFor(spec));
  const cx = W / 2;
  const maxW = W - 2 * frame.margin - 2 * Math.max(10, W * 0.03);
  const left = cx - maxW / 2;
  const contentTop = header.contentTop;
  const contentBottom = H - frame.margin - footer.reserved;
  const contentH = contentBottom - contentTop;
  const gap = Math.max(5, contentH * 0.022);
  let markup = frame.markup + header.markup + footer.markup;

  let imgURI = null, imgNat = { w: 1, h: 1 };
  if (spec.image) {
    try { imgURI = await toDataURI(spec.image, "jpeg"); imgNat = await imageSize(imgURI); } catch (e) { imgURI = null; }
  }

  // --- STIHL band ---
  const bandH = Math.max(16, Math.min(contentH * 0.085, 54));
  markup += roundRect(left, contentTop, maxW, bandH, Math.min(8, bandH * 0.2), STIHL_ORANGE);
  const bSize = Math.min(bandH * 0.7, fitTextSize("STIHL", "RobotoBlack", bandH * 0.7, maxW * 0.5));
  markup += svgText(cx, contentTop + bandH / 2 + bSize * 0.36, "STIHL", "RobotoBlack", bSize, "#fff", { letterSpacing: (bSize * 0.08).toFixed(2) });
  let y = contentTop + bandH + gap;

  // --- name + features line ---
  const nameFit = balancedLines(spec.name || "", "RobotoBold", Math.max(11, contentH * 0.075) * elemScale(spec, "name"), maxW, 2);
  if (spec.name) {
    const nb = nameBlock(cx, y, spec.name, maxW, nameFit.size);
    markup += nb.markup;
    y += nb.h + gap * 0.3;
  }
  if (spec.detail) {
    const ds0 = Math.max(8, Math.min(contentH * 0.035, 20)) * elemScale(spec, "detail");
    const ds = Math.min(ds0, fitTextSize(spec.detail, "RobotoMedium", ds0, maxW));
    markup += svgText(cx, y + ds * 0.9, spec.detail, "RobotoMedium", ds, GRAY11, { field: "detail" });
    y += ds * 1.4 + gap * 0.5;
  }

  // --- info boxes along the bottom ---
  const hasBC = !!String(spec.barChain || "").trim() && !(spec.hide && spec.hide.barChain);
  const hasFits = !!String(spec.fits || "").trim() && !(spec.hide && spec.hide.fits);
  const restH = contentBottom - y;
  let boxH = 0;
  if (hasBC || hasFits) {
    const nLines = Math.max(
      String(spec.barChain || "").split("\n").filter(Boolean).length,
      String(spec.fits || "").split("\n").filter(Boolean).length,
    );
    boxH = Math.min(restH * 0.42, Math.max(restH * 0.2, restH * (0.12 + 0.05 * nLines))) * elemScale(spec, "info");
    boxH = Math.min(boxH, restH * 0.55);
    if (boxH < 30) boxH = 0; // too small to read — the sign keeps the price
  }
  if (boxH) {
    const by = contentBottom - boxH;
    const fitsTitle = STIHL_FITS_TITLES[spec.fitsTitle] || "FITS";
    if (hasBC && hasFits) {
      const bw = (maxW - gap) / 2;
      markup += stihlInfoBox(left, by, bw, boxH, "BAR & CHAIN", spec.barChain, "barChain");
      markup += stihlInfoBox(left + bw + gap, by, bw, boxH, fitsTitle, spec.fits, "fits");
    } else if (hasBC) {
      markup += stihlInfoBox(left, by, maxW, boxH, "BAR & CHAIN", spec.barChain, "barChain");
    } else {
      markup += stihlInfoBox(left, by, maxW, boxH, fitsTitle, spec.fits, "fits");
    }
  }

  // --- photo + prices in the middle ---
  const midTop = y;
  const midH = Math.max(30, contentBottom - (boxH ? boxH + gap : 0) - midTop);
  const setups = Array.isArray(spec.setups) && spec.setups.length ? spec.setups : [{ on: true, label: "", price: spec.price || "", sale: "" }];
  const priceScale = elemScale(spec, "price");
  let priceMarkup = "";
  if (imgURI && W > H * 0.95) {
    // landscape: photo left, prices right
    const imgW = Math.max(maxW * 0.25, Math.min(maxW * 0.6, maxW * 0.42 * elemScale(spec, "image") / Math.sqrt(priceScale)));
    markup += imageMarkup(imgURI, imgNat, left + imgW / 2, midTop, imgW, midH).markup;
    const px = left + imgW + gap * 1.5;
    priceMarkup = stihlPriceTable(px, midTop, left + maxW - px, midH, setups);
  } else if (imgURI) {
    // portrait: photo above the prices
    let imgH = midH * 0.45 * elemScale(spec, "image") / priceScale;
    imgH = Math.max(midH * 0.15, Math.min(midH * 0.7, imgH));
    if (imgH > 20) markup += imageMarkup(imgURI, imgNat, cx, midTop, maxW * 0.9, imgH).markup;
    priceMarkup = stihlPriceTable(left, midTop + imgH + gap * 0.5, maxW, midH - imgH - gap * 0.5, setups);
  } else {
    const ph = Math.min(midH, midH * 0.8 * priceScale);
    priceMarkup = stihlPriceTable(left + maxW * 0.1, midTop + (midH - ph) / 2, maxW * 0.8, ph, setups);
  }
  markup += `<g data-elem="price">${priceMarkup}</g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${markup}</svg>`;
};

/* ---------- editor: the price-per-setup rows ---------- */

function buildStihlSetupsEditor(host, onChange) {
  const box = el("div", "f-field");
  box.dataset.key = "setups";
  box.appendChild(labelEl("Prices on this sign"));
  const list = el("div", "stihl-setups");
  box.appendChild(list);
  if (!Array.isArray(App.spec.setups) || !App.spec.setups.length) {
    App.spec.setups = [{ on: true, label: "", price: App.spec.price || "", sale: "" }];
  }
  const render = () => {
    list.innerHTML = "";
    App.spec.setups.forEach((s, i) => {
      const row = el("div", "stihl-setup" + (s.on === false ? " off" : ""));
      const cb = el("input");
      cb.type = "checkbox";
      cb.checked = s.on !== false;
      cb.title = "Show this price on the sign";
      cb.onchange = () => { s.on = cb.checked; row.classList.toggle("off", !cb.checked); onChange(); };
      const lab = inputEl("text", s.label || "", 'e.g. 18" bar, or Tool only');
      lab.className = "f-input stihl-label";
      lab.dataset.field = "setups";
      lab.oninput = () => { s.label = lab.value; onChange(); };
      const pw = el("div", "prefix-wrap");
      pw.dataset.prefix = "$";
      const price = inputEl("text", s.price || "", "MSRP");
      price.inputMode = "decimal";
      price.title = "Regular price (STIHL MSRP)";
      price.oninput = () => { s.price = price.value; onChange(); };
      pw.appendChild(price);
      const sw = el("div", "prefix-wrap");
      sw.dataset.prefix = "$";
      const sale = inputEl("text", s.sale || "", "Promo");
      sale.inputMode = "decimal";
      sale.title = "Promo price — leave blank when there is no promotion";
      sale.oninput = () => { s.sale = sale.value; onChange(); };
      sw.appendChild(sale);
      const ace = inputEl("text", s.ace || "", "Ace SKU");
      ace.className = "f-input stihl-ace";
      ace.inputMode = "numeric";
      ace.title = "Ace SKU for this setup: printed with a barcode next to its price";
      ace.oninput = () => { s.ace = ace.value.trim(); onChange(); };
      const del = el("button", "q-btn", "✕");
      del.type = "button";
      del.title = "Remove this price";
      del.onclick = () => { App.spec.setups.splice(i, 1); if (!App.spec.setups.length) App.spec.setups.push({ on: true, label: "", price: "", sale: "" }); render(); onChange(); };
      row.appendChild(cb); row.appendChild(lab); row.appendChild(pw); row.appendChild(sw); row.appendChild(ace); row.appendChild(del);
      list.appendChild(row);
    });
    add.disabled = App.spec.setups.length >= STIHL_MAX_SETUPS;
  };
  const add = el("button", "btn btn-ghost btn-sm", "+ Add a price");
  add.type = "button";
  add.onclick = () => { App.spec.setups.push({ on: true, label: "", price: "", sale: "" }); render(); onChange(); };
  render();
  box.appendChild(add);
  box.appendChild(el("div", "f-help", "Fills in from the lookup: one price per setup (bar length, kit), each with its own Ace SKU and barcode for the register. Untick a row to leave it off. A promo price shows in red with the regular price crossed out."));
  host.appendChild(box);
}

/* After a lookup on any sign: fill the STIHL sign's extra parts, and on
   other sign types offer the STIHL sign. */
function stihlAfterLookup(t, res, statusEl) {
  if (!res || !res.stihl) return false;
  if (t.id === "stihl_product") {
    stihlFillSpec(App.spec, res);
    return true;
  }
  if (statusEl) {
    const hint = el("div", "sale-hint");
    const promo = res.stihl.promo ? ` STIHL promo on stihlusa.com: <b>${stihlMoney(res.stihl.promo)}</b> (MSRP ${stihlMoney(res.stihl.msrp)}).` : "";
    hint.innerHTML = `STIHL item — priced at STIHL MSRP.${promo}`;
    const sw = el("button", "btn btn-ghost btn-sm", "Use the STIHL sign");
    sw.onclick = () => {
      switchTypeKeepingSpec("stihl_product");
      stihlFillSpec(App.spec, res);
      buildEditorFields(typeById("stihl_product"));
      schedulePreview();
    };
    hint.appendChild(sw);
    statusEl.appendChild(hint);
  }
  return false;
}

/* ---------- Settings: STIHL price file ---------- */

async function refreshStihlStatus() {
  const out = $("#stihlStatus");
  if (!out) return;
  try {
    const st = await (await fetch("/api/stihl/status")).json();
    out.textContent = `Using ${st.pricesFrom} — ${Number(st.items).toLocaleString()} STIHL items.`;
    $("#stihlResetBtn").style.display = st.imported ? "" : "none";
  } catch (e) {
    out.textContent = "Couldn't read the STIHL price status.";
  }
}

function initStihlSettings() {
  refreshStihlStatus();
  const file = $("#stihlFile");
  $("#stihlImportBtn").onclick = () => file.click();
  file.onchange = async () => {
    const f = file.files && file.files[0];
    file.value = "";
    if (!f) return;
    const out = $("#stihlStatus");
    out.textContent = `Importing ${f.name}…`;
    try {
      const resp = await fetch(`/api/stihl/import?name=${encodeURIComponent(f.name)}`, {
        method: "POST", headers: { "Content-Type": "text/csv" }, body: await f.text(),
      });
      const r = await resp.json();
      if (!r.ok) { out.textContent = "Not imported: " + (r.error || "unknown problem"); return; }
      showToast(`STIHL prices updated — ${Number(r.items).toLocaleString()} items from ${f.name}.`, { kind: "ok" });
      refreshStihlStatus();
    } catch (e) {
      out.textContent = "Import failed: " + (e.message || e);
    }
  };
  $("#stihlResetBtn").onclick = async () => {
    await fetch("/api/stihl/import", { method: "DELETE" });
    showToast("Back to the STIHL prices built into the app.", { kind: "ok" });
    refreshStihlStatus();
  };
}

/* Price refresh for a queued STIHL sign: each setup row gets today's MSRP
   and promo, matched by its label (rows staff added by hand keep theirs). */
function stihlApplyPriceResult(q, res) {
  if (!res || !res.ok || !res.stihl) return null;
  const fresh = stihlFillSpec({}, res).setups || [];
  const before = JSON.stringify(q.spec.setups || []);
  const rows = Array.isArray(q.spec.setups) ? q.spec.setups : [];
  for (const r of rows) {
    // the Ace SKU names a setup exactly; older signs match by label
    const f = (r.ace && fresh.find((x) => x.ace === r.ace)) || fresh.find((x) => x.label === r.label) ||
      (rows.length === 1 && fresh.length === 1 ? fresh[0] : null);
    if (f) { r.price = f.price; r.sale = f.sale; if (!r.ace && f.ace) r.ace = f.ace; }
  }
  if (res.imageUrl && q.spec.image && !q.spec._customImage) q.spec.image = res.imageUrl;
  if (res.productUrl) q.spec.productUrl = res.productUrl;
  q.spec.lookedUpAt = res.fetchedAt || new Date().toISOString();
  return before !== JSON.stringify(rows);
}
