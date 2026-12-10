package main

// Lookup health.
//
// Lookups normally go through a hidden headless Edge/Chrome (browserlookup.go)
// and quietly fall back to direct HTTP (lookup.go) when that browser can't
// start. The fallback keeps lookups working, but slower and less reliably,
// and nobody could tell it was happening: a store PC ran on the fallback for
// weeks with "chrome failed to start". This file keeps a small record of how
// lookups are actually going and serves it at GET /api/lookup-health, which
// drives the coloured dot beside the home search box and goes into "Copy
// diagnostics".
//
// States:
//   idle     — no live lookup yet this session (cache hits don't count)
//   ok       — the latest lookups succeeded the normal way
//   fallback — the background browser couldn't start (or didn't answer) but
//              direct lookups are working
//   down     — the most recent lookups failed

import (
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

// downAfterFails is how many live lookups in a row must fail before the
// state is "down": one failure is as likely a mistyped SKU as an outage.
const downAfterFails = 2

type lookupHealthTracker struct {
	mu sync.Mutex

	browser      string    // browser in use (name + path), "" if none started
	browserErr   string    // last launch failure, cleared by a successful start
	browserErrAt time.Time //
	tried        []string  // executables tried in the latest launch attempt

	lookups     int       // live lookups recorded this session
	successes   int       //
	lastOK      bool      //
	lastAt      time.Time //
	lastVia     string    // "browser" or "http" for the latest success
	lastErr     string    // error of the latest failed lookup
	consecFails int       //

	state      string    // last computed state, for "since"
	stateSince time.Time //
}

var health = &lookupHealthTracker{}

// LookupHealth is the /api/lookup-health response.
type LookupHealth struct {
	State        string   `json:"state"`  // ok | fallback | down | idle
	Reason       string   `json:"reason"` // one line, plain language
	Browser      string   `json:"browser"`
	Since        string   `json:"since"` // RFC 3339: when this state began
	LastLookupOK *bool    `json:"lastLookupOK"`
	LastLookupAt string   `json:"lastLookupAt,omitempty"`
	LastLookupBy string   `json:"lastLookupVia,omitempty"` // browser | http
	Mode         string   `json:"mode"`                    // browser | http (ACE_LOOKUP_MODE)
	BrowserError string   `json:"browserError,omitempty"`
	Tried        []string `json:"browsersTried,omitempty"`
}

func (h *lookupHealthTracker) noteBrowserStarted(name string, tried []string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.browser = name
	h.browserErr = ""
	h.browserErrAt = time.Time{}
	h.tried = append([]string(nil), tried...)
}

func (h *lookupHealthTracker) noteBrowserFailed(reason string, tried []string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.browser = ""
	h.browserErr = reason
	h.browserErrAt = time.Now()
	h.tried = append([]string(nil), tried...)
}

// noteLookup records the outcome of one live acehardware.com lookup. via is
// the path that answered ("browser" or "http"); it is ignored on failure.
func (h *lookupHealthTracker) noteLookup(ok bool, via, errMsg string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.lookups++
	h.lastOK = ok
	h.lastAt = time.Now()
	if ok {
		h.successes++
		h.consecFails = 0
		h.lastVia = via
		h.lastErr = ""
	} else {
		h.consecFails++
		h.lastErr = errMsg
	}
}

// snapshot computes the current health. forceHTTP is ACE_LOOKUP_MODE=http:
// a deliberate setting, so running without the browser is not a fault then.
func (h *lookupHealthTracker) snapshot(forceHTTP bool, now time.Time) LookupHealth {
	h.mu.Lock()
	defer h.mu.Unlock()
	out := LookupHealth{
		Browser:      h.browser,
		Mode:         "browser",
		BrowserError: h.browserErr,
		Tried:        h.tried,
		LastLookupBy: h.lastVia,
	}
	if forceHTTP {
		out.Mode = "http"
		out.Browser = "off (ACE_LOOKUP_MODE=http)"
	}
	if h.lookups > 0 {
		ok := h.lastOK
		out.LastLookupOK = &ok
		out.LastLookupAt = h.lastAt.UTC().Format(time.RFC3339)
	}

	switch {
	case h.consecFails >= downAfterFails:
		out.State = "down"
		out.Reason = "The last " + strconv.Itoa(h.consecFails) + " lookups failed: " + oneLine(h.lastErr)
	case h.successes == 0 && h.browserErr != "" && !forceHTTP:
		// The browser failed and no lookup has worked yet: it is degraded,
		// but there is no evidence the backup works either.
		out.State = "fallback"
		out.Reason = "The background browser couldn't start (" + oneLine(h.browserErr) + "), so lookups use the backup method"
	case h.successes == 0:
		out.State = "idle"
		if h.lookups > 0 {
			out.Reason = "The only lookup so far failed (" + oneLine(h.lastErr) + ") — not enough to tell yet"
		} else {
			out.Reason = "No lookups yet this session"
		}
		if forceHTTP {
			out.Reason += " · lookups use direct requests (ACE_LOOKUP_MODE=http)"
		}
	case forceHTTP:
		out.State = "ok"
		out.Reason = "Lookups are working using direct requests (browser lookups turned off by ACE_LOOKUP_MODE=http)"
	case h.browserErr != "":
		out.State = "fallback"
		out.Reason = "The background browser couldn't start (" + oneLine(h.browserErr) + "), so lookups use the slower backup method"
	case h.lastVia == "http":
		out.State = "fallback"
		out.Reason = "The background browser didn't return the product, so the slower backup method answered"
	default:
		out.State = "ok"
		out.Reason = "Lookups are working through " + browserShortName(h.browser)
	}
	if h.consecFails == 1 && out.State != "down" && h.successes > 0 {
		out.Reason += " · the latest lookup failed: " + oneLine(h.lastErr)
	}

	if out.State != h.state || h.stateSince.IsZero() {
		h.state, h.stateSince = out.State, now
	}
	out.Since = h.stateSince.UTC().Format(time.RFC3339)
	return out
}

// browserShortName turns "Edge (C:\…\msedge.exe)" into "Edge".
func browserShortName(b string) string {
	if i := strings.Index(b, " ("); i > 0 {
		return b[:i]
	}
	if b == "" {
		return "the background browser"
	}
	return b
}

func oneLine(s string) string {
	s = strings.Join(strings.Fields(s), " ")
	if s == "" {
		return "unknown error"
	}
	if len(s) > 240 {
		s = s[:240] + "…"
	}
	return s
}

func handleLookupHealth(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, health.snapshot(lookupForceHTTP(), time.Now()))
}
