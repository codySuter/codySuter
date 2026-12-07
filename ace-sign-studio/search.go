package main

// Home page search. One box takes anything staff type: an Ace SKU, a UPC, a
// STIHL part number or model, a pasted acehardware.com link, or plain words
// ("cordless drill"). Anything that names one product is looked up exactly
// like the SKU box does, and the page opens the best sign for it. Plain
// words get a list of matching products to pick from: acehardware.com's own
// search, plus the STIHL catalog bundled with the app when the search looks
// STIHL-related (stihlusa.com's search can't be read by the app).

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/chromedp/chromedp"
)

type SearchHit struct {
	Source string `json:"source"`          // "ace" or "stihl"
	Query  string `json:"query"`           // what to look up to make the sign
	SKU    string `json:"sku,omitempty"`   // Ace SKU or STIHL part number shown on the card
	Name   string `json:"name"`            // product name
	Image  string `json:"image,omitempty"` // photo URL (served through /api/img)
	Price  string `json:"price,omitempty"` // regular price ("129.99")
	Sale   string `json:"sale,omitempty"`  // sale or promo price, when lower
	From   bool   `json:"from,omitempty"`  // Price is the lowest of several setups
	Note   string `json:"note,omitempty"`  // short kind label ("Chainsaw", "Part")
}

type SearchAnswer struct {
	OK          bool          `json:"ok"`
	Query       string        `json:"query"`
	Kind        string        `json:"kind"` // product | results | none
	Product     *LookupResult `json:"product,omitempty"`
	Results     []SearchHit   `json:"results,omitempty"`
	Error       string        `json:"error,omitempty"`
	Diagnostics []string      `json:"diagnostics,omitempty"`
}

const (
	searchMaxAce   = 24
	searchMaxStihl = 12
	searchBudget   = 25 * time.Second
)

// names one product: a lookup, not a list
func searchIsIdentifier(q string) bool {
	if strings.HasPrefix(q, "http://") || strings.HasPrefix(q, "https://") {
		return true
	}
	if skuRe.MatchString(aceSkuNorm(q)) || upcRe.MatchString(q) {
		return true
	}
	return getStihl().match(q) != nil
}

func handleSearch(w http.ResponseWriter, r *http.Request) {
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	store := strings.TrimSpace(r.URL.Query().Get("store"))
	if store == "" {
		store = defaultStoreCode
	}
	if q == "" {
		http.Error(w, "missing q", http.StatusBadRequest)
		return
	}
	writeJSON(w, searchProducts(q, store))
}

func searchProducts(q, store string) SearchAnswer {
	ans := SearchAnswer{Query: q}
	if searchIsIdentifier(q) {
		res := lookupProduct(q, store, false)
		ans.Diagnostics = res.Diagnostics
		if res.OK {
			ans.OK, ans.Kind, ans.Product = true, "product", &res
			return ans
		}
		ans.Kind, ans.Error = "none", res.Error
		if ans.Error == "" {
			ans.Error = "No product found for " + q
		}
		return ans
	}

	ctx, cancel := context.WithTimeout(context.Background(), searchBudget)
	defer cancel()
	var (
		wg             sync.WaitGroup
		stihl, ace     []SearchHit
		sDiag, aDiag   []string
		stihlFirst     = strings.Contains(strings.ToLower(q), "stihl")
		lookedForStihl = stihlRelated(q)
		aceErr         error
	)
	if lookedForStihl {
		wg.Add(1)
		go func() { defer wg.Done(); stihl = stihlSearch(ctx, q, &sDiag) }()
	}
	wg.Add(1)
	go func() { defer wg.Done(); ace, aceErr = aceSearch(ctx, q, store, &aDiag) }()
	wg.Wait()
	ans.Diagnostics = append(append(ans.Diagnostics, aDiag...), sDiag...)
	if aceErr != nil {
		ans.Diagnostics = append(ans.Diagnostics, "acehardware.com search failed: "+aceErr.Error())
	}
	if stihlFirst {
		ans.Results = append(stihl, ace...)
	} else {
		ans.Results = append(ace, stihl...)
	}
	if len(ans.Results) == 0 {
		ans.Kind = "none"
		ans.Error = "Nothing found for “" + q + "”. Try different words, or type the SKU."
		if aceErr != nil {
			ans.Error = "Couldn't search acehardware.com right now. Try again, or type the SKU."
		}
		return ans
	}
	ans.OK, ans.Kind = true, "results"
	return ans
}

/* ---------- STIHL catalog search ---------- */

var stihlModelLooseRe = regexp.MustCompile(`(?i)\b` + strings.TrimPrefix(stihlModelRe.String(), `(?i)^\s*(?:stihl\s+)?`))

// the search names STIHL, or a STIHL model ("ms 271", "fsa57")
func stihlRelated(q string) bool {
	return strings.Contains(strings.ToLower(q), "stihl") || stihlModelLooseRe.MatchString(q)
}

var wordRe = regexp.MustCompile(`[a-z0-9]+(?:[.\-/][a-z0-9]+)*`)

func searchWords(q string) []string {
	var out []string
	for _, w := range wordRe.FindAllString(strings.ToLower(q), -1) {
		if w == "stihl" || w == "the" || w == "a" || w == "for" {
			continue
		}
		out = append(out, w)
	}
	return out
}

// every word appears, ignoring spaces ("chainsaw" finds "Chain Saws") and
// a plural s ("trimmers" finds "Trimmer")
func hasAllWords(hay string, words []string) bool {
	hay = strings.ToLower(hay)
	hay += " " + strings.ReplaceAll(hay, " ", "")
	for _, w := range words {
		if len(w) > 3 && strings.HasSuffix(w, "s") {
			w = w[:len(w)-1]
		}
		if !strings.Contains(hay, w) {
			return false
		}
	}
	return true
}

func stihlSearch(ctx context.Context, q string, diag *[]string) []SearchHit {
	c := getStihl()
	words := searchWords(q)
	model := ""
	if m := stihlModelLooseRe.FindStringSubmatch(q); m != nil {
		model = strings.ToUpper(m[1]) + " " + m[2]
	}
	var hits []SearchHit

	// machines first: one card per model, priced from its cheapest setup
	keys := make([]string, 0, len(c.models))
	for k := range c.models {
		keys = append(keys, k)
	}
	// the everyday lines first (chainsaws, trimmers, blowers...), then the rest
	rank := func(k string) int {
		pre := strings.Fields(k)[0]
		for i, p := range []string{"MS", "MSA", "FS", "FSA", "BG", "BGA", "BR", "BRA", "HS", "HSA", "KM", "KMA", "HT", "HTA", "HL", "HLA", "FC", "FCA", "TS", "TSA", "RE", "REA", "SH", "SHA"} {
			if pre == p {
				return i
			}
		}
		return 100
	}
	num := func(k string) int {
		n := 0
		fmt.Sscanf(strings.Fields(k + " 0")[1], "%d", &n)
		return n
	}
	sort.Slice(keys, func(i, j int) bool {
		if ri, rj := rank(keys[i]), rank(keys[j]); ri != rj {
			return ri < rj
		}
		if ni, nj := num(keys[i]), num(keys[j]); ni != nj {
			return ni < nj
		}
		return keys[i] < keys[j]
	})
	for _, k := range keys {
		mo := c.models[k]
		text := k + " " + strings.ReplaceAll(k, " ", "") + " " + mo.Name
		for _, cf := range mo.Configs {
			if it, ok := c.items[stihlNorm(cf.PN)]; ok {
				text += " " + c.cats[it.Cat] + " " + it.Desc
			}
		}
		if model != "" {
			if !strings.HasPrefix(k, model) {
				continue
			}
		} else if len(words) > 0 && !hasAllWords(text, words) {
			continue
		}
		h := SearchHit{Source: "stihl", Query: k, Name: "STIHL " + k, Note: "STIHL machine"}
		if mo.Name != "" {
			h.Name = mo.Name
			if !strings.HasPrefix(strings.ToUpper(h.Name), "STIHL") {
				h.Name = "STIHL " + h.Name
			}
		}
		low := 0.0
		for _, cf := range mo.Configs {
			p := cf.MSRP
			if it, ok := c.items[stihlNorm(cf.PN)]; ok && it.MSRP > 0 {
				p = it.MSRP
			}
			if p > 0 && (low == 0 || p < low) {
				low = p
			}
		}
		if low > 0 {
			h.Price = fmtMoney2(low)
			h.From = len(mo.Configs) > 1
		}
		if len(mo.Configs) > 0 {
			if it, ok := c.items[stihlNorm(mo.Configs[0].PN)]; ok && it.Ace != "" {
				h.SKU = it.Ace
			}
		}
		hits = append(hits, h)
		if len(hits) >= searchMaxStihl {
			break
		}
	}

	// then parts and accessories by description (not for a bare "stihl")
	if len(words) > 0 && model == "" && len(hits) < searchMaxStihl {
		var parts []*stihlItem
		for _, it := range c.items {
			if isMachineCat(it.Cat) || it.MSRP <= 0 {
				continue
			}
			if hasAllWords(it.Desc+" "+it.Name+" "+it.Mkt+" "+c.cats[it.Cat], words) {
				parts = append(parts, it)
			}
		}
		// items Ace stocks first, then by description
		sort.Slice(parts, func(i, j int) bool {
			if (parts[i].Ace != "") != (parts[j].Ace != "") {
				return parts[i].Ace != ""
			}
			return parts[i].Desc < parts[j].Desc
		})
		for _, it := range parts {
			if len(hits) >= searchMaxStihl {
				break
			}
			name := it.Name
			if name == "" {
				name = "STIHL " + it.Desc
			}
			h := SearchHit{Source: "stihl", Query: it.PN, SKU: it.PN, Name: name, Price: fmtMoney2(it.MSRP), Note: "STIHL part"}
			if it.Ace != "" {
				h.Query, h.SKU = it.Ace, it.Ace
			}
			hits = append(hits, h)
		}
	}

	// stihlusa.com photos and promos for the machines (a few at a time,
	// cached on the PC; the list still shows if the site is slow)
	var wg sync.WaitGroup
	sem := make(chan struct{}, 3)
	for i := range hits {
		if hits[i].Note != "STIHL machine" || i >= 6 {
			continue
		}
		wg.Add(1)
		go func(h *SearchHit) {
			defer wg.Done()
			select {
			case sem <- struct{}{}:
			case <-ctx.Done():
				return
			}
			defer func() { <-sem }()
			var d []string
			w := stihlWebFor(&stihlMatch{model: h.Query}, &d)
			if w == nil {
				return
			}
			h.Image = w.Image
			// a promo on the setup the card is priced from
			for _, cf := range c.models[h.Query].Configs {
				p := cf.MSRP
				if it, ok := c.items[stihlNorm(cf.PN)]; ok && it.MSRP > 0 {
					p = it.MSRP
				}
				if fmtMoney2(p) != h.Price {
					continue
				}
				if sp, ok := w.Prices[stihlNorm(cf.PN)]; ok && sp > 0 && sp < p {
					h.Sale = fmtMoney2(sp)
				}
				break
			}
		}(&hits[i])
	}
	done := make(chan struct{})
	go func() { wg.Wait(); close(done) }()
	select {
	case <-done:
	case <-ctx.Done():
		*diag = append(*diag, "stihlusa.com photos took too long; showing the list without some photos")
	}
	*diag = append(*diag, fmt.Sprintf("STIHL catalog: %d matches", len(hits)))
	return hits
}

func parseMoneyF(s string) float64 {
	var f float64
	fmt.Sscanf(strings.TrimPrefix(s, "$"), "%f", &f)
	return f
}

/* ---------- acehardware.com search ---------- */

func aceSearchAPIPath(q, store string) string {
	return "/api/commerce/catalog/storefront/productsearch/search/?query=" + url.QueryEscape(q) +
		fmt.Sprintf("&pageSize=%d&purchaseLocation=", searchMaxAce) + url.QueryEscape(store)
}

// parseAceSearchJSON reads the storefront product search answer.
func parseAceSearchJSON(body string) ([]SearchHit, bool) {
	var payload struct {
		Items []map[string]any `json:"items"`
	}
	if json.Unmarshal([]byte(body), &payload) != nil || payload.Items == nil {
		return nil, false
	}
	var hits []SearchHit
	for _, it := range payload.Items {
		code := anyStr(it["productCode"])
		if code == "" {
			continue
		}
		h := SearchHit{Source: "ace", Query: code, SKU: code}
		if content, ok := it["content"].(map[string]any); ok {
			h.Name, _ = content["productName"].(string)
			if imgs, ok := content["productImages"].([]any); ok && len(imgs) > 0 {
				if im, ok := imgs[0].(map[string]any); ok {
					if u, ok := im["imageUrl"].(string); ok {
						h.Image = cleanImageURL(u)
					}
				}
			}
		}
		if p, ok := it["price"].(map[string]any); ok {
			h.Price, h.Sale = money(p["price"]), money(p["salePrice"])
		} else if pr, ok := it["priceRange"].(map[string]any); ok {
			if lo, ok := pr["lower"].(map[string]any); ok {
				h.Price, h.From = money(lo["price"]), true
			}
		}
		if h.Sale != "" && parseMoneyF(h.Sale) >= parseMoneyF(h.Price) {
			h.Sale = ""
		}
		if h.Name == "" {
			h.Name = "Ace item " + code
		}
		hits = append(hits, h)
		if len(hits) >= searchMaxAce {
			break
		}
	}
	return hits, true
}

var (
	searchTileRe = regexp.MustCompile(`(?is)<a[^>]+href=["'](/[^"']*?/(\d{5,9}))["'][^>]*>(.*?)</a>`)
	tagRe        = regexp.MustCompile(`(?s)<[^>]*>`)
	imgSrcRe     = regexp.MustCompile(`(?i)<img[^>]+src=["']([^"']+)["']`)
	imgAltRe     = regexp.MustCompile(`(?i)<img[^>]+alt=["']([^"']+)["']`)
)

// parseAceSearchHTML reads product links out of a search results page.
func parseAceSearchHTML(html string) []SearchHit {
	seen := map[string]int{}
	var hits []SearchHit
	for _, m := range searchTileRe.FindAllStringSubmatch(html, -1) {
		code := m[2]
		inner := m[3]
		name := strings.TrimSpace(htmlUnescape(strings.Join(strings.Fields(tagRe.ReplaceAllString(inner, " ")), " ")))
		if name == "" {
			if a := imgAltRe.FindStringSubmatch(inner); a != nil {
				name = htmlUnescape(a[1])
			}
		}
		img := ""
		if s := imgSrcRe.FindStringSubmatch(inner); s != nil {
			img = cleanImageURL(htmlUnescape(s[1]))
		}
		if i, ok := seen[code]; ok { // tiles link the photo and the name separately
			if hits[i].Name == "" || strings.HasPrefix(hits[i].Name, "Ace item") {
				if name != "" {
					hits[i].Name = name
				}
			}
			if hits[i].Image == "" {
				hits[i].Image = img
			}
			continue
		}
		seen[code] = len(hits)
		if name == "" {
			name = "Ace item " + code
		}
		hits = append(hits, SearchHit{Source: "ace", Query: code, SKU: code, Name: name, Image: img})
		if len(hits) >= searchMaxAce {
			break
		}
	}
	return hits
}

func aceSearch(ctx context.Context, q, store string, diag *[]string) ([]SearchHit, error) {
	if !lookupForceHTTP() {
		if hits, ok := aceSearchViaBrowser(q, store, diag); ok {
			return hits, nil
		}
	}
	c := getSession(ctx, false)
	resp, err := siteGetCtx(ctx, c, baseSite+aceSearchAPIPath(q, store), "application/json")
	if err == nil {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 6<<20))
		resp.Body.Close()
		if resp.StatusCode == http.StatusOK {
			if hits, ok := parseAceSearchJSON(string(body)); ok {
				*diag = append(*diag, fmt.Sprintf("acehardware.com search: %d products", len(hits)))
				return hits, nil
			}
		}
		*diag = append(*diag, fmt.Sprintf("acehardware.com search API answered HTTP %d", resp.StatusCode))
	}
	resp, err = siteGetCtx(ctx, c, baseSite+"/search?query="+url.QueryEscape(q), "")
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 6<<20))
	hits := parseAceSearchHTML(string(body))
	*diag = append(*diag, fmt.Sprintf("acehardware.com search page: %d products", len(hits)))
	return hits, nil
}

// aceSearchViaBrowser asks the storefront search API from the warm,
// bot-cleared tab, and falls back to reading the rendered results page.
func aceSearchViaBrowser(q, store string, diag *[]string) ([]SearchHit, bool) {
	base, err := ensureBrowser()
	if err != nil {
		*diag = append(*diag, "Browser search unavailable: "+err.Error())
		return nil, false
	}
	noteLookup()
	browserMu.Lock()
	defer browserMu.Unlock()

	if warmPathUsable() {
		if tab, err := ensureWarmTab(base, diag); err == nil {
			runCtx, cancel := context.WithTimeout(tab, warmFetchTimeout)
			var raw string
			js := fmt.Sprintf(`(async () => {
			  try {
			    const r = await fetch(%q, { headers: { "Accept": "application/json" }, credentials: "include" });
			    return JSON.stringify({ status: r.status, body: await r.text() });
			  } catch (e) { return JSON.stringify({ error: String(e) }); }
			})()`, aceSearchAPIPath(q, store))
			err := chromedp.Run(runCtx, chromedp.Evaluate(js, &raw, awaitPromise))
			cancel()
			var bf browserFetch
			if err == nil && json.Unmarshal([]byte(raw), &bf) == nil && bf.Status == 200 {
				if hits, ok := parseAceSearchJSON(bf.Body); ok {
					*diag = append(*diag, fmt.Sprintf("acehardware.com search (browser): %d products", len(hits)))
					return hits, true
				}
			}
			if bf.Status == 401 || bf.Status == 403 {
				dropWarmTab()
			}
			*diag = append(*diag, fmt.Sprintf("Search API in the browser didn't answer (HTTP %d) — reading the results page", bf.Status))
		}
	}

	tabCtx, cancelTab := chromedp.NewContext(base)
	defer cancelTab()
	runCtx, cancel := context.WithTimeout(tabCtx, 20*time.Second)
	defer cancel()
	if err := chromedp.Run(runCtx,
		chromedp.Navigate(baseSite+"/search?query="+url.QueryEscape(q)),
		chromedp.WaitReady("body", chromedp.ByQuery),
	); err != nil {
		*diag = append(*diag, "Browser search failed: "+err.Error())
		return nil, false
	}
	_ = pageSettled(runCtx, 6*time.Second)
	// product tiles render after the app hydrates: wait for a product link
	var ready bool
	_ = chromedp.Run(runCtx, chromedp.Poll(`!!document.querySelector('a[href*="/p/"], a[href*="/product/"]')`, &ready,
		chromedp.WithPollingInterval(150*time.Millisecond), chromedp.WithPollingTimeout(6*time.Second)))
	var raw string
	_ = chromedp.Run(runCtx, chromedp.Evaluate(`(() => {
	  const out = [], seen = new Set();
	  for (const a of document.querySelectorAll('a[href]')) {
	    const m = (a.getAttribute('href') || '').match(/\/(?:p|product)\/(?:[^?#]*\/)?(\d{5,9})(?:$|[?#\/])/);
	    if (!m || seen.has(m[1])) continue;
	    seen.add(m[1]);
	    const tile = a.closest('[class*="product"], li, article') || a;
	    const img = tile.querySelector('img');
	    const nameEl = tile.querySelector('[class*="name"], [class*="title"], h2, h3');
	    const name = ((nameEl && nameEl.textContent) || a.textContent || (img && img.alt) || '').replace(/\s+/g, ' ').trim();
	    const priceEl = tile.querySelector('[class*="price"]');
	    const price = priceEl ? ((priceEl.textContent || '').match(/\$\s?([\d,]+\.\d{2})/) || [])[1] || '' : '';
	    out.push({ sku: m[1], name, image: img ? (img.currentSrc || img.src || '') : '', price: price.replace(/,/g, '') });
	    if (out.length >= 24) break;
	  }
	  return JSON.stringify(out);
	})()`, &raw))
	var tiles []struct{ SKU, Name, Image, Price string }
	if json.Unmarshal([]byte(raw), &tiles) != nil || len(tiles) == 0 {
		*diag = append(*diag, "Browser search page had no product tiles")
		return nil, false
	}
	hits := make([]SearchHit, 0, len(tiles))
	for _, t := range tiles {
		name := t.Name
		if name == "" {
			name = "Ace item " + t.SKU
		}
		hits = append(hits, SearchHit{Source: "ace", Query: t.SKU, SKU: t.SKU, Name: name, Image: cleanImageURL(t.Image), Price: t.Price})
	}
	*diag = append(*diag, fmt.Sprintf("acehardware.com search page (browser): %d products", len(hits)))
	return hits, true
}
