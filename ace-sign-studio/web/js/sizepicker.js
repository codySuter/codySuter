/* Size picker tiles (orientation, cut lines, size previews).
   Split out of app.js in 5.5.0; shares its globals (classic script,
   loaded in order from index.html). */
"use strict";

function buildSizeChips(t) {
  const wrap = $("#sizeChips");
  if (!wrap) return;
  const sizes = sizesForType(t);
  if (!sizes.some((s) => s.id === App.sizeId)) App.sizeId = sizes[0].id;
  buildSizePicker(wrap, sizes, App.sizeId, (id) => {
    App.sizeId = id;
    Settings.set({ lastSizes: Object.assign({}, Settings.get().lastSizes, { [t.id]: id }) });
    buildSizeChips(t);
    schedulePreview();
  });
}

/* Remembered per family member, so toggling Full Page's cut lines off
   and back, or hopping to a small size and back, lands where you were. */
const _sizePickPrefs = { fullCut: false };

function sizeTileName(fam, s) {
  const f = SIZE_FAMILIES.find((x) => x.fam === fam);
  if (fam === "full") return "Full Page";
  const dims = `${s.w}×${s.h}″`;
  return f && f.name ? `${f.name} ${dims}` : dims;
}

/* A sheet of letter paper with the sign drawn on it to scale. */
function sizeTileSVG(s) {
  const sheetW = isPortrait(s) ? 8.5 : 11, sheetH = isPortrait(s) ? 11 : 8.5;
  const k = 46 / Math.max(sheetW, sheetH);
  const W = sheetW * k, H = sheetH * k;
  const full = s.w >= sheetW && s.h >= sheetH;
  const pad = full ? 0 : 0.375 * k;
  const w = s.w * k, h = s.h * k;
  const dash = s.cut ? ` stroke-dasharray="2.2 1.6"` : "";
  return `<svg class="sz-art" viewBox="-1 -1 ${(W + 2).toFixed(1)} ${(H + 2).toFixed(1)}" width="${(W + 2).toFixed(1)}" height="${(H + 2).toFixed(1)}" aria-hidden="true">` +
    `<rect class="sz-sheet" x="0" y="0" width="${W.toFixed(1)}" height="${H.toFixed(1)}" rx="1"/>` +
    `<rect class="sz-sign" x="${pad.toFixed(1)}" y="${pad.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}"${dash}/></svg>`;
}

/* Draws the picker into `host` for the `allowed` sizes, with `currentId`
   selected; `onPick(id)` gets the newly chosen size id. */
function buildSizePicker(host, allowed, currentId, onPick) {
  host.innerHTML = "";
  host.classList.add("size-picker");
  const cur = allowed.find((s) => s.id === currentId) || allowed[0];
  const portrait = isPortrait(cur);
  const fams = SIZE_FAMILIES.filter((f) => allowed.some((s) => s.fam === f.fam));
  const pick = (s) => {
    if (!s || s.id === currentId) return;
    if (s.fam === "full") _sizePickPrefs.fullCut = !!s.cut;
    onPick(s.id);
  };
  const famPick = (fam, wantPortrait) => {
    const cut = fam === "full" ? _sizePickPrefs.fullCut : true;
    return findSize(fam, wantPortrait, cut, allowed) || findSize(fam, !wantPortrait, cut, allowed);
  };

  const row = el("div", "sz-toggles");
  // Landscape / Portrait
  const orient = el("div", "seg seg-sm sz-seg");
  orient.setAttribute("role", "group");
  orient.setAttribute("aria-label", "Orientation");
  for (const [p, label, icon] of [[false, "Landscape", "▭"], [true, "Portrait", "▯"]]) {
    const target = findSize(cur.fam, p, cur.cut, allowed);
    const b = el("button", "seg-btn" + (portrait === p ? " active" : ""));
    b.type = "button";
    b.innerHTML = `<span class="sz-ico" aria-hidden="true">${icon}</span> ${label}`;
    b.setAttribute("aria-pressed", String(portrait === p));
    if (!target) {
      b.disabled = true;
      b.title = `${sizeTileName(cur.fam, cur).replace(/ [\d.]+×[\d.]+″$/, "")} only comes in ${portrait ? "portrait" : "landscape"}`;
    } else b.onclick = () => pick(target);
    orient.appendChild(b);
  }
  row.appendChild(orient);
  // Cut lines: only Full Page has a choice; every smaller sign is cut out
  // of the sheet, so it always gets them.
  const withCut = findSize(cur.fam, portrait, true, allowed);
  const noCut = allowed.find((s) => s.fam === cur.fam && isPortrait(s) === portrait && !s.cut);
  const canChoose = withCut && withCut.cut && noCut;
  const cutBox = el("div", "sz-cut");
  cutBox.appendChild(el("span", "sz-cut-label", "Cut lines"));
  const cutSeg = el("div", "seg seg-sm sz-seg");
  cutSeg.setAttribute("role", "group");
  cutSeg.setAttribute("aria-label", "Cut lines");
  for (const [on, label] of [[false, "Off"], [true, "On"]]) {
    const active = !!cur.cut === on;
    const b = el("button", "seg-btn" + (active ? " active" : ""), label);
    b.type = "button";
    b.setAttribute("aria-pressed", String(active));
    if (!canChoose) {
      b.disabled = true;
      b.title = cur.cut ? "Smaller signs are cut out of the sheet, so they always get cut lines" : "This size prints without cut lines";
    } else {
      b.title = on ? "Dashed line ⅛″ inside the edge: cut, laminate, and it fits the holder" : "Prints to the edge of the sheet — nothing to cut";
      b.onclick = () => pick(on ? withCut : noCut);
    }
    cutSeg.appendChild(b);
  }
  cutBox.appendChild(cutSeg);
  if (!canChoose && cur.cut) cutBox.appendChild(el("span", "sz-cut-note", "always on for this size"));
  row.appendChild(cutBox);
  host.appendChild(row);

  if (fams.length > 1) {
    const tiles = el("div", "sz-tiles");
    tiles.setAttribute("role", "radiogroup");
    tiles.setAttribute("aria-label", "Sign size");
    for (const f of fams) {
      const on = f.fam === cur.fam;
      const s = on ? cur : famPick(f.fam, portrait);
      const name = sizeTileName(f.fam, s);
      const b = el("button", "sz-tile" + (on ? " active" : ""));
      b.type = "button";
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String(on));
      b.dataset.size = s.id;
      b.title = s.label.replace(/"/g, "″") + (isPortrait(s) !== portrait ? ` — only comes in ${isPortrait(s) ? "portrait" : "landscape"}` : "");
      b.innerHTML = `<span class="sz-art-box">${sizeTileSVG(s)}</span><span class="sz-name">${esc(name)}</span>`;
      b.onclick = () => pick(s);
      tiles.appendChild(b);
    }
    host.appendChild(tiles);
  } else {
    host.appendChild(el("div", "sz-only", `${cur.label.replace(/"/g, "″")} — the only size this sign comes in`));
  }
}

/* Which fields were on screen before this click. Several rebuilds in one
   action (a type switch runs two) all compare to the same baseline, which
   only moves on the next frame. Fields that weren't there ease in; the
   ones the user was looking at stay perfectly still. */
