/* ============================================================
   Ace sign renderers.

   Every renderer draws into an SVG sized W×H inches at 96 px/in and
   follows the official Ace price point formats (brand guidelines
   pp. 72–74): black SALE chips, red price blocks with superscript
   cents, red circles, ACE REWARDS EXCLUSIVE badges, BOGO stacks.

   The same SVG is used for the on-screen preview, the queue thumbnails,
   the sheet composer, and (via svg2pdf) the exported/printed PDF, so
   what you see is exactly what prints.
   ============================================================ */
"use strict";

const PPI = 96;
const ACE_RED = "#D40029";
const INK = "#000000";
const GRAY11 = "#6D6E71";
const GRAY5 = "#BCBEC0";

/* Roboto Black vertical metrics, measured from the TTF (em fractions above
   the baseline): digits top out at 0.721 em, the "$" glyph at 0.823 em.
   The brand price format hangs the superscript $ and cents from the same
   top line as the big dollar digits — eyeballed offsets drift as soon as
   the glyph sizes differ, so compute the baseline from these. */
const DIGIT_TOP_EM = 0.721;

/* Smallest text any sign prints: 7 pt (1 pt = 1/72", the renderer works in
   96 px/in, so 7 pt = 9.33 px). Below that the SKU line, "No returns" and
   the STIHL tables stop being readable on a 5×3 shelf sign. Text that
   can't fit at this size is left off at that size instead of shrinking
   further — signLeftOff() names what was left off, for the editor. */
const MIN_TEXT_PT = 7;
const MIN_TEXT = (MIN_TEXT_PT * PPI) / 72;
const DOLLAR_TOP_EM = 0.823;

/* Baseline y for a superscript glyph (its own size `glyphSize`, top of ink
   at `glyphTopEm`) so its top aligns with the top of size-S dollar digits
   sitting on baseline `base`. */
function supBaseline(base, S, glyphSize, glyphTopEm) {
  return base - (DIGIT_TOP_EM * S - glyphTopEm * glyphSize);
}

/* ---------- element size sliders ----------
   spec.scale = {logo, image, name, price, detail, footer} — factors from
   the editor's "Element sizes" sliders, 1 = the automatic layout. The
   layout treats them as preferences and re-balances: when a boosted
   element no longer fits, every flexible element shrinks proportionally,
   so nothing can overlap a neighbor or run off the sign. */
const SCALE_MIN = 0.35, SCALE_MAX = 2.0;
function elemScale(spec, key) {
  const v = spec && spec.scale ? parseFloat(spec.scale[key]) : NaN;
  return isNaN(v) ? 1 : Math.min(SCALE_MAX, Math.max(SCALE_MIN, v));
}

/* ---------- retypable printed words (6.0) ----------
   The big fixed words a premade sign prints (SALE, BUY ONE, THIS UNIT
   ONLY…) can be retyped per sign: spec.words = {key: "MY WORD"}. A
   missing or blank entry prints the original word. SIGN_WORDS (in
   signtypes.js) lists each type's keys for the editor; renderers tag the
   text with data-word so a click on the preview edits it. */
function wd(spec, key, def) {
  const v = spec && spec.words ? spec.words[key] : null;
  return v != null && String(v).trim() ? String(v).trim() : def;
}

/* ---------- low-level svg builders ---------- */

function svgText(x, y, text, family, size, fill, opts) {
  const o = opts || {};
  const anchor = o.anchor || "middle";
  let ls = "";
  if (o.letterSpacing) {
    // Tracked text also gets textLength (the measured width including the
    // tracking): svg2pdf ignores letter-spacing entirely and derives its
    // character spacing from textLength alone, so without this every
    // tracked line prints narrower than the preview (and anything
    // positioned off its width — like Final Sale's asterisk — drifts).
    // Browsers honor textLength too, so preview and PDF stay identical.
    const lsPx = parseFloat(o.letterSpacing) || 0;
    const str = String(text);
    const tl = textWidth(str, family, size) + lsPx * Math.max(0, str.length - 1);
    ls = ` letter-spacing="${o.letterSpacing}" textLength="${tl.toFixed(2)}"`;
  }
  // data-field names the spec field this text came from: the editor's
  // click-to-edit uses it to open the right field. Inert in print.
  const df = (o.field ? ` data-field="${o.field}"` : "") + (o.word ? ` data-word="${o.word}"` : "");
  return `<text x="${x.toFixed(2)}" y="${y.toFixed(2)}" font-family="${family}" font-size="${size.toFixed(2)}" fill="${fill}" text-anchor="${anchor}"${ls}${df}>${esc(text)}</text>`;
}

function roundRect(x, y, w, h, r, fill, stroke, sw) {
  return `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" rx="${r}" ry="${r}" fill="${fill || "none"}"${stroke ? ` stroke="${stroke}" stroke-width="${sw || 1}"` : ""}/>`;
}

/* ---------- shared sign chrome ---------- */

/* Frame inset for a W×H px sign — the whitespace between the paper (or
   cut line) and the grey border. Page-scale signs print as a dedicated
   sheet with no packing margin, so their frame must clear the printer's
   ≈0.25" non-printable edge on its own — 0.028·816px = 0.238" leaves the
   whole border in the dead zone. Smaller signs sit inside the sheet's
   0.375" packing margin and keep the proportional look. Shared with the
   arrow signs and the Multi Product cell layout, which space cells by it. */
function frameMargin(W, H) {
  let m = Math.max(10, Math.min(W, H) * 0.028);
  if (Math.min(W, H) >= 800) m = Math.max(27, m);
  return m;
}

function signFrame(W, H) {
  const m = frameMargin(W, H);
  const r = Math.min(W, H) > 500 ? 8 : 6;
  return {
    margin: m,
    markup:
      `<rect x="0" y="0" width="${W}" height="${H}" fill="#ffffff"/>` +
      roundRect(m, m, W - 2 * m, H - 2 * m, r, "none", GRAY5, Math.max(1.1, Math.min(W, H) / 340)),
  };
}

function datePill(rightX, topY, text, fontSize) {
  if (!text) return { markup: "", h: 0 };
  const padX = fontSize * 0.55, padY = fontSize * 0.32;
  const tw = textWidth(text, "RobotoBold", fontSize);
  const w = tw + 2 * padX, h = fontSize + 2 * padY;
  const x = rightX - w;
  return {
    markup:
      roundRect(x, topY, w, h, h * 0.28, ACE_RED) +
      svgText(x + w / 2, topY + h / 2 + fontSize * 0.35, text, "RobotoBold", fontSize, "#fff"),
    h,
  };
}

/* Header: Ace logo top-left + optional red date pill top-right.
   Returns content-top y. Logo natural aspect ≈ 1.856. The logo can be
   toggled off (spec.showLogo === false); the layout reflows. */
function signHeader(W, H, frame, logoURI, datesText, small, noLogo, logoScale, pillInset) {
  const m = frame.margin;
  const pad = Math.max(8, Math.min(W, H) * 0.022);
  // slider-scaled, but never taller than a quarter of the sign nor wider
  // than ~55% of it — the date pill keeps its top-right corner
  let logoH = Math.max(22, Math.min(H * (small ? 0.15 : 0.115), 92)) * (logoScale || 1);
  logoH = Math.max(16, Math.min(logoH, H * 0.25, ((W - 2 * (m + pad)) * 0.55) / 1.856));
  const pillSize = Math.max(MIN_TEXT, Math.min(16, H * 0.024));
  if (pillInset && datesText) {
    // a date tag pushed in from the corner must not land on the logo
    const pillW = textWidth(datesText, "RobotoBold", pillSize) + pillSize * 1.1;
    const room = W - 2 * (m + pad) - pillInset - pillW - pad;
    if (room > 30) logoH = Math.max(16, Math.min(logoH, room / 1.856));
  }
  const logoW = logoH * 1.856;
  let markup = "";
  if (!noLogo) {
    // the data-elem group is the editor's drag-to-resize handle
    markup += `<g data-elem="logo">`;
    if (logoURI) {
      markup += `<image x="${(m + pad).toFixed(2)}" y="${(m + pad).toFixed(2)}" width="${logoW.toFixed(2)}" height="${logoH.toFixed(2)}" preserveAspectRatio="xMinYMin meet" href="${logoURI}"/>`;
    } else {
      markup += svgText(m + pad, m + pad + logoH * 0.82, "ACE", "RobotoBlack", logoH * 0.9, ACE_RED, { anchor: "start" });
    }
    markup += `</g>`;
  }
  // pillInset: an Arrow Up sign's arrow owns the top-right corner, so the
  // date tag sits just left of it instead of underneath it
  const pill = datePill(W - m - pad - (pillInset || 0), m + pad, datesText, pillSize);
  if (pill.markup) markup += `<g data-elem="dates">${pill.markup}</g>`;
  const headH = noLogo ? (datesText ? pill.h : 0) : logoH;
  // innerTop / logoRight / pillH let a side-by-side layout run its text
  // column up beside the logo when nothing else sits there
  return { markup, contentTop: m + pad + headH + Math.max(6, H * 0.012), innerTop: m + pad, logoRight: noLogo ? 0 : m + pad + logoW, pillH: pill.h };
}

/* Brand red price block: [pre]$ DD ⁰⁰ [suffix under cents].
   opts: {pre:"2/", suffixWord:"each", offWord:false} — returns {markup,w,h}. */
function priceBlockMarkup(cx, top, price, targetH, maxW, opts) {
  const o = opts || {};
  const mp = moneyParts(price);
  let S = targetH / 1.32; // dollars font size from block height
  const compute = (s) => {
    const preW = o.pre ? textWidth(o.pre, "RobotoBlack", s * 0.62) : 0;
    const curW = textWidth("$", "RobotoBlack", s * 0.55);
    const dW = textWidth(mp.d, "RobotoBlack", s);
    const cW = mp.c ? textWidth(mp.c, "RobotoBlack", s * 0.45) : 0;
    const sufW = o.suffixWord ? Math.max(cW, textWidth(o.suffixWord, "RobotoBold", Math.max(MIN_TEXT, s * 0.17))) : cW;
    const padX = s * 0.22;
    const inner = preW + curW + dW + Math.max(cW, sufW) + s * 0.06;
    return { w: inner + 2 * padX, padX, preW, curW, dW, cW };
  };
  let mtr = compute(S);
  if (mtr.w > maxW) { S *= maxW / mtr.w; mtr = compute(S); }
  const blockH = S * 1.32;
  const x = cx - mtr.w / 2;
  const baseline = top + blockH * 0.5 + S * 0.36;
  let m = roundRect(x, top, mtr.w, blockH, 0, ACE_RED);
  let cur = x + mtr.padX;
  if (o.pre) {
    m += svgText(cur, baseline, o.pre, "RobotoBlack", S * 0.62, "#fff", { anchor: "start", field: o.preField, word: o.preWordKey });
    cur += mtr.preW;
  }
  m += svgText(cur, supBaseline(baseline, S, S * 0.55, DOLLAR_TOP_EM), "$", "RobotoBlack", S * 0.55, "#fff", { anchor: "start", field: o.field || "price" });
  cur += mtr.curW;
  m += svgText(cur, baseline, mp.d, "RobotoBlack", S, "#fff", { anchor: "start", field: o.field || "price" });
  cur += mtr.dW + S * 0.06;
  if (mp.c) {
    m += svgText(cur, supBaseline(baseline, S, S * 0.45, DIGIT_TOP_EM), mp.c, "RobotoBlack", S * 0.45, "#fff", { anchor: "start", field: o.field || "price" });
  }
  if (o.suffixWord) {
    m += svgText(cur, top + blockH - S * 0.18, o.suffixWord, "RobotoBold", Math.max(MIN_TEXT, S * 0.17), "#fff", { anchor: "start", field: o.suffixField, word: o.suffixWordKey });
  }
  return { markup: m, w: mtr.w, h: blockH };
}

/* Black chip with white text (SALE / REG. $x.xx). */
function blackChip(cx, top, text, fontSize, field, word) {
  const padX = fontSize * 0.5, padY = fontSize * 0.26;
  const tw = textWidth(text, "RobotoBlack", fontSize);
  const w = tw + 2 * padX, h = fontSize + 2 * padY;
  return {
    markup:
      roundRect(cx - w / 2, top, w, h, 0, INK) +
      svgText(cx, top + h / 2 + fontSize * 0.35, text, "RobotoBlack", fontSize, "#fff", { field, word }),
    w, h,
  };
}

/* The regular price on a sale/promo sign, struck through in red so the
   saving is obvious at a glance (Cody, 2026-12-08) — same look as the
   clearance signs' WAS price. Returns { markup, h }. */
function struckRegPrice(cx, top, text, fontSize, maxW, field) {
  let sz = fontSize;
  const tw = () => textWidth(text, "RobotoBold", sz);
  if (maxW && tw() > maxW * 0.9) sz *= (maxW * 0.9) / tw();
  const w = tw();
  const y = top + sz * 0.85;
  const strikeY = top + sz * 0.55;
  let m = svgText(cx, y, text, "RobotoBold", sz, GRAY11, { field });
  m += `<line data-strike="1" x1="${(cx - w / 2 - sz * 0.12).toFixed(2)}" y1="${strikeY.toFixed(2)}" x2="${(cx + w / 2 + sz * 0.12).toFixed(2)}" y2="${strikeY.toFixed(2)}" stroke="${ACE_RED}" stroke-width="${Math.max(1.6, sz * 0.09).toFixed(2)}"/>`;
  return { markup: m, w, h: sz * 1.15 };
}

/* Largest font size (≤ fontSize) at which a black chip of `text` still
   fits in maxW — tall, narrow sizes (5×7, 3×5) need it. */
function chipFitSize(text, fontSize, maxW) {
  const perPt = textWidth(text, "RobotoBlack", 100) / 100 + 1; // text + 2×0.5em padding
  return Math.min(fontSize, (maxW * 0.92) / perPt);
}

function rewardsLine(cx, y, size, text) {
  return svgText(cx, y, text || "ACE REWARDS EXCLUSIVE*", "RobotoBold", size, ACE_RED, { letterSpacing: (size * 0.08).toFixed(2), word: "rewards" });
}

/* Product image centered in a zone, preserving aspect. */
function imageMarkup(dataURI, natural, cx, top, maxW, maxH) {
  if (!dataURI || maxH <= 8) return { markup: "", h: 0 };
  const scale = Math.min(maxW / natural.w, maxH / natural.h);
  const w = natural.w * scale, h = natural.h * scale;
  return {
    markup: `<g data-elem="image"><image x="${(cx - w / 2).toFixed(2)}" y="${(top + (maxH - h) / 2).toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" href="${dataURI}"/></g>`,
    h: maxH,
  };
}

/* Lines + size for a product name: up to maxLines balanced lines at the
   largest size ≤ target that fits maxW. A name that would need text
   smaller than MIN_TEXT instead wraps onto as many lines as it takes at
   MIN_TEXT. h is the block height (lines × 1.16 em). */
function fitName(name, target, maxW, maxLines, family) {
  const fam = family || "RobotoBold";
  const fit = balancedLines(name, fam, target, maxW, Math.min(2, maxLines || 2));
  const words = String(name).trim().split(/\s+/);
  if (fit.lines.length === 2 && !String(name).includes("\n")) {
    // of the splits that print at this size, the most even one
    let bestI = -1, bestW = Infinity;
    for (let i = 1; i < words.length; i++) {
      const w = Math.max(textWidth(words.slice(0, i).join(" "), fam, 100), textWidth(words.slice(i).join(" "), fam, 100));
      if (w < bestW) { bestW = w; bestI = i; }
    }
    if (bestI > 0 && (maxW / bestW) * 100 >= fit.size * 0.999) fit.lines = [words.slice(0, bestI).join(" "), words.slice(bestI).join(" ")];
  }
  if ((maxLines || 2) >= 3 && words.length >= 3 && !String(name).includes("\n")) {
    // three balanced lines, when they print clearly bigger than two
    const w1 = words.map((w) => textWidth(w, fam, 100));
    const sp = textWidth(" ", fam, 100);
    const lw = (a, b) => w1.slice(a, b).reduce((x, y) => x + y, 0) + sp * (b - a - 1);
    let best = null;
    for (let i = 1; i < words.length - 1; i++) {
      for (let j = i + 1; j < words.length; j++) {
        const widest = Math.max(lw(0, i), lw(i, j), lw(j, words.length));
        if (!best || widest < best.widest) best = { widest, i, j };
      }
    }
    const size3 = Math.min(target, (maxW / best.widest) * 100);
    if (size3 > fit.size * 1.04) {
      fit.size = size3;
      fit.lines = [words.slice(0, best.i).join(" "), words.slice(best.i, best.j).join(" "), words.slice(best.j).join(" ")];
    }
  }
  if (fit.size < MIN_TEXT) {
    const lines = [];
    let cur = "";
    for (const w of String(name).trim().split(/\s+/)) {
      const t = cur ? cur + " " + w : w;
      if (cur && textWidth(t, fam, MIN_TEXT) > maxW) { lines.push(cur); cur = w; } else cur = t;
    }
    if (cur) lines.push(cur);
    fit.size = MIN_TEXT;
    fit.lines = lines;
  }
  fit.h = fit.lines.length * fit.size * 1.16;
  return fit;
}

/* Name block: up to 2 (or maxLines) balanced lines, RobotoBold. Returns
   markup + height. */
function nameBlock(cx, top, name, maxW, targetSize, minSize, maxLines) {
  if (!name) return { markup: "", h: 0 };
  const fit = fitName(name, targetSize, maxW, maxLines || 2);
  const size = Math.max(minSize || MIN_TEXT, fit.size);
  const lineGap = size * 0.16;
  let markup = `<g data-elem="name">`;
  let y = top + size * 0.85;
  for (const line of fit.lines) {
    markup += svgText(cx, y, line, "RobotoBold", size, INK, { field: "name" });
    y += size + lineGap;
  }
  return { markup: markup + `</g>`, h: fit.lines.length * (size + lineGap) };
}

/* The product-page URL a sign's QR code points at: the canonical URL the
   lookup captured, else an acehardware.com search for the SKU. */
function qrURLFor(spec) {
  if (!spec || !spec.qr) return null;
  if (spec.productUrl) return spec.productUrl;
  const sku = String(spec.sku || "").trim();
  return /^\d{4,9}$/.test(sku) ? `https://www.acehardware.com/search?query=${sku}` : null;
}

function skuFooter(W, H, frame, sku, detail, storeLine, barcode, scale, qrURL) {
  const f = scale || 1;
  const m = frame.margin;
  const cx = W / 2;
  let markup = `<g data-elem="footer">`;
  const skuSize = Math.max(MIN_TEXT, Math.min(Math.max(8.5, Math.min(15, H * 0.023)) * f, H * 0.04));
  const leftOff = [];
  const bottomPad = Math.max(6, H * 0.014);
  let y = H - m - bottomPad;

  // QR code bottom-right; skipped on shelf sizes — below ~0.45" a phone
  // can't reliably scan it, and it would crowd the footer out
  let qrSize = 0;
  if (qrURL && Math.min(W, H) >= 326 && typeof qrRects === "function") {
    const qs = Math.max(42, Math.min(Math.min(78, H * 0.085) * Math.min(f, 1.25), H * 0.12));
    const qx = W - m - 6 - qs, qy = H - m - 6 - qs;
    const qr = qrRects(qrURL, qx, qy, qs, INK);
    if (qr) {
      markup += qr.rects;
      qrSize = qs;
    }
  }
  // centered footer lines must stay clear of the QR corner (symmetric so
  // the centering holds)
  const centerAvail = W - 2 * (m + 10) - (qrSize ? 2 * (qrSize + 8) : 0);

  if (storeLine) {
    const s = Math.max(MIN_TEXT, skuSize * 0.72);
    const ss = Math.min(s, fitTextSize(storeLine, "RobotoMedium", s, centerAvail, 1));
    if (ss >= MIN_TEXT - 0.01) {
      markup += svgText(cx, y, storeLine, "RobotoMedium", ss, GRAY5);
      y -= s * 1.45;
    } else leftOff.push("Store name line");
  }
  if (sku) {
    let drewBars = false;
    // only a real 4–9 digit item number becomes a barcode — a pasted URL
    // or search phrase in the SKU field must not print as scannable noise
    if (barcode && /^\d{4,9}$/.test(String(sku)) && typeof code128Rects === "function") {
      const bcH = Math.min(H * 0.07, Math.max(12, Math.max(15, Math.min(30, H * 0.045)) * f));
      // width grows gently with the slider — bar spacing stays scannable
      const bw = Math.min(W * 0.5, Math.max(112, W * 0.24) * (0.6 + 0.4 * f));
      const dsize = Math.max(MIN_TEXT, skuSize * 0.95);
      const barsTop = y - dsize * 1.05 - bcH;
      const bc = code128Rects(sku, cx - bw / 2, barsTop, bw, bcH, INK);
      if (bc) {
        markup += svgText(cx, y, String(sku), "RobotoMedium", dsize, GRAY11, { letterSpacing: (dsize * 0.22).toFixed(2), field: "sku" });
        markup += bc.rects;
        y = barsTop - skuSize * 0.5;
        drewBars = true;
      }
    }
    if (!drewBars) {
      markup += svgText(cx, y, `SKU: ${sku}`, "RobotoMedium", skuSize, GRAY11, { field: "sku" });
      y -= skuSize * 1.5;
    }
  }
  if (detail) {
    const d0 = Math.max(MIN_TEXT, skuSize * 0.92);
    const ds = Math.min(d0, fitTextSize(detail, "RobotoMedium", d0, centerAvail, 1));
    if (ds >= MIN_TEXT - 0.01) {
      markup += svgText(cx, y, detail, "RobotoMedium", ds, GRAY11, { field: "detail" });
      y -= Math.max(skuSize, ds) * 1.4;
    } else leftOff.push("Detail line");
  }
  // the QR sits beside the footer stack, not in it — reserve enough for
  // whichever is taller so content above never runs into the QR corner
  const reserved = Math.max((H - m) - y, qrSize ? qrSize + 12 + bottomPad : 0);
  return { markup: markup + `</g>`, reserved, leftOff };
}

/* Which side-by-side arrangement a product sign uses, or null for the
   stacked (photo on top) layout. See productSignTemplate. */
function sideArrangement(spec, W, H, hasImage, hasArrow) {
  if (!hasImage) return null;
  const a = spec && spec.arrange;
  if (a === "photo-left" || a === "photo-right") return a;
  if (hasArrow || a === "photo-top") return null;
  return W > H ? "photo-left" : null;
}

/* ---------- generic product-sign template ----------
   Layout: frame → header → [image] → name(+detail) → PRICE AREA → sku footer.
   priceArea(cx, top, availW, availH) → {markup, h}. */
async function productSignTemplate(spec, Win, Hin, priceAreaFrac, priceArea, opts) {
  const W = Win * PPI, H = Hin * PPI;
  const o = opts || {};
  const frame = signFrame(W, H);
  const noLogo = spec.showLogo === false;
  const logoURI = noLogo ? null : await getLogoURI();
  const dates = formatSaleDates(spec.startDate, spec.endDate);
  const small = Math.min(Win, Hin) <= 5.6;
  const header = signHeader(W, H, frame, logoURI, dates, small, noLogo, elemScale(spec, "logo"), (opts && opts.pillInset) || 0);
  const footer = skuFooter(W, H, frame, spec.sku, spec.detail, spec.storeLine, spec.barcode, elemScale(spec, "footer"), qrURLFor(spec));
  // arrowCol reserves a column on one side (for a pointer arrow) and shifts
  // the whole content block — image, name AND price together — to the other
  // side by half that width. Everything keeps one shared centerline, so the
  // three elements stay vertically aligned with each other; the block just
  // sits off-center to clear the arrow.
  const arrowCol = o.arrowCol || 0;
  const cx = W / 2 + (o.arrowSide === "left" ? arrowCol / 2 : o.arrowSide === "right" ? -arrowCol / 2 : 0);
  const maxW = W - 2 * frame.margin - 2 * Math.max(10, W * 0.03) - arrowCol;

  let imgURI = null, imgNat = { w: 1, h: 1 };
  if (spec.image && !o.noImage) {
    try {
      // Re-encode to baseline JPEG so it survives into the PDF (jsPDF can't
      // decode progressive/CMYK JPEG, WebP or AVIF that the browser renders).
      imgURI = await toDataURI(spec.image, "jpeg");
      imgNat = await imageSize(imgURI);
    } catch (e) { imgURI = null; }
  }

  const contentTop = header.contentTop;
  const contentBottom = H - frame.margin - footer.reserved;
  const contentH = contentBottom - contentTop;

  const scImage = elemScale(spec, "image");
  const scName = elemScale(spec, "name");
  const scPrice = elemScale(spec, "price");

  // Arrangement (editor's Look tab): the photo in its own column beside the
  // name + price, instead of stacked above them. spec.arrange:
  //   missing / "" / "auto" — automatic: landscape sizes with a photo put
  //     it on the left (the price gets the whole right half); portrait
  //     sizes stack it on top. Signs saved before 5.2 have no arrange, so
  //     they get the automatic layout too.
  //   "photo-top" — always stacked, even on a landscape size
  //   "photo-left" / "photo-right" — always side by side
  // Arrow signs keep their stacked layout (the arrow owns one side).
  const side = sideArrangement(spec, W, H, !!imgURI && !o.noImage, !!arrowCol);
  if (side) {
    const left = cx - maxW / 2;
    const gapX = Math.max(10, maxW * 0.04);
    // automatic gives the price a little more of the width than a chosen
    // side arrangement (which keeps its pre-5.2 proportions)
    const autoSide = spec.arrange !== "photo-left" && spec.arrange !== "photo-right";
    const imgColW = Math.max(maxW * 0.22, Math.min(maxW * 0.62, maxW * (autoSide ? 0.36 : 0.42) * scImage));
    const textW = maxW - imgColW - gapX;
    const imgCx = side === "photo-left" ? left + imgColW / 2 : left + maxW - imgColW / 2;
    const textCx = side === "photo-left" ? left + imgColW + gapX + textW / 2 : left + textW / 2;
    // with the logo over the photo and no date pill, the text column runs
    // up beside the logo — on a 5×3 that's a third more height for the price
    const besideLogo = side === "photo-left" && !header.pillH && header.logoRight <= left + imgColW + gapX * 0.5;
    const textTop = besideLogo ? header.innerTop : contentTop;
    const textH = contentBottom - textTop;
    const gapY = Math.max(5, H * 0.012);
    let mk = frame.markup + header.markup;
    mk += imageMarkup(imgURI, imgNat, imgCx, contentTop, imgColW, contentH).markup;
    const probe = (t) => (spec.name ? fitName(spec.name, t, textW, 3) : { size: 0, lines: [], h: 0 });
    const room = textH - (spec.name && priceAreaFrac > 0 ? gapY : 0);
    // the name takes at most about a third of the column; the price area
    // gets everything else
    let nameT = Math.max(13, H * 0.07) * scName;
    let nf = probe(nameT);
    const nameCap = priceAreaFrac > 0 ? room * Math.min(0.55, 0.34 * scName) : room;
    for (let i = 0; i < 8 && nf.h > nameCap && nf.size > MIN_TEXT; i++) {
      nameT = Math.max(MIN_TEXT, Math.min(nameT * 0.92, nf.size * Math.sqrt(nameCap / nf.h)));
      nf = probe(nameT);
    }
    let priceFull = priceAreaFrac > 0 ? Math.max(24, room - nf.h) : 0;
    // a price the column width holds back doesn't need all that height:
    // the name and price then sit together, centered in the column
    if (o.priceNeed && priceFull > 24) priceFull = Math.max(24, Math.min(priceFull, o.priceNeed(textW, priceFull)));
    const priceH = scPrice < 1 ? Math.max(24, priceFull * scPrice) : priceFull;
    const used = nf.h + priceH + (spec.name && priceH ? gapY : 0);
    let y = textTop + Math.max(0, (textH - used) / 2);
    if (spec.name) {
      const nb = nameBlock(textCx, y, spec.name, textW, nf.size, undefined, 3);
      mk += nb.markup;
      y += nb.h + gapY;
    }
    if (priceAreaFrac > 0) {
      const pa = priceArea(textCx, y, textW, priceH, spec, { side: true });
      mk += `<g data-elem="price">${pa.markup}</g>`;
    }
    mk += footer.markup;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${mk}</svg>`;
  }

  const nameTarget = Math.max(13, H * 0.058);
  const gap = Math.max(5, H * 0.012);
  const probeName = (target) => (spec.name ? fitName(spec.name, target, maxW, 2) : { size: 0, lines: [], h: 0 });

  // Base allocation (all sliders at 100%): name measured first so the
  // image can absorb leftover space, price area a fixed fraction.
  const priceBase = priceAreaFrac > 0 ? contentH * priceAreaFrac : 0;
  const baseName = probeName(nameTarget);
  const imgBase = imgURI ? Math.max(0, contentH - priceBase - baseName.h - gap * 2.5) : 0;

  // Sliders scale each element's share of the zone; when the boosted total
  // no longer fits, every share shrinks proportionally — a bigger photo
  // squeezes the name and price instead of covering them.
  let priceH = priceBase * scPrice;
  let nameFit = scName === 1 ? baseName : probeName(nameTarget * scName);
  let imgH = imgBase * scImage;
  const room = contentH - gap * 2.5;
  const want = priceH + nameFit.h + imgH;
  if (want > room && want > 0) {
    const k = room / want;
    priceH *= k;
    imgH *= k;
    nameFit = probeName(Math.max(MIN_TEXT, nameTarget * scName * k));
  }

  let y = contentTop;
  let markup = frame.markup + header.markup;
  if (imgURI && imgH > 20) {
    const im = imageMarkup(imgURI, imgNat, cx, y, maxW * 0.9, imgH);
    markup += im.markup;
    y += im.h + gap;
  } else if (imgURI) {
    y += gap * 0.5;
  }
  if (spec.name) {
    // with no price area, the name centers in the remaining space
    if (priceAreaFrac === 0 && !imgURI) {
      y += Math.max(0, (contentBottom - y - nameFit.h) / 2);
    }
    const nb = nameBlock(cx, y, spec.name, maxW, nameFit.size);
    markup += nb.markup;
    y += nb.h + gap * 0.6;
  }
  if (priceAreaFrac > 0) {
    // the price area absorbs whatever is left; a shrunk price slider takes
    // a centered share of that instead of stretching back to fill it
    const remaining = Math.max(24, contentBottom - y);
    const availH = scPrice < 1 ? Math.max(24, remaining * scPrice) : remaining;
    const pa = priceArea(cx, y + (remaining - availH) / 2, maxW, availH, spec, { wide: W > H && !imgURI });
    markup += `<g data-elem="price">${pa.markup}</g>`;
  }
  markup += footer.markup;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${markup}</svg>`;
}

/* Center a stack of parts vertically in the price area. Parts are laid out
   top→bottom; each part fn(top) returns its height. */
function stack(top, availH, partHeights, gapFrac) {
  const gaps = partHeights.length - 1;
  const gap = Math.max(4, availH * (gapFrac == null ? 0.06 : gapFrac));
  const total = partHeights.reduce((a, b) => a + b, 0) + gaps * gap;
  let y = top + Math.max(0, (availH - total) / 2);
  return { start: y, gap };
}

/* Wrap a sign rendered at the CUT dimensions with its laminate cut guide:
   the artwork sits centered on the nominal-size page and a light dashed
   rounded rect marks the cut line (gray #AAAAAA, 0.6pt, dash 4/2 — the
   legacy draw_with_cut_guide style). The body is NOT scaled: it is
   rendered natively at (W−2c)×(H−2c), so typography keeps its proportions
   instead of being squeezed the way the legacy tool did. */
function withCutGuide(svg, Win, Hin, cutIn) {
  const W = Win * PPI, H = Hin * PPI, c = cutIn * PPI;
  const k = PPI / 72; // pt → px
  const body = svg.replace(/^<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">` +
    `<rect width="${W}" height="${H}" fill="#ffffff"/>` +
    `<g transform="translate(${c.toFixed(2)},${c.toFixed(2)})">${body}</g>` +
    `<rect x="${c.toFixed(2)}" y="${c.toFixed(2)}" width="${(W - 2 * c).toFixed(2)}" height="${(H - 2 * c).toFixed(2)}" fill="none" stroke="#AAAAAA" stroke-width="${(0.6 * k).toFixed(2)}" stroke-dasharray="${(4 * k).toFixed(2)} ${(2 * k).toFixed(2)}"/>` +
    `</svg>`;
}

/* Render a sign type at a registered size. Every size carries a cut inset
   (1/8" laminate seal all around): the artwork renders at the cut
   dimensions and is wrapped with the dashed cut line on the nominal-size
   page. The single entry point used by previews, thumbnails, sheets, and
   PDFs. */
async function renderSignSVG(typeId, spec, sizeId) {
  const t = typeById(typeId);
  const size = sizeById(sizeId);
  // extra boxes, nudges and colour live in render-custom.js; a sign with
  // none of them renders exactly as before
  const draw = (w, h) => (typeof renderCustomized === "function" ? renderCustomized(t, spec, w, h) : t.render(spec, w, h));
  if (!size.cut) return draw(size.w, size.h);
  const svg = await draw(size.w - 2 * size.cut, size.h - 2 * size.cut);
  return withCutGuide(svg, size.w, size.h, size.cut);
}

/* ---------- parts left off at a size ----------
   signLeftOff(typeId, sizeId, spec) → ["Bar & Chain table", …]: the parts
   of this sign that don't print at this size because their text can't fit
   at the 7 pt minimum (MIN_TEXT). Empty when everything prints. Same rules
   the renderers use, run without drawing (synchronous and cheap), so the
   editor can show "Left off at this size: …" under the preview. Labels:
     "Bar & Chain table", "Fits box" / "Works with box" / "Comes with box"
     (STIHL Product), "Features line" (STIHL Product), "Detail line",
     "Store name line", "Small line" (Big Text message); a Multi Product
     sheet prefixes "Product N: ". */
function signLeftOff(typeId, sizeId, spec) {
  try {
    const t = typeById(typeId);
    if (!t || !spec) return [];
    const size = sizeById(sizeId);
    let w = size.w - 2 * (size.cut || 0), h = size.h - 2 * (size.cut || 0);
    if (typeof customInnerSize === "function") ({ w, h } = customInnerSize(spec, w, h));
    const s = Object.assign({}, spec);
    const hide = s.hide;
    delete s.hide;
    applyHiddenFields(s, hide);
    if (!s.storeLine && typeof Settings !== "undefined" && Settings.get && Settings.get().printStoreLine) s.storeLine = Settings.get().storeLine;
    return Array.from(new Set(leftOffFor(t.id, s, w * PPI, h * PPI)));
  } catch (e) {
    return [];
  }
}

function leftOffFor(typeId, s, W, H) {
  if (typeId === "stihl_product") return stihlProductPlan(s, W, H).leftOff;
  if (typeId === "multi") {
    const products = normalizeMultiProducts(s);
    let top = 0;
    if (s.showLogo !== false) {
      const m = multiCellRects(products.length, W, H, 0).margin;
      let logoH = Math.max(22, Math.min(H * 0.1, 84)) * elemScale(s, "logo");
      logoH = Math.max(16, Math.min(logoH, H * 0.25, ((W - 2 * m) * 0.4) / 1.856));
      top = m + logoH;
    }
    const { cells } = multiCellRects(products.length, W, H, top);
    const out = [];
    products.forEach((p, i) => {
      const sub = Object.assign({}, p.spec);
      const hide = sub.hide;
      delete sub.hide;
      applyHiddenFields(sub, hide);
      sub.showLogo = false;
      if (s.storeLine) sub.storeLine = s.storeLine;
      for (const l of leftOffFor(p.typeId, sub, cells[i].w, cells[i].h)) out.push(`Product ${i + 1}: ${l}`);
    });
    return out;
  }
  const frame = signFrame(W, H);
  const sc = elemScale(s, "footer");
  if (typeId === "text_only" || (typeId === "big_text" && s.mode === "message")) {
    const footer = skuFooter(W, H, frame, s.sku, "", s.storeLine, false, sc);
    const out = footer.leftOff.slice();
    if (s.detail) {
      const header = signHeader(W, H, frame, null, formatSaleDates(s.startDate, s.endDate), Math.min(W, H) / PPI <= 5.6, s.showLogo === false, elemScale(s, "logo"));
      const contentH = H - frame.margin - footer.reserved - header.contentTop;
      if (!textOnlySmallLine(s, contentH, W - 2 * frame.margin - 2 * Math.max(10, W * 0.03))) out.push("Small line");
    }
    return out;
  }
  return skuFooter(W, H, frame, s.sku, s.detail, s.storeLine, s.barcode, sc, qrURLFor(s)).leftOff;
}

/* ---------- logo ---------- */
let _logoURI = null;
async function getLogoURI() {
  if (_logoURI) return _logoURI;
  try { _logoURI = await toDataURI("img/ace_logo_transparent.png"); }
  catch (e) { _logoURI = null; }
  return _logoURI;
}

/* ---------- price areas per sign type ---------- */

const AceRenderers = {};

/* Regular price — plain red price, superscript cents, optional unit. */
/* The bare red price line used by Regular Price and the arrow signs:
   $ DD ⁰⁰ with an optional unit under the cents, centered in the box. */
function bigPriceFit(availW, availH, spec, ctx) {
  const mp = moneyParts(spec.price);
  // 200 px keeps a portrait sign's price in proportion with its photo; a
  // landscape sign's price column (photo-left, or no photo at all) is
  // free to grow until the width stops it
  const c = ctx || {};
  let S = Math.min(availH * 0.82, c.side || c.wide ? Infinity : 200);
  // The unit label shares the cents column, so the fit must budget for
  // whichever is wider — a wide unit ("per gallon") otherwise extends
  // past the frame on a width-limited price.
  const measure = (s) =>
    textWidth("$", "RobotoBlack", s * 0.55) + textWidth(mp.d, "RobotoBlack", s) +
    Math.max(
      mp.c ? textWidth(mp.c, "RobotoBlack", s * 0.45) : 0,
      spec.unit ? textWidth(String(spec.unit), "RobotoBold", Math.max(MIN_TEXT, s * 0.16)) : 0
    ) + s * 0.08;
  if (measure(S) > availW) S *= availW / measure(S);
  return { mp, S, measure };
}

/* The height the big price actually uses in an availW × availH box (less
   than availH once the width holds it back). */
function bigPriceNeed(availW, availH, spec, ctx) {
  return Math.min(availH, bigPriceFit(availW, availH, spec, ctx).S / 0.82);
}

function bigPriceMarkup(cx, top, availW, availH, spec, ctx) {
  const { mp, S, measure } = bigPriceFit(availW, availH, spec, ctx);
  const w = measure(S);
  const x0 = cx - w / 2;
  const base = top + (availH - S * 1.05) / 2 + S * 0.9;
  let m = svgText(x0, supBaseline(base, S, S * 0.55, DOLLAR_TOP_EM), "$", "RobotoBlack", S * 0.55, ACE_RED, { anchor: "start", field: "price" });
  let cur = x0 + textWidth("$", "RobotoBlack", S * 0.55);
  m += svgText(cur, base, mp.d, "RobotoBlack", S, ACE_RED, { anchor: "start", field: "price" });
  cur += textWidth(mp.d, "RobotoBlack", S) + S * 0.08;
  if (mp.c) m += svgText(cur, supBaseline(base, S, S * 0.45, DIGIT_TOP_EM), mp.c, "RobotoBlack", S * 0.45, ACE_RED, { anchor: "start", field: "price" });
  if (spec.unit) m += svgText(cur, base, spec.unit, "RobotoBold", Math.max(MIN_TEXT, S * 0.16), GRAY11, { anchor: "start", field: "unit" });
  return m;
}

AceRenderers.regular = (spec, W, H) =>
  productSignTemplate(spec, W, H, String(spec.price || "").trim() ? 0.38 : 0, (cx, top, availW, availH, s, ctx) =>
    ({ markup: bigPriceMarkup(cx, top, availW, availH, spec, ctx), h: availH }),
  { priceNeed: (availW, availH) => bigPriceNeed(availW, availH, spec, { side: true }) });

/* Directional price signs — Regular Price plus a large Ace-red block arrow
   pointing at the product (hang or shelf-clip the sign beside, above, or
   below what it prices). */
function blockArrowMarkup(cx, cy, len, breadth, dir) {
  // Drawn pointing up in a len×breadth box centered on the origin, then
  // rotated into place. len runs along the pointing direction.
  const hh = len * 0.45;       // arrowhead length
  const sw = breadth * 0.52;   // shaft width
  const pts = [
    [0, -len / 2], [breadth / 2, -len / 2 + hh], [sw / 2, -len / 2 + hh],
    [sw / 2, len / 2], [-sw / 2, len / 2], [-sw / 2, -len / 2 + hh], [-breadth / 2, -len / 2 + hh],
  ].map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(" ");
  const rot = { up: 0, right: 90, down: 180, left: 270 }[dir] || 0;
  return `<g data-elem="arrow" transform="translate(${cx.toFixed(2)},${cy.toFixed(2)}) rotate(${rot})"><polygon points="${pts}" fill="${ACE_RED}"/></g>`;
}

const arrowSign = (dir) => (spec, Win, Hin) => {
  // Pixel dimensions + frame inset, mirroring signFrame/signHeader, so the
  // arrow can be pinned to the sign's outer border. The price-zone callback
  // only receives pixel coords, so these are closed over.
  const Wpx = Win * PPI, Hpx = Hin * PPI;
  const fm = frameMargin(Wpx, Hpx);
  const pad = Math.max(8, Math.min(Wpx, Hpx) * 0.022);
  const inset = fm + pad; // distance from the paper edge to content
  const aLen = Math.min(Wpx, Hpx) * 0.24;
  const horizontal = dir === "left" || dir === "right";
  const aBreadth = horizontal ? aLen * 0.72 : Math.min(Wpx * 0.16, aLen * 0.85);
  // Reserve the arrow's column and shift the content to the opposite side.
  // The arrow always sits on the right except when it points left, so the
  // content shifts left in every case but Left.
  const arrowSide = dir === "left" ? "left" : "right";
  const arrowCol = (horizontal ? aLen : aBreadth) + Wpx * 0.03;
  const opts = { arrowSide, arrowCol, pillInset: dir === "up" ? aBreadth + Wpx * 0.02 : 0 };
  return productSignTemplate(spec, Win, Hin, String(spec.price || "").trim() ? 0.42 : 0.3, (cx, top, availW, availH) => {
    const m = bigPriceMarkup(cx, top, availW, availH, spec);
    if (horizontal) {
      // vertically centered on the sign; hugs its side frame edge
      const ax = dir === "left" ? inset + aLen / 2 : Wpx - inset - aLen / 2;
      return { markup: m + blockArrowMarkup(ax, Hpx / 2, aLen, aBreadth, dir), h: availH };
    }
    // top-right / bottom-right corner, tip at the top/bottom frame
    const ax = Wpx - inset - aBreadth / 2;
    const ay = dir === "up" ? inset + aLen / 2 : Hpx - inset - aLen / 2;
    return { markup: m + blockArrowMarkup(ax, ay, aLen, aBreadth, dir), h: availH };
  }, opts);
};

AceRenderers.arrow_up = arrowSign("up");
AceRenderers.arrow_down = arrowSign("down");
AceRenderers.arrow_left = arrowSign("left");
AceRenderers.arrow_right = arrowSign("right");

/* Sale — black SALE chip + red block price (+ optional REG chip).
   Price/reg hide independently; the chip is the sign's identity. */
AceRenderers.sale = (spec, W, H) => {
  const hasPrice = !!String(spec.price || "").trim();
  return productSignTemplate(spec, W, H, hasPrice ? 0.46 : 0.26, (cx, top, availW, availH, s) => {
    // never wider than the sign: on a tall, narrow size (5×7, 3×5) with no
    // price yet the big SALE chip would otherwise run past the cut line
    const saleWord = wd(s, "sale", "SALE");
    const chipSize = Math.max(11, chipFitSize(saleWord, availH * (hasPrice ? 0.14 : 0.4), availW));
    const regSize = Math.max(8, availH * 0.1);
    const hasReg = !!String(s.regPrice || "").trim();
    const blockH = availH * (hasReg ? 0.52 : 0.6);
    const parts = [chipSize * 1.52];
    if (hasPrice) parts.push(blockH);
    if (hasReg) parts.push(regSize * 1.52);
    const st = stack(top, availH, parts, 0.05);
    let y = st.start;
    let m = "";
    const chip = blackChip(cx, y, saleWord, chipSize, null, "sale");
    m += chip.markup; y += chip.h + st.gap;
    if (hasPrice) {
      const blk = priceBlockMarkup(cx, y, s.price, blockH, availW, s.unit ? { suffixWord: s.unit.replace(/^\//, ""), suffixField: "unit" } : { suffixWord: wd(s, "each", "each"), suffixWordKey: "each" });
      m += blk.markup; y += blk.h + st.gap;
    }
    if (hasReg) {
      m += struckRegPrice(cx, y, `${wd(s, "reg", "REG.")} ${fmtMoney(s.regPrice)}`, regSize * 1.15, availW, "regPrice").markup;
    }
    return { markup: m, h: availH };
  });
};

/* Percent off — red block "00% OFF" (optionally "UP TO"). */
AceRenderers.percent_off = (spec, W, H) =>
  productSignTemplate(spec, W, H, 0.44, (cx, top, availW, availH, s) => {
    const pct = String(s.percent || "").trim() ? String(parseInt(s.percent, 10) || 0) : "__";
    let m = "";
    let y = top;
    let blockAvail = availH;
    if (s.upTo) {
      const upSize = Math.max(10, availH * 0.13);
      m += svgText(cx, y + upSize, wd(s, "upTo", "UP TO"), "RobotoBlack", upSize, INK, { letterSpacing: (upSize * 0.12).toFixed(2), word: "upTo" });
      y += upSize * 1.5;
      blockAvail -= upSize * 1.5;
    }
    let S = blockAvail * 0.62;
    const offWord = wd(s, "off", "OFF");
    const compute = (sz) => {
      const dW = textWidth(pct, "RobotoBlack", sz);
      const pctW = textWidth("%", "RobotoBlack", sz * 0.42);
      const offW = textWidth(offWord, "RobotoBlack", sz * 0.3);
      const padX = sz * 0.2;
      return { w: dW + Math.max(pctW, offW) + sz * 0.08 + padX * 2, dW, padX };
    };
    let mtr = compute(S);
    if (mtr.w > availW) { S *= availW / mtr.w; mtr = compute(S); }
    const bh = S * 1.24;
    const bx = cx - mtr.w / 2;
    const by = y + (blockAvail - bh) / 2;
    m += roundRect(bx, by, mtr.w, bh, 0, ACE_RED);
    const dx = bx + mtr.padX;
    const base = by + bh / 2 + S * 0.36;
    m += svgText(dx, base, pct, "RobotoBlack", S, "#fff", { anchor: "start", field: "percent" });
    const rx = dx + mtr.dW + S * 0.08;
    m += svgText(rx, by + bh * 0.28 + S * 0.42 * 0.36, "%", "RobotoBlack", S * 0.42, "#fff", { anchor: "start" });
    m += svgText(rx, by + bh - S * 0.16, offWord, "RobotoBlack", S * 0.3, "#fff", { anchor: "start", word: "off" });
    return { markup: m, h: availH };
  });

/* BOGO free — BUY ONE (ink) GET ONE (red) + giant red FREE. */
AceRenderers.bogo_free = (spec, W, H) =>
  productSignTemplate(spec, W, H, 0.5, (cx, top, availW, availH, s) => {
    const buyW = wd(s, "buy", "BUY ONE"), getW = wd(s, "get", "GET ONE"), freeW = wd(s, "free", "FREE");
    const longest = Math.max(textWidth(buyW, "RobotoBlack", 100), textWidth(getW, "RobotoBlack", 100)) / 100;
    const lineSize = Math.min(availH * 0.17, availW / 7.2, (availW * 0.96) / (longest + 0.07));
    const freeH = availH * 0.52;
    const st = stack(top, availH, [lineSize * 1.2, lineSize * 1.2, freeH], 0.045);
    let y = st.start;
    let m = "";
    m += svgText(cx, y + lineSize, buyW, "RobotoBlack", lineSize, INK, { letterSpacing: "1", word: "buy" });
    y += lineSize * 1.2 + st.gap;
    m += svgText(cx, y + lineSize, getW, "RobotoBlack", lineSize, ACE_RED, { letterSpacing: "1", word: "get" });
    y += lineSize * 1.2 + st.gap;
    const fSize = Math.min(freeH, ((availW * 0.96) / (textWidth(freeW, "RobotoBlack", 100) + 2 * (freeW.length - 1))) * 100);
    m += svgText(cx, y + fSize * 0.86, freeW, "RobotoBlack", fSize, ACE_RED, { letterSpacing: "2", word: "free" });
    return { markup: m, h: availH };
  });

/* BOGO percent — BUY ONE / GET ONE + red block "00% OFF". */
AceRenderers.bogo_percent = (spec, W, H) =>
  productSignTemplate(spec, W, H, 0.5, (cx, top, availW, availH, s) => {
    const pct = String(s.percent || "").trim() ? String(parseInt(s.percent, 10) || 0) : "__";
    const buyW = wd(s, "buy", "BUY ONE"), getW = wd(s, "get", "GET ONE"), offWord = wd(s, "off", "OFF");
    const longest = Math.max(textWidth(buyW, "RobotoBlack", 100), textWidth(getW, "RobotoBlack", 100)) / 100;
    const lineSize = Math.min(availH * 0.15, availW / 7.5, (availW * 0.96) / (longest + 0.07));
    const blockH = availH * 0.5;
    const st = stack(top, availH, [lineSize * 1.2, lineSize * 1.2, blockH], 0.04);
    let y = st.start;
    let m = svgText(cx, y + lineSize, buyW, "RobotoBlack", lineSize, INK, { letterSpacing: "1", word: "buy" });
    y += lineSize * 1.2 + st.gap;
    m += svgText(cx, y + lineSize, getW, "RobotoBlack", lineSize, INK, { letterSpacing: "1", word: "get" });
    y += lineSize * 1.2 + st.gap;
    let S = blockH * 0.6;
    const compute = (sz) => {
      const dW = textWidth(pct + "%", "RobotoBlack", sz);
      const offW = textWidth(offWord, "RobotoBlack", sz * 0.5);
      return { w: dW + sz * 0.18 + offW + sz * 0.4, dW };
    };
    let mtr = compute(S);
    if (mtr.w > availW) { S *= availW / mtr.w; mtr = compute(S); }
    const bh = S * 1.26, bw = mtr.w;
    const bx = cx - bw / 2;
    m += roundRect(bx, y, bw, bh, 0, ACE_RED);
    const base = y + bh / 2 + S * 0.36;
    m += svgText(bx + S * 0.2, base, pct + "%", "RobotoBlack", S, "#fff", { anchor: "start", field: "percent" });
    m += svgText(bx + S * 0.2 + mtr.dW + S * 0.18, base, offWord, "RobotoBlack", S * 0.5, "#fff", { anchor: "start", word: "off" });
    return { markup: m, h: availH };
  });

/* 2 For $X — SALE chip + red block "2/$00⁰⁰". */
AceRenderers.two_for = (spec, W, H) =>
  productSignTemplate(spec, W, H, 0.46, (cx, top, availW, availH, s) => {
    const qty = Math.max(2, parseInt(s.qty, 10) || 2);
    const chipSize = Math.max(11, availH * 0.14);
    const blockH = availH * 0.6;
    const st = stack(top, availH, [chipSize * 1.52, blockH], 0.05);
    let y = st.start;
    const saleWord = wd(s, "sale", "SALE");
    const chip = blackChip(cx, y, saleWord, Math.min(chipSize, chipFitSize(saleWord, chipSize, availW)), null, "sale");
    let m = chip.markup;
    y += chip.h + st.gap;
    const blk = priceBlockMarkup(cx, y, s.price, blockH, availW, { pre: `${qty}/`, preField: "qty" });
    m += blk.markup;
    return { markup: m, h: availH };
  });

/* Instant savings — REWARDS line, SAVE $X INSTANTLY, price block, REG chip.
   The price block and REG chip hide independently. */
AceRenderers.instant_savings = (spec, W, H) =>
  productSignTemplate(spec, W, H, String(spec.price || "").trim() ? 0.55 : 0.4, (cx, top, availW, availH, s) => {
    const hasPrice = !!String(s.price || "").trim();
    const rewardsW = wd(s, "rewards", "ACE REWARDS EXCLUSIVE*"), saveWd = wd(s, "save", "SAVE"), instWd = wd(s, "instantly", "INSTANTLY");
    let rw = Math.max(MIN_TEXT, availH * 0.075);
    const rwW = textWidth(rewardsW, "RobotoBold", rw) * 1.08; // + letter spacing
    if (rwW > availW * 0.94) rw = Math.max(MIN_TEXT, rw * (availW * 0.94) / rwW);
    let saveSize = Math.max(13, availH * (hasPrice ? 0.15 : 0.24));
    {
      // the SAVE / $X group is linear in saveSize: scale it to fit the width
      const sv0 = parseFloat(String(s.savings || "0").replace(/[^0-9.]/g, "")) || 0;
      const amt0 = String(s.savings || "").trim() ? "$" + (Number.isInteger(sv0) ? String(sv0) : sv0.toFixed(2)) : "$__";
      const per = Math.max(textWidth(saveWd, "RobotoBlack", 100), textWidth(instWd, "RobotoBlack", 52) * Math.max(1, MIN_TEXT / (saveSize * 0.52))) / 100 +
        0.3 + (textWidth(amt0, "RobotoBlack", 155) / 100 + 1.55 * 0.36);
      saveSize = Math.min(saveSize, (availW * 0.94) / per);
    }
    const blockH = availH * 0.4;
    const regSize = Math.max(8, availH * 0.085);
    // The SAVE row is as tall as its red amount block (amtS·1.1 below), not
    // just the SAVE word — budgeting the smaller value pushed the stack's
    // bottom row out of the price area.
    const parts = [rw * 1.4, Math.max(saveSize * 1.35, saveSize * 1.55 * 1.1)];
    if (hasPrice) parts.push(blockH);
    if (s.regPrice) parts.push(regSize * 1.5);
    const st = stack(top, availH, parts, 0.035);
    let y = st.start;
    let m = rewardsLine(cx, y + rw, rw, rewardsW);
    y += rw * 1.4 + st.gap;
    // SAVE $X INSTANTLY — SAVE/INSTANTLY stacked left of red $ block
    // Never round a savings amount: "$7.50 off" printed as "SAVE $8" is a
    // customer-facing overstatement of the offer. Whole dollars stay bare.
    const sv = parseFloat(String(s.savings || "0").replace(/[^0-9.]/g, "")) || 0;
    const amt = String(s.savings || "").trim()
      ? "$" + (Number.isInteger(sv) ? String(sv) : sv.toFixed(2))
      : "$__"; // half-typed sign should look unfinished, not like a $0 offer
    const instS = Math.max(MIN_TEXT, saveSize * 0.52);
    const saveW = Math.max(textWidth(saveWd, "RobotoBlack", saveSize), textWidth(instWd, "RobotoBlack", instS));
    const amtS = saveSize * 1.55;
    const amtW = textWidth(amt, "RobotoBlack", amtS) + amtS * 0.36;
    const grpW = saveW + saveSize * 0.3 + amtW;
    const gx = cx - grpW / 2;
    m += svgText(gx + saveW, y + saveSize, saveWd, "RobotoBlack", saveSize, INK, { anchor: "end", word: "save" });
    m += svgText(gx + saveW, y + saveSize + Math.max(saveSize * 0.62, instS * 1.15), instWd, "RobotoBlack", instS, ACE_RED, { anchor: "end", word: "instantly" });
    const abH = amtS * 1.1;
    m += roundRect(gx + saveW + saveSize * 0.3, y, amtW, abH, 0, ACE_RED);
    m += svgText(gx + saveW + saveSize * 0.3 + amtW / 2, y + abH / 2 + amtS * 0.36, amt, "RobotoBlack", amtS, "#fff", { field: "savings" });
    y += Math.max(saveSize * 1.35, abH) + st.gap;
    if (hasPrice) {
      const blk = priceBlockMarkup(cx, y, s.price, blockH, availW, { suffixWord: wd(s, "each", "each"), suffixWordKey: "each" });
      m += blk.markup;
      y += blk.h + st.gap;
    }
    if (s.regPrice) {
      m += struckRegPrice(cx, y, `${wd(s, "reg", "REG.")} ${fmtMoney(s.regPrice)}`, regSize * 1.15, availW, "regPrice").markup;
    }
    return { markup: m, h: availH };
  });

/* Was / Now — clearance pricing: THIS UNIT ONLY chip, struck WAS price,
   red block "NOW $00⁰⁰". */
AceRenderers.was_now = (spec, W, H) =>
  productSignTemplate(spec, W, H, 0.5, (cx, top, availW, availH, s, ctx) => {
    const showChip = s.unitOnly !== false;
    // a wide, photo-less price area is short for its width: the NOW block
    // gets a bigger share of the height (it can use the width) and the
    // chip and WAS line a smaller one
    const wide = !!(ctx && ctx.wide);
    const unitW = wd(s, "unitOnly", "THIS UNIT ONLY"), wasW = wd(s, "was", "WAS"), nowW = wd(s, "now", "NOW") + " ", noRetW = wd(s, "noReturns", "No returns");
    let chipSize = Math.max(10, chipFitSize(unitW, availH * (wide ? 0.095 : 0.115), availW));
    let wasSize = Math.max(11, availH * (wide ? 0.125 : 0.155));
    let noteSize = Math.max(MIN_TEXT, availH * (wide ? 0.062 : 0.072));
    let blockH = availH * (showChip ? (wide ? 0.54 : 0.42) : (wide ? 0.62 : 0.5));
    // a price block held back by the width is shorter than its share
    blockH = Math.min(blockH, priceBlockMarkup(cx, 0, s.price, blockH, availW, { pre: nowW }).h);
    const parts = () => (showChip ? [chipSize * 1.52] : []).concat([wasSize * 1.3, blockH, noteSize * 1.5]);
    // the parts plus their gaps must fit the area — they used to run ~5%
    // over, pushing "No returns" into the footer's barcode
    const gapH = Math.max(4, availH * 0.05) * (parts().length - 1);
    const sum = parts().reduce((a, b) => a + b, 0);
    if (sum + gapH > availH) {
      const k = Math.max(0.3, (availH - gapH) / sum);
      chipSize *= k; wasSize *= k; blockH *= k; noteSize = Math.max(MIN_TEXT, noteSize * k);
    }
    const st = stack(top, availH, parts(), 0.05);
    let y = st.start;
    let m = "";
    if (showChip) {
      const chip = blackChip(cx, y, unitW, chipSize, null, "unitOnly");
      m += chip.markup;
      y += chip.h + st.gap;
    }
    const wasText = `${wasW} ${fmtMoney(s.regPrice)}`;
    let wSz = wasSize;
    const wW = () => textWidth(wasText, "RobotoBold", wSz);
    if (wW() > availW * 0.8) wSz *= (availW * 0.8) / wW();
    m += svgText(cx, y + wSz * 0.85, wasText, "RobotoBold", wSz, GRAY11, { field: "regPrice" });
    const strikeY = y + wSz * 0.55;
    const strikeW = wW();
    m += `<line x1="${(cx - strikeW / 2 - wSz * 0.12).toFixed(2)}" y1="${strikeY.toFixed(2)}" x2="${(cx + strikeW / 2 + wSz * 0.12).toFixed(2)}" y2="${strikeY.toFixed(2)}" stroke="${ACE_RED}" stroke-width="${Math.max(1.6, wSz * 0.09).toFixed(2)}"/>`;
    y += wSz * 1.3 + st.gap;
    const blk = priceBlockMarkup(cx, y, s.price, blockH, availW, { pre: nowW, preWordKey: "now" });
    m += blk.markup;
    y += blk.h + st.gap;
    // Clearance terms, same fine-print style as Final Sale's note.
    m += svgText(cx, y + Math.min(noteSize, fitTextSize(noRetW, "RobotoBold", noteSize, availW, 1)), noRetW, "RobotoBold", Math.max(MIN_TEXT, Math.min(noteSize, fitTextSize(noRetW, "RobotoBold", noteSize, availW, 1))), GRAY11, { word: "noReturns" });
    return { markup: m, h: availH };
  });

/* Final sale — stacked FINAL (ink) / SALE (red) headline with a linked
   asterisk, optional price block, and a small fine-print line
   (default "*No returns"). */
AceRenderers.final_sale = (spec, W, H) => {
  const hasPrice = !!String(spec.price || "").trim();
  return productSignTemplate(spec, W, H, hasPrice ? 0.52 : 0.44, (cx, top, availW, availH, s) => {
    const noteText = String(s.note == null ? "*No returns" : s.note).trim();
    const noteSize = Math.max(MIN_TEXT, Math.min(availH * 0.072, fitTextSize(noteText || "x", "RobotoBold", availH * 0.072, availW, 1)));
    const noteH = noteText ? noteSize * 1.5 : 0;
    const blockH = hasPrice ? availH * 0.34 : 0;
    const wordAvail = availH - noteH - blockH;
    let wordSize = wordAvail * 0.38;
    const fitW = (t, sz) => textWidth(t, "RobotoBlack", sz) + sz * 0.16 * (t.length - 1);
    const finalW = wd(s, "final", "FINAL"), saleW2 = wd(s, "sale", "SALE");
    for (const word of [finalW, saleW2]) {
      if (fitW(word, wordSize) > availW) wordSize *= availW / fitW(word, wordSize);
    }
    const parts = [wordSize * 1.06, wordSize * 1.06];
    if (hasPrice) parts.push(blockH);
    if (noteText) parts.push(noteH);
    const st = stack(top, availH, parts, 0.03);
    let y = st.start;
    const ls = (wordSize * 0.16).toFixed(2);
    let m = svgText(cx, y + wordSize * 0.88, finalW, "RobotoBlack", wordSize, INK, { letterSpacing: ls, word: "final" });
    y += wordSize * 1.06 + st.gap;
    m += svgText(cx, y + wordSize * 0.88, saleW2, "RobotoBlack", wordSize, ACE_RED, { letterSpacing: ls, word: "sale" });
    if (noteText) {
      // linked asterisk raised after SALE
      const saleW = fitW(saleW2, wordSize);
      m += svgText(cx + saleW / 2 + wordSize * 0.1, y + wordSize * 0.42, "*", "RobotoBlack", Math.max(MIN_TEXT, wordSize * 0.42), ACE_RED, { anchor: "start" });
    }
    y += wordSize * 1.06 + st.gap;
    if (hasPrice) {
      const blk = priceBlockMarkup(cx, y, s.price, blockH, availW, { suffixWord: wd(s, "each", "each"), suffixWordKey: "each" });
      m += blk.markup;
      y += blk.h + st.gap;
    }
    if (noteText) {
      m += svgText(cx, y + noteSize, noteText, "RobotoBold", noteSize, GRAY11, { field: "note" });
    }
    return { markup: m, h: availH };
  });
};

/* Buy N get $X off — BUY TWO GET + red block "$00 OFF". */
AceRenderers.buy_get_off = (spec, W, H) =>
  productSignTemplate(spec, W, H, 0.48, (cx, top, availW, availH, s) => {
    const qtyWords = { 2: "TWO", 3: "THREE", 4: "FOUR", 5: "FIVE" };
    const q = qtyWords[parseInt(s.qty, 10)] || String(s.qty || "TWO");
    const buyGetW = wd(s, "buyGet", `BUY ${q} GET`), offWord = wd(s, "off", "OFF");
    const lineSize = Math.min(availH * 0.16, availW / 8, ((availW * 0.96) / (textWidth(buyGetW, "RobotoBlack", 100) + buyGetW.length)) * 100);
    const blockH = availH * 0.56;
    const st = stack(top, availH, [lineSize * 1.25, blockH], 0.05);
    let y = st.start;
    let m = svgText(cx, y + lineSize, buyGetW, "RobotoBlack", lineSize, INK, { letterSpacing: "1", word: "buyGet" });
    y += lineSize * 1.25 + st.gap;
    // Never round a savings amount: "$7.50 off" printed as "SAVE $8" is a
    // customer-facing overstatement of the offer. Whole dollars stay bare.
    const sv = parseFloat(String(s.savings || "0").replace(/[^0-9.]/g, "")) || 0;
    const amt = String(s.savings || "").trim()
      ? "$" + (Number.isInteger(sv) ? String(sv) : sv.toFixed(2))
      : "$__"; // half-typed sign should look unfinished, not like a $0 offer
    let S = blockH * 0.62;
    const compute = (sz) => {
      const aW = textWidth(amt, "RobotoBlack", sz);
      const offW = textWidth(offWord, "RobotoBlack", sz * 0.36);
      return { w: sz * 0.4 + aW + sz * 0.12 + offW, aW };
    };
    let mtr = compute(S);
    if (mtr.w > availW) { S *= availW / mtr.w; mtr = compute(S); }
    const bh = S * 1.24, bx = cx - mtr.w / 2;
    m += roundRect(bx, y, mtr.w, bh, 0, ACE_RED);
    m += svgText(bx + S * 0.2, y + bh / 2 + S * 0.36, amt, "RobotoBlack", S, "#fff", { anchor: "start", field: "savings" });
    m += svgText(bx + S * 0.2 + mtr.aW + S * 0.12, y + bh * 0.34 + S * 0.36 * 0.36, offWord, "RobotoBlack", S * 0.36, "#fff", { anchor: "start", word: "off" });
    return { markup: m, h: availH };
  });

/* Your Choice — YOUR CHOICE red circle "$00" (brand p74). */
AceRenderers.your_choice = (spec, W, H) =>
  productSignTemplate(spec, W, H, 0.52, (cx, top, availW, availH, s) => {
    const r = Math.min(availH / 2, availW / 2) * 0.92;
    const cy = top + availH / 2;
    let m = `<circle cx="${cx}" cy="${cy.toFixed(2)}" r="${r.toFixed(2)}" fill="${ACE_RED}"/>`;
    const ycSize = Math.max(MIN_TEXT, r * 0.19);
    const ycFit = (t) => Math.min(ycSize, ((r * 1.35) / Math.max(1, textWidth(t, "RobotoBlack", 100) + t.length)) * 100);
    const yourW = wd(s, "your", "YOUR"), choiceW = wd(s, "choice", "CHOICE");
    m += svgText(cx, cy - r * 0.38, yourW, "RobotoBlack", ycFit(yourW), "#fff", { letterSpacing: "1", word: "your" });
    m += svgText(cx, cy - r * 0.38 + ycSize * 1.15, choiceW, "RobotoBlack", ycFit(choiceW), "#fff", { letterSpacing: "1", word: "choice" });
    const mp = moneyParts(s.price);
    const showCents = mp.c && mp.c !== "00";
    const priceStr = "$" + mp.d + (showCents ? "." + mp.c : "");
    const pS = Math.min(r * 0.62, (r * 1.5 / Math.max(1, textWidth(priceStr, "RobotoBlack", 100))) * 100);
    m += svgText(cx, cy + r * 0.42, priceStr, "RobotoBlack", pS, "#fff", { field: "price" });
    return { markup: m, h: availH };
  });

/* Category under $X — red circle CATEGORY / UNDER / $00 (no product needed). */
AceRenderers.under_amount = async (spec, W, H) => {
  const merged = Object.assign({}, spec, { image: null, name: "" });
  return productSignTemplate(merged, W, H, 0.9, (cx, top, availW, availH, s) => {
    const r = Math.min(availH / 2, availW / 2) * 0.95;
    const cy = top + availH / 2;
    let m = `<circle cx="${cx}" cy="${cy.toFixed(2)}" r="${r.toFixed(2)}" fill="${ACE_RED}"/>`;
    const cat = String(s.category || "CATEGORY").toUpperCase();
    const catSize = Math.min(r * 0.17, (r * 1.55 / Math.max(1, textWidth(cat, "RobotoBlack", 100))) * 100);
    m += svgText(cx, cy - r * 0.42, cat, "RobotoBlack", catSize, "#fff", { letterSpacing: "1", field: "category" });
    m += svgText(cx, cy - r * 0.42 + catSize * 1.3, wd(s, "under", "UNDER"), "RobotoBlack", catSize * 0.9, "#fff", { letterSpacing: "2", word: "under" });
    const amt = String(s.price || "").trim() ? "$" + String(Math.round(parseFloat(String(s.price).replace(/[^0-9.]/g, "")) || 0)) : "$__";
    const aS = Math.min(r * 0.72, (r * 1.4 / Math.max(1, textWidth(amt, "RobotoBlack", 100))) * 100);
    m += svgText(cx, cy + r * 0.5, amt, "RobotoBlack", aS, "#fff", { field: "price" });
    return { markup: m, h: availH };
  }, { noImage: true });
};

/* Large text — the name is the hero; optional price + image below. */
/* Big Text — merged Large Text + Text Only. mode "message" draws a message
   sign (giant text + optional small line, no price/photo); anything else is
   the priced style (giant name + optional price + photo). */
AceRenderers.big_text = (spec, W_in, H_in) =>
  spec.mode === "message"
    ? AceRenderers.text_only(spec, W_in, H_in)
    : AceRenderers.large_text(spec, W_in, H_in);

/* STIHL Clearance — a loud clearance sign for shop-inspected STIHL units,
   with the store's clearance policy printed as fine print. mode "wasnow"
   shows a WAS/NOW price; otherwise a single clearance price. */
const STIHL_POLICY = [
  "This unit only — priced as marked",
  "Inspected by our mechanic — it runs",
  "Factory warranty applies to mechanical issues only, not cosmetic",
  "All clearance STIHL sales are final — no returns",
];
AceRenderers.stihl_clearance = async (spec, W_in, H_in) => {
  const W = W_in * PPI, H = H_in * PPI;
  const small = Math.min(W_in, H_in) <= 5.6;
  const frame = signFrame(W, H);
  // STIHL signs don't carry the Ace logo (Cody, 2026-12-08)
  const noLogo = true;
  const logoURI = null;
  const dates = formatSaleDates(spec.startDate, spec.endDate);
  const header = signHeader(W, H, frame, logoURI, dates, small, noLogo, elemScale(spec, "logo"));
  const footer = skuFooter(W, H, frame, spec.sku, spec.detail, spec.storeLine, spec.barcode, elemScale(spec, "footer"), qrURLFor(spec));
  const cx = W / 2;
  const maxW = W - 2 * frame.margin - 2 * Math.max(10, W * 0.03);
  const contentTop = header.contentTop;
  const contentBottom = H - frame.margin - footer.reserved;
  const contentH = contentBottom - contentTop;
  const gap = Math.max(6, contentH * 0.02);
  let markup = frame.markup + header.markup + footer.markup;

  let imgURI = null, imgNat = { w: 1, h: 1 };
  if (spec.image) {
    try { imgURI = await toDataURI(spec.image, "jpeg"); imgNat = await imageSize(imgURI); } catch (e) {}
  }

  // --- loud CLEARANCE banner across the top ---
  const bannerH = Math.max(28, contentH * 0.15);
  const bannerText = wd(spec, "banner", "STIHL CLEARANCE");
  // the fit counts the 4% letter spacing too, or the tracked banner text
  // runs past the red bar on a narrow (portrait) size
  const bW100 = textWidth(bannerText, "RobotoBlack", 100) + 4 * (bannerText.length - 1);
  const bSize = Math.min(bannerH * 0.6, ((maxW - bannerH) / bW100) * 100);
  markup += roundRect(cx - maxW / 2, contentTop, maxW, bannerH, Math.min(10, bannerH * 0.16), ACE_RED);
  markup += svgText(cx, contentTop + bannerH / 2 + bSize * 0.35, bannerText, "RobotoBlack", bSize, "#fff",
    { letterSpacing: (bSize * 0.04).toFixed(2), word: "banner" });

  // --- policy fine print anchored to the bottom ---
  // every policy line prints at 7 pt or more: a line too long for the
  // width wraps instead of shrinking
  let polSize = Math.max(MIN_TEXT, Math.min(contentH * 0.032, maxW / 46));
  const policy = wd(spec, "policy", STIHL_POLICY.join("\n")).split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 8);
  const polFits = policy.map((l) => fitName(l, polSize, maxW, 2, "RobotoMedium"));
  polSize = Math.min(...polFits.map((f) => f.size));
  const polLines = [];
  for (const f of polFits) f.lines.forEach((t, i) => polLines.push({ t, gapBefore: i === 0 && polLines.length > 0 }));
  const polLineH = polSize * 1.4;
  const policyH = polLines.length * polSize * 1.2 + (policy.length - 1) * polSize * 0.2 + polSize * 1.4;
  const policyTop = contentBottom - policyH;
  markup += `<line x1="${(cx - maxW / 2).toFixed(2)}" y1="${policyTop.toFixed(2)}" x2="${(cx + maxW / 2).toFixed(2)}" y2="${policyTop.toFixed(2)}" stroke="${GRAY5}" stroke-width="1"/>`;
  let py = policyTop + polSize + polLineH * 0.7 - polSize * 1.2;
  for (const pl of polLines) {
    py += polSize * 1.2 + (pl.gapBefore ? polSize * 0.2 : 0);
    markup += svgText(cx, py, pl.t, "RobotoMedium", polSize, GRAY11, { word: "policy" });
  }

  // --- middle: product name, optional photo, price ---
  const midTop = contentTop + bannerH + gap;
  const midBottom = policyTop - gap;
  const midH = Math.max(40, midBottom - midTop);
  const hasPrice = !!String(spec.price || "").trim();
  const wasNow = spec.mode === "wasnow" && !!String(spec.regPrice || "").trim();

  const nameFit = fitName(spec.name || "", midH * 0.2 * elemScale(spec, "name"), maxW, 2);
  const nameH = spec.name ? nameFit.lines.length * (nameFit.size + nameFit.size * 0.16) : 0;
  const priceH = hasPrice ? midH * (wasNow ? 0.42 : 0.36) : 0;
  const imgH = imgURI ? Math.max(0, midH - nameH - priceH - gap * 2) * 0.96 : 0;

  const parts = [];
  if (spec.name) parts.push(nameH);
  if (imgURI && imgH > 20) parts.push(imgH);
  if (hasPrice) parts.push(priceH);
  const st = stack(midTop, midH, parts, 0.04);
  let y = st.start;
  if (spec.name) {
    const nb = nameBlock(cx, y, spec.name, maxW, nameFit.size);
    markup += nb.markup;
    y += nameH + st.gap;
  }
  if (imgURI && imgH > 20) {
    const im = imageMarkup(imgURI, imgNat, cx, y, maxW * 0.8, imgH);
    markup += im.markup;
    y += imgH + st.gap;
  }
  if (hasPrice) {
    let py2 = y;
    if (wasNow) {
      const wasText = `${wd(spec, "was", "WAS")} ${fmtMoney(spec.regPrice)}`;
      let wSz = Math.max(11, priceH * 0.26);
      const wW = () => textWidth(wasText, "RobotoBold", wSz);
      if (wW() > maxW * 0.8) wSz *= (maxW * 0.8) / wW();
      markup += svgText(cx, py2 + wSz * 0.85, wasText, "RobotoBold", wSz, GRAY11, { field: "regPrice" });
      const strikeY = py2 + wSz * 0.55, strikeW = wW();
      markup += `<line x1="${(cx - strikeW / 2 - wSz * 0.12).toFixed(2)}" y1="${strikeY.toFixed(2)}" x2="${(cx + strikeW / 2 + wSz * 0.12).toFixed(2)}" y2="${strikeY.toFixed(2)}" stroke="${ACE_RED}" stroke-width="${Math.max(1.6, wSz * 0.09).toFixed(2)}"/>`;
      py2 += wSz * 1.35;
      const blk = priceBlockMarkup(cx, py2, spec.price, priceH - wSz * 1.35, maxW, { pre: wd(spec, "now", "NOW") + " ", preWordKey: "now" });
      markup += blk.markup;
    } else {
      const blk = priceBlockMarkup(cx, py2, spec.price, priceH, maxW, {});
      markup += blk.markup;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${markup}</svg>`;
};

AceRenderers.large_text = async (spec, W_in, H_in) => {
  const W = W_in * PPI, H = H_in * PPI;
  const frame = signFrame(W, H);
  const noLogo = spec.showLogo === false;
  const logoURI = noLogo ? null : await getLogoURI();
  const dates = formatSaleDates(spec.startDate, spec.endDate);
  const header = signHeader(W, H, frame, logoURI, dates, Math.min(W_in, H_in) <= 5.6, noLogo, elemScale(spec, "logo"));
  const footer = skuFooter(W, H, frame, spec.sku, spec.detail, spec.storeLine, spec.barcode, elemScale(spec, "footer"), qrURLFor(spec));
  const cx = W / 2;
  const maxW = W - 2 * frame.margin - 2 * Math.max(10, W * 0.03);
  let markup = frame.markup + header.markup + footer.markup;

  let imgURI = null, imgNat = { w: 1, h: 1 };
  if (spec.image) {
    try { imgURI = await toDataURI(spec.image, "jpeg"); imgNat = await imageSize(imgURI); } catch (e) {}
  }
  const contentTop = header.contentTop;
  const contentBottom = H - frame.margin - footer.reserved;
  const contentH = contentBottom - contentTop;
  const hasPrice = !!spec.price;
  // sliders re-balance the three zones, but the name stays the hero:
  // price + photo together may never take more than 2/3 of the space
  let priceH = hasPrice ? contentH * 0.3 * elemScale(spec, "price") : 0;
  let imgH = imgURI ? contentH * 0.3 * elemScale(spec, "image") : 0;
  const over = (priceH + imgH) / (contentH * 0.66);
  if (over > 1) { priceH /= over; imgH /= over; }
  const nameH = contentH - priceH - imgH;

  const fit = balancedLines(spec.name || "", "RobotoBlack", nameH * (spec.name && spec.name.length < 14 ? 0.62 : 0.5) * elemScale(spec, "name"), maxW, 2);
  let lineGap = fit.size * 0.14;
  let totalNameH = fit.lines.length * (fit.size + lineGap);
  if (totalNameH > nameH) {
    // a boosted name may not spill into the photo/price zones below
    const k = nameH / totalNameH;
    fit.size *= k;
    lineGap *= k;
    totalNameH = nameH;
  }
  let y = contentTop + Math.max(0, (nameH - totalNameH) / 2) + fit.size * 0.9;
  markup += `<g data-elem="name">`;
  for (const line of fit.lines) {
    markup += svgText(cx, y, line, "RobotoBlack", fit.size, INK, { field: "name" });
    y += fit.size + lineGap;
  }
  markup += `</g>`;
  y = contentTop + nameH;
  if (imgURI) {
    const im = imageMarkup(imgURI, imgNat, cx, y, maxW * 0.8, imgH * 0.94);
    markup += im.markup;
    y += imgH;
  }
  if (hasPrice) {
    const mp = moneyParts(spec.price);
    let S = priceH * 0.72;
    const wOf = (s) =>
      textWidth("$", "RobotoBlack", s * 0.55) + textWidth(mp.d, "RobotoBlack", s) +
      (mp.c ? textWidth(mp.c, "RobotoBlack", s * 0.45) : 0) + s * 0.08;
    if (wOf(S) > maxW) S *= maxW / wOf(S);
    const w = wOf(S);
    const x0 = cx - w / 2;
    const base = y + priceH / 2 + S * 0.33;
    markup += `<g data-elem="price">`;
    markup += svgText(x0, supBaseline(base, S, S * 0.55, DOLLAR_TOP_EM), "$", "RobotoBlack", S * 0.55, ACE_RED, { anchor: "start", field: "price" });
    let cur = x0 + textWidth("$", "RobotoBlack", S * 0.55);
    markup += svgText(cur, base, mp.d, "RobotoBlack", S, ACE_RED, { anchor: "start", field: "price" });
    cur += textWidth(mp.d, "RobotoBlack", S) + S * 0.08;
    if (mp.c) markup += svgText(cur, supBaseline(base, S, S * 0.45, DIGIT_TOP_EM), mp.c, "RobotoBlack", S * 0.45, ACE_RED, { anchor: "start", field: "price" });
    markup += `</g>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${markup}</svg>`;
};

/* Big Text message mode's small line: its band height and text size, or
   null when there is none or it can't print at 7 pt across the sign (then
   it's left off — see signLeftOff). */
function textOnlySmallLine(spec, contentH, maxW) {
  if (!spec.detail) return null;
  const h = Math.min(contentH * 0.35, contentH * 0.18 * elemScale(spec, "detail"));
  const size = Math.min(h * 0.55, fitTextSize(spec.detail, "RobotoMedium", h * 0.55, maxW, 1));
  return size >= MIN_TEXT - 0.01 ? { h, size } : null;
}

/* Text only — message as large as possible, optional subtext. */
AceRenderers.text_only = async (spec, W_in, H_in) => {
  const W = W_in * PPI, H = H_in * PPI;
  const frame = signFrame(W, H);
  const noLogo = spec.showLogo === false;
  const logoURI = noLogo ? null : await getLogoURI();
  const dates = formatSaleDates(spec.startDate, spec.endDate);
  const header = signHeader(W, H, frame, logoURI, dates, Math.min(W_in, H_in) <= 5.6, noLogo, elemScale(spec, "logo"));
  const footer = skuFooter(W, H, frame, spec.sku, "", spec.storeLine, false, elemScale(spec, "footer"));
  const cx = W / 2;
  const maxW = W - 2 * frame.margin - 2 * Math.max(10, W * 0.03);
  let markup = frame.markup + header.markup + footer.markup;
  const contentTop = header.contentTop;
  const contentBottom = H - frame.margin - footer.reserved;
  const contentH = contentBottom - contentTop;
  const sub = textOnlySmallLine(spec, contentH, maxW);
  const subH = sub ? sub.h : 0;
  const fit = balancedLines(spec.name || "", "RobotoBlack", (contentH - subH) * 0.5 * elemScale(spec, "name"), maxW, 2);
  let lineGap = fit.size * 0.14;
  let totalH = fit.lines.length * (fit.size + lineGap);
  if (totalH > contentH - subH) {
    // a boosted message may not run into the small line or the footer
    const k = (contentH - subH) / totalH;
    fit.size *= k;
    lineGap *= k;
    totalH = contentH - subH;
  }
  let y = contentTop + Math.max(0, (contentH - subH - totalH) / 2) + fit.size * 0.88;
  markup += `<g data-elem="name">`;
  for (const line of fit.lines) {
    markup += svgText(cx, y, line, "RobotoBlack", fit.size, INK, { field: "name" });
    y += fit.size + lineGap;
  }
  markup += `</g>`;
  if (sub) {
    const sS = sub.size;
    markup += `<g data-elem="detail">` + svgText(cx, contentBottom - subH / 2 + sS * 0.3, spec.detail, "RobotoMedium", sS, GRAY11, { field: "detail" }) + `</g>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${markup}</svg>`;
};

/* ---------- Multi Product: 2–8 signs on one sheet ----------
   spec.products = [{typeId, spec}]. Every product is a complete standard
   sign — its own type, hides and element sizes — drawn by its own renderer
   at the cell's real dimensions, so each type's automatic layout (the
   small-sign header, the QR threshold, the frame margin) adapts on its own.
   One Ace logo serves the whole sheet (a band across the top; the products
   render logo-less). 2 or 3 products stand side by side as tall columns;
   4–8 fill two rows, the top row taking the odd one. Neighboring cells
   overlap by exactly one frame margin, so the whitespace between two grey
   frame lines equals the whitespace between an outer line and the cut
   line; each cell is clipped to its half of the overlap so nothing paints
   over a neighbor. Same nesting as the sheet composer otherwise: strip the
   sub-sign's <svg> wrapper, clip, translate into place. */
let _multiClipSeq = 0;

function multiCellRects(n, W, H, top) {
  const y0 = top || 0, Hc = H - y0;
  if (n <= 1) {
    return { margin: frameMargin(W, Hc), cells: [{ x: 0, y: y0, w: W, h: Hc, cx0: 0, cy0: 0, cx1: W, cy1: Hc }] };
  }
  const rows = n <= 3 ? [n] : [Math.ceil(n / 2), Math.floor(n / 2)];
  // The overlap is the cells' own frame margin, which depends (weakly, and
  // through a floor) on the cell size the overlap enlarges — iterate to the
  // fixed point.
  let o = 0, cells = [];
  for (let pass = 0; pass < 4; pass++) {
    cells = [];
    const ch = (Hc + (rows.length - 1) * o) / rows.length;
    let minDim = Infinity;
    rows.forEach((cols, r) => {
      const cw = (W + (cols - 1) * o) / cols;
      minDim = Math.min(minDim, cw, ch);
      for (let c = 0; c < cols; c++) {
        cells.push({
          x: c * (cw - o), y: y0 + r * (ch - o), w: cw, h: ch,
          // clip away the half of every overlap that belongs to the neighbor
          cx0: c > 0 ? o / 2 : 0,
          cy0: r > 0 ? o / 2 : 0,
          cx1: cw - (c < cols - 1 ? o / 2 : 0),
          cy1: ch - (r < rows.length - 1 ? o / 2 : 0),
        });
      }
    });
    const m = frameMargin(minDim, minDim);
    if (Math.abs(m - o) < 0.05) return { margin: m, cells };
    o = m;
  }
  return { margin: o, cells };
}

AceRenderers.multi = async (spec, Win, Hin) => {
  const W = Win * PPI, H = Hin * PPI;
  const products = normalizeMultiProducts(spec);
  const grid0 = multiCellRects(products.length, W, H, 0);
  // One logo for the sheet: a band across the top, sized like a single
  // sign's header logo (slider-scaled), one cell margin in from the cut
  // line so it lines up with the cells' frames; the cells' own margin then
  // spaces their frame line the same distance below it.
  const noLogo = spec.showLogo === false;
  const logoURI = noLogo ? null : await getLogoURI();
  let top = 0, logoMarkup = "";
  if (!noLogo) {
    const m = grid0.margin;
    let logoH = Math.max(22, Math.min(H * 0.1, 84)) * elemScale(spec, "logo");
    logoH = Math.max(16, Math.min(logoH, H * 0.25, ((W - 2 * m) * 0.4) / 1.856));
    const logoW = logoH * 1.856;
    logoMarkup = `<g data-elem="logo">` + (logoURI
      ? `<image x="${m.toFixed(2)}" y="${m.toFixed(2)}" width="${logoW.toFixed(2)}" height="${logoH.toFixed(2)}" preserveAspectRatio="xMinYMin meet" href="${logoURI}"/>`
      : svgText(m, m + logoH * 0.82, "ACE", "RobotoBlack", logoH * 0.9, ACE_RED, { anchor: "start" })) + `</g>`;
    top = m + logoH;
  }
  const { cells } = top ? multiCellRects(products.length, W, H, top) : grid0;
  const clipBase = ++_multiClipSeq; // several previews share one document
  const parts = await Promise.all(products.map(async (p, i) => {
    const t = typeById(p.typeId);
    // per-product hides apply here, on a copy — the stored product stays
    // editable, exactly as renderQueueItemSVG treats a single sign
    const sub = Object.assign({}, p.spec);
    const hide = sub.hide;
    delete sub.hide;
    applyHiddenFields(sub, hide);
    sub.showLogo = false; // the sheet's one logo stands in for all of them
    if (spec.storeLine) sub.storeLine = spec.storeLine;
    const c = cells[i];
    const svg = await t.render(sub, c.w / PPI, c.h / PPI);
    const body = svg.replace(/^<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "");
    const cid = `mpclip${clipBase}x${i}`;
    return {
      def: `<clipPath id="${cid}"><rect x="${c.cx0.toFixed(2)}" y="${c.cy0.toFixed(2)}" width="${(c.cx1 - c.cx0).toFixed(2)}" height="${(c.cy1 - c.cy0).toFixed(2)}"/></clipPath>`,
      // data-cell carries the cell's box for the editor's slot badges and
      // drag-to-swap targets; inert in print
      g: `<g data-product="${i}" data-cell="${c.x.toFixed(1)},${c.y.toFixed(1)},${c.w.toFixed(1)},${c.h.toFixed(1)}" transform="translate(${c.x.toFixed(2)},${c.y.toFixed(2)})">` +
         `<g clip-path="url(#${cid})">${body}</g></g>`,
    };
  }));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">` +
    `<defs>${parts.map((p) => p.def).join("")}</defs>` +
    `<rect x="0" y="0" width="${W}" height="${H}" fill="#ffffff"/>` +
    logoMarkup +
    parts.map((p) => p.g).join("") +
    `</svg>`;
};
