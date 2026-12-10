/* Retypable printed words (6.0): the fold-out list on the Details tab and
   the click-to-retype box over the preview. The words themselves are
   listed in SIGN_WORDS (signtypes.js) and drawn by the renderers through
   wd(); this file only edits spec.words. Classic script sharing globals. */
"use strict";

function buildWordsSection(t, host) {
  const words = signWords(t.id, App.spec);
  if (!words.length) return;
  const box = el("details", "words-box");
  box.id = "secWords";
  const changed = words.filter((w) => App.spec.words && App.spec.words[w.key]).length;
  if (App._wordsOpen || changed) box.open = true;
  box.addEventListener("toggle", () => { App._wordsOpen = box.open; });
  const sum = el("summary", "", "Change the printed words");
  sum.appendChild(el("span", "words-eg", " " + words.slice(0, 2).map((w) => w.def.split("\n")[0]).join(", ") + (words.length > 2 ? "…" : "")));
  box.appendChild(sum);
  const body = el("div", "words-body");
  body.appendChild(el("div", "f-help", "Type over any word this sign prints. Clear a box to get the original word back. You can also click the word on the sign."));
  for (const w of words) {
    const row = el("div", "f-field words-row");
    row.appendChild(labelEl(w.label));
    const inp = w.long ? el("textarea", "f-textarea") : inputEl("text", "", w.def);
    if (w.long) { inp.rows = Math.min(6, w.def.split("\n").length + 1); inp.placeholder = w.def; }
    inp.value = (App.spec.words && App.spec.words[w.key]) || "";
    inp.dataset.word = w.key;
    inp.setAttribute("aria-label", `${w.label} (prints “${w.def.split("\n")[0]}” when empty)`);
    inp.addEventListener("input", () => { setSignWord(t.id, App.spec, w.key, inp.value); schedulePreview(); });
    row.appendChild(inp);
    body.appendChild(row);
  }
  if (changed) {
    const reset = el("button", "btn btn-ghost btn-sm", "Put all the original words back");
    reset.type = "button";
    reset.onclick = () => { delete App.spec.words; buildEditorFields(t); schedulePreview(); };
    body.appendChild(reset);
  }
  box.appendChild(body);
  host.appendChild(box);
}

/* Click a fixed word on the preview: a small box right there retypes it.
   Works inside a Multi Product cell too (that product's own words). */
function openWordEdit(textEl) {
  const key = textEl.dataset.word;
  const cellG = textEl.closest("g[data-product]");
  let spec = App.spec, typeId = App.typeId, pi = -1;
  if (cellG) {
    pi = parseInt(cellG.dataset.product, 10);
    const p = App.spec.products && App.spec.products[pi];
    if (!p) return;
    spec = p.spec; typeId = p.typeId;
  }
  const w = signWords(typeId, spec).find((x) => x.key === key);
  if (!w) return;
  closeInlineEdit();
  const rect = textEl.getBoundingClientRect();
  const box = el("div", "inline-edit");
  box.appendChild(el("div", "inline-edit-label", (pi >= 0 ? `Product ${pi + 1} · ` : "") + w.label));
  const inp = w.long ? el("textarea", "f-textarea") : el("input", "f-input");
  if (!w.long) inp.type = "text";
  else inp.rows = Math.min(6, w.def.split("\n").length + 1);
  const original = (spec.words && spec.words[key]) || "";
  inp.value = original || w.def;
  inp.placeholder = w.def.split("\n")[0];
  box.appendChild(inp);
  box.appendChild(el("div", "inline-edit-hint", w.long ? "One line each · clear it for the original · Esc to undo" : "Enter to save · clear it for the original · Esc to undo"));
  const push = (v) => {
    setSignWord(typeId, spec, key, v);
    const formInp = pi < 0 ? $(`#secWords [data-word="${key}"]`) : null;
    if (formInp) formInp.value = (spec.words && spec.words[key]) || "";
    schedulePreview();
  };
  inp.addEventListener("input", () => push(inp.value));
  inp.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !w.long) { e.preventDefault(); closeInlineEdit(); }
    else if (e.key === "Escape") { e.preventDefault(); push(original); closeInlineEdit(); }
  });
  inp.addEventListener("blur", () => setTimeout(() => { if (_inlineEdit && _inlineEdit.inp === inp) closeInlineEdit(); }, 120));
  document.body.appendChild(box);
  box.style.left = Math.max(8, Math.min(window.innerWidth - box.offsetWidth - 8, rect.left)) + "px";
  box.style.top = Math.max(8, Math.min(window.innerHeight - box.offsetHeight - 8, rect.bottom + 8)) + "px";
  _inlineEdit = { box, inp, key: "word:" + key, pi };
  inp.focus();
  inp.select();
}
