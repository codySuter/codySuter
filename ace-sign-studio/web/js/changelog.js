/* ============================================================
   User-facing version history, shown under Settings → Updates.
   Newest first. Add an entry for every released build and keep
   the language plain — this is read on the store floor, not by
   developers. The "Check for updates" banner shows the newer
   version's manifest notes; this list covers what's installed.
   ============================================================ */
"use strict";

const CHANGELOG = [
  {
    version: "6.0.0",
    date: "December 2026",
    notes: [
      "Home now asks what the sign is for (an everyday price, a sale or deal, clearance, a message, or STIHL) and walks you to the right sign in a few steps: which kind, which product, what size. The search box is still on top, and the full list is one click away under \"All sign types\".",
      "New Deal Builder for promotions: buy one get one, buy 2 get 1 free, dollars off, buy these together and get that, free gift with purchase, spend and save. Pick what the customer buys and what they get, and the sign lays itself out. A line above the boxes reads the deal back in plain words.",
      "Deals with several items give each item its own SKU lookup, name and photo.",
      "Click any part of a sign in the preview (logo, photo, name, price, date tag, footer, or a text box or picture you added) to select it. Drag it to move it, drag a corner dot to resize it, drag the round handle to turn it. The small toolbar lines it up, turns it, puts it back, or removes it. Arrow keys nudge it and Delete removes it, with Undo.",
      "Every printed word can be retyped, even the fixed ones like SALE, BUY ONE GET ONE or REG. Click the word on the sign, or open \"Change the printed words\". Clear the box to get the original word back.",
      "\"Regular Price\" is now called \"Standard\".",
      "The whole app moves more smoothly: choices deal in like cards, the one you pick pops, pop-ups spring open, parts lift while you drag them and settle when you let go, and Add to Queue gives a little burst. If Windows has animations turned off, the app stays still.",
      "The BOGO Free, BOGO % Off and Buy 2 Get $ Off signs moved into the Deal Builder. Signs you already saved with them still open and print the same.",
      "Dragging a part up or down in the preview used to resize it; it now moves it. Sizes are on the corner dots and on the Look tab.",
    ],
  },
  {
    version: "5.5.0",
    date: "December 2026",
    notes: [
      "Behind-the-scenes tidy-up. Nothing looks or works differently; the app's code is reorganized so new sign types and promotions are quicker to add.",
    ],
  },
  {
    version: "5.4.0",
    date: "December 2026",
    notes: [
      "A sign without a price (or Big Text without words) isn't added to the queue. The app shows what's missing right by the Add to Queue button.",
      "Printing or saving a queue that has unfinished signs lists them first, with a Fix button for each, or you can print anyway.",
      "Add to Queue stays in view on smaller screens, and the \"Added\" message shows right beside it.",
      "Settings save as soon as you change them. There's no Save button any more.",
      "Each sign type remembers the size you last used for it.",
      "Wide (landscape) signs now put the product photo on the left and make the price much bigger on the right. Want the photo on top? Pick \"Photo on top\" on the Look tab.",
      "Small print on small signs is now readable (never smaller than 7 pt). If something won't fit on a small size, like the STIHL Bar & Chain table on a 5×3, it's left off that size and the editor tells you.",
      "STIHL bar and chain prices are filled in as a small table instead of typed lines.",
      "A STIHL sign moved into a Multi Product sign becomes a Regular Price (or Sale) item, and the app tells you so.",
      "On smaller screens the print queue opens from the Queue button at the top right.",
      "Home is simpler: the most-used signs come first, card descriptions are in plain words, and the gear button says Settings.",
      "An empty sign shows faded sample words so you can see the layout. They never print.",
      "Searching for something with no results lets you make a Big Text sign from those words, or start a blank sign.",
      "Recent signs: the last few signs you printed show under the search box. Click one to print it again.",
      "Signs to take down: Home lists sale signs whose sale has ended, with a button that makes the regular price sign.",
      "Quick start tips for new computers. Settings → Show tips again brings them back.",
      "Text size: Settings → Text size makes the words and buttons bigger on this computer. Printed signs don't change.",
      "A small dot next to the search box shows whether price and photo lookups are working: green is good, yellow means the slower backup method, red means acehardware.com can't be reached, grey means nothing has been looked up yet. Click it to see why.",
      "Bigger, darker text throughout the app, and a clearer print queue (names on two lines, a Check prices button).",
    ],
  },
  {
    version: "5.1.0",
    date: "December 2026",
    notes: [
      "A cleaner sign editor. The form has two tabs: Details (SKU, name, prices, photo, dates) and Look (layout and color, the parts of the sign, extra text and pictures, barcode and QR). A red dot on Look means this sign's look was changed.",
      "Parts of the sign: one list with a row per part. Switch a part off to hide it, use − and + to make it smaller or bigger, and Move to nudge it. This replaces the size buttons beside each field, the size sliders and the separate Move list.",
      "The sign sizes take one compact row, so the preview is bigger and Add to Queue stays in view on smaller screens.",
      "STIHL signs: each price gets its own small card with labeled Price, Promo price and Ace SKU boxes, so nothing gets cut off.",
    ],
  },
  {
    version: "5.0.3",
    date: "December 2026",
    notes: [
      "STIHL KombiMotor (KM) signs and other tools without bars or chains no longer show a Bar & Chain box. What comes with the tool (like the loop handle and harness) gets its own COMES WITH box.",
    ],
  },
  {
    version: "5.0.2",
    date: "December 2026",
    notes: [
      "STIHL signs: a single price and its barcode sit centered in their space, and the SKU is no longer repeated at the bottom (it's under each barcode).",
    ],
  },
  {
    version: "5.0.1",
    date: "December 2026",
    notes: [
      "STIHL promos now show on the MS 271 and other saws that stihlusa.com lists twice (a regular-chain and a Hexa-chain version): the sign uses the price of the saw Ace stocks, which is the one on sale.",
    ],
  },
  {
    version: "5.0.0",
    date: "December 2026",
    notes: [
      "The QR code on STIHL signs now opens the item's page on stihlusa.com (items stihlusa.com doesn't list still open acehardware.com).",
      "The search box no longer says “Nothing found” when acehardware.com was just slow or busy. It tries again, and if the site still doesn't answer it says so, so you know to search again instead of rewording.",
      "When no product matches every word you typed, the search tries fewer words and tells you which words it used.",
      "STIHL searches forgive typos and plurals (“stil chiansaw”, “stihl blowers”) and find STIHL-only items like AK 20 batteries or Rollomatic bars without typing “STIHL”.",
      "A STIHL model with more words after it (“MS 250 bar”) shows that saw plus the parts that fit it, instead of jumping straight to the saw's sign. Models typed glued together (“ms271c”) still open the sign.",
    ],
  },
  {
    version: "4.6.0",
    date: "December 2026",
    notes: [
      "STIHL promotions from stihlusa.com now show on saws with more than one bar length, like the MS 271. stihlusa.com lists those saws under older part numbers, and the app now matches them to the right bar length.",
      "When stihlusa.com only shows the promo price for a saw's default bar length, the other bar lengths get the same dollar amount off.",
      "The Bar & Chain box on STIHL signs has a new table layout: one text size, the bar or chain and its price in bold, and the Ace SKU and STIHL # in their own columns.",
      "Small STIHL signs (5×3, 6×4, 7×5, magnet sleeves) keep the Bar & Chain box and give it more room.",
      "A STIHL item with only one option no longer says \"Standard\" over its price.",
      "Promo prices on STIHL signs no longer touch the row lines or the STIHL PROMO tag.",
    ],
  },
  {
    version: "4.5.0",
    date: "December 2026",
    notes: [
      "Sale, Instant Savings and STIHL promo signs now show the regular price crossed out in red next to the sale price, so the savings are obvious (the clearance signs already did).",
    ],
  },
  {
    version: "4.4.0",
    date: "December 2026",
    notes: [
      "Each STIHL saw now gets its own sign: for example MS 251 and MS 251 C-BE are separate saws, so they're no longer listed together.",
      "Every price on a STIHL sign shows that setup's Ace SKU with a barcode the register can scan. You can type or change the SKU next to each price.",
      "When a new STIHL part number isn't on Ace's SKU list yet, the sign uses the Ace SKU for the same saw and bar length.",
      "STIHL signs no longer show the Ace logo.",
    ],
  },
  {
    version: "4.3.0",
    date: "December 2026",
    notes: [
      "Home now starts with a search box: “What can I help you find today?” Type a SKU, UPC, STIHL part number or model, and the right sign opens already filled in: a STIHL sign for STIHL items, a Sale sign when the item is on sale, otherwise a Regular sign.",
      "Type plain words like “cordless drill” to see matching products from acehardware.com (and STIHL items when you search for STIHL). Click one to make its sign.",
      "Paste a list of SKUs into the search box to add them all with Bulk add.",
      "The sign-type cards are still right below the search box.",
      "STIHL signs: the Bar & Chain box now lists each bar and chain with its price, Ace SKU and STIHL part number (MFG). Saw signs no longer show a “Works with” box.",
    ],
  },
  {
    version: "4.2.0",
    date: "December 2026",
    notes: [
      "STIHL items know their own prices: look up an Ace SKU, a STIHL part number (with or without spaces), a UPC or a model like “MS 271” and the sign uses STIHL MSRP from the STIHL price file.",
      "New STIHL Product sign in STIHL orange: a price for each setup (like 18\" and 20\" bars), the matching bar and chain with their prices, and a box listing what a part fits or what a saw works with.",
      "Photos for STIHL machines come from stihlusa.com (the Ace photo is used when stihlusa.com has none). When stihlusa.com shows a lower promo price, the sign shows it as the sale price with STIHL PROMO.",
      "Settings has an “Import STIHL price file” button for when STIHL sends a new price file, and a button to go back to the built-in prices.",
      "Easier text sizes: A− and A+ buttons beside each sign field make that text smaller or bigger. Click the % to go back to automatic.",
    ],
  },
  {
    version: "4.1.0",
    date: "November 2026",
    notes: [
      "A simpler way to pick the sign size: choose Landscape or Portrait, turn Cut lines on or off, then click a size. Each size shows a little picture of how big it is on the sheet of paper.",
      "Clearer size names: Full Page (Landscape or Portrait), Metal Pallet Sign 11×7, Magnet Sleeve 5.5×3.5, and plain sizes 7×5, 6×4 and 5×3. The old “Pallet Holder” size is now Full Page with Cut lines turned on.",
      "New tall sizes: 5×7, 4×6, 3×5 and Magnet Sleeve 3.5×5.5. Metal Pallet Sign stays landscape only.",
      "Bulk add uses the same size picker.",
    ],
  },
  {
    version: "4.0.0",
    date: "November 2026",
    notes: [
      "If something looks missing when you add or print a sign, every field that looks unfinished turns red with a note right under it (the note clears as soon as it's filled in). It never stops you: the sign is always added and printed exactly as the preview shows it.",
      "Friendly checks while you type: a sale price that isn't below the regular price, a percent over 99, or sale dates that are already over get a heads-up (it never stops you printing). Sale and clearance signs also show how much the customer saves, and 2 for $X shows the price each.",
      "Instant Savings works out the savings amount from the two prices by itself. Type your own amount to override it.",
      "One-click buttons for common percents (10% to 50%) and for sale dates: This week, 2 weeks, or Through month end.",
      "Undo and Redo in the editor (Ctrl+Z / Ctrl+Y), a New sign button, and Ctrl+Enter to add the sign to the queue.",
      "A bigger preview that stays in view while you scroll the form. On smaller screens the sign-type list tucks into a “☰ Sign types” button to make room.",
      "The four arrow signs are now one Arrow Sign — pick which way it points. Signs saved with the old arrows still open and print.",
      "Multi Product: each filled-in product folds down to one line so the list stays short. Click it to edit.",
      "Press Enter in a product name or Big Text to start a new line exactly where you want it.",
      "New “Layout & color” section: put the photo beside the name and price (left or right), change the sign's main color (Ace Red stays the default), and nudge any part a little at a time.",
      "New “Extra text & pictures” section: add your own words (like “Limit 2”) or a picture. Drag it on the preview to move it and drag its corner dot to resize it — or tick “Make room” so it gets its own strip along an edge and the rest of the sign moves over.",
      "Favorites: save how a sign looks (type, size, layout, color, extra boxes) under a name and reuse it with any product. Favorites are shared with every store computer and show at the top of the home screen.",
      "Smoother everywhere: when you resize a part of the sign (slider, − / + buttons, or dragging it on the preview) it glides to its new size instead of jumping, and the preview keeps up as you type. Pages, menus, dialogs, messages and the print queue now ease in and out too. If Windows is set to show fewer animations, the app follows that setting.",
      "Buttons, sign choices and options now react when you point at or press them, so you can see what you're about to click. A green check or a short “Done” shows when something worked, like adding to the queue, saving a favorite or exporting. Pressing Tab shows a clear outline around where you are.",
      "Smoother screen changes: going from the home screen to a sign and back now glides instead of flashing, you land back where you were in the list, and switching sign types fades the preview across.",
      "SKU lookup: while it looks up a product the box shows a small spinner, then a check. The name, price and photo fill in with a short highlight so you can see what changed, and the preview slides the new words into place.",
      "Parts of a sign can now be made smaller or bigger than before, with − and + buttons beside each size slider.",
    ],
  },
  {
    version: "3.12.2",
    date: "November 2026",
    notes: [
      "Sync between store computers works again. The app's built-in connection to the store's sync storage had expired, so saved batches and print history stopped sharing between computers. It has been replaced with one that doesn't expire.",
      "The sync connection boxes (repo and token) are gone from Settings — the connection is built into the app, so there's nothing to set up beyond ticking “Sync”. Anything entered there by an older version is cleaned up automatically.",
    ],
  },
  {
    version: "3.12.1",
    date: "October 2026",
    notes: [
      "Fixed the app icon: it now shows correctly on the taskbar, the window's title bar, Alt-Tab, the Start menu, desktop shortcuts and File Explorer. The program only carried one large icon, so Windows shrank it into a blur or showed a blank generic icon instead; it now has a sharp version for every size, with a simplified “$” design at the smallest sizes so it stays readable.",
    ],
  },
  {
    version: "3.12.0",
    date: "September 2026",
    notes: [
      "Click any text on the sign preview to edit it right there — the price, the name, the SKU, a percent. A small editor pops up under it and the matching form field follows along. Enter saves, Esc undoes; on a Multi Product sign it edits that product.",
      "Multi Product: every product cell shows its slot number, and you can drag a product onto another to swap their positions. ▲▼ on each product card reorders them too.",
      "Fixed: leaving the SKU field no longer re-runs a lookup that already answered, so a price or name you change right after isn't put back a moment later.",
      "Bulk add now queues signs in the order you pasted the SKUs, instead of the order the website happened to answer.",
      "Multi Product: paste a list of SKUs (one per line) into the new “Paste SKUs to fill the sign” box — empty slots fill first, then new products are added up to 8, each looked up like a card's SKU (on-sale items come in as Sale cells). SKUs that don't resolve stay in the box to fix by hand.",
    ],
  },
  {
    version: "3.11.1",
    date: "September 2026",
    notes: [
      "Multi Product sign: holds up to 8 products now — 2 or 3 stand side by side, 4 to 8 fill two rows.",
      "Multi Product sign: the space between products is tightened to match the margin between a sign's grey border and its cut line, so nothing is wasted.",
      "Multi Product sign: one Ace logo across the top of the sheet instead of one in every box (it can be hidden or resized under Fine-tune).",
    ],
  },
  {
    version: "3.11.0",
    date: "September 2026",
    notes: [
      "New: Multi Product sign (under Specialty) for the 11×7 sign holder — put 2, 3 or 4 products on one sheet, each in its own sign style. Mix a 2-for, a regular price, a sale and a percent-off on the same holder; the sheet lays itself out (2 or 3 stand side by side, 4 make a grid) and every product keeps its own SKU lookup, photo, sale dates and extras. Price refresh and the batch price check look after every product on it.",
      "Removed the “Signage & pricing — all in one place” tagline under the app title.",
    ],
  },
  {
    version: "3.10.1",
    date: "August 2026",
    notes: [
      "The dashed laminate cut line now has squared corners instead of rounded ones — same line, same spot, just easier to follow with a straightedge into the corners.",
    ],
  },
  {
    version: "3.10.0",
    date: "August 2026",
    notes: [
      "New: STIHL Clearance sign (under Specialty). A loud red “STIHL CLEARANCE” banner up top, the machine name and photo, and the clearance price — with a Was / Now option to show the markdown. Every one prints the store's clearance policy in fine print: this unit only, inspected by our mechanic and it runs, factory warranty covers mechanical issues only (not cosmetic), and all clearance STIHL sales are final.",
    ],
  },
  {
    version: "3.9.1",
    date: "August 2026",
    notes: [
      "The arrow on the Product Pointer signs now sits out at the edge of the sign in the direction it points — top-right corner for Up, bottom-right for Down, and hugging the side (centered top-to-bottom) for Left/Right — instead of being tucked next to the price. The photo, name and price shift together to make room for the arrow and stay lined up with each other. Easier to read from across the aisle.",
      "Large Text and Text Only are now one sign — “Big Text.” Pick the style at the top: “Text + price” for a giant name with a price and photo, or “Message only” for a message sign with an optional small line. Your existing Large Text and Text Only signs carry over automatically.",
    ],
  },
  {
    version: "3.9.0",
    date: "August 2026",
    notes: [
      "New: pick and print. Tick any signs in the queue and the print buttons switch to “Print Selected” / “Save PDF (N)” — print just those without touching the rest of the queue. Untick (or hit “clear selection”) to go back to printing everything.",
      "New: four Product Pointer signs — Arrow Up, Down, Left and Right. Same everyday price layout as Regular Price, plus a big Ace-red arrow pointing at the product. They bulk-add and price-refresh like regular signs.",
      "Fixed: printing a single sign from the editor now comes out at the correct physical size. It used to make a page the size of the sign itself, which the print dialog then stretched to fit the paper — a 5×3 shelf sign printed nearly double size. Single signs now go on a US Letter sheet with their cut line, exactly like queue printing.",
    ],
  },
  {
    version: "3.8.2",
    date: "August 2026",
    notes: [
      "The Was / Now sign is now called “This Unit Only Clearance”, and every one of them prints “No returns” at the bottom — same fine print as the Final Sale sign.",
    ],
  },
  {
    version: "3.8.1",
    date: "August 2026",
    notes: [
      "Full Page signs print edge-to-edge again — no cut line. The 1/8-inch laminate cut guide stays on all the sizes you actually cut out (holders, counter, card, shelf, magnet sleeve).",
    ],
  },
  {
    version: "3.8.0",
    date: "August 2026",
    notes: [
      "Every sign now prints with its laminate cut line, drawn exactly 1/8 inch inside the sign's size all the way around — an 11×7 holder sign cuts at 10.75×6.75, a 5×3 shelf sign at 4.75×2.75, and so on. Cut on the dashed line, laminate, and the 1/8-inch sealed border brings the piece back to its exact size.",
      "The sign artwork is designed for the cut area now, not squeezed into it — holder signs (which always had a cut line) get slightly crisper text out of this too.",
      "On shared sheets, use the margin ticks first to separate the signs, then trim each one on its own dashed line.",
    ],
  },
  {
    version: "3.7.0",
    date: "August 2026",
    notes: [
      "New: batch price check. Batches → “✓ Check prices” checks every saved batch against today's store prices and shows what moved, what went on or off sale, and one button to queue the replacements — the launch banner as a deliberate report you can run before the ad change.",
      "A calmer look: red is saved for the main button on each panel and the signs themselves; sliders, toggles and highlights use the brand grays now, so the important things stand out again.",
      "One way to print: the queue. Printing or saving a single sign straight from the editor still works — it's behind the ⋯ next to Add to Queue.",
      "Half-finished signs look unfinished instead of wrong: an empty savings or percent shows “$__”/“__%” in the preview rather than “SAVE $0”.",
      "Queue rows show one badge — the most important thing about that sign (needs a Now price, then duplicate, then stale price) instead of stacking pills.",
      "Settings → Advanced has a “Copy diagnostics” button — one click copies version, settings and the last lookup log to paste into a message when something's off. Nothing is sent anywhere.",
    ],
  },
  {
    version: "3.6.0",
    date: "August 2026",
    notes: [
      "A cleaner, roomier layout. The left sidebar is now a compact list (the home gallery is still the illustrated menu), so the editor and preview get the space.",
      "The editor shows just the everyday fields; the power controls — element sizes, show/hide toggles, barcode & QR, unit — live in one “Fine-tune this sign” section that stays open if you use it.",
      "One size dropdown instead of nine size buttons above the preview.",
      "A simpler print queue: drag signs to reorder them, and each sign has one ⋯ menu for duplicate / add-to-batch / remove. Batches and History moved up to the top bar, Bulk add is a proper window with more room to paste, and the sheet layout previews tuck behind their summary line.",
      "Settings now separates the everyday switches from the set-once setup (store number, printer margin, sync connection, backup) under Advanced.",
    ],
  },
  {
    version: "3.5.0",
    date: "August 2026",
    notes: [
      "The ✉ Support button is gone — if something's wrong, just tell Cody directly.",
      "Printed PDFs now match the preview exactly for spaced-out lettering (SKU digits under barcodes, FINAL SALE, BUY ONE GET ONE and friends) — they used to print slightly narrower than the screen showed.",
      "Savings amounts print exactly as entered: a $7.50 instant savings no longer rounds up to “SAVE $8”.",
      "Cut guides actually print now. The little margin ticks used to sit in the printer's unprintable edge; they've moved just inside it, they only appear where a full straightedge cut is safe, and the dashed sign outlines now obey the Cut guides setting too.",
      "Full-page signs' gray border moved inside the printable area, and signs packed on a shared sheet can no longer spill over a neighbor when a very long product name won't fit.",
      "Sharing batches between computers is safer: two computers adding signs to the same saved batch around the same time both keep their signs, accepted price updates from the launch banner now reach the other computers, and long-deleted batches stop cluttering the sync data.",
      "Steadier under load and a batch of smaller fixes: big queues (100+ signs) redraw much faster, double-clicking “Look Up & Add All” can't add everything twice, a slow lookup can no longer overwrite a sign you've since opened for editing, and installing an update is more robust end to end.",
    ],
  },
  {
    version: "3.4.0",
    date: "August 2026",
    notes: [
      "New: layout presets. Save a favorite Element-sizes arrangement (say, “big photo”) from the new Presets menu and apply it to any sign with one click.",
      "New: backup. Settings → Backup exports everything — queue, batches, history, settings — to a file, and imports it back (with undo). Sync credentials never leave the computer.",
      "Queued signs that duplicate the same SKU at the same size now show a “duplicate” badge, so bulk adds and batch loads can't sneak double prints past you.",
      "Sync stays healthy with photo-heavy batches: custom photos are slimmed down in the shared copy so the store's sync data can never outgrow its storage limit. Your own computer keeps the full-quality photo.",
    ],
  },
  {
    version: "3.3.0",
    date: "August 2026",
    notes: [
      "Bulk add now covers every sign type that works from a SKU — all twelve, grouped like the sidebar. Types that need promo details (percent off, BOGO %, 2-for, instant savings, buy-2-get, your choice) show small inputs that apply to the whole list, and the app won't add signs until they're filled.",
      "The 11×7 Sign Holder size now prints with the same dashed cut line as the Pallet Holder sizes: cut on the line, laminate, and the finished sign actually fits the 11×7 metal holder (cut at exactly 11×7, the laminate edge made it too big).",
      "Every cut line in the app now uses that same dashed style — including the sign outlines on multi-sign sheets.",
      "The 5.5×3.5″ size is now labeled “Magnet Sleeve”.",
    ],
  },
  {
    version: "3.2.0",
    date: "August 2026",
    notes: [
      "New: add signs to an existing batch. The 🗂 button on any queued sign drops it into a saved batch you pick, and each batch in the Batches window has a “＋ Queue” button that adds everything currently in the queue.",
    ],
  },
  {
    version: "3.1.0",
    date: "August 2026",
    notes: [
      "Sync now works out of the box — the store's sync connection is built into the app. On each computer, just click “Turn on” in the banner at launch (or tick the box in Settings). No repos, no tokens, nothing to paste.",
      "The computer's name fills in automatically from Windows; change it in Settings if you want friendlier names like “Front Desk”.",
    ],
  },
  {
    version: "3.0.0",
    date: "August 2026",
    notes: [
      "Ace Sign Studio 3.0: your store computers now sync. Point every PC's Settings → Sync at the same private GitHub repo and saved batches and print history stay identical everywhere — save a batch at the office computer, print it at the service desk.",
      "Deleting a batch on one computer deletes it on all of them; deletions and edits merge safely even when two computers change things at the same time.",
      "Print history shows which computer printed each set (set “This computer's name” in Settings).",
      "The print queue itself stays per-computer on purpose, so two people can build different queues at once — save a queue as a batch to hand it to another PC.",
      "Setup: create a free private repo on github.com (e.g. ace-sign-sync), make a fine-grained token with Contents read & write on just that repo, and paste both into Settings on each computer.",
    ],
  },
  {
    version: "2.7.0",
    date: "August 2026",
    notes: [
      "New: drag any element right on the sign preview to resize it — the photo, name, price, logo, or SKU footer. Same auto-fitting layout as the sliders, now hands-on.",
      "New: QR codes. Tick “Print a QR code” on any sign with a SKU and customers can scan it to see the product on acehardware.com — reviews, details, online ordering. Skipped on shelf sizes, where a QR would be too small to scan.",
      "New: Print history. Every Print All, Save PDF, and single-sign print is remembered (last 25) — open History next to Batches and restore any of them to the queue with one click.",
      "The launch check now also notices when a saved batch's sale has ended, and offers regular-price replacement signs at today's shelf price. The batch keeps the promo sign for next time.",
    ],
  },
  {
    version: "2.6.0",
    date: "August 2026",
    notes: [
      "New: Element sizes sliders in the editor — grow or shrink the photo, name, price, logo, and SKU footer on any sign. The layout re-fits itself automatically, so a bigger photo squeezes the text down instead of covering it, and nothing ever runs off the page.",
      "Slider settings are saved with each sign, so queued signs, batches, and reprints keep your adjustments.",
      "Looking up a new SKU goes back to the automatic layout by default — a “Keep these sizes” toggle under the sliders carries your adjustments over to the next product instead.",
      "New: at launch, saved batches are checked against current store prices. When prices moved, a banner offers to queue just the changed signs for reprint — and updates the batches to the new prices. Turn it off in Settings.",
    ],
  },
  {
    version: "2.5.0",
    date: "July 2026",
    notes: [
      "Ace Sign Studio now checks before you print. If any queued sign has a price that hasn't been looked up in the last few days — or was never looked up at all — it says so and offers to refresh them first. A queue can sit for weeks and a saved batch can be months old, so this is the guard against reloading last season's sale and sending old prices straight to the shelf. You can still choose “Print anyway”.",
      "The built-in updater is stricter about what it will install. It now only accepts an update published in this app's own release, so a bad or unexpected download can't be installed over it.",
    ],
  },
  {
    version: "2.4.1",
    date: "July 2026",
    notes: [
      "Fixed SKU lookups being much slower in 2.4.0 than they were meant to be — slower, in fact, than 2.3.1. The faster lookup method 2.4.0 introduced was silently failing and waiting 15 seconds before falling back to the old slow way, on every single lookup. Looking up an item now takes about a fifth of a second, and “↻ Prices” on a 20-sign queue finishes in a couple of seconds instead of several minutes.",
      "If that faster method ever stops working again, the app now notices after a few tries and goes straight to the reliable method instead of pausing on every lookup.",
    ],
  },
  {
    version: "2.4.0",
    date: "July 2026",
    notes: [
      "Much faster SKU lookups. The app used to load a full acehardware.com page for every item number; it now keeps one signed-in session open and asks for just the price. Looking up a SKU is about a second instead of five, and “↻ Prices” on a 20-sign queue finishes in seconds rather than minutes.",
      "Bulk add and the queue no longer bog down. Adding a long list of SKUs, changing copies, or reordering rows stays smooth on a big queue.",
      "The app starts quicker: it opens straight to the gallery, and the parts only needed for printing load quietly in the background.",
      "Printing a big queue no longer looks frozen — the “Sheet 3 of 8…” progress now actually updates while the PDF builds.",
      "Typing a SKU and pressing Enter no longer looks the same item up twice.",
      "Photos you drag in are resized before they are saved, so a big phone photo can't bloat your queue or lose it on restart.",
      "The STIHL shelf signs and saw-chain finder, switched off since 2.3, have been removed. The download is about 2.5 MB smaller.",
    ],
  },
  {
    version: "2.3.1",
    date: "July 2026",
    notes: [
      "Fixed: the app could quietly shut down while its window was minimized — after that, every button failed with “Failed to fetch”. It now stays alive, and if the background app ever really does stop, a clear red banner says to relaunch it.",
      "Fixed: the dollar sign printed too high on Regular price signs. The $ and cents now sit level with the top of the price digits on every sign type.",
      "Fixed: if the product-lookup browser failed to start once, lookups stayed degraded until the app was restarted. It now retries after a couple of minutes and reports the real reason.",
      "Faster, safer exports: PDF fonts load at startup instead of at print time.",
      "New: “Check for updates” button and this version history, in Settings.",
    ],
  },
  {
    version: "2.3.0",
    date: "July 2026",
    notes: [
      "The 2.1 and 2.2 lines come together: edit signs right in the queue, print multiple copies, set sale dates for a whole batch, refresh prices in one click, and barcoded SKUs.",
      "PDF exports are ~93% smaller, and the editor's Print/PDF buttons work again.",
      "Layout fixes for narrow windows; hardened local server; lookup cache persists between launches.",
      "The app is now built and tested automatically, and updates download from its official release page.",
    ],
  },
  {
    version: "2.2.0",
    date: "July 2026",
    notes: [
      "New: ✉ Support button — file a bug report or feature request from inside the app; diagnostics are attached automatically.",
    ],
  },
  {
    version: "2.1.1",
    date: "July 2026",
    notes: [
      "Fixed: product photos were missing from exported and printed PDFs.",
    ],
  },
  {
    version: "2.1.0",
    date: "July 2026",
    notes: [
      "New: the app updates itself — when a new version is published, an “Update & Restart” banner appears at launch.",
      "Fixed: SKU lookups work again behind acehardware.com's bot protection by driving a real Edge/Chrome session.",
      "New: Pallet Sign Holder sizes with the laminate cut guide.",
      "New: Final Sale sign type with “*No returns” fine print.",
      "New: show/hide toggles for every element on a sign (photo, price, SKU, logo, …).",
    ],
  },
  {
    version: "2.0.0",
    date: "July 2026",
    notes: [
      "First release of Ace Sign Studio 2.0 — one app for every sign in the store, replacing the Outdoor Signage Tool, SignShop, and Ace Sign Studio 1.0.",
      "13 Ace price-point sign types, nine physical sizes, live store pricing, print queue with sheet optimizer, and one-click Print All / Save PDF.",
    ],
  },
];
