/* ============================================================
   Home extras: helpers on the Home page and one Settings section.
   - "Signs to take down": sale signs from print History whose end date
     has passed (local date), with a one-click Regular Price replacement.
   - "Recent signs": the last few distinct printed signs, one click to
     open again in the editor.
   - First-run tips: a slim 3-step strip on Home until "Got it".
   - Text size (Normal / Large / Larger), per computer.
   Everything here is reached through small guarded hooks in app.js
   (see HomeExtras.renderHome / afterRestore / mountSettings).
   Settings keys used (defaults live here, not in queue.js):
     textSize: "normal" | "large" | "larger"
     tipsDone: boolean
     takeDownDismissed: { "<typeId>|<sku or name>": "<endDate>" }
   ============================================================ */
"use strict";

const HomeExtras = {
  DEFAULTS: { textSize: "normal", tipsDone: false, takeDownDismissed: {} },
  TEXT_SIZES: [
    { id: "normal", label: "Normal", zoom: 1 },
    { id: "large", label: "Large", zoom: 1.12 },
    { id: "larger", label: "Larger", zoom: 1.25 },
  ],
  TEXT_SIZE_KEY: "acesignstudio.textsize.v1", // mirror for the before-first-paint apply
  RECENT_MAX: 6,
  _restored: false,
  _tipStep: 0,
  _thumbSeq: 0,

  /* ---------- settings ---------- */
  setting(key) {
    const v = (typeof Settings !== "undefined" ? Settings.get() : {})[key];
    return v == null ? this.DEFAULTS[key] : v;
  },

  /* ---------- dates (always the computer's LOCAL calendar) ---------- */
  todayLocalISO() {
    const d = new Date();
    const p = (x) => String(x).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  },
  fmtDay(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
    if (!m) return iso || "";
    const d = new Date(+m[1], +m[2] - 1, +m[3]);
    const opts = { month: "short", day: "numeric" };
    if (d.getFullYear() !== new Date().getFullYear()) opts.year = "numeric";
    return d.toLocaleDateString("en-US", opts);
  },

  /* ---------- text size ---------- */
  applyTextSize(id) {
    const size = this.TEXT_SIZES.find((s) => s.id === id) || this.TEXT_SIZES[0];
    const root = document.documentElement;
    for (const s of this.TEXT_SIZES) root.classList.toggle("hx-ts-" + s.id, s.id === size.id && s.id !== "normal");
    root.style.setProperty("--hx-z", String(size.zoom));
    try { localStorage.setItem(this.TEXT_SIZE_KEY, size.id); } catch (e) {}
    return size.id;
  },
  setTextSize(id) {
    const now = this.applyTextSize(id);
    if (typeof Settings !== "undefined") Settings.set({ textSize: now });
    // the sign preview re-fits itself to the space that's left
    window.dispatchEvent(new Event("resize"));
    if (typeof moveNavIndicator === "function") { try { moveNavIndicator(); } catch (e) {} }
  },

  /* ---------- boot ---------- */
  /* Called once the saved state (settings, history) has loaded. */
  afterRestore() {
    this._restored = true;
    // Settings (server-side) is the source of truth; localStorage only
    // got it on screen before the first paint.
    this.applyTextSize(this.setting("textSize"));
    // Computers that already printed with an older version skip the tips.
    if (Settings.get().tipsDone == null && History.data.length) Settings.set({ tipsDone: true });
    if (typeof App !== "undefined" && App.view === "gallery") this.renderHome($("#homeSearch"));
  },

  /* ---------- Home ---------- */
  renderHome(searchHost) {
    if (!searchHost || !searchHost.isConnected) return;
    const inner = searchHost.parentElement;
    if (!inner) return;
    // tips strip: top of Home
    let tips = $("#hxTips", inner);
    if (!tips) { tips = el("div", "hx-tips"); tips.id = "hxTips"; inner.insertBefore(tips, inner.firstChild); }
    this.renderTips(tips);
    // recent signs: right under the search box
    let recent = $("#hxRecent", inner);
    if (!recent) { recent = el("div", "hx-recent"); recent.id = "hxRecent"; searchHost.after(recent); }
    this.renderRecent(recent);
    // signs to take down: above the sign-type grid
    let take = $("#hxTakeDown", inner);
    if (!take) {
      take = el("div", "hx-takedown"); take.id = "hxTakeDown";
      const head = $(".gallery-head", inner);
      if (head) inner.insertBefore(take, head); else recent.after(take);
    }
    this.renderTakeDown(take);
  },
  refreshHome() {
    if (typeof App !== "undefined" && App.view === "gallery" && $("#homeSearch")) this.renderHome($("#homeSearch"));
  },

  /* ---------- first-run tips ---------- */
  TIPS: [
    { title: "Search for the item or pick a sign", body: "Type a SKU or a few words in the search box, or answer the questions below to build a sign step by step." },
    { title: "Check the sign", body: "The preview shows exactly what prints. Fix anything in the boxes on the left." },
    { title: "Add to Queue, then Print All", body: "Collect your signs on the right, then print them together on as few sheets as possible." },
  ],
  renderTips(host) {
    host.innerHTML = "";
    const show = this._restored && !this.setting("tipsDone");
    host.hidden = !show;
    if (!show) return;
    const step = Math.max(0, Math.min(this.TIPS.length - 1, this._tipStep));
    const bar = el("div", "hx-tips-bar");
    bar.setAttribute("role", "region");
    bar.setAttribute("aria-label", "Quick start tips");
    bar.appendChild(el("span", "hx-tips-label", "Quick start"));
    const steps = el("ol", "hx-tips-steps");
    this.TIPS.forEach((tip, i) => {
      const li = el("li", "hx-tip" + (i === step ? " on" : i < step ? " done" : ""));
      li.innerHTML = `<span class="hx-tip-num">${i + 1}</span><span class="hx-tip-title">${esc(tip.title)}</span>`;
      li.onclick = () => { this._tipStep = i; this.renderTips(host); this.pointAt(i); };
      steps.appendChild(li);
    });
    bar.appendChild(steps);
    const btns = el("div", "hx-tips-btns");
    const last = step === this.TIPS.length - 1;
    if (!last) {
      const next = el("button", "btn btn-primary btn-sm hx-tips-next", "Next");
      next.type = "button";
      next.onclick = () => { this._tipStep = step + 1; this.renderTips(host); this.pointAt(step + 1); const n = $(".hx-tips-next, .hx-tips-done", host); if (n) n.focus(); };
      btns.appendChild(next);
    }
    const done = el("button", "btn btn-sm hx-tips-done" + (last ? " btn-primary" : " btn-ghost"), "Got it");
    done.type = "button";
    done.title = "Hide these tips (Settings → Show tips again brings them back)";
    done.onclick = () => this.dismissTips(host);
    btns.appendChild(done);
    bar.appendChild(btns);
    bar.appendChild(el("div", "hx-tips-body", this.TIPS[step].body));
    host.appendChild(bar);
  },
  /* Draw the eye to the part of the screen a tip talks about. */
  pointAt(i) {
    const target = i === 0 ? $("#homeSearchForm") : i === 2 ? $("#printAllBtn") : null;
    if (!target) return;
    target.classList.remove("hx-pulse");
    void target.offsetWidth;
    target.classList.add("hx-pulse");
    setTimeout(() => target.classList.remove("hx-pulse"), 1600);
    if (i === 0) { const inp = $("#homeSearchInput"); if (inp) inp.focus({ preventScroll: true }); }
  },
  dismissTips(host) {
    Settings.set({ tipsDone: true });
    this._tipStep = 0;
    if (host) { host.innerHTML = ""; host.hidden = true; }
    if (typeof showToast === "function") showToast("Tips hidden. Settings → Show tips again brings them back.", { kind: "ok" });
  },
  showTipsAgain() {
    Settings.set({ tipsDone: false });
    this._tipStep = 0;
    this.refreshHome();
  },

  /* ---------- history helpers ---------- */
  /* The single signs inside a history item: the item itself, or each
     product of a Multi Product sign. */
  units(q) {
    if (!q || !q.spec) return [];
    if (q.typeId === "multi") {
      return (Array.isArray(q.spec.products) ? q.spec.products : [])
        .filter((p) => p && p.spec && typeById(p.typeId))
        .map((p) => ({ typeId: p.typeId, sizeId: q.sizeId, spec: p.spec, inMulti: true }));
    }
    return typeById(q.typeId) ? [{ typeId: q.typeId, sizeId: q.sizeId, spec: q.spec }] : [];
  },
  ident(spec) {
    const sku = String((spec && spec.sku) || "").trim();
    if (sku) return "sku:" + sku;
    const name = String((spec && (spec.name || spec.category)) || "").trim().toLowerCase().replace(/\s+/g, " ");
    return name ? "name:" + name : "";
  },
  typeLabel(typeId) {
    const t = typeById(typeId);
    return t ? menuLabel(t) : typeId;
  },
  priceText(spec) {
    if (!spec) return "";
    if (String(spec.price || "").trim()) return fmtMoney(spec.price);
    if (String(spec.percent || "").trim()) return `${spec.percent}% off`;
    return "";
  },

  /* ---------- signs to take down ---------- */
  /* Sale-type signs from History whose end date is before today (local).
     De-duplicated by SKU (or name) + sign type, newest print wins; a sign
     that was reprinted later with a future end date, or replaced by a
     Regular Price sign for the same item, isn't listed. */
  expiredSigns() {
    const today = this.todayLocalISO();
    const dismissed = this.setting("takeDownDismissed") || {};
    const seen = new Set();
    const regularAt = new Map(); // item ident -> newest time a plain price sign for it printed
    const out = [];
    let undated = 0;
    for (const h of History.data) {
      const at = Date.parse(h.at) || 0;
      for (const q of h.items || []) {
        for (const u of this.units(q)) {
          const id = this.ident(u.spec);
          if (!id) continue;
          const t = typeById(u.typeId);
          const dated = t && t.fields.some((f) => f.key === "dates");
          if (!dated) {
            if (!regularAt.has(id)) regularAt.set(id, at); // History is newest first
            continue;
          }
          const key = u.typeId + "|" + id;
          if (seen.has(key)) continue;
          seen.add(key);
          if (!fieldActive(t, u.spec, "dates")) continue;
          const end = String(u.spec.endDate || "");
          if (!/^\d{4}-\d{2}-\d{2}$/.test(end)) { undated++; continue; }
          if (end >= today) continue; // a sale ending today still runs today
          if (dismissed[key] === end) continue;
          if ((regularAt.get(id) || 0) > at) continue; // already replaced
          out.push({ key, end, at, typeId: u.typeId, sizeId: u.sizeId, spec: u.spec, inMulti: !!u.inMulti });
        }
      }
    }
    return { list: out, undated };
  },
  renderTakeDown(host) {
    host.innerHTML = "";
    const { list, undated } = (typeof History !== "undefined") ? this.expiredSigns() : { list: [] };
    host.hidden = !list.length;
    if (!list.length) return;
    const head = el("div", "hx-td-head");
    head.innerHTML = `<span class="hx-td-ico" aria-hidden="true">!</span><h3>Signs to take down</h3><span class="hx-td-count">${list.length}</span>`;
    host.appendChild(head);
    host.appendChild(el("p", "hx-td-intro", "These sales are over. Take the sign down, and put up a Standard sign if the item is still on the shelf."));
    const rows = el("div", "hx-td-rows");
    for (const it of list) {
      const row = el("div", "hx-td-row");
      const name = queueItemTitle({ typeId: it.typeId, spec: it.spec });
      const sku = String(it.spec.sku || "").trim();
      row.innerHTML = `<div class="hx-td-info">
          <div class="hx-td-name">${esc(name)}</div>
          <div class="hx-td-meta">${esc(this.typeLabel(it.typeId))} sign${it.inMulti ? " (on a multi-product sign)" : ""}${sku ? ` · SKU ${esc(sku)}` : ""}</div>
        </div>
        <span class="hx-td-ended">Ended ${esc(this.fmtDay(it.end))}</span>`;
      const make = el("button", "btn btn-primary btn-sm hx-td-make", "Make Standard sign");
      make.type = "button";
      make.title = "Opens a Standard sign for this item. Check it, then Add to Queue.";
      make.onclick = () => this.makeRegular(it);
      const dis = el("button", "btn btn-ghost btn-sm hx-td-dismiss", "Dismiss");
      dis.type = "button";
      dis.title = "It's taken care of. Hide it from this list.";
      dis.onclick = () => this.dismissTakeDown(it);
      row.appendChild(make);
      row.appendChild(dis);
      rows.appendChild(row);
    }
    host.appendChild(rows);
    let foot = "From the last 25 prints in History (🕘). Only signs printed with sale dates can be listed here";
    if (undated) foot += ` — ${undated} sale sign${undated === 1 ? " was" : "s were"} printed without an end date`;
    host.appendChild(el("div", "hx-td-foot", foot + "."));
  },
  dismissTakeDown(it) {
    const prev = Object.assign({}, this.setting("takeDownDismissed") || {});
    const next = Object.assign({}, prev, { [it.key]: it.end });
    // keep the list small: forget dismissals for sales that ended long ago
    const cutoff = new Date(Date.now() - 120 * 86400000);
    const p = (x) => String(x).padStart(2, "0");
    const cut = `${cutoff.getFullYear()}-${p(cutoff.getMonth() + 1)}-${p(cutoff.getDate())}`;
    for (const k of Object.keys(next)) if (String(next[k]) < cut) delete next[k];
    Settings.set({ takeDownDismissed: next });
    this.refreshHome();
    if (typeof showToast === "function") {
      showToast("Dismissed.", { undo: () => { Settings.set({ takeDownDismissed: prev }); this.refreshHome(); } });
    }
  },
  /* Open a Regular Price sign for an ended sale's item: same name, SKU,
     photo and detail; price = the sale sign's regular price. */
  makeRegular(it) {
    const src = it.spec || {};
    const spec = {
      sku: src.sku || "",
      name: src.name || "",
      detail: src.detail || "",
      image: src.image == null ? null : src.image,
      price: String(src.regPrice || "").trim(),
      unit: src.unit || "",
      hide: src.hide && src.hide.logo ? { logo: true } : {},
    };
    for (const k of ["productUrl", "barcode", "qr", "scale", "lookedUpAt", "imageUrl"]) if (src[k] != null) spec[k] = JSON.parse(JSON.stringify(src[k]));
    App.editingUid = null;
    App._multiParked = null;
    App.spec = spec;
    const t = typeById("regular");
    if (it.sizeId && t && (!t.sizes || t.sizes.includes(it.sizeId))) App.sizeId = it.sizeId;
    App._crossfadeNext = true;
    showEditor("regular");
    const note = spec.price
      ? `Made from the ended sale sign, at the regular price ${fmtMoney(spec.price)}. Check it, then Add to Queue.`
      : "Made from the ended sale sign. It had no regular price — type the price" + (spec.sku ? " (or press Enter in the SKU box to look it up)" : "") + ", then Add to Queue.";
    if (typeof showMsg === "function") showMsg("editorMsg", spec.price ? "ok" : "warn", note);
  },

  /* ---------- recent signs ---------- */
  recentSigns() {
    const out = [];
    const seen = new Set();
    for (const h of History.data) {
      for (const q of h.items || []) {
        if (!q || !q.spec || !typeById(q.typeId)) continue;
        const key = q.typeId === "multi"
          ? "multi|" + q.sizeId + "|" + this.units(q).map((u) => this.ident(u.spec)).join(",")
          : q.typeId + "|" + q.sizeId + "|" + this.ident(q.spec);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ q, at: h.at });
        if (out.length >= this.RECENT_MAX) return out;
      }
    }
    return out;
  },
  renderRecent(host) {
    host.innerHTML = "";
    const list = (typeof History !== "undefined") ? this.recentSigns() : [];
    host.hidden = !list.length;
    if (!list.length) return;
    const head = el("div", "hx-recent-head");
    head.innerHTML = `<span>Recent signs</span><span class="hx-recent-hint">Click one to print it again</span>`;
    host.appendChild(head);
    const row = el("div", "hx-recent-row");
    const thumbs = [];
    list.forEach(({ q }, i) => {
      const card = el("button", "hx-rc");
      card.type = "button";
      card.style.setProperty("--i", String(i));
      const name = queueItemTitle(q);
      const price = q.typeId === "multi" ? "" : this.priceText(q.spec);
      card.title = `Open “${name}” in the editor`;
      card.innerHTML = `<span class="hx-rc-thumb" aria-hidden="true"></span>
        <span class="hx-rc-text">
          <span class="hx-rc-type">${esc(this.typeLabel(q.typeId))}</span>
          <span class="hx-rc-name">${esc(name)}</span>
          ${price ? `<span class="hx-rc-price">${esc(price)}</span>` : ""}
        </span>`;
      card.onclick = () => this.openRecent(q);
      row.appendChild(card);
      thumbs.push({ q, holder: card.querySelector(".hx-rc-thumb") });
    });
    host.appendChild(row);
    this.paintThumbs(thumbs);
  },
  /* Small sign thumbnails, drawn after the page is up (text cards work
     without them). Uses the queue's own cached renderer. */
  async paintThumbs(thumbs) {
    if (typeof renderQueueItemSVG !== "function") return;
    const seq = ++this._thumbSeq;
    try { await ensureFontsLoaded(); } catch (e) {}
    for (const { q, holder } of thumbs) {
      if (seq !== this._thumbSeq || !holder.isConnected) return;
      try {
        const svg = await renderQueueItemSVG(q);
        const sz = sizeOfQueueItem(q);
        const boxW = 58, boxH = 44;
        const s = Math.min(boxW / (sz.w * PPI), boxH / (sz.h * PPI));
        if (holder.isConnected) {
          holder.innerHTML = String(svg).replace(/^<svg /, `<svg style="width:${(sz.w * PPI * s).toFixed(1)}px;height:${(sz.h * PPI * s).toFixed(1)}px" `);
          holder.classList.add("has-svg");
        }
      } catch (e) { /* the text card is enough */ }
    }
  },
  openRecent(q) {
    const item = JSON.parse(JSON.stringify(q));
    App.editingUid = null;
    App._multiParked = null;
    App.sizeId = item.sizeId || App.sizeId;
    App.spec = item.spec || {};
    App._crossfadeNext = true;
    showEditor(item.typeId);
    const age = typeof priceAgeDays === "function" ? priceAgeDays(App.spec) : null;
    let note = "Opened from Recent signs, just as it was printed. Check it, then Add to Queue.";
    if (age != null && age >= 3) note += ` The price was checked ${age} days ago — press Enter in the SKU box to update it.`;
    if (typeof showMsg === "function") showMsg("editorMsg", "ok", note);
  },

  /* ---------- Settings section ---------- */
  settingsSection() {
    const box = el("div", "hx-settings");
    box.id = "hxSettings";
    box.appendChild(el("label", "f-label", "Text size"));
    const seg = el("div", "seg hx-ts-seg");
    seg.setAttribute("role", "group");
    seg.setAttribute("aria-label", "Text size");
    const paint = () => {
      const cur = this.setting("textSize");
      for (const b of seg.children) {
        const on = b.dataset.size === cur;
        b.classList.toggle("active", on);
        b.setAttribute("aria-pressed", on ? "true" : "false");
      }
    };
    for (const s of this.TEXT_SIZES) {
      const b = el("button", "seg-btn hx-ts-btn", s.label);
      b.type = "button";
      b.dataset.size = s.id;
      b.style.fontSize = Math.round(13 * s.zoom) + "px";
      b.onclick = () => { this.setTextSize(s.id); paint(); };
      seg.appendChild(b);
    }
    box.appendChild(seg);
    box.appendChild(el("div", "f-help", "Makes the words and buttons bigger on this computer. Printed signs don't change."));
    box.appendChild(el("label", "f-label", "Help"));
    const links = el("div", "hx-settings-links");
    const tips = el("button", "link hx-link", "Show tips again");
    tips.type = "button";
    tips.id = "hxShowTips";
    tips.onclick = () => {
      this.showTipsAgain();
      tips.textContent = "✓ Tips are back on the Home page";
    };
    links.appendChild(tips);
    const nDis = Object.keys(this.setting("takeDownDismissed") || {}).length;
    if (nDis) {
      const back = el("button", "link hx-link", `Bring back ${nDis} dismissed “take down” sign${nDis === 1 ? "" : "s"}`);
      back.type = "button";
      back.onclick = () => {
        Settings.set({ takeDownDismissed: {} });
        this.refreshHome();
        back.textContent = "✓ They're back on the Home page";
      };
      links.appendChild(back);
    }
    box.appendChild(links);
    box._paint = paint;
    paint();
    return box;
  },
  /* Put (or refresh) the section in the Settings dialog. */
  mountSettings(body) {
    if (!body) return;
    const old = $("#hxSettings", body);
    const fresh = this.settingsSection();
    if (old) { old.replaceWith(fresh); return; }
    const before = $("#advancedSettings", body);
    if (before && before.parentElement === body) body.insertBefore(fresh, before);
    else body.appendChild(fresh);
  },
};

window.HomeExtras = HomeExtras; // `const` globals aren't window properties; the hooks test window.HomeExtras

/* Text size before the first paint: the last choice on this computer. */
(function () {
  let id = null;
  try { id = localStorage.getItem(HomeExtras.TEXT_SIZE_KEY); } catch (e) {}
  if (id && id !== "normal") HomeExtras.applyTextSize(id);
})();

/* Recent signs / take-down list follow new prints without a hook in the
   print code: wrap History.record. */
if (typeof History !== "undefined" && typeof History.record === "function" && !History.record._hx) {
  const orig = History.record;
  History.record = function () {
    const r = orig.apply(this, arguments);
    try { HomeExtras.refreshHome(); } catch (e) {}
    return r;
  };
  History.record._hx = true;
}
