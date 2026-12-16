/* ============================================================
   User-facing version history, shown under Settings → Updates.
   Newest first. Add an entry for every released build and keep the
   language plain — this is read at the service desk, not by developers.
   ============================================================ */
"use strict";

const CHANGELOG = [
  {
    version: "1.1.0",
    date: "December 2026",
    notes: [
      "Change Box: new \"Taking to the bank\" box. Type how much you're changing out and the app picks that much in bills from the box (biggest first) and builds the order to spend all of it — still an even swap. Leave it blank and the app picks the bills like before.",
      "If you take more than the box needs, the extra goes to whatever runs out fastest (or whatever's lowest, before there's history). If the box can't give up that much, it uses what's there and tells you.",
      "Change Box: \"Edit ideal box\" lets you change the ideal amounts right there — no trip to Settings. It's the same setting, so it's saved for next time.",
    ],
  },
  {
    version: "1.0.0",
    date: "September 2026",
    notes: [
      "Count Drawer: pick the drawer, type what's in it, and see exactly what to leave for the $150 reset (drawn as a till tray) and what to pull. Type the register's number and it tells you right away if the drawer is over or short.",
      "Change Box: count the box and get what to call in (whole rolls, bills in straps or half straps) and which bills to take to the bank — always an even swap. Copy it or print an order sheet.",
      "History: over/short trend for every drawer, a color-coded calendar, a by-cashier breakdown, and every count and order saved. Export a CSV any time.",
      "Smart box layout: after a few weeks of change-box counts, the app suggests an ideal box where nothing runs out early.",
      "Updates itself: when a new version is out, a banner offers Update & Restart.",
    ],
  },
];
