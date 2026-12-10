# Ace Sign Studio

One app for every price and promo sign at Snyder's Ace Hardware
([download the Windows .exe](https://github.com/codysuter/codysuter/releases/download/ace-sign-studio-windows/AceSignStudio.exe)).
A single portable Windows exe: a Go server that serves a plain-JS web UI
in an Edge/Chrome app window, looks up live store prices and photos, and
prints vector PDFs. It replaced three older tools (Cody's Outdoor Signage
Tool, SignShop and the Swift Ace Sign Studio 1.0).

What changed in each release is in the in-app version history
(Settings → Updates), kept in [`web/js/changelog.js`](web/js/changelog.js).

## What it does

- **Search-box home.** The home page opens on one box: type a SKU, UPC,
  STIHL part number or model, or paste an acehardware.com link, and the
  right sign opens already filled in (a STIHL sign for STIHL items, a Sale
  sign when the item is on sale, otherwise Standard). Plain words
  ("cordless drill") list matching products from acehardware.com, plus the
  STIHL catalog for STIHL searches. A pasted list of SKUs opens Bulk add.
  Below the box a step-by-step picker asks what the sign is for (an
  everyday price, a sale or deal, clearance, a message, STIHL), then which
  kind, which product and what size, and opens the editor on that sign.
  The full grid is folded away under "All sign types". A small
  dot beside the box shows whether lookups are working (see *Lookups*).
- **15 sign types** in the Ace price-point formats: Standard (the everyday
  price), Sale, Percent Off, 2 for $X, Instant Savings, This Unit Only
  Clearance (Was/Now), Final Sale, Your Choice, Under $X, Big Text, STIHL
  Clearance, **STIHL Product**, one Arrow sign with a direction picker,
  **Multi Product** (2–8 products, each in its own style, on one 11×7
  metal pallet sign) and the **Deal Builder** (`web/js/promo.js`): a buy
  part (one item, several items, or spend $N) plus a get part (free, % off,
  $ off, set price), with per-item SKU lookups and photos. The older BOGO
  Free, BOGO % Off and Buy 2 Get $X Off types are hidden from the menus but
  still render for saved signs, bulk lists and Multi Product slots.
- **Free editing on the preview** (`web/js/freeedit.js`): click any part to
  select it, then move, resize, turn, line up or remove it. The change is
  stored per part in `spec.xf` and applied by `render-custom.js`, so it
  prints and exports exactly as shown. Fixed printed words (SALE, REG., …)
  are retypable per sign through `spec.words`.
- **STIHL Product signs** are priced at STIHL MSRP from the STIHL catalog
  bundled in the exe (`stihldata/catalog.json.gz`, MSRP only; Settings can
  import a newer STIHL price file). Saws get a price per bar length with
  each setup's Ace SKU and a register-scannable barcode, a Bar & Chain box
  with each bar and chain's price, Ace SKU and STIHL part number, or a
  COMES WITH box for tools without bars. Photos and promotions come from
  stihlusa.com (a lower promo price shows as STIHL PROMO), and the QR code
  opens the item's stihlusa.com page.
- **Editor with Details and Look tabs.** Details holds the SKU, name,
  prices, photo and dates; Look holds layout and color (photo left/right,
  sign color), one *Parts of the sign* list (show/hide, smaller/bigger,
  move each part), extra text boxes and pictures, barcode and QR. Click any
  text on the preview to edit it in place, or drag parts on the preview.
  Unfinished fields are marked in red but never block printing; soft price
  checks, automatic Instant Savings, percent/date quick picks, undo/redo
  (Ctrl+Z/Ctrl+Y) and Ctrl+Enter to queue. **Favorites** save a sign's look
  (type, size, layout, color, extras) to reuse with any product.
- **Size picker**: Landscape/Portrait, Cut lines on/off, then a size —
  Full Page, Metal Pallet Sign 11×7 (landscape only), Magnet Sleeve
  5.5×3.5, 7×5, 6×4 and 5×3 (and their tall versions). Signs with cut
  lines print a dashed laminate cut guide 1/8″ inside the sign.
- **Print queue**: any mix of signs and sizes; click a queued sign to
  reopen and update it; copies counter, drag to reorder, tick signs to
  print just those, Undo instead of confirm dialogs. **Bulk add** pastes a
  list of SKUs (with a failure report and Retry). **↻ Prices** re-checks
  every queued price and flips Standard↔Sale as items go on or off sale;
  old prices are flagged before printing.
- **Named batches** save the whole queue for recurring promos, and
  **✓ Check prices** compares every saved batch with today's prices.
- **Sheet packing and PDF**: signs are packed onto US Letter sheets with
  straight guillotine cuts and margin cut ticks; Print All / Save PDF makes
  one vector PDF (Roboto embedded).
- **Sync between store computers**: batches, print history and favorites
  are shared through a private GitHub repo (`codysuter/ace-sign-sync`).
  The token is baked into release builds from the `ACE_SYNC_TOKEN` repo
  secret (no Settings field); CI checks it before every build. The live
  print queue stays per computer.
- **Self-update**: on launch the app checks `version.json` on the GitHub
  Release and offers "Update & Restart" when a strictly newer version is
  published; it downloads the exe, verifies its SHA-256, swaps it in and
  relaunches. Builds not made by `build.sh` (plain `go build`) report a
  `0.0.0-dev` version and never self-update.
- **Settings → Advanced → Copy diagnostics** copies the version, settings,
  sync and lookup status and the last lookup log to the clipboard. Nothing
  is sent anywhere. State lives in `%APPDATA%\AceSignStudio\state.json`.

## Lookups

acehardware.com's bot protection gives a plain HTTP client an empty page
and refuses the price API, so lookups drive a hidden **headless instance of
the PC's own Edge or Chrome** (Edge is tried first, then Chrome). It clears
the challenge, keeps one warm tab on the site, and calls the storefront
price API for the store (`purchaseLocation` 12180) from inside that tab.
When no browser can be started the app falls back to direct HTTP
requests, which are slower and less reliable. The browser shuts down after
10 minutes idle and restarts on the next lookup. Results are cached for an
hour (stale copies up to a week are used if a live lookup fails).

`GET /api/lookup-health` reports how lookups are going, and drives the dot
beside the home search box:

| State | Dot | Meaning |
|---|---|---|
| `ok` | green | Lookups are working the normal way |
| `fallback` | yellow | The background browser couldn't start (or didn't answer); the slower backup is being used |
| `down` | red | The last lookups failed |
| `idle` | grey | No live lookup yet this session |

The response also carries the reason, the browser in use or every browser
tried and its error, and when the state began; it is included in Copy
diagnostics. `ACE_LOOKUP_MODE=http` turns the browser path off on purpose
(the e2e suite uses it); that is reported as `mode: "http"`, not as a fault.

## Running it

Download
[`AceSignStudio.exe`](https://github.com/codysuter/codysuter/releases/download/ace-sign-studio-windows/AceSignStudio.exe)
and double-click it — no installer. It serves on `127.0.0.1:8347` and
opens an app window via Edge/Chrome; launching it again refocuses the
running copy, and closing the window shuts it down.

Flags: `-port N`, `-no-browser`, `-no-exit`. Environment (mostly for
testing): `ACE_BASE_URL`, `ACE_STIHL_BASE_URL`, `ACE_LOOKUP_MODE=http`,
`ACE_BROWSER_PATH`, `ACE_CONFIG_DIR`, `ACE_UPDATE_MANIFEST`,
`ACE_DEBUG_LOG=<path>`.

## Building, testing and releasing

```sh
cd ace-sign-studio
./build.sh          # → ../dist/AceSignStudio.exe + ../dist/version.json
./build.sh mac      # → ../dist/AceSignStudio-mac-arm64
./build.sh linux    # → ../dist/AceSignStudio-linux

go vet ./... && go test ./...
node e2e/run.mjs          # Playwright: builds the binary, mocks acehardware.com, drives every flow
node e2e/unit-merge.mjs   # sync merge logic
```

Requires Go 1.26+ and, for e2e, `npm install` in `e2e/`. CI
(`.github/workflows/build-sign-windows.yml`) runs gofmt, vet, the Go, e2e
and browser-lookup suites, then builds with `build.sh` and publishes the
exe and `version.json` to the stable GitHub Release on every push to `main`.

**To release a new version**, edit only these, in one commit:

1. `build.sh`: bump `VERSION` (the single source of the version — it is
   stamped into the exe with `-ldflags "-X main.appVersion=$VERSION"` and
   written to `version.json`) and rewrite `NOTES` (the update-banner line;
   it must mention the new major.minor, e.g. "5.2").
2. `web/js/changelog.js`: add the newest entry with the same version.

Never edit the version in `main.go`; it is a `0.0.0-dev` placeholder for
local builds. `version_test.go` fails if the changelog, NOTES or stamping
disagree with `build.sh`, and CI fails if `VERSION` is not newer than the
published release (installed copies only update to a strictly newer one).

Windows resources (icon, version info, DPI manifest) are pre-generated in
`rsrc_windows_*.syso` from `winres/` with
[go-winres](https://github.com/tc-hib/go-winres); the icon comes from
[`../ace-studio-brand/`](../ace-studio-brand/).

## Layout

```
main.go            server, embedded UI, app window, state, sync proxy
lookup.go          acehardware.com lookup (HTTP path, cache)
browserlookup.go   headless Edge/Chrome lookup path
lookuphealth.go    /api/lookup-health
search.go          home search (acehardware.com + STIHL catalog)
stihl.go           STIHL catalog lookup;  stihlweb.go  stihlusa.com photos/promos
update.go          self-update
web/index.html     shell: nav, home, editor, queue rail, dialogs
web/js/app.js      start-up, nav, update banner;  gallery.js  home sign-type cards
web/js/editor.js, editor-fields.js, editor-look.js, editor-inputs.js   the sign editor
web/js/sizepicker.js  size tiles;  multiproduct.js  Multi Product cards;  preview.js  live preview
web/js/queue-view.js  queue list;  batches.js  saved batches/history;  export.js  PDF export prompts
web/js/settings.js  settings, bulk add, backup;  search.js  home search;  queue.js  queue/batches/state
web/js/render-ace.js, render-custom.js, stihl.js   sign renderers
web/js/signtypes.js  sign types and sizes;  layout.js  sheet packer;  pdf.js  PDF
web/js/sync.js     multi-PC sync;  changelog.js  version history
e2e/               Playwright suite and mock acehardware.com
```
