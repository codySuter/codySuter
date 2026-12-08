package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

func TestSingular(t *testing.T) {
	for in, want := range map[string]string{
		"drills": "drill", "batteries": "battery", "boxes": "box", "brushes": "brush",
		"glass": "glass", "gas": "gas", "chains": "chain", "bus": "bus", "saws": "saw",
	} {
		if got := singular(in); got != want {
			t.Errorf("singular(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestEditDistance(t *testing.T) {
	for _, c := range []struct {
		a, b string
		want int
	}{
		{"trimmer", "trimer", 1}, {"chainsaw", "chiansaw", 1}, {"blower", "blowr", 1},
		{"hammer", "hammer", 0}, {"drill", "grill", 1}, {"blower", "trimmer", 3},
	} {
		if got := editDistance(c.a, c.b, 2); got != c.want && !(c.want > 2 && got > 2) {
			t.Errorf("editDistance(%q, %q) = %d, want %d", c.a, c.b, got, c.want)
		}
	}
}

func TestWordMatcher(t *testing.T) {
	text := "STIHL Chain Saws MS 271 Farm Boss Batteries"
	cases := []struct {
		words []string
		loose bool
		skip  int
		want  bool
	}{
		{[]string{"chainsaw"}, false, 0, true},     // spaces ignored
		{[]string{"saws", "farm"}, false, 0, true}, // any order, plural
		{[]string{"battery"}, false, 0, true},      // batteries
		{[]string{"far"}, false, 0, true},          // part of a word
		{[]string{"chiansaw"}, false, 0, false},    // typo, strict
		{[]string{"chiansaw"}, true, 0, true},      // typo, loose
		{[]string{"ms", "272"}, true, 0, false},    // numbers never fuzzy
		{[]string{"farm", "boss", "blower"}, true, 1, true},
		{[]string{"farm", "hedge", "blower"}, true, 1, false},
	}
	for _, c := range cases {
		m := wordMatcher{words: c.words, loose: c.loose, skip: c.skip}
		if got := m.match(text); got != c.want {
			t.Errorf("match(%v loose=%v skip=%d) = %v, want %v", c.words, c.loose, c.skip, got, c.want)
		}
	}
}

func TestSearchFallbacks(t *testing.T) {
	got := searchFallbacks("WD40 cans for the garage")
	want := []string{"wd40 cans garage", "wd40 can garage", "wd 40 can garage", "wd40 can", "can garage"}
	if strings.Join(got[:len(want)], "|") != strings.Join(want, "|") {
		t.Errorf("fallbacks = %q, want start %q", got, want)
	}
	if len(searchFallbacks("drill")) != 0 {
		t.Errorf("one plain word should have no looser search: %q", searchFallbacks("drill"))
	}
}

func TestCleanSearchQuery(t *testing.T) {
	if got := cleanSearchQuery("  3/4” plywood   sheets. "); got != `3/4" plywood sheets` {
		t.Errorf("clean = %q", got)
	}
}

func TestStihlRelated(t *testing.T) {
	for q, want := range map[string]bool{
		"stihl chainsaw": true, "stil chainsaw": true, "Sthil blower": true, "ak 20 battery": true,
		"rollomatic e bar": true, "ms271c": true, "fsa57": true, "cordless drill": false, "still water": false,
		"5 gallon bucket": false,
	} {
		if got := stihlRelated(q); got != want {
			t.Errorf("stihlRelated(%q) = %v, want %v", q, got, want)
		}
	}
}

func TestStihlModelWithWords(t *testing.T) {
	c := getStihl()
	if len(c.variantsOf["MS 250"]) == 0 || len(c.variantsOf["MS 271"]) == 0 {
		t.Skip("bundled catalog lacks MS 250 / MS 271")
	}
	for q, want := range map[string]bool{
		"ms 271":                true,
		"stihl MS271":           true,
		"ms 271 chainsaw":       true,
		"stil ms 250":           true,
		"stihl ms 250 bar":      false, // wants bars for the saw
		"ms 271 chain":          false,
		"fs 56 rc trimmer head": false,
	} {
		if got := searchIsIdentifier(fixStihlSpelling(q)); got != want {
			t.Errorf("searchIsIdentifier(%q) = %v, want %v", q, got, want)
		}
	}
	// a variant typed glued or spaced is the same saw
	for _, k := range c.variantsOf["MS 251"] {
		if k == "MS 251" {
			continue
		}
		suf := strings.TrimPrefix(k, "MS 251 ")
		for _, q := range []string{"ms 251 " + suf, "ms251" + strings.ReplaceAll(suf, "-", ""), "MS 251 " + strings.ReplaceAll(suf, "-", " ")} {
			if _, full, _ := c.stihlModelSpan(q); full != k {
				t.Errorf("stihlModelSpan(%q) full = %q, want %q", q, full, k)
			}
			if !searchIsIdentifier(q) {
				t.Errorf("%q should open the %s sign", q, k)
			}
		}
	}
}

func TestStihlSearchForgiving(t *testing.T) {
	t.Setenv("ACE_LOOKUP_MODE", "http")
	t.Setenv("ACE_CONFIG_DIR", t.TempDir())
	ctx, cancel := context.WithCancel(context.Background())
	cancel() // no stihlusa.com photos in tests
	count := func(q string) (machines, parts int) {
		var d []string
		for _, h := range stihlSearch(ctx, q, &d) {
			if h.Note == "STIHL machine" {
				machines++
			} else {
				parts++
			}
		}
		return
	}
	m1, _ := count("stihl chainsaw")
	if m1 == 0 {
		t.Fatal("stihl chainsaw found no machines")
	}
	for _, q := range []string{"stihl chainsaws", "stihl chiansaw", "chain saw stihl", "stil chainsaw"} {
		if m, _ := count(q); m == 0 {
			t.Errorf("%q found no machines", q)
		}
	}
	if _, p := count("stihl bar oil"); p == 0 {
		t.Error("stihl bar oil found no parts")
	}
	if _, p := count("stihl bar oill"); p == 0 {
		t.Error("a typo in bar oil found nothing")
	}

	var d []string
	hits := stihlSearch(ctx, "stihl ms 250 bar", &d)
	sawCard, part := false, false
	for _, h := range hits {
		if h.Note == "STIHL machine" {
			if !strings.HasPrefix(h.Query, "MS 250") {
				t.Errorf("ms 250 bar listed another machine: %s", h.Query)
			}
			sawCard = true
		} else {
			part = true
		}
	}
	if len(getStihl().variantsOf["MS 250"]) > 0 && (!sawCard || !part) {
		t.Errorf("ms 250 bar: machine card %v, parts %v (%d hits)", sawCard, part, len(hits))
	}
}

func TestParseAceSearchHTMLAbsoluteLinks(t *testing.T) {
	html := `<a href="https://www.acehardware.com/c/31996">Glue</a>
	<a href="https://www.acehardware.com/p/1590611"><img src="https://img.example/1590611.jpg" alt="Gorilla Glue"></a>
	<a href="https://www.acehardware.com/p/1590611">Gorilla Super Glue 15 gm</a>
	<a href="/departments/tools/drills/2000002">Drill</a>`
	hits := parseAceSearchHTML(html)
	if len(hits) != 2 || hits[0].SKU != "1590611" || !strings.HasPrefix(hits[0].Name, "Gorilla") || hits[1].SKU != "2000002" {
		t.Errorf("hits = %+v", hits)
	}
}

// mockAceSearch serves the storefront search API. block answers 403 to
// that many calls first; items maps a query to product names.
func mockAceSearch(t *testing.T, block int32, pageStatus int, items map[string][]string) *int32 {
	t.Helper()
	var calls int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasPrefix(r.URL.Path, "/api/commerce/catalog/storefront/productsearch/search"):
			if atomic.AddInt32(&calls, 1) <= block {
				http.Error(w, "<html>Just a moment...</html>", http.StatusForbidden)
				return
			}
			var out []any
			for i, n := range items[r.URL.Query().Get("query")] {
				out = append(out, map[string]any{
					"productCode": []string{"1000001", "1000002", "1000003"}[i%3],
					"content":     map[string]any{"productName": n},
					"price":       map[string]any{"price": 9.99},
				})
			}
			if out == nil {
				out = []any{}
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"items": out, "totalCount": len(out)})
		case r.URL.Path == "/search":
			w.WriteHeader(pageStatus)
			w.Write([]byte("<html><title>Just a moment...</title></html>"))
		default:
			w.Write([]byte("<html><body>ok</body></html>"))
		}
	}))
	t.Cleanup(srv.Close)
	oldBase, oldWarm := baseSite, warmupProductURL
	baseSite, warmupProductURL = srv.URL, srv.URL+"/product/8315087"
	t.Cleanup(func() { baseSite, warmupProductURL = oldBase, oldWarm })
	t.Setenv("ACE_LOOKUP_MODE", "http")
	t.Setenv("ACE_CONFIG_DIR", t.TempDir())
	resetLookupState()
	return &calls
}

func TestSearchRetriesWhenBlocked(t *testing.T) {
	mockAceSearch(t, 1, 200, map[string][]string{"cordless drill": {"DeWalt Cordless Drill"}})
	ans := searchProducts("cordless drill", "12180")
	if ans.Kind != "results" || len(ans.Results) != 1 {
		t.Fatalf("blocked once should retry and find the drill: %+v", ans)
	}
	if ans.Note != "" {
		t.Errorf("unexpected note %q", ans.Note)
	}
}

func TestSearchBlockedSaysSo(t *testing.T) {
	mockAceSearch(t, 100, 403, nil)
	ans := searchProducts("cordless drill", "12180")
	if ans.Kind != "none" || !strings.Contains(ans.Error, "Couldn't reach acehardware.com") {
		t.Errorf("a blocked site must not read as 'nothing found': %+v", ans)
	}
}

func TestSearchFallsBackToLooserWords(t *testing.T) {
	mockAceSearch(t, 0, 200, map[string][]string{"cordless drill": {"DeWalt Cordless Drill"}})
	ans := searchProducts("cordless drills with case", "12180")
	if ans.Kind != "results" || len(ans.Results) != 1 {
		t.Fatalf("looser search not tried: %+v", ans)
	}
	if !strings.Contains(ans.Note, "“cordless drill”") {
		t.Errorf("note = %q", ans.Note)
	}
}
