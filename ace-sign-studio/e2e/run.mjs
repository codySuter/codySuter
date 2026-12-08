/**
 * Ace Sign Studio end-to-end suite: builds the Go binary, starts a mock
 * acehardware.com, and drives every major flow in headless Chromium —
 * lookups, sale auto-switch, queue editing, copies, reorder, undo,
 * batches, bulk add with failure reporting, price refresh, barcodes,
 * and PDF export.
 *
 * Usage: node e2e/run.mjs            (from ace-sign-studio/ or e2e/)
 * Env:   CHROMIUM_PATH — explicit browser executable
 *        E2E_KEEP=1    — leave the app running after the tests
 */
import { spawn, execFileSync } from "child_process";
import { existsSync, mkdirSync, mkdtempSync, statSync, readFileSync } from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import { startMockAce } from "./mock-ace.mjs";

const E2E = path.dirname(fileURLToPath(import.meta.url));
const APPDIR = path.join(E2E, "..");
const SHOTS = path.join(E2E, "screenshots");
mkdirSync(SHOTS, { recursive: true });

let chromiumMod;
try { chromiumMod = await import("playwright"); }
catch { chromiumMod = await import("playwright-core"); }
const { chromium } = chromiumMod;

const SANDBOX_CHROMIUM = "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const EXECUTABLE =
  process.env.CHROMIUM_PATH || (existsSync(SANDBOX_CHROMIUM) ? SANDBOX_CHROMIUM : undefined);

const results = [];
let page;

/* Kill children even when a failure happens outside the main try (the app
   runs with -no-exit, so a leaked process never terminates itself). */
let appProc = null, mockSrv = null;
function cleanupChildren() {
  try { if (appProc) appProc.kill(); } catch {}
  try { if (mockSrv) mockSrv.close(); } catch {}
}
process.on("exit", () => { if (!process.env.E2E_KEEP) cleanupChildren(); });
for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => { cleanupChildren(); process.exit(130); });
}

function ok(name, condition, extra) {
  results.push({ name, pass: Boolean(condition) });
  console.log(`${condition ? "  ✓" : "  ✗ FAIL"} ${name}${!condition && extra ? ` — ${extra}` : ""}`);
  if (!condition) process.exitCode = 1;
}

async function shot(name) {
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
  console.log(`  📸 ${name}.png`);
}

/* Fill an input through the page's own event pipeline. */
async function fill(selector, value) {
  await page.fill(selector, value);
}

async function waitToastGone() {
  await page.evaluate(() => { const h = document.querySelector("#toastHost"); if (h) h.innerHTML = ""; });
}

async function run() {
  // ---- build the app ----
  console.log("→ Building ace-sign-studio…");
  const bin = path.join(mkdtempSync(path.join(os.tmpdir(), "ass-e2e-")), "acesignstudio");
  execFileSync("go", ["build", "-o", bin, "."], { cwd: APPDIR, stdio: "inherit" });

  // ---- mock acehardware.com ----
  const mock = await startMockAce();
  mockSrv = mock;
  console.log(`→ Mock acehardware.com at ${mock.url}`);

  // ---- launch the app ----
  const cfgDir = mkdtempSync(path.join(os.tmpdir(), "ass-cfg-"));
  const app = spawn(bin, ["-no-browser", "-no-exit", "-port", "0"], {
    env: {
      ...process.env,
      ACE_BASE_URL: mock.url,
      ACE_STIHL_BASE_URL: mock.url,
      ACE_LOOKUP_MODE: "http",
      ACE_CONFIG_DIR: cfgDir,
      XDG_CONFIG_HOME: cfgDir,
    },
  });
  appProc = app;
  const appUrl = await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("app did not start")), 15000);
    const scan = (buf) => {
      const m = String(buf).match(/serving at (http:\/\/[\d.:]+)/);
      if (m) { clearTimeout(t); resolve(m[1]); }
    };
    app.stderr.on("data", scan);
    app.stdout.on("data", scan);
    app.on("exit", (c) => reject(new Error(`app exited early (${c})`)));
  });
  console.log(`→ App at ${appUrl}`);

  const browser = await chromium.launch({
    ...(EXECUTABLE ? { executablePath: EXECUTABLE } : {}),
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--force-color-profile=srgb"],
  });
  const ctx = await browser.newContext({
    viewport: { width: 1500, height: 940 },
    deviceScaleFactor: 2,
    acceptDownloads: true,
  });
  page = await ctx.newPage();
  const pageErrors = [];
  page.on("pageerror", (err) => { pageErrors.push(err.message); console.log("  ⚠ pageerror:", err.message); });

  try {
    // ================= boot & gallery =================
    console.log("→ Boot & gallery");
    await page.goto(appUrl);
    await page.waitForSelector(".g-card", { timeout: 20000 });
    ok("gallery shows 17 cards (the four arrows are one Arrow Sign)", (await page.$$(".g-card")).length === 17);
    ok("nav lists sign types (the four arrows are one entry)", (await page.$$(".nav-item[data-type]")).length === 17);
    await page.waitForSelector("#g-prev-regular svg", { timeout: 20000 });
    await shot("01-gallery");

    // ================= multi product sign =================
    console.log("→ Multi Product sign (2–8 products on one 11×7 holder)");
    await page.click('.nav-item[data-type="multi"]');
    await page.waitForSelector("#multiProducts .mp-card");
    ok("multi opens with the two-product minimum", (await page.$$("#multiProducts .mp-card")).length === 2);
    ok("multi is pinned to the 11×7 holder", await page.evaluate(() =>
      App.sizeId === "holder-11x7" && !document.querySelector("#sizeChips .sz-tile") && !!document.querySelector("#sizeChips .sz-only")));
    await page.click("#mpAddBtn");
    await page.waitForFunction(() => document.querySelectorAll("#multiProducts .mp-card").length === 3);
    await page.click("#mpAddBtn");
    await page.waitForFunction(() => document.querySelectorAll("#multiProducts .mp-card").length === 4);
    ok("add button still offers more at four", (await page.textContent("#mpAddBtn")).includes("4 of 8"));
    const card = (i) => `#multiProducts .mp-card[data-product="${i}"]`;
    // product 1: a 2-for on a looked-up SKU
    await page.selectOption(`${card(0)} .mp-type`, "two_for");
    await fill(`${card(0)} [data-field="sku"]`, "3000003");
    await page.waitForSelector(`${card(0)} .lookup-status.ok`, { timeout: 20000 });
    ok("a product's lookup fills that product's name", (await page.inputValue(`${card(0)} [data-field="name"]`)).includes("DeWalt"));
    // product 2: regular price on an on-sale SKU → becomes a Sale cell
    await fill(`${card(1)} [data-field="sku"]`, "2000002");
    await page.waitForFunction((sel) => {
      const s = document.querySelector(sel);
      return !!s && s.value === "sale";
    }, `${card(1)} .mp-type`, { timeout: 20000 });
    ok("an on-sale product switches its cell to the Sale style", true);
    ok("the sale cell carries sale + reg price", await page.evaluate(() =>
      App.spec.products[1].spec.price === "19.99" && App.spec.products[1].spec.regPrice === "24.99"));
    // product 3: percent off, hand-entered
    await page.selectOption(`${card(2)} .mp-type`, "percent_off");
    await fill(`${card(2)} [data-field="name"]`, "All Weber Grill Accessories");
    await fill(`${card(2)} [data-field="percent"]`, "25");
    // product 4: regular, hand-entered
    await fill(`${card(3)} [data-field="name"]`, "Ace Wild Bird Food 20 lb");
    await fill(`${card(3)} [data-field="price"]`, "12.99");
    // product 1's multi-buy price goes in last: leaving a SKU field re-runs
    // its lookup on blur, which would put the store price back over a
    // hand-typed one typed straight after it
    await fill(`${card(0)} [data-field="price"]`, "20.00");
    // wait for the render that carries every product's text, not just the
    // first four-cell layout (the preview is debounced and async). Single
    // words only: a wrapped name is several <text> lines, so a phrase
    // spanning a line break never appears in textContent.
    const multiRendered = ([n, mustHave]) => {
      const s = document.querySelector("#signHolder svg");
      return !!s && s.querySelectorAll("g[data-product]").length === n && mustHave.every((t) => s.textContent.includes(t));
    };
    await page.waitForFunction(multiRendered, [4, ["DeWalt", "Scotts", "Weber", "Bird", "20"]], { timeout: 20000 })
      .catch(() => {});
    ok("preview tiles all four products with their own content", await page.evaluate(multiRendered, [4, ["DeWalt", "Scotts", "Weber", "Bird"]]));
    ok("one Ace logo for the whole sheet, none in the cells", await page.evaluate(() =>
      document.querySelectorAll('#signHolder svg g[data-elem="logo"]').length === 1));
    ok("every product cell wears its slot number", await page.evaluate(() =>
      document.querySelectorAll("#signHolder svg .mp-slot").length === 4));
    // reorder from the cards: ▼ on product 1 moves DeWalt to slot 2
    await page.click(`${card(0)} .mp-down`);
    await page.waitForFunction(() => (App.spec.products[1].spec.name || "").includes("DeWalt"));
    ok("▼ moves a product down a slot", await page.evaluate(() => App.spec.products[0].spec.name.includes("Scotts")));
    await page.click(`${card(1)} .mp-up`);
    await page.waitForFunction(() => (App.spec.products[0].spec.name || "").includes("DeWalt"));
    ok("▲ moves it back", true);
    // position from the preview: drag product 1's cell onto product 2's.
    // Wait for the preview to finish redrawing after ▲ first: a redraw that
    // lands mid-drag replaces the cells and drops the gesture (CI flake,
    // 2026-12-08).
    await page.waitForFunction(() => {
      const g0 = document.querySelector('#signHolder svg g[data-product="0"]');
      const g1 = document.querySelector('#signHolder svg g[data-product="1"]');
      return g0 && g1 && /DeWalt/i.test(g0.textContent) && /Scotts/i.test(g1.textContent);
    }, null, { timeout: 10000 });
    await page.waitForTimeout(500);
    const center = (sel) => page.$eval(sel, (g) => { const r = g.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    const c0 = await center('#signHolder svg g[data-product="0"]');
    const c1 = await center('#signHolder svg g[data-product="1"]');
    await page.mouse.move(c0.x, c0.y);
    await page.mouse.down();
    await page.mouse.move(c1.x, c1.y, { steps: 10 });
    await page.mouse.up();
    await page.waitForFunction(() => (App.spec.products[0].spec.name || "").includes("Scotts"), null, { timeout: 5000 });
    ok("dragging a product onto another swaps them", await page.evaluate(() => App.spec.products[1].spec.name.includes("DeWalt")));
    await page.click(`${card(1)} .mp-up`);
    await page.waitForFunction(() => (App.spec.products[0].spec.name || "").includes("DeWalt"));
    // a click on a product's text (no drag) edits that product's field
    await page.locator('#signHolder svg g[data-product="2"] text[data-field="percent"]').first().click();
    await page.waitForSelector(".inline-edit input", { timeout: 5000 });
    ok("clicking a cell's text edits that product", (await page.textContent(".inline-edit-label")).startsWith("Product 3") && (await page.inputValue(".inline-edit input")) === "25");
    await page.keyboard.press("Escape");
    await page.waitForSelector(".inline-edit", { state: "detached" });
    ok("a product's hand-typed price beats the lookup's", await page.evaluate(() => App.spec.products[0].spec.price === "20.00"));
    await shot("01b-multi-4up");
    // eight-up: the sheet holds up to eight, in two rows
    for (let n = 5; n <= 8; n++) {
      await page.click("#mpAddBtn");
      await page.waitForFunction((k) => document.querySelectorAll("#multiProducts .mp-card").length === k, n);
    }
    ok("add button stops at eight products", !(await page.$("#mpAddBtn")));
    await page.evaluate(() => {
      const extra = [["Milwaukee M18 Drill", "199.00"], ["Craftsman Socket Set", "99.00"], ["Weber Spirit Grill", "549.00"], ["Scotts Lawn Food", "34.99"]];
      extra.forEach(([name, price], i) => { const p = App.spec.products[4 + i]; p.spec.name = name; p.spec.price = price; });
      schedulePreview();
    });
    await page.waitForFunction(multiRendered, [8, ["DeWalt", "Scotts", "Weber", "Bird", "Milwaukee", "Craftsman"]], { timeout: 20000 })
      .catch(() => {});
    ok("preview tiles all eight products", await page.evaluate(multiRendered, [8, ["DeWalt", "Milwaukee", "Craftsman"]]));
    await shot("01b2-multi-8up");
    // back down: six (3+3), then three
    await page.click(`${card(7)} .mp-remove`);
    await page.waitForFunction(() => document.querySelectorAll("#multiProducts .mp-card").length === 7);
    await page.click(`${card(6)} .mp-remove`);
    await page.waitForFunction(() => document.querySelectorAll("#multiProducts .mp-card").length === 6);
    await page.waitForFunction(() => document.querySelectorAll("#signHolder svg g[data-product]").length === 6, null, { timeout: 20000 });
    await shot("01b3-multi-6up");
    for (const i of [5, 4]) {
      await page.click(`${card(i)} .mp-remove`);
      await page.waitForFunction((k) => document.querySelectorAll("#multiProducts .mp-card").length === k, i);
    }
    // three-up: drop one and the sheet re-flows to three columns
    await page.click(`${card(3)} .mp-remove`);
    await page.waitForFunction(() => document.querySelectorAll("#multiProducts .mp-card").length === 3);
    await page.waitForFunction(() => document.querySelectorAll("#signHolder svg g[data-product]").length === 3, null, { timeout: 20000 });
    ok("removing a product re-flows the sheet to three", true);
    await shot("01c-multi-3up");
    await page.click("#addQueueBtn");
    await page.waitForSelector(".q-item");
    ok("multi sign lands in the queue as one 11×7 sign", await page.evaluate(() =>
      Queue.items.length === 1 && Queue.items[0].typeId === "multi" && Queue.items[0].sizeId === "holder-11x7"));
    ok("queue row is titled by its products", (await page.textContent(".q-item .q-title")).includes("DeWalt"));
    ok("only the price-style products count as refreshable units", await page.evaluate(() =>
      priceUnits(Queue.items[0]).length === 1 && priceUnits(Queue.items[0])[0].spec.sku === "2000002"));
    ok("an incomplete product is named by its slot", await page.evaluate(() => {
      const copy = JSON.parse(JSON.stringify(Queue.items[0].spec));
      copy.products[2].spec.percent = "";
      return String(validateSpec(typeById("multi"), copy)).startsWith("Product 3:");
    }));
    // two-up: down to the minimum, remove buttons disappear
    await page.click(`${card(2)} .mp-remove`);
    await page.waitForFunction(() => document.querySelectorAll("#multiProducts .mp-card").length === 2);
    await page.waitForFunction(() => document.querySelectorAll("#signHolder svg g[data-product]").length === 2, null, { timeout: 20000 });
    ok("two products can't be removed further", (await page.$$("#multiProducts .mp-remove")).length === 0);
    await shot("01d-multi-2up");
    // paste-to-fill: a fresh sign from a list of SKUs
    await page.evaluate(() => { App.spec.products = []; buildEditorFields(typeById("multi")); });
    await page.click("#mpPaste > summary");
    await fill("#mpPasteSkus", "3000003\n2000002\n81995\n4040404");
    await page.click("#mpPasteBtn");
    await page.waitForSelector("#mpPasteStatus.ok, #mpPasteStatus.err", { timeout: 30000 });
    ok("paste fills a product per SKU (empty slots first, then new)", await page.evaluate(() => App.spec.products.length === 4));
    ok("pasted products are looked up — names, prices, sale style", await page.evaluate(() =>
      App.spec.products[0].spec.name.includes("DeWalt") && App.spec.products[1].typeId === "sale" && App.spec.products[2].spec.name.includes("Bird")));
    ok("a SKU that doesn't resolve is reported and left in the box",
      (await page.textContent("#mpPasteStatus")).includes("4040404") && (await page.inputValue("#mpPasteSkus")).trim() === "4040404");
    await page.waitForFunction(() => document.querySelectorAll("#signHolder svg g[data-product]").length === 4, null, { timeout: 20000 });
    await shot("01e-multi-paste");
    await page.evaluate(() => Queue.remove(Queue.items[0].uid));
    await page.waitForFunction(() => Queue.items.length === 0);
    await waitToastGone();

    // ================= editor + lookup =================
    console.log("→ Editor lookup (regular price)");
    await page.click('.nav-item[data-type="regular"]');
    await page.waitForSelector("#editorFields");
    await fill("#editorFields input.f-input", "3000003");
    await page.waitForSelector(".lookup-status.ok", { timeout: 20000 });
    ok("SKU lookup fills the name", (await page.inputValue('[data-field="name"]')).includes("DeWalt"));
    ok("SKU lookup fills the store price", (await page.inputValue('[data-field="price"]')) === "129.00");
    ok("lookup stamps lookedUpAt", await page.evaluate(() => !!App.spec.lookedUpAt));
    await page.waitForSelector("#signHolder svg", { timeout: 20000 });
    await shot("02-editor-regular");

    // ================= click-to-edit in the preview =================
    console.log("→ Click any text on the preview to edit it");
    await page.locator('#signHolder svg text[data-field="name"]').first().click();
    // the name takes line breaks, so its popup is a multi-line box
    await page.waitForSelector(".inline-edit textarea", { timeout: 5000 });
    ok("clicking the name opens an editor holding the name", (await page.inputValue(".inline-edit textarea")).includes("DeWalt"));
    await page.fill(".inline-edit textarea", "DeWalt 20V Drill Kit — Sale Table");
    ok("typing in the popup drives the form field", (await page.inputValue('[data-field="name"]')) === "DeWalt 20V Drill Kit — Sale Table");
    ok("…and the spec", await page.evaluate(() => App.spec.name === "DeWalt 20V Drill Kit — Sale Table"));
    await page.waitForFunction(() => document.querySelector("#signHolder svg").textContent.includes("Sale Table"), null, { timeout: 10000 });
    ok("the preview re-renders with the edited text", true);
    await shot("02b-inline-edit");
    await page.keyboard.press("Escape");
    await page.waitForSelector(".inline-edit", { state: "detached" });
    const undone = await page.inputValue('[data-field="name"]');
    ok("Esc undoes the edit", undone.includes("DeWalt") && !undone.includes("Sale Table"));
    // the price is several <text> pieces — any of them opens the price field
    await page.locator('#signHolder svg text[data-field="price"]').first().click();
    await page.waitForSelector(".inline-edit input", { timeout: 5000 });
    ok("clicking the price opens the price field", (await page.inputValue(".inline-edit input")) === "129.00");
    await page.keyboard.press("Enter");
    await page.waitForSelector(".inline-edit", { state: "detached" });
    ok("Enter closes the editor", true);

    // ================= barcode toggle =================
    console.log("→ Code 128 barcode toggle");
    const rectsBefore = await page.$$eval("#signHolder svg rect", (r) => r.length);
    await page.click("#edTab-look"); // barcode & QR live on the Look tab
    ok("the Look tab shows its controls and hides the fields", await page.evaluate(() => !document.querySelector("#paneLook").hidden && document.querySelector("#paneDetails").hidden));
    await page.check('.f-check:has-text("barcode") input');
    ok("a changed look marks the Look tab", await page.waitForFunction(() => document.querySelector("#edTab-look").classList.contains("changed"), null, { timeout: 5000 }).then(() => true, () => false));
    await page.waitForFunction(
      (n) => document.querySelectorAll("#signHolder svg rect").length > n + 20,
      rectsBefore,
      { timeout: 10000 }
    );
    ok("barcode adds Code 128 bars to the sign", true);
    await shot("03-editor-barcode");

    // ================= add to queue =================
    console.log("→ Add to queue");
    await page.click("#addQueueBtn");
    await page.waitForSelector(".q-item");
    ok("sign lands in the queue", (await page.$$(".q-item")).length === 1);
    ok("queue badge counts physical signs", (await page.textContent("#queueCount")) === "1");
    await page.evaluate(() => { document.querySelector("#sheetBox").open = true; });
    await page.waitForSelector(".sheet-thumb svg", { timeout: 20000 });
    ok("sheet layout preview renders when the section is opened", true);

    // ================= edit a queued sign =================
    console.log("→ Edit a queued sign");
    await page.click(".q-item .q-main");
    await page.waitForSelector("#editBanner", { state: "visible" });
    ok("edit banner appears", true);
    ok("button switches to Update Sign", (await page.textContent("#addQueueBtn")).includes("Update"));
    await fill('[data-field="price"]', "119.00");
    await page.click("#addQueueBtn");
    await page.waitForSelector(".toast");
    ok("update keeps a single queue row", (await page.$$(".q-item")).length === 1);
    ok("updated price persists in the item", await page.evaluate(() => Queue.items[0].spec.price === "119.00"));
    ok("hide map survives in stored spec (editable later)", await page.evaluate(() => "barcode" in Queue.items[0].spec));
    await waitToastGone();

    // re-open and cancel
    await page.click(".q-item .q-main");
    await page.waitForSelector("#editBanner", { state: "visible" });
    ok("re-editing loads the saved price", (await page.inputValue('[data-field="price"]')) === "119.00");
    await page.click("#cancelEditBtn");
    await page.waitForSelector("#editBanner", { state: "hidden" });
    ok("cancel leaves edit mode", (await page.textContent("#addQueueBtn")).includes("Add to Queue"));

    // ================= copies stepper =================
    console.log("→ Copies");
    await page.click('button[title="One more copy"]');
    await page.click('button[title="One more copy"]');
    await page.waitForFunction(() => Queue.items[0].copies === 3);
    ok("stepper reaches ×3", true);
    ok("queue badge shows 3 physical signs", (await page.textContent("#queueCount")) === "3");
    await page.waitForFunction(() => (document.querySelector("#queueStats") || {}).textContent?.includes("3 signs"));
    ok("sheet stats count copies", (await page.textContent("#queueStats")).includes("(1 unique)"));

    // ================= second sign + reorder =================
    console.log("→ Reorder");
    await page.click('.nav-item[data-type="big_text"]');
    await page.waitForSelector("#editorFields");
    await fill('[data-field="name"]', "PROPANE REFILLS");
    await fill('[data-field="price"]', "17.99");
    await page.click("#addQueueBtn");
    await page.waitForFunction(() => Queue.items.length === 2);
    const orderBefore = await page.$$eval(".q-item .q-title", (n) => n.map((x) => x.textContent));
    await page.click('.q-item:first-child button[title="More actions"]');
    await page.click('.pick-menu button:has-text("Move down")');
    await page.waitForFunction(
      (was) => document.querySelector(".q-item .q-title").textContent !== was,
      orderBefore[0]
    );
    const orderAfter = await page.$$eval(".q-item .q-title", (n) => n.map((x) => x.textContent));
    ok("▼ swaps the rows", orderAfter[0] === orderBefore[1] && orderAfter[1] === orderBefore[0]);
    await shot("04-queue");

    // ================= remove + undo =================
    console.log("→ Undo (remove, clear)");
    await page.click('.q-item:first-child button[title="More actions"]');
    await page.click('.pick-menu button:has-text("Remove")');
    await page.waitForFunction(() => Queue.items.length === 1);
    await page.click(".toast-undo");
    await page.waitForFunction(() => Queue.items.length === 2);
    ok("row remove is undoable", true);

    await page.click("#clearQueueBtn");
    await page.waitForFunction(() => Queue.items.length === 0);
    ok("clear empties without confirm()", true);
    await page.click(".toast-undo");
    await page.waitForFunction(() => Queue.items.length === 2);
    ok("clear is undoable", true);
    await waitToastGone();

    // ================= batches =================
    console.log("→ Named batches");
    await page.click("#batchesBtn");
    await page.waitForSelector("#batchModal.show");
    await fill("#batchName", "Test Batch");
    await page.click("#batchSaveBtn");
    await page.waitForSelector(".batch-row");
    ok("batch saves with sign count", (await page.textContent(".batch-sub")).includes("4 signs"));
    await shot("05-batches");
    await page.click("#batchModal .modal-close");
    await page.click("#clearQueueBtn");
    await page.waitForFunction(() => Queue.items.length === 0);
    await waitToastGone();
    await page.click("#batchesBtn");
    await page.waitForSelector(".batch-row .btn");
    await page.click(".batch-row .btn"); // Load
    await page.waitForFunction(() => Queue.items.length === 2);
    ok("batch load restores the queue", await page.evaluate(() => Queue.totalSigns() === 4));
    ok("batch survives in persisted state", await page.evaluate(() => !!Batches.data["Test Batch"]));
    await waitToastGone();

    // ================= bulk add =================
    console.log("→ Bulk add with failure report");
    await page.click("#clearQueueBtn");
    await page.waitForFunction(() => Queue.items.length === 0);
    await waitToastGone();
    await page.click("#bulkOpenBtn");
    await page.waitForSelector("#bulkModal.show");
    await fill("#bulkSkus", "3000003 2000002 4040404");
    await fill("#bulkCopies", "2");
    ok("bulk add uses the same size picker", (await page.$$("#bulkSizePicker .sz-tile")).length === 6);
    await page.click('#bulkSizePicker .sz-tile:has(.sz-name:text-is("5×3″"))');
    await page.click('#bulkSizePicker .sz-seg[aria-label="Orientation"] .seg-btn:has-text("Portrait")');
    ok("bulk size picker picks 3×5", (await page.inputValue("#bulkSize")) === "shelf-3x5");
    await page.click('#bulkSizePicker .sz-tile:has-text("Full Page")');
    await page.click('#bulkSizePicker .sz-seg[aria-label="Orientation"] .seg-btn:has-text("Landscape")');
    await page.click("#bulkAddBtn");
    await page.waitForSelector(".bulk-fails", { timeout: 30000 });
    ok("bulk adds the good SKUs", await page.evaluate(() => Queue.items.length === 2));
    ok("bulk keeps the pasted order", await page.evaluate(() => Queue.items[0].spec.sku === "3000003" && Queue.items[1].spec.sku === "2000002"));
    ok("bulk applies the copies count", await page.evaluate(() => Queue.items.every((q) => q.copies === 2)));
    ok("failed SKU is listed with a reason", (await page.textContent(".bulk-fails")).includes("4040404"));
    ok("on-sale SKU auto-switched to Sale", await page.evaluate(() =>
      Queue.items.some((q) => q.typeId === "sale" && q.spec.price === "19.99" && q.spec.regPrice === "24.99")));
    await shot("06-bulk-report");
    await page.click('.bulk-fails button:has-text("Retry failed")');
    ok("retry refills the textarea with failures only", (await page.inputValue("#bulkSkus")).trim() === "4040404");

    // bulk Was/Now without a sale price → WAS filled, flagged for a Now price
    console.log("→ Bulk Was/Now flagging");
    await fill("#bulkSkus", "3000003");
    await page.selectOption("#bulkType", "was_now");
    await page.click("#bulkAddBtn");
    await page.waitForSelector(".bulk-warn", { timeout: 30000 });
    ok("Was/Now bulk flags the missing Now price", (await page.textContent(".bulk-warn")).includes("Now price"));
    ok("WAS auto-fills from the shelf price", await page.evaluate(() =>
      Queue.items.some((q) => q.typeId === "was_now" && q.spec.regPrice === "129.00" && !q.spec.price)));
    await page.click("#bulkModal .modal-close");
    ok("queue row shows the needs-Now badge", !!(await page.$(".q-warn")));

    // ================= price refresh =================
    console.log("→ Price refresh");
    await mock.setPrice("3000003", 99.0);
    await page.click("#refreshPricesBtn");
    await page.waitForFunction(
      () => Queue.items.some((q) => q.typeId !== "was_now" && q.spec.price === "99.00"),
      undefined,
      { timeout: 30000 }
    );
    ok("refresh pulls the new store price", true);
    ok("manual Was/Now sign left untouched", await page.evaluate(() =>
      Queue.items.some((q) => q.typeId === "was_now" && q.spec.regPrice === "129.00")));
    await page.waitForSelector(".toast");
    ok("refresh reports a price change", (await page.textContent(".toast")).includes("1 price change"));
    await waitToastGone();

    // a lookup that succeeds WITHOUT price data must never rewrite a sign
    console.log("→ Priceless-lookup refresh regression");
    await mock.setNameOnly("2000002");
    await page.click("#refreshPricesBtn");
    await page.waitForSelector(".toast", { timeout: 30000 });
    ok("priceless lookup reported, not applied", (await page.textContent(".toast")).includes("without price data"));
    ok("sale sign untouched by priceless lookup", await page.evaluate(() =>
      Queue.items.some((q) => q.typeId === "sale" && q.spec.price === "19.99" && q.spec.regPrice === "24.99")));
    await waitToastGone();

    // ================= export guard =================
    console.log("→ Export warns about, but never blocks, unfinished signs");
    const dlUnfinished = page.waitForEvent("download", { timeout: 60000 });
    await page.click("#exportAllBtn");
    await page.waitForSelector(".toast");
    ok("export gives a heads-up about the missing Now price", (await page.textContent(".toast")).includes("unfinished"));
    ok("…and still saves the PDF as shown", !!(await dlUnfinished));
    await waitToastGone();
    // fix it through the click-to-edit flow
    await page.click('.q-item:has-text("This Unit Only Clearance") .q-main');
    await page.waitForSelector("#editBanner", { state: "visible" });
    await fill('[data-field="price"]', "89.99");
    await page.click("#addQueueBtn");
    await page.waitForSelector(".toast");
    ok("Now price set via queue edit", await page.evaluate(() =>
      Queue.items.some((q) => q.typeId === "was_now" && q.spec.price === "89.99")));
    await waitToastGone();

    // ================= PDF export =================
    console.log("→ PDF export");
    const dl = page.waitForEvent("download", { timeout: 60000 });
    await page.click("#exportAllBtn");
    const download = await dl;
    const pdfPath = await download.path();
    const size = statSync(pdfPath).size;
    const head = readFileSync(pdfPath).subarray(0, 5).toString();
    ok("queue exports a real PDF", head === "%PDF-");
    ok(`export stays lean (${(size / 1024).toFixed(0)} KB < 1 MB)`, size > 5000 && size < 1024 * 1024);

    // single-sign PDF from the editor
    await page.click('.nav-item[data-type="big_text"]');
    await page.click('.seg-btn:has-text("Message only")');
    await page.waitForSelector("#editorFields");
    await fill('[data-field="name"]', "STORE USE LADDERS");
    const dl2 = page.waitForEvent("download", { timeout: 60000 });
    await page.click("#editorMoreBtn");
    await page.click('.pick-menu button:has-text("PDF")');
    const d2 = await dl2;
    ok("editor PDF button downloads", statSync(await d2.path()).size > 2000);

    // ================= stale price guard =================
    // A queue outlives the prices in it: batches get reloaded weeks later and
    // "load last spring's sale, hit Print All" is one click. Age a queued
    // sign and make sure printing stops to ask.
    console.log("→ Stale price guard");
    // Age the Regular sign: the Sale sign's SKU was made name-only above, so
    // its price can never be re-checked — correctly staying "unchecked".
    const agedSku = "3000003";
    const agedTitle = await page.evaluate((sku) => {
      const q = Queue.items.find((x) => x.typeId === "regular" && x.spec.sku === sku);
      if (!q) return null;
      q.spec.lookedUpAt = new Date(Date.now() - 30 * 86400000).toISOString();
      renderQueue();
      return queueItemTitle(q);
    }, agedSku);
    ok("a refreshable queued sign exists to age", agedTitle != null);
    await page.click("#exportAllBtn");
    await page.waitForSelector("#stalePriceModal.show", { timeout: 10000 });
    ok("printing stops to flag a 30-day-old price", true);
    ok("the stale sign is named with its age", (await page.textContent("#staleList")).includes("30d old"));
    ok("the fix is offered, not just a block", !!(await page.$("#staleRefreshBtn")));
    const dl3 = page.waitForEvent("download", { timeout: 60000 });
    await page.click("#staleProceedBtn");
    ok("“Print anyway” still exports", statSync(await (await dl3).path()).size > 2000);
    await waitToastGone();

    // the primary action: refresh the prices, then print in one go
    await page.evaluate((sku) => {
      const q = Queue.items.find((x) => x.typeId === "regular" && x.spec.sku === sku);
      q.spec.lookedUpAt = new Date(Date.now() - 30 * 86400000).toISOString();
      renderQueue();
    }, agedSku);
    await page.click("#exportAllBtn");
    await page.waitForSelector("#stalePriceModal.show", { timeout: 10000 });
    const dl4 = page.waitForEvent("download", { timeout: 90000 });
    await page.click("#staleRefreshBtn");
    ok("“Refresh prices, then print” refreshes and exports", statSync(await (await dl4).path()).size > 2000);
    ok(
      "the refreshed sign is no longer stale",
      await page.evaluate((sku) => {
        // the aged Regular sign is fresh again; the name-only Sale sign is
        // left alone (a lookup with no price must never stamp a sign)
        const q = Queue.items.find((x) => x.typeId === "regular" && x.spec.sku === sku);
        const d = priceAgeDays(q.spec);
        return d != null && d <= STALE_PRICE_DAYS;
      }, agedSku)
    );
    await waitToastGone();

    // a fresh queue must not be nagged
    await page.evaluate(() => {
      Queue.items.forEach((q) => { if (q.spec.sku) q.spec.lookedUpAt = new Date().toISOString(); });
    });
    const dl5 = page.waitForEvent("download", { timeout: 60000 });
    await page.click("#exportAllBtn");
    ok("a freshly-priced queue prints with no prompt", statSync(await (await dl5).path()).size > 2000);

    // ================= persistence round-trip =================
    console.log("→ Persistence (server-side state)");
    await page.waitForTimeout(700); // allow the debounced persist to flush
    const stateResp = await page.evaluate(async () => (await fetch("/api/state")).json());
    ok("queue persists server-side", Array.isArray(stateResp.queue) && stateResp.queue.length > 0);
    ok("batches persist server-side", !!(stateResp.batches && stateResp.batches["Test Batch"]));
    ok("copies persist server-side", (stateResp.queue || []).every((q) => q.copies >= 1));

    // ================= editor polish (4.0) =================
    console.log("→ Editor: problems marked per field");
    await page.click('.nav-item[data-type="sale"]');
    await page.waitForSelector("#editorFields");
    await page.click("#startOverBtn");
    const qUnfinished = await page.evaluate(() => Queue.items.length);
    await page.click("#addQueueBtn");
    await page.waitForTimeout(400);
    ok("every missing field is marked in red", (await page.$$("#editorFields .f-field.has-error")).length === 2);
    ok("an unfinished sign is still added to the queue", (await page.evaluate(() => Queue.items.length)) === qUnfinished + 1);
    await page.fill('#editorFields [data-field="name"]', "Test Drill");
    await page.waitForTimeout(400);
    ok("a fixed field clears its mark", (await page.$$("#editorFields .f-field.has-error")).length === 1);

    console.log("→ Editor: price checks and automatic savings");
    await page.fill('#editorFields [data-field="price"]', "30");
    await page.fill('#editorFields [data-field="regPrice"]', "25");
    await page.waitForTimeout(400);
    ok("sale above regular price is flagged", (await page.textContent('.f-field[data-key="price"] .f-msg')).includes("not lower"));
    await page.click('.nav-item[data-type="instant_savings"]');
    await page.waitForSelector("#editorFields");
    await page.fill('#editorFields [data-field="price"]', "99");
    await page.fill('#editorFields [data-field="regPrice"]', "129.50");
    await page.waitForTimeout(300);
    ok("Instant Savings fills in the savings", (await page.inputValue('#editorFields [data-field="savings"]')) === "30.50");

    console.log("→ Editor: undo / redo / Ctrl+Enter");
    await page.fill('#editorFields [data-field="name"]', "Undo Me");
    await page.waitForTimeout(800);
    await page.fill('#editorFields [data-field="name"]', "Changed");
    await page.waitForTimeout(800);
    await page.keyboard.press("Control+z");
    await page.waitForTimeout(300);
    ok("Ctrl+Z undoes the last change", (await page.inputValue('#editorFields [data-field="name"]')) === "Undo Me");
    await page.keyboard.press("Control+y");
    await page.waitForTimeout(300);
    ok("Ctrl+Y redoes it", (await page.inputValue('#editorFields [data-field="name"]')) === "Changed");
    const qBefore = await page.evaluate(() => Queue.items.length);
    await page.keyboard.press("Control+Enter");
    await page.waitForTimeout(400);
    ok("Ctrl+Enter adds the sign to the queue", (await page.evaluate(() => Queue.items.length)) === qBefore + 1);

    console.log("→ Editor: size picker (orientation, cut lines, size tiles)");
    await page.click('.nav-item[data-type="regular"]');
    await page.waitForSelector("#sizeChips .sz-tile");
    const tileNames = await page.$$eval("#sizeChips .sz-tile .sz-name", (n) => n.map((x) => x.textContent));
    ok("size tiles: Full Page first, Metal Pallet second, then the rest",
      JSON.stringify(tileNames) === JSON.stringify(["Full Page", "Metal Pallet Sign 11×7″", "Magnet Sleeve 5.5×3.5″", "7×5″", "6×4″", "5×3″"]));
    const sizeNow = () => page.evaluate(() => App.sizeId);
    const orientBtn = (label) => `#sizeChips .sz-seg[aria-label="Orientation"] .seg-btn:has-text("${label}")`;
    const cutBtn = (label) => `#sizeChips .sz-seg[aria-label="Cut lines"] .seg-btn:has-text("${label}")`;
    await page.click('#sizeChips .sz-tile:has-text("Full Page")');
    await page.click(orientBtn("Landscape"));
    ok("Full Page landscape, no cut lines", (await sizeNow()) === "letter-l");
    await page.click(cutBtn("On"));
    ok("cut lines On turns Full Page into the cut-and-laminate size", (await sizeNow()) === "pallet-l");
    await page.click(orientBtn("Portrait"));
    ok("portrait keeps the cut lines", (await sizeNow()) === "pallet-p");
    await page.click('#sizeChips .sz-tile:has-text("4×6")');
    ok("a small size keeps portrait (4×6)", (await sizeNow()) === "card-4x6");
    ok("small sizes always have cut lines (toggle locked on)", await page.evaluate(() =>
      [...document.querySelectorAll('#sizeChips .sz-seg[aria-label="Cut lines"] .seg-btn')].every((b) => b.disabled)));
    await page.click('#sizeChips .sz-tile:has-text("Metal Pallet")');
    ok("Metal Pallet Sign is landscape only", (await sizeNow()) === "holder-11x7" && await page.evaluate(() =>
      document.querySelector('#sizeChips .sz-seg[aria-label="Orientation"] .seg-btn:last-child').disabled));
    await page.click('#sizeChips .sz-tile:has-text("Full Page")');
    ok("back to Full Page remembers cut lines", (await sizeNow()) === "pallet-l");
    await page.click(cutBtn("Off"));
    ok("cut lines Off goes back to plain Full Page", (await sizeNow()) === "letter-l");

    console.log("→ Editor: one Arrow sign with a direction picker");
    await page.click('.nav-item[data-family="arrow"]');
    await page.waitForSelector('.seg-btn[data-member="arrow_left"]');
    await page.click('.seg-btn[data-member="arrow_left"]');
    await page.waitForTimeout(300);
    ok("direction picker switches the arrow type", (await page.evaluate(() => App.typeId)) === "arrow_left");
    ok("the arrow keeps what was typed", (await page.inputValue('#editorFields [data-field="name"]')) === "Changed");

    console.log("→ Editor: line breaks, layout, color, extra boxes, favorites");
    await page.click('.nav-item[data-type="big_text"]');
    await page.waitForSelector("#editorFields");
    await page.fill('#editorFields [data-field="name"]', "PROPANE\nEXCHANGE");
    await page.waitForTimeout(500);
    const lines = await page.$$eval('#signHolder text[data-field="name"]', (els) => els.map((e) => e.textContent));
    ok("a typed line break starts a new line on the sign", lines.join("|") === "PROPANE|EXCHANGE", lines.join("|"));
    await page.click('.nav-item[data-type="regular"]');
    await page.waitForSelector("#editorFields");
    await fill('#editorFields [data-field="sku"]', "3000003");
    await page.press('#editorFields [data-field="sku"]', "Enter");
    await page.waitForFunction(() => !!App.spec.image, null, { timeout: 15000 });
    await page.click("#edTab-look");
    await page.click('#secLayout .seg-btn:has-text("Photo left")');
    await page.click('#secLayout .swatch[title="Green"]');
    await page.waitForTimeout(500);
    ok("arrangement and color are saved on the sign", await page.evaluate(() => App.spec.arrange === "photo-left" && App.spec.style.accent === "#1F6F3F"));
    ok("the preview uses the chosen color", (await page.innerHTML("#signHolder")).includes("#1F6F3F"));
    await page.click("#addExtraText");
    await page.fill(".extra-card textarea", "LIMIT 2");
    await page.waitForTimeout(500);
    ok("an extra text box draws on the sign", (await page.$$('#signHolder g[data-extra="0"] text')).length === 1);
    await page.click(".extra-card input[type=checkbox]");
    await page.waitForTimeout(500);
    ok("Make room docks the box to an edge", await page.evaluate(() => App.spec.extras[0].dock === "top"));
    const pdfBytes = await page.evaluate(async () => (await signToPdf({ typeId: App.typeId, sizeId: App.sizeId, spec: currentRenderSpec() })).output("arraybuffer").byteLength);
    ok("a customized sign exports to PDF", pdfBytes > 10000, String(pdfBytes));
    await page.click("#favBtn");
    await page.fill("#favName", "E2E Favorite");
    await page.click(".fav-menu .btn-primary");
    await page.waitForTimeout(700);
    const st2 = await page.evaluate(async () => (await fetch("/api/state")).json());
    const fav = st2.favorites && st2.favorites["E2E Favorite"];
    ok("favorite is saved without the product", !!fav && fav.typeId === "regular" && !fav.spec.sku && !fav.spec.name && fav.spec.extras.length === 1);
    await page.click("#startOverBtn");
    await page.click("#favBtn");
    await page.click('.fav-menu .pick-item:has-text("E2E Favorite")');
    await page.waitForTimeout(400);
    ok("applying a favorite brings its look back", await page.evaluate(() => App.spec.arrange === "photo-left" && App.spec.extras.length === 1));
    await page.click("#homeBtn");
    await page.waitForSelector(".fav-chip");
    ok("the gallery lists the store's favorites", (await page.textContent(".fav-strip")).includes("E2E Favorite"));

    // ================= STIHL =================
    console.log("→ STIHL Product sign (catalog prices, stihlusa.com photo + promo)");
    await page.click('.nav-item[data-type="stihl_product"]');
    await page.waitForSelector('#editorFields [data-field="sku"]');
    await fill('#editorFields [data-field="sku"]', "MS 271");
    await page.press('#editorFields [data-field="sku"]', "Enter");
    await page.waitForFunction(() => Array.isArray(App.spec.setups) && App.spec.setups.length === 2 && !!App.spec.barChain, null, { timeout: 20000 });
    const st = await page.evaluate(() => App.spec);
    ok("a model lookup fills one price per bar length at STIHL MSRP", st.setups[0].label === '18" bar' && st.setups[0].price === "529.99" && st.setups[1].price === "539.99", JSON.stringify(st.setups));
    ok("both bar lengths show the promo on the saw Ace stocks, not the full-price Hexa-chain version", st.setups[0].sale === "479.99" && st.setups[1].sale === "489.99", JSON.stringify(st.setups));
    ok("the photo comes from stihlusa.com", /stihl-ms271/.test(st.image || ""), st.image);
    ok("the QR code opens the saw's stihlusa.com page", /\/en\/p\/chainsaws-ms-271-gasoline-chainsaw-1027150$/.test(st.productUrl || "") &&
      await page.evaluate(() => /stihlusa|chainsaws-ms-271/.test(qrURLFor(Object.assign({}, App.spec, { qr: true })) || "")), st.productUrl);
    ok("bar & chain fill in with their own prices", /18" bar · \$58\.99/.test(st.barChain) && /23 RM3 74 chain · \$36\.99/.test(st.barChain), st.barChain);
    ok("each bar and chain shows its Ace SKU and STIHL part number", /bar · \$58\.99 · SKU 7027332 · MFG 3003 812 3317/.test(st.barChain) && /chain · \$36\.99 · SKU 7019556 · MFG 3695 005 0074/.test(st.barChain), st.barChain);
    ok("a saw's sign has no works-with box", !String(st.fits || "").trim(), st.fits);
    ok("the features line fills in", /50\.2 cc/.test(st.detail || ""), st.detail);
    const stihlSvg = () => { const s = document.querySelector("#signHolder svg"); return s ? s.textContent : ""; };
    await page.waitForFunction((f) => { const t = (new Function("return " + f))()(); return t.includes("STIHL PROMO") && t.includes("BAR & CHAIN"); }, stihlSvg.toString(), { timeout: 15000 }).catch(() => {});
    ok("the sign shows the promo, the regular price and the bar & chain box", await page.evaluate(() => {
      const t = document.querySelector("#signHolder svg").textContent;
      return t.includes("STIHL PROMO") && t.includes("$479.99") && t.includes("$529.99") && t.includes("$489.99") && t.includes("$539.99") && t.includes("BAR & CHAIN");
    }));
    ok("each price row carries its Ace SKU", st.setups[0].ace === "7027315" && st.setups[1].ace === "7028967", JSON.stringify(st.setups));
    ok("each price row has a barcode with its Ace SKU for the register", await page.evaluate(() => {
      const s = document.querySelector("#signHolder svg");
      const t = s.textContent;
      // Code 128 bars are many thin rects; both SKUs print under their bars
      return t.includes("SKU 7027315") && t.includes("SKU 7028967") && s.querySelectorAll("rect").length > 60;
    }));
    ok("the STIHL sign has no Ace logo", await page.evaluate(async () => !document.querySelector("#signHolder svg").outerHTML.includes((await getLogoURI()).slice(0, 200))));
    await shot("06b-stihl");
    // a KombiMotor has no bars or chains: no Bar & Chain box; what comes in
    // the box gets its own COMES WITH box
    await fill('#editorFields [data-field="sku"]', "KM 131");
    await page.press('#editorFields [data-field="sku"]', "Enter");
    await page.waitForFunction(() => /KM 131/.test(App.spec.name || ""), null, { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(400);
    ok("a KombiMotor sign has no Bar & Chain box, and shows what comes with it", await page.evaluate(() => {
      const t = document.querySelector("#signHolder svg").textContent;
      return !String(App.spec.barChain || "").trim() && /Loop Handle/.test(App.spec.fits || "") && !t.includes("BAR & CHAIN") && t.includes("COMES WITH");
    }), await page.evaluate(() => JSON.stringify({ bc: App.spec.barChain, fits: App.spec.fits })));
    // a STIHL item with one option prints no "Standard" over its price
    await fill('#editorFields [data-field="sku"]', "SHA 140");
    await page.press('#editorFields [data-field="sku"]', "Enter");
    await page.waitForFunction(() => Array.isArray(App.spec.setups) && App.spec.setups.length === 1 && /SHA 140/.test(App.spec.name || ""), null, { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(400);
    ok("a one-option STIHL item has no \"Standard\" label", await page.evaluate(() =>
      App.spec.setups.length === 1 && !App.spec.setups[0].label && !document.querySelector("#signHolder svg").textContent.includes("Standard")), await page.evaluate(() => JSON.stringify(App.spec.setups)));
    await fill('#editorFields [data-field="sku"]', "MS 271");
    await page.press('#editorFields [data-field="sku"]', "Enter");
    await page.waitForFunction(() => Array.isArray(App.spec.setups) && App.spec.setups.length === 2, null, { timeout: 20000 });
    ok("every small size keeps the Bar & Chain box with its bars and chains", await page.evaluate(async () => {
      for (const id of ["shelf-5x3", "shelf-3x5", "shelf-55x35", "shelf-35x55", "card-6x4", "card-4x6", "counter-7x5", "counter-5x7"]) {
        const svg = await renderSignSVG("stihl_product", currentRenderSpec(), id);
        const t = String(svg);
        if (!/BAR &(amp;)? CHAIN/.test(t) || !t.includes("7027332") || !t.includes("7020403") || !t.includes("3695 005 0081")) return false;
      }
      return true;
    }));
    // different saws of one line get their own signs
    const ms251 = await page.evaluate(async () => (await fetch("/api/lookup?q=MS%20251")).json());
    const ms251c = await page.evaluate(async () => (await fetch("/api/lookup?q=MS%20251%20C-BE")).json());
    ok("MS 251 and MS 251 C-BE are separate signs", ms251.stihl.setups.length === 1 && ms251.stihl.setups[0].ace === "7027135" && ms251c.stihl.setups.length === 1 && ms251c.stihl.setups[0].ace === "7027136" && /C-BE/.test(ms251c.name) && !/C-BE/.test(ms251.name), JSON.stringify([ms251.name, ms251c.name]));
    // the Parts list on the Look tab: size, hide, move
    await page.click("#edTab-look");
    await page.click('#partsWrap .part-row[data-part="name"] .part-plus');
    ok("+ in the Parts list makes that text bigger", await page.evaluate(() => Math.abs((App.spec.scale || {}).name - 1.1) < 0.001));
    await page.click('#partsWrap .part-row[data-part="name"] .part-pct');
    ok("clicking the size goes back to automatic", await page.evaluate(() => (App.spec.scale || {}).name === 1));
    await page.click('#partsWrap .part-row[data-part="name"] .part-move-btn');
    await page.click('#partsWrap .part-movepad [data-dir="up"]');
    ok("Move nudges a part", await page.evaluate(() => App.spec.nudge && App.spec.nudge.name && App.spec.nudge.name.y < 0));
    await page.click('#partsWrap .part-row[data-part="barChain"] input.switch');
    ok("the switch hides a part", await page.evaluate(() => App.spec.hide.barChain === true));
    await page.click("#scaleResetBtn");
    ok("Reset all parts brings every part back", await page.evaluate(() => !App.spec.nudge && !App.spec.hide.barChain && !Object.keys(App.spec.scale).length));
    await page.click("#edTab-details");
    // a part names the machines it fits
    const chain = await page.evaluate(async () => (await fetch("/api/lookup?q=3695%20005%200074")).json());
    ok("a chain loop lookup lists the saws it fits", chain.ok && chain.price === "36.99" && (chain.stihl.fits || []).includes("MS 271"));
    // importing a new price file swaps prices and never keeps dealer cost
    const csv = "STIHL Material Number,Material Description,MSRP,Dealer Price,UPC,ACE SKU,MOQ,Category,Category Description\n" +
      Array.from({ length: 12 }, (_, i) => `1141 200 08${i === 0 ? "41" : String(50 + i)} US,"MS 271-Z CHAINSAW,45CM/18 in.",${i === 0 ? "549.99" : "100.00"},411.11,1985201164${String(i).padStart(2, "0")},,2,0CS,Chain Saws`).join("\n");
    const imp = await page.evaluate(async (body) => (await fetch("/api/stihl/import?name=test.csv", { method: "POST", headers: { "Content-Type": "text/csv" }, body })).json(), csv);
    ok("a STIHL price file imports", imp.ok === true, JSON.stringify(imp));
    const after = await page.evaluate(async () => (await fetch("/api/lookup?q=1141%20200%200841%20US")).json());
    ok("imported MSRP is used at once, and dealer cost is not kept", after.price === "549.99" && !JSON.stringify(after).includes("411.11"), after.price);
    await page.evaluate(async () => fetch("/api/stihl/import", { method: "DELETE" }));
    const back = await page.evaluate(async () => (await fetch("/api/lookup?q=1141%20200%200841%20US")).json());
    ok("going back to the built-in STIHL prices works", back.price === "529.99", back.price);

    // ================= Home page search =================
    console.log("→ Home page search box");
    await page.click("#homeBtn");
    await page.waitForSelector("#homeSearchInput");
    ok("the search box asks what we can help find", (await page.getAttribute("#homeSearchInput", "placeholder")) === "What can I help you find today?");
    ok("the sign-type cards are still below the search", await page.evaluate(() => {
      const s = document.querySelector("#homeSearch"), g = document.querySelector("#gallery");
      return !!s && !!g && (s.compareDocumentPosition(g) & Node.DOCUMENT_POSITION_FOLLOWING) && g.querySelectorAll(".g-card").length > 5;
    }));
    // plain words -> a list to pick from
    await page.fill("#homeSearchInput", "drill");
    await page.press("#homeSearchInput", "Enter");
    await page.waitForSelector(".hs-card", { timeout: 20000 });
    const cards = await page.$$eval(".hs-card .hs-name", (ns) => ns.map((n) => n.textContent));
    ok("plain words list matching acehardware.com products", cards.length === 2 && cards.some((c) => /DeWalt/.test(c)) && cards.some((c) => /Craftsman/.test(c)), JSON.stringify(cards));
    ok("a sale item's card shows its sale price", (await page.textContent('.hs-card:has-text("Craftsman")')).includes("$59.99"));
    await shot("08-search-results");
    // picking the on-sale one makes a Sale sign
    await page.click('.hs-card:has-text("Craftsman")');
    await page.waitForFunction(() => App.view === "editor" && App.typeId === "sale" && App.spec.price === "59.99", null, { timeout: 20000 }).catch(() => {});
    let sp = await page.evaluate(() => ({ t: App.typeId, s: App.spec }));
    ok("picking an item on sale opens a filled-in Sale sign", sp.t === "sale" && sp.s.sku === "3000004" && sp.s.price === "59.99" && sp.s.regPrice === "79.99", JSON.stringify({ t: sp.t, sku: sp.s.sku, p: sp.s.price, r: sp.s.regPrice }));
    await page.waitForFunction(() => { const s = document.querySelector("#signHolder svg"); return s && s.textContent.includes("REG. $79.99"); }, null, { timeout: 15000 }).catch(() => {});
    ok("a Sale sign shows the regular price struck through", await page.evaluate(() => {
      const s = document.querySelector("#signHolder svg");
      return !!s && s.textContent.includes("REG. $79.99") && !!s.querySelector('line[data-strike="1"]');
    }));
    await shot("09-sale-strike");
    // an exact SKU skips the list
    await page.click("#homeBtn");
    await page.waitForSelector("#homeSearchInput");
    await page.fill("#homeSearchInput", "3000003");
    await page.press("#homeSearchInput", "Enter");
    await page.waitForFunction(() => App.view === "editor" && App.spec.name === "DeWalt 20V MAX Drill Kit" && App.spec.price, null, { timeout: 20000 }).catch(() => {});
    sp = await page.evaluate(() => ({ t: App.typeId, s: App.spec }));
    ok("a SKU opens a filled-in Regular sign straight away", sp.t === "regular" && sp.s.sku === "3000003" && /^\d+\.\d\d$/.test(sp.s.price), JSON.stringify({ t: sp.t, n: sp.s.name, p: sp.s.price }));
    ok("the new sign starts clean (nothing left from the last one)", !sp.s.regPrice);
    // a STIHL model opens the STIHL sign
    await page.click("#homeBtn");
    await page.waitForSelector("#homeSearchInput");
    await page.fill("#homeSearchInput", "MS 271");
    await page.press("#homeSearchInput", "Enter");
    await page.waitForFunction(() => App.view === "editor" && App.typeId === "stihl_product" && Array.isArray(App.spec.setups) && App.spec.setups.length === 2, null, { timeout: 20000 }).catch(() => {});
    ok("a STIHL model opens the STIHL sign", await page.evaluate(() => App.typeId === "stihl_product" && App.spec.setups.length === 2));
    // a STIHL search lists STIHL machines
    await page.click("#homeBtn");
    await page.waitForSelector("#homeSearchInput");
    await page.fill("#homeSearchInput", "stihl chainsaw");
    await page.press("#homeSearchInput", "Enter");
    await page.waitForSelector(".hs-card.stihl", { timeout: 20000 }).catch(() => {});
    ok("a STIHL search lists STIHL saws from the catalog", await page.evaluate(() => [...document.querySelectorAll(".hs-card.stihl .hs-name")].some((n) => /MS 271/.test(n.textContent))));
    // the list is still there after looking at a sign and coming back
    await page.click('.hs-card.stihl:has-text("MS 271")');
    await page.waitForFunction(() => App.view === "editor" && App.typeId === "stihl_product", null, { timeout: 20000 }).catch(() => {});
    ok("picking a STIHL saw from the list opens the STIHL sign", await page.evaluate(() => App.typeId === "stihl_product"));
    // a pasted list goes to Bulk add
    await page.click("#homeBtn");
    await page.waitForSelector("#homeSearchInput");
    await page.fill("#homeSearchInput", "3000003\n81995");
    await page.click("#homeSearchGo");
    await page.waitForSelector("#bulkModal.show", { timeout: 5000 }).catch(() => {});
    ok("a pasted list of SKUs opens Bulk add with them", await page.evaluate(() => document.querySelector("#bulkModal").classList.contains("show") && /2 SKUs/.test(document.querySelector("#bulkCount").textContent)));
    await page.click("#bulkModal .modal-close");
    // extra words that match nothing: a looser search, and it says so
    await page.fill("#homeSearchInput", "cordless drills");
    await page.press("#homeSearchInput", "Enter");
    await page.waitForSelector(".hs-card", { timeout: 20000 }).catch(() => {});
    ok("a search that matches nothing tries fewer words", (await page.$$(".hs-card")).length >= 1);
    ok("and tells staff which words it used", /results for .cordless drill./.test(await page.textContent("#homeSearchStatus")), await page.textContent("#homeSearchStatus"));
    await shot("10-search-looser");
    // nothing found
    await page.fill("#homeSearchInput", "zzzz qqqq");
    await page.press("#homeSearchInput", "Enter");
    await page.waitForSelector(".hs-status.err", { timeout: 20000 }).catch(() => {});
    ok("a search with no matches says so", /Nothing found/.test(await page.textContent("#homeSearchStatus")));

    await shot("07-final");
    ok("no page errors during the run", pageErrors.length === 0, pageErrors.join(" | "));
  } finally {
    await browser.close().catch(() => {});
    if (!process.env.E2E_KEEP) {
      app.kill();
      mock.close();
    }
  }

  const passed = results.filter((r) => r.pass).length;
  console.log(`\n${passed}/${results.length} checks passed`);
  if (passed !== results.length) {
    console.log("Failed:", results.filter((r) => !r.pass).map((r) => r.name).join("; "));
    process.exit(1);
  }
}

run().catch((e) => {
  console.error("E2E crashed:", e);
  process.exit(1);
});
