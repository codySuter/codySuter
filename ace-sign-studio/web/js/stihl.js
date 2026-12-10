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
  // one option needs no name: no "Standard" over a lone price (Cody, 2026-12-08)
  if (setups.length === 1 && /^standard$/i.test(setups[0].label)) setups[0].label = "";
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
  // what's in the box (KombiMotor loop handle and harness, ...) is not a
  // bar or chain: it gets its own COMES WITH box, and a tool without bars
  // and chains has no Bar & Chain box (Cody, 2026-12-08)
  if (st.includes && !spec.barChain && !spec.fits) {
    spec.fitsTitle = "comes";
    spec.fits = st.includes;
  }
  // the features line belongs to this product: a blank one clears the last
  spec.detail = stihlFeatureLine(st.specs);
  return spec;
}

const STIHL_FITS_TITLES = { fits: "FITS", works: "WORKS WITH", comes: "COMES WITH" };

/* ---------- renderer ---------- */

/* One info box: orange heading + lines, shrunk to fit its rect. A box
   whose lines can't all print at MIN_TEXT (7 pt) or more isn't drawn — the
   sign leaves it off and signLeftOff() says so. measureOnly: return the
   text size the box would print at (0 = it can't). */
function stihlInfoBox(x, y, w, h, title, text, field, measureOnly) {
  const lines = String(text || "").split(/\n+/).map((s) => s.trim()).filter(Boolean);
  if (!lines.length || h < 18 || w < 40) return measureOnly ? 0 : "";
  const pad = Math.max(5, Math.min(w, h) * 0.07);
  let m = roundRect(x, y, w, h, Math.min(8, h * 0.08), "#F4F4F5");
  let head = Math.max(MIN_TEXT, Math.min(h * 0.2, Math.max(8, w * 0.06), 22));
  head = Math.max(MIN_TEXT, Math.min(head, fitTextSize(title, "RobotoBlack", head, w - 2 * pad, 1)));
  m += svgText(x + pad, y + pad + head * 0.8, title, "RobotoBlack", head, STIHL_ORANGE, { anchor: "start", letterSpacing: (head * 0.06).toFixed(2) });
  const bodyTop = y + pad + head * 1.25;
  const bodyH = y + h - pad - bodyTop;
  // Pick the layout that prints the biggest text: one or two columns (a
  // wide, short box puts one setup's bar & chain on the left, the next on
  // the right), and each bar or chain on one line or broken in two at a
  // " · " (price on the first line, SKU and MFG on the second). Small signs
  // keep the box readable this way (Cody, 2026-12-08).
  const colGapFor = (cols) => (cols > 1 ? pad * 1.5 : 0);
  const splitTwo = (l, size, colW) => {
    const parts = l.split(" · ");
    let best = null;
    for (let i = 1; i < parts.length; i++) {
      const l1 = parts.slice(0, i).join(" · "), l2 = parts.slice(i).join(" · ");
      const sz = Math.min(fitTextSize(l1, "RobotoMedium", size, colW, 4), fitTextSize(l2, "RobotoMedium", size, colW, 4));
      if (!best || sz > best.size) best = { size: sz, lines: [l1, l2] };
    }
    return best;
  };
  const layout = (cols, two) => {
    const colW = (w - 2 * pad - (cols - 1) * colGapFor(cols)) / cols;
    const per = Math.ceil(lines.length / cols);
    const cap = Math.min(head * 0.95, 30);
    let size = cap;
    const items = lines.map((l) => {
      const one = { size: fitTextSize(l, "RobotoMedium", cap, colW, 4), lines: [l] };
      const t = two ? splitTwo(l, cap, colW) : null;
      return t && t.size > one.size * 1.05 ? t : one;
    });
    const groups = [];
    for (let c = 0; c < cols; c++) groups.push(items.slice(c * per, (c + 1) * per));
    for (const it of items) size = Math.min(size, it.size);
    // lines of one item sit tight; items get a little more air between them
    const rows = Math.max(...groups.map((g) => g.reduce((n, it) => n + it.lines.length, 0) * 1.2 + Math.max(0, g.length - 1) * 0.25));
    size = Math.min(size, bodyH / Math.max(1, rows));
    return { cols, colW, groups, size };
  };
  const options = [layout(1, false), layout(1, true)];
  if (lines.length >= 2) options.push(layout(2, false), layout(2, true));
  let pick = options[0];
  for (const o of options) if (o.size > pick.size * 1.02) pick = o;
  if (pick.size < MIN_TEXT - 0.01) return measureOnly ? 0 : "";
  if (measureOnly) return pick.size;
  const size = pick.size;
  const colGap = colGapFor(pick.cols);
  const colW = pick.colW;
  const wrapped = pick.groups.map((g) => {
    const out = [];
    g.forEach((it, k) => it.lines.forEach((t, j) => out.push({ text: t, size, gapBefore: k > 0 && j === 0 })));
    return out;
  });
  m += `<g data-field="${field}">`;
  wrapped.forEach((g, c) => {
    const x0 = x + pad + c * (colW + colGap);
    let ly = bodyTop + size;
    for (const wl of g) {
      if (wl.gapBefore) ly += size * 0.25;
      if (ly > y + h - pad * 0.3) break;
      m += svgText(x0, ly, wl.text, "RobotoMedium", wl.size, INK, { anchor: "start", field });
      ly += size * 1.2;
    }
  });
  return m + `</g>`;
}

/* BAR & CHAIN box (redesigned 2026-12-08 for Cody: one text size, the item
   and its price stand out, the numbers line up). Each line of spec.barChain
   reads "18" bar · $58.99 · SKU 7027332 · MFG 3003 812 3317"; the box shows
   them as a table:

       BAR & CHAIN          PRICE   ACE SKU   STIHL #
       18" Bar              $58.99  7027332   3003 812 3317
       23 RM3 74 Chain      $36.99  7019556   3695 005 0074
       ─────────────────────────────────────────────
       20" Bar ...

   A narrow box (portrait and small signs) stacks each item instead: name and
   price in bold on one line, SKU and STIHL # in gray under it. A wide, short
   box splits the setups into two columns. The layout that prints the
   biggest text wins. Lines that don't read as an item fall back to the
   plain box. */
function stihlParseBarChain(text) {
  const items = [];
  for (const raw of String(text || "").split(/\n+/)) {
    const l = raw.trim();
    if (!l) continue;
    const parts = l.split(/\s+·\s+/);
    const it = { name: "", price: "", sku: "", mfg: "" };
    const rest = [];
    for (const p of parts) {
      let m;
      if (!it.price && (m = /^\$\s?(\d[\d,]*(?:\.\d{2})?)$/.exec(p))) it.price = "$" + m[1];
      else if (!it.sku && (m = /^SKU\s+(\S+)$/i.exec(p))) it.sku = m[1];
      else if (!it.mfg && (m = /^MFG\s+(.+)$/i.exec(p))) it.mfg = m[1];
      else rest.push(p);
    }
    if (rest.length !== 1 || !(it.price || it.sku || it.mfg)) return null;
    it.name = rest[0].replace(/\b(bar|chain)\b/gi, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase());
    it.startsGroup = /\bbar$/i.test(it.name);
    items.push(it);
  }
  return items.length ? items : null;
}

/* measureOnly: the height the table needs (0 = it can't print at 7 pt in
   this box, so the sign leaves it off). */
function stihlBarChainBox(x, y, w, h, title, text, field, measureOnly) {
  const items = stihlParseBarChain(text);
  if (!items) return measureOnly ? (stihlInfoBox(x, y, w, h, title, text, field, true) ? h : 0) : stihlInfoBox(x, y, w, h, title, text, field);
  if (h < 18 || w < 40) return measureOnly ? 0 : "";
  const pad = Math.max(5, Math.min(w, h) * 0.07);
  const B = "RobotoBold", M = "RobotoMedium", H = "RobotoBlack";
  const has = { price: items.some((i) => i.price), sku: items.some((i) => i.sku), mfg: items.some((i) => i.mfg) };
  // split the items into setups (a bar starts one) for the dividers and the
  // two-column layout
  const groups = [];
  for (const it of items) {
    if (!groups.length || it.startsGroup) groups.push([]);
    groups[groups.length - 1].push(it);
  }
  const head0 = Math.max(MIN_TEXT, Math.min(h * 0.2, Math.max(8, w * 0.06), 22));
  const cap = head0 * 0.95;
  // width per px of font size, measured at 100px: Chromium measures 1px text
  // coarsely, and differently from version to version
  const at1 = (t, f) => textWidth(t, f, 100) / 100;
  const HDR = 0.62; // column headings, relative to the text size
  const cols = [
    { key: "name", f: B, head: "" },
    { key: "price", f: B, head: "PRICE", right: true },
    { key: "sku", f: M, head: "ACE SKU" },
    { key: "mfg", f: M, head: "STIHL #", gray: true },
  ].filter((c) => c.key === "name" || has[c.key]);
  // hdr / sub: the column headings' and the stacked gray line's size
  // relative to the text size — raised when the text is small so they
  // never print under MIN_TEXT
  const plan = (ncol, stacked, hdr, sub) => {
    const colGap = ncol > 1 ? pad * 2 : 0;
    const cw = (w - 2 * pad - colGap * (ncol - 1)) / ncol;
    const per = Math.ceil(groups.length / ncol);
    const parts = [];
    for (let c = 0; c < ncol; c++) parts.push(groups.slice(c * per, (c + 1) * per));
    const maxItems = Math.max(...parts.map((g) => g.reduce((n, gr) => n + gr.length, 0)));
    const maxGroups = Math.max(...parts.map((g) => g.length));
    let sw, rowsH, widths = null;
    if (!stacked) {
      // table: column widths per px of text size, gaps of 1.1 em
      widths = cols.map((c) => Math.max(at1(c.head, H) * hdr, ...items.map((i) => at1(i[c.key] || "", c.f))));
      sw = cw / (widths.reduce((a, b) => a + b, 0) + 1.1 * (cols.length - 1));
      rowsH = hdr * 1.5 + maxItems * 1.32 + (maxGroups - 1) * 0.35;
    } else {
      const l1 = Math.max(...items.map((i) => at1(i.name, B) + (i.price ? 0.8 + at1(i.price, B) : 0)));
      const l2 = Math.max(...items.map((i) => sub * at1([i.sku ? `SKU ${i.sku}` : "", i.mfg ? `STIHL # ${i.mfg}` : ""].filter(Boolean).join("   "), M)));
      sw = cw / Math.max(l1, l2);
      rowsH = maxItems * (1.2 + (has.sku || has.mfg ? sub * 1.2 : 0) + 0.3) + (maxGroups - 1) * 0.35;
    }
    return { ncol, stacked, colGap, cw, parts, widths, sw, rowsH, hdr, sub };
  };
  const shapes = [[1, false], [1, true]];
  if (groups.length >= 2) shapes.push([2, false], [2, true]);
  const options = shapes.map(([n, st]) => plan(n, st, st ? 1 : HDR, st ? 0.82 : 1));
  // the heading sits on the table's own heading row when there is one
  // unless the title fits over the name column, it gets a row of its own
  const titleFitsNames = (o, S) => !o.stacked && at1(title, H) * Math.max(S, Math.min(head0, S * 1.15)) * 1.06 <= (o.widths[0] + 0.9) * S;
  let best = null;
  const sizeOf = (o) => {
    const sized = (own) => Math.min(cap, o.sw, (h - 2 * pad - (own ? head0 * 1.3 : 0)) / o.rowsH);
    o.titleRow = o.stacked;
    o.size = sized(o.titleRow);
    if (!o.stacked && !titleFitsNames(o, o.size)) {
      o.titleRow = true;
      o.size = sized(true);
    }
    return o;
  };
  options.forEach((o0, i) => {
    let o = sizeOf(o0);
    // small text: re-plan with the headings / gray line held at MIN_TEXT
    for (let k = 0; k < 3 && o.size > 0 && (o.size * o.hdr < MIN_TEXT - 0.01 || o.size * o.sub < MIN_TEXT - 0.01); k++) {
      o = sizeOf(plan(shapes[i][0], shapes[i][1], shapes[i][1] ? 1 : Math.max(HDR, MIN_TEXT / o.size), shapes[i][1] ? Math.max(0.82, MIN_TEXT / o.size) : 1));
    }
    const legible = o.size >= MIN_TEXT - 0.01 && o.size * o.hdr >= MIN_TEXT - 0.05 && o.size * o.sub >= MIN_TEXT - 0.05;
    if (!legible) return;
    if (!best || o.size > best.size * 1.03) best = o;
  });
  // nothing fits at 7 pt: the sign leaves the table off
  if (!best) return measureOnly ? 0 : "";
  const S = best.size;
  if (measureOnly) {
    // the height the box needs at this text size (the sign gives the rest
    // back to the photo and prices)
    return Math.min(h, 2 * pad + (best.titleRow ? head0 * 1.3 : 0) + best.rowsH * S + S * 0.3);
  }
  let m = roundRect(x, y, w, h, Math.min(8, h * 0.08), "#F4F4F5");
  m += `<g data-field="${field}">`;
  // the title: a touch bigger than the table text, never smaller
  const hs = best.titleRow
    ? Math.max(MIN_TEXT, Math.min(head0, fitTextSize(title, H, head0, w - 2 * pad, 1)))
    : Math.min(head0, S * 1.15, ((best.widths[0] + 0.9) * S) / (at1(title, H) * 1.06));
  const line = (x1, x2, yy) => `<line x1="${x1.toFixed(2)}" y1="${yy.toFixed(2)}" x2="${x2.toFixed(2)}" y2="${yy.toFixed(2)}" stroke="#D4D4D8" stroke-width="${Math.max(0.6, S * 0.06).toFixed(2)}"/>`;
  const top = y + pad + (best.titleRow ? hs * 1.3 : 0);
  if (best.titleRow) {
    m += svgText(x + pad, y + pad + hs * 0.8, title, H, hs, STIHL_ORANGE, { anchor: "start", letterSpacing: (hs * 0.06).toFixed(2) });
  }
  if (best.ncol > 1) {
    // a rule between the two columns keeps them apart
    const vx = x + pad + best.cw + best.colGap / 2;
    m += `<line x1="${vx.toFixed(2)}" y1="${(top + (best.titleRow ? 0 : S * 0.2)).toFixed(2)}" x2="${vx.toFixed(2)}" y2="${(y + h - pad).toFixed(2)}" stroke="#D4D4D8" stroke-width="${Math.max(0.6, S * 0.06).toFixed(2)}"/>`;
  }
  best.parts.forEach((gs, c) => {
    const x0 = x + pad + c * (best.cw + best.colGap);
    const x1 = x0 + best.cw;
    let ly;
    if (best.stacked) {
      ly = top;
      gs.forEach((g, gi) => {
        if (gi > 0) { m += line(x0, x1, ly + S * 0.12); ly += S * 0.35; }
        for (const it of g) {
          ly += S * 1.0;
          m += svgText(x0, ly, it.name, B, S, INK, { anchor: "start", field });
          if (it.price) m += svgText(x1, ly, it.price, B, S, INK, { anchor: "end", field });
          const sub = [it.sku ? `SKU ${it.sku}` : "", it.mfg ? `STIHL # ${it.mfg}` : ""].filter(Boolean).join("   ");
          if (sub) { ly += S * best.sub * 1.2; m += svgText(x0, ly, sub, M, S * best.sub, GRAY11, { anchor: "start", field }); }
          ly += S * 0.5;
        }
      });
    } else {
      // column x positions: spread the spare width between the columns
      const gapEm = 1.1;
      const used = (best.widths.reduce((a, b) => a + b, 0) + gapEm * (cols.length - 1)) * S;
      const extra = cols.length > 1 ? Math.max(0, best.cw - used) / (cols.length - 1) : 0;
      const xs = [];
      let cx = x0;
      cols.forEach((col, i) => { xs.push(cx); cx += best.widths[i] * S + gapEm * S + extra; });
      // heading row: the box title over the names, column names over the rest
      const hy = top + Math.max(best.titleRow ? 0 : hs, S * best.hdr) * 0.85;
      if (c === 0 && !best.titleRow) m += svgText(x0, hy, title, H, hs, STIHL_ORANGE, { anchor: "start", letterSpacing: (hs * 0.06).toFixed(2) });
      cols.forEach((col, i) => {
        if (!col.head) return;
        const hx = col.right ? xs[i] + best.widths[i] * S : xs[i];
        m += svgText(hx, hy, col.head, H, S * best.hdr, GRAY11, { anchor: col.right ? "end" : "start", letterSpacing: (S * best.hdr * 0.08).toFixed(2) });
      });
      ly = hy + S * best.hdr * 0.55;
      gs.forEach((g, gi) => {
        if (gi > 0) { m += line(x0, x1, ly + S * 0.3); ly += S * 0.35; }
        for (const it of g) {
          ly += S * 1.32;
          cols.forEach((col, i) => {
            const v = it[col.key];
            if (!v) return;
            const tx = col.right ? xs[i] + best.widths[i] * S : xs[i];
            m += svgText(tx, ly - S * 0.28, v, col.f, S, col.gray ? GRAY11 : INK, { anchor: col.right ? "end" : "start", field });
          });
        }
      });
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
  const ts = Math.max(MIN_TEXT, Math.min(maxH * 0.26, 13));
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
    const r = Object.assign({}, rows[0]);
    if (/^standard$/i.test(String(r.label || "").trim())) r.label = "";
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
      m += struckRegPrice(x + w / 2, by + regSize * 0.3, reg, regSize, w, "setups").markup;
      by += regSize * 1.6;
    }
    if (skuH) {
      const bc = stihlSkuBarcode(x + w / 2, by + 4, r.ace, w * 0.6, skuH - 4);
      m += bc.markup;
      by += 4 + bc.h;
    }
    // centre the price (and its barcode) in the space it was given, so a
    // price block held back by its width doesn't sit high (Cody, 2026-12-08)
    const spare = top + h - by;
    if (spare > 2) m = `<g transform="translate(0 ${(spare / 2).toFixed(2)})">${m}</g>`;
    return m;
  }
  const rowH = availH / rows.length;
  // a promo row stacks the sale and regular price (1.25 em), so it gets a
  // little less height per em
  const size = Math.max(9, Math.min(rowH * (anySale ? 0.6 : 0.62), w * 0.11));
  const priceW = textWidth("$0000.00", "RobotoBlack", size);
  // the barcode column sits between the label and the price
  const bcW = anySku ? Math.min(w * 0.26, 160, Math.max(80, rowH * 2.4)) : 0;
  const gap = size * 0.4;
  const labelW = Math.max(20, w - priceW - size * 0.6 - (bcW ? bcW + gap : 0));
  // every option row uses the same label size and the same price size
  // (Cody, 2026-12-08): the longest label and the widest price set them
  const labMax = size * 0.72;
  const ones = rows.map((r) => balancedLines(r.label || "", "RobotoBold", labMax, labelW, 1));
  const twoLines = ones.some((o) => o.size < labMax * 0.8);
  const fits = twoLines ? rows.map((r) => balancedLines(r.label || "", "RobotoBold", labMax, labelW, 2)) : ones;
  const labSize = Math.max(MIN_TEXT, Math.min(...fits.map((f) => f.size), (rowH * 0.9) / (Math.max(...fits.map((f) => f.lines.length)) * 1.12)));
  const rowPS = Math.min(...rows.map((r) => {
    const sale = parseFloat(r.sale) > 0 && parseFloat(r.sale) < parseFloat(r.price || Infinity);
    return fitTextSize(stihlMoney(sale ? r.sale : r.price), "RobotoBlack", size, priceW + size * 0.4);
  }));
  rows.forEach((r, i) => {
    const cy = y + rowH * i + rowH / 2;
    const sale = parseFloat(r.sale) > 0 && parseFloat(r.sale) < parseFloat(r.price || Infinity);
    if (i > 0) m += `<line x1="${x.toFixed(2)}" y1="${(y + rowH * i).toFixed(2)}" x2="${(x + w).toFixed(2)}" y2="${(y + rowH * i).toFixed(2)}" stroke="${GRAY5}" stroke-width="1"/>`;
    const fit = { size: labSize, lines: fits[i].lines };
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
    const ps = rowPS;
    if (sale) {
      const reg = stihlMoney(r.price);
      const rs = Math.max(MIN_TEXT, ps * 0.42);
      // sale price over the struck regular price, centred in the row so
      // neither touches the row line or the promo chip
      m += svgText(x + w, cy + ps * 0.1, price, "RobotoBlack", ps, ACE_RED, { anchor: "end", field: "setups" });
      const rw = textWidth(reg, "RobotoBold", rs);
      // the struck price never prints under 7 pt; keep it clear of the sale price
      const ry = cy + ps * 0.1 + Math.max(ps * 0.52, rs * 0.95);
      m += svgText(x + w, ry, reg, "RobotoBold", rs, GRAY11, { anchor: "end", field: "setups" });
      m += `<line data-strike="1" x1="${(x + w - rw).toFixed(2)}" y1="${(ry - rs * 0.33).toFixed(2)}" x2="${(x + w).toFixed(2)}" y2="${(ry - rs * 0.33).toFixed(2)}" stroke="${ACE_RED}" stroke-width="${Math.max(1, rs * 0.1).toFixed(2)}"/>`;
    } else {
      m += svgText(x + w, cy + ps * 0.36, price, "RobotoBlack", ps, ACE_RED, { anchor: "end", field: "setups" });
    }
  });
  return m;
}

/* The STIHL Product sign's layout decisions, everything but the pictures:
   synchronous, so signLeftOff() can ask which parts a size leaves off
   without drawing. W, H in px. */
function stihlProductPlan(spec, W, H) {
  const small = Math.min(W, H) / PPI <= 5.6;
  const frame = signFrame(W, H);
  // STIHL signs carry the STIHL band, not the Ace logo (Cody, 2026-12-08)
  const dates = formatSaleDates(spec.startDate, spec.endDate);
  const header = signHeader(W, H, frame, null, dates, small, true, elemScale(spec, "logo"));
  // the price rows already print each Ace SKU under its barcode, so the
  // footer doesn't repeat it (Cody, 2026-12-08)
  const rowSkus = (Array.isArray(spec.setups) ? spec.setups : []).some((r) => r.on !== false && (r.price || r.sale) && STIHL_SKU_RE.test(String(r.ace || "")));
  const footer = skuFooter(W, H, frame, rowSkus ? "" : spec.sku, "", spec.storeLine, spec.barcode, elemScale(spec, "footer"), qrURLFor(spec));
  const leftOff = footer.leftOff.slice();
  const cx = W / 2;
  const maxW = W - 2 * frame.margin - 2 * Math.max(10, W * 0.03);
  const left = cx - maxW / 2;
  const contentTop = header.contentTop;
  const contentBottom = H - frame.margin - footer.reserved;
  const contentH = contentBottom - contentTop;
  const gap = Math.max(5, contentH * 0.022);
  const bandH = Math.max(16, Math.min(contentH * 0.085, 54));
  let y = contentTop + bandH + gap;

  const nameFit = spec.name ? fitName(spec.name, Math.max(11, contentH * 0.075) * elemScale(spec, "name"), maxW, 2) : null;
  const nameY = y;
  if (nameFit) y += nameFit.lines.length * nameFit.size * 1.16 + gap * 0.3;
  let detail = null;
  if (spec.detail) {
    const ds0 = Math.max(MIN_TEXT, Math.min(contentH * 0.035, 20) * elemScale(spec, "detail"));
    const ds = Math.min(ds0, fitTextSize(spec.detail, "RobotoMedium", ds0, maxW, 1));
    if (ds >= MIN_TEXT - 0.01) {
      detail = { y, size: ds };
      y += ds * 1.4 + gap * 0.5;
    } else leftOff.push("Features line");
  }

  // --- info boxes along the bottom ---
  let hasBC = !!String(spec.barChain || "").trim() && !(spec.hide && spec.hide.barChain);
  let hasFits = !!String(spec.fits || "").trim() && !(spec.hide && spec.hide.fits);
  const fitsTitle = wd(spec, "fitsBoxTitle", STIHL_FITS_TITLES[spec.fitsTitle] || "FITS");
  const fitsName = `${fitsTitle.charAt(0)}${fitsTitle.slice(1).toLowerCase()} box`;
  const restH = contentBottom - y;
  const boxHFor = (bc, fits) => {
    if (!bc && !fits) return 0;
    const nLines = Math.max(
      bc ? String(spec.barChain || "").split("\n").filter(Boolean).length : 0,
      fits ? String(spec.fits || "").split("\n").filter(Boolean).length : 0,
    );
    let bh = Math.min(restH * 0.42, Math.max(restH * 0.2, restH * (0.12 + 0.05 * nLines))) * elemScale(spec, "info");
    // small signs give the box a bigger share so the bars and chains stay
    // readable (Cody, 2026-12-08: small sizes keep the Bar & Chain box)
    if (small) bh = Math.max(bh, restH * (bc ? 0.4 : 0.3) * elemScale(spec, "info"));
    bh = Math.min(bh, restH * 0.55);
    if (bh < 24) return 0; // no room at all — the sign keeps the price
    if (fits && !bc) {
      // a COMES WITH / FITS line or two doesn't need a big box
      const words = String(spec.fits || "").length;
      bh = Math.min(bh, Math.max(restH * (words > 90 ? 0.22 : 0.15), 48) * elemScale(spec, "info"));
    }
    return bh;
  };
  // Each box has to print its text at 7 pt or more; one that can't is left
  // off at this size (the other one then gets the whole width).
  let boxH = boxHFor(hasBC, hasFits);
  const bcFits = (w, h) => h > 0 && stihlBarChainBox(left, 0, w, h, wd(spec, "barChainTitle", "BAR & CHAIN"), spec.barChain, "barChain", true) > 0;
  const infoFits = (w, h) => h > 0 && stihlInfoBox(left, 0, w, h, fitsTitle, spec.fits, "fits", true) > 0;
  // the box height that prints its text at 7 pt (0 = it can't fit)
  // A FITS / COMES WITH box is a line or two: it may grow a little (up to
  // 30% of the space) to print them at 7 pt.
  // The Bar & Chain table may grow too, only while the photo and prices
  // keep at least 1.15" (110 px) — the price matters more than the table.
  const fitH = (h, ok, grow) => {
    if (ok(h)) return h;
    const cap = grow ? restH * 0.3 : Math.min(restH * 0.5, restH - 110);
    for (let hh = Math.max(24, h) + 3; hh <= cap; hh += 3) if (ok(hh)) return hh;
    return 0;
  };
  const bw = (maxW - gap) / 2;
  if (hasBC && hasFits) {
    const both = fitH(boxH, (h) => bcFits(bw, h) && infoFits(bw, h));
    if (both) boxH = both;
    else {
      // keep whichever still fits on its own, the Bar & Chain table first
      const bcOnly = fitH(boxHFor(true, false), (h) => bcFits(maxW, h));
      const fitsOnly = bcOnly ? 0 : fitH(boxHFor(false, true), (h) => infoFits(maxW, h), true);
      if (bcOnly) { hasFits = false; boxH = bcOnly; leftOff.push(fitsName); }
      else if (fitsOnly) { hasBC = false; boxH = fitsOnly; leftOff.push("Bar & Chain table"); }
      else { hasBC = hasFits = false; boxH = 0; leftOff.push("Bar & Chain table", fitsName); }
    }
  } else if (hasBC) {
    boxH = fitH(boxH, (h) => bcFits(maxW, h));
    if (!boxH) { hasBC = false; leftOff.push("Bar & Chain table"); }
  } else if (hasFits) {
    boxH = fitH(boxH, (h) => infoFits(maxW, h), true);
    if (!boxH) { hasFits = false; leftOff.push(fitsName); }
  }
  if (boxH && hasBC && !hasFits) {
    // shrink the box to what the table needs
    boxH = Math.max(Math.min(boxH, 24), stihlBarChainBox(left, 0, maxW, boxH, wd(spec, "barChainTitle", "BAR & CHAIN"), spec.barChain, "barChain", true));
  }
  return { small, frame, header, footer, cx, maxW, left, contentTop, contentBottom, contentH, gap, bandH,
    nameFit, nameY, detail, hasBC, hasFits, fitsTitle, boxH, midTop: y, leftOff };
}

AceRenderers.stihl_product = async (spec, W_in, H_in) => {
  const W = W_in * PPI, H = H_in * PPI;
  const P = stihlProductPlan(spec, W, H);
  const { cx, maxW, left, contentTop, contentBottom, gap, bandH, boxH } = P;
  let markup = P.frame.markup + P.header.markup + P.footer.markup;

  let imgURI = null, imgNat = { w: 1, h: 1 };
  if (spec.image) {
    try { imgURI = await toDataURI(spec.image, "jpeg"); imgNat = await imageSize(imgURI); } catch (e) { imgURI = null; }
  }

  // --- STIHL band ---
  markup += roundRect(left, contentTop, maxW, bandH, Math.min(8, bandH * 0.2), STIHL_ORANGE);
  const bSize = Math.min(bandH * 0.7, fitTextSize(wd(spec, "brand", "STIHL"), "RobotoBlack", bandH * 0.7, maxW * 0.9));
  markup += svgText(cx, contentTop + bandH / 2 + bSize * 0.36, wd(spec, "brand", "STIHL"), "RobotoBlack", bSize, "#fff", { letterSpacing: (bSize * 0.08).toFixed(2), word: "brand" });

  // --- name + features line ---
  if (P.nameFit) markup += nameBlock(cx, P.nameY, spec.name, maxW, P.nameFit.size).markup;
  if (P.detail) markup += svgText(cx, P.detail.y + P.detail.size * 0.9, spec.detail, "RobotoMedium", P.detail.size, GRAY11, { field: "detail" });

  if (boxH) {
    const by = contentBottom - boxH;
    if (P.hasBC && P.hasFits) {
      const bw = (maxW - gap) / 2;
      markup += stihlBarChainBox(left, by, bw, boxH, wd(spec, "barChainTitle", "BAR & CHAIN"), spec.barChain, "barChain");
      markup += stihlInfoBox(left + bw + gap, by, bw, boxH, P.fitsTitle, spec.fits, "fits");
    } else if (P.hasBC) {
      markup += stihlBarChainBox(left, by, maxW, boxH, wd(spec, "barChainTitle", "BAR & CHAIN"), spec.barChain, "barChain");
    } else if (P.hasFits) {
      markup += stihlInfoBox(left, by, maxW, boxH, P.fitsTitle, spec.fits, "fits");
    }
  }

  // --- photo + prices in the middle ---
  const midTop = P.midTop;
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
      // a small card per price: what it is on top, its numbers below,
      // each with a caption so a filled-in box still says what it holds
      const row = el("div", "stihl-setup" + (s.on === false ? " off" : ""));
      const top = el("div", "stihl-setup-top");
      const cb = el("input");
      cb.type = "checkbox";
      cb.checked = s.on !== false;
      cb.title = "Show this price on the sign";
      cb.setAttribute("aria-label", "Show this price on the sign");
      cb.onchange = () => { s.on = cb.checked; row.classList.toggle("off", !cb.checked); onChange(); };
      const lab = inputEl("text", s.label || "", 'What it is, e.g. 18" bar or Tool only');
      lab.className = "f-input stihl-label";
      lab.dataset.field = "setups";
      lab.setAttribute("aria-label", "What this price is for");
      lab.oninput = () => { s.label = lab.value; onChange(); };
      const del = el("button", "q-btn", "✕");
      del.type = "button";
      del.title = "Remove this price";
      del.onclick = () => { App.spec.setups.splice(i, 1); if (!App.spec.setups.length) App.spec.setups.push({ on: true, label: "", price: "", sale: "" }); render(); onChange(); };
      top.appendChild(cb); top.appendChild(lab); top.appendChild(del);
      const nums = el("div", "stihl-setup-nums");
      const cell = (caption, input, prefix) => {
        const c = el("label", "stihl-cell");
        c.appendChild(el("span", "stihl-cap", caption));
        if (prefix) {
          const w = el("div", "prefix-wrap");
          w.dataset.prefix = prefix;
          w.appendChild(input);
          c.appendChild(w);
        } else c.appendChild(input);
        nums.appendChild(c);
      };
      const price = inputEl("text", s.price || "", "MSRP");
      price.inputMode = "decimal";
      price.title = "Regular price (STIHL MSRP)";
      price.oninput = () => { s.price = price.value; onChange(); };
      const sale = inputEl("text", s.sale || "", "none");
      sale.inputMode = "decimal";
      sale.title = "Promo price — leave blank when there is no promotion";
      sale.oninput = () => { s.sale = sale.value; onChange(); };
      const ace = inputEl("text", s.ace || "", "Ace SKU");
      ace.className = "f-input stihl-ace";
      ace.inputMode = "numeric";
      ace.title = "Ace SKU for this setup: printed with a barcode next to its price";
      ace.oninput = () => { s.ace = ace.value.trim(); onChange(); };
      cell("Price", price, "$");
      cell("Promo price", sale, "$");
      cell("Ace SKU", ace, null);
      row.appendChild(top); row.appendChild(nums);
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
