package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestLookupHealthStates(t *testing.T) {
	now := time.Now()
	cases := []struct {
		name      string
		forceHTTP bool
		steps     func(h *lookupHealthTracker)
		want      string
		reasonHas string
	}{
		{"nothing yet", false, func(h *lookupHealthTracker) {}, "idle", "No lookups yet"},
		{"browser works", false, func(h *lookupHealthTracker) {
			h.noteBrowserStarted("Edge (C:\\Edge\\msedge.exe)", []string{"Edge (C:\\Edge\\msedge.exe)"})
			h.noteLookup(true, "browser", "")
		}, "ok", "Edge"},
		{"browser failed, direct works", false, func(h *lookupHealthTracker) {
			h.noteBrowserFailed("could not start browser — Edge: chrome failed to start", []string{"Edge (x)"})
			h.noteLookup(true, "http", "")
		}, "fallback", "chrome failed to start"},
		{"browser failed, nothing worked yet", false, func(h *lookupHealthTracker) {
			h.noteBrowserFailed("no Edge/Chrome found to drive lookups", nil)
		}, "fallback", "no Edge/Chrome"},
		{"browser up but page empty, direct answered", false, func(h *lookupHealthTracker) {
			h.noteBrowserStarted("Chrome (c)", nil)
			h.noteLookup(true, "http", "")
		}, "fallback", "backup"},
		{"two failures in a row", false, func(h *lookupHealthTracker) {
			h.noteLookup(true, "browser", "")
			h.noteLookup(false, "", "Product page request failed: dial tcp: timeout")
			h.noteLookup(false, "", "Product page request failed: dial tcp: timeout")
		}, "down", "dial tcp"},
		{"one failure after a success is not an outage", false, func(h *lookupHealthTracker) {
			h.noteBrowserStarted("Edge (e)", nil)
			h.noteLookup(true, "browser", "")
			h.noteLookup(false, "", "No product data found for \"123\".")
		}, "ok", "latest lookup failed"},
		{"a success clears the streak", false, func(h *lookupHealthTracker) {
			h.noteLookup(false, "", "x")
			h.noteLookup(false, "", "x")
			h.noteLookup(true, "browser", "")
		}, "ok", ""},
		{"http mode is deliberate, not a fault", true, func(h *lookupHealthTracker) {
			h.noteLookup(true, "http", "")
		}, "ok", "ACE_LOOKUP_MODE=http"},
		{"http mode before any lookup", true, func(h *lookupHealthTracker) {}, "idle", "ACE_LOOKUP_MODE=http"},
		{"http mode still reports outages", true, func(h *lookupHealthTracker) {
			h.noteLookup(false, "", "site down")
			h.noteLookup(false, "", "site down")
		}, "down", "site down"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h := &lookupHealthTracker{}
			c.steps(h)
			got := h.snapshot(c.forceHTTP, now)
			if got.State != c.want {
				t.Errorf("state = %q, want %q (reason %q)", got.State, c.want, got.Reason)
			}
			if !strings.Contains(got.Reason, c.reasonHas) {
				t.Errorf("reason %q should mention %q", got.Reason, c.reasonHas)
			}
			if got.Since == "" {
				t.Error("since is empty")
			}
		})
	}
}

// "since" marks when the state began, not when it was last read.
func TestLookupHealthSinceTracksStateChanges(t *testing.T) {
	h := &lookupHealthTracker{}
	t0 := time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)
	h.noteLookup(true, "browser", "")
	first := h.snapshot(false, t0)
	again := h.snapshot(false, t0.Add(time.Hour))
	if first.Since != again.Since {
		t.Errorf("since moved without a state change: %s → %s", first.Since, again.Since)
	}
	h.noteLookup(false, "", "a")
	h.noteLookup(false, "", "b")
	down := h.snapshot(false, t0.Add(2*time.Hour))
	if down.State != "down" || down.Since != t0.Add(2*time.Hour).Format(time.RFC3339) {
		t.Errorf("down since = %s (state %s), want the time it changed", down.Since, down.State)
	}
	if down.LastLookupOK == nil || *down.LastLookupOK {
		t.Errorf("lastLookupOK = %v, want false", down.LastLookupOK)
	}
}

func TestLookupHealthEndpoint(t *testing.T) {
	old := health
	health = &lookupHealthTracker{}
	t.Cleanup(func() { health = old })
	t.Setenv("ACE_LOOKUP_MODE", "http")

	rec := httptest.NewRecorder()
	handleLookupHealth(rec, httptest.NewRequest(http.MethodGet, "/api/lookup-health", nil))
	var got map[string]any
	if err := json.NewDecoder(rec.Body).Decode(&got); err != nil {
		t.Fatal(err)
	}
	for _, k := range []string{"state", "reason", "browser", "since", "lastLookupOK"} {
		if _, ok := got[k]; !ok {
			t.Errorf("response lacks %q: %v", k, got)
		}
	}
	if got["state"] != "idle" || got["lastLookupOK"] != nil || got["mode"] != "http" {
		t.Errorf("fresh http-mode health = %v", got)
	}
}

// Edge is tried first; when it won't start, Chrome gets its turn, and the
// failure reason plus every executable tried are kept for diagnostics.
func TestEnsureBrowserTriesEdgeThenChrome(t *testing.T) {
	shutdownBrowser()
	oldCands, oldStart, oldHealth := browserCandidates, startBrowser, health
	health = &lookupHealthTracker{}
	t.Cleanup(func() {
		shutdownBrowser()
		browserCandidates, startBrowser, health = oldCands, oldStart, oldHealth
		browserMu.Lock()
		browserFailMsg, browserFailAt = "", time.Time{}
		browserMu.Unlock()
	})
	browserMu.Lock()
	browserFailMsg = ""
	browserMu.Unlock()

	browserCandidates = func() []browserCandidate {
		return []browserCandidate{{"Edge", `C:\Edge\msedge.exe`}, {"Chrome", `C:\Chrome\chrome.exe`}}
	}
	var order []string
	startBrowser = func(p string) (context.Context, []func(), error) {
		order = append(order, p)
		if strings.Contains(p, "msedge") {
			return nil, nil, errors.New("chrome failed to start")
		}
		ctx, cancel := context.WithCancel(context.Background())
		return ctx, []func(){cancel}, nil
	}
	if _, err := ensureBrowser(); err != nil {
		t.Fatalf("ensureBrowser: %v", err)
	}
	if len(order) != 2 || !strings.Contains(order[0], "msedge") {
		t.Errorf("launch order = %v, want Edge then Chrome", order)
	}
	h := health.snapshot(false, time.Now())
	if !strings.HasPrefix(h.Browser, "Chrome") || len(h.Tried) != 2 {
		t.Errorf("health browser = %q tried = %v", h.Browser, h.Tried)
	}

	// Both fail: the reason names each browser's error.
	shutdownBrowser()
	startBrowser = func(p string) (context.Context, []func(), error) {
		return nil, nil, errors.New("chrome failed to start")
	}
	if _, err := ensureBrowser(); err == nil {
		t.Fatal("expected a launch failure")
	}
	h = health.snapshot(false, time.Now())
	if !strings.Contains(h.BrowserError, "Edge: chrome failed to start") || !strings.Contains(h.BrowserError, "Chrome: chrome failed to start") {
		t.Errorf("browser error = %q, want both reasons", h.BrowserError)
	}
	if h.State != "fallback" {
		t.Errorf("state = %q, want fallback", h.State)
	}
}
