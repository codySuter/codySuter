package main

// Product lookup against acehardware.com, ported from the two legacy tools:
//
//   - Cody's Outdoor Signage Tool v19 (Python): warms Mozu auth cookies by
//     loading a product page, then calls the storefront catalog API with
//     purchaseLocation=<store> for the store-specific price, and parses the
//     product page's JSON-LD for name/image.
//   - Ace Sign Studio for Mac (Swift): layered fallbacks (direct product URL,
//     search, embedded JSON, meta tags) with a step-by-step diagnostics log.
//
// Every lookup returns a diagnostics trail so a failed parse can be debugged
// from inside the app instead of guessing.

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	defaultStoreCode = "12180" // Snyder's Ace Hardware
	userAgent        = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36"
	// Total time the direct-HTTP chain may spend before a lookup gives up and
	// falls back to cached data. Generous for a site that is answering,
	// short enough that a bulk run against a hanging one still finishes.
	httpFallbackBudget = 12 * time.Second
)

// baseSite is overridable via ACE_BASE_URL for testing against a mock server.
var (
	baseSite         = "https://www.acehardware.com"
	warmupProductURL string
	storefrontAPI    string
)

func init() {
	if v := os.Getenv("ACE_BASE_URL"); v != "" {
		baseSite = strings.TrimRight(v, "/")
	}
	warmupProductURL = baseSite + "/product/8315087"
	storefrontAPI = baseSite + "/api/commerce/catalog/storefront/products/"
}

type LookupResult struct {
	OK          bool     `json:"ok"`
	Query       string   `json:"query"`
	SKU         string   `json:"sku,omitempty"`
	Name        string   `json:"name,omitempty"`
	Brand       string   `json:"brand,omitempty"`
	Description string   `json:"description,omitempty"`
	Price       string   `json:"price,omitempty"`     // store price (2dp)
	SalePrice   string   `json:"salePrice,omitempty"` // store sale price (2dp)
	ListPrice   string   `json:"listPrice,omitempty"` // site/list price fallback
	ImageURL    string   `json:"imageUrl,omitempty"`  // remote URL (use /api/img?u=)
	ProductURL  string   `json:"productUrl,omitempty"`
	FetchedAt   string   `json:"fetchedAt,omitempty"` // when the data actually came from the site (RFC3339) — cached serves keep the original
	Error       string   `json:"error,omitempty"`
	Diagnostics []string `json:"diagnostics"`
	// Stihl is set when the query is a STIHL item (stihl.go): MSRP pricing,
	// setups, bars & chains, what fits.
	Stihl *StihlInfo `json:"stihl,omitempty"`
}

type cacheEntry struct {
	res LookupResult
	at  time.Time
}

var (
	sessionMu   sync.Mutex
	session     *http.Client
	lookupMu    sync.Mutex
	lookupCache = map[string]cacheEntry{}
	cacheTTL    = time.Hour

	imgCacheMu  sync.Mutex
	imgCacheDir string

	diskCacheOnce sync.Once
)

/* ---------- disk-persisted lookup cache ----------
   The in-memory cache dies with the process, so every launch re-paid
   browser startup + page loads for SKUs printed every week. Entries are
   persisted beside state.json: fresh (<1h) entries serve directly; stale
   ones (<7d) serve only when a live lookup fails, clearly flagged. */

const diskCacheMaxAge = 7 * 24 * time.Hour

type diskCacheEntry struct {
	Res LookupResult `json:"res"`
	At  time.Time    `json:"at"`
}

func lookupCachePath() (string, error) {
	dir, err := configDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "lookup-cache.json"), nil
}

// loadDiskCache merges persisted entries into memory, once per process.
// Callers must hold lookupMu.
func loadDiskCache() {
	diskCacheOnce.Do(func() {
		p, err := lookupCachePath()
		if err != nil {
			return
		}
		data, err := os.ReadFile(p)
		if err != nil {
			return
		}
		var m map[string]diskCacheEntry
		if json.Unmarshal(data, &m) != nil {
			return
		}
		now := time.Now()
		for k, e := range m {
			if now.Sub(e.At) < diskCacheMaxAge {
				if _, ok := lookupCache[k]; !ok {
					lookupCache[k] = cacheEntry{res: e.Res, at: e.At}
				}
			}
		}
	})
}

/* ---------- single-flight ----------
   Two requests for the same SKU used to run two full lookups: the UI can
   fire one from the editor while a bulk run asks for the same number, and
   each browser lookup is serialized, so the duplicate doubled the wait for
   both. Identical concurrent lookups now share one result. */

type inflight struct {
	mu   sync.Mutex
	runs map[string]*inflightCall
}

type inflightCall struct {
	done chan struct{}
	res  LookupResult
}

var shared = &inflight{runs: map[string]*inflightCall{}}

func (f *inflight) do(key string, fn func() LookupResult) LookupResult {
	f.mu.Lock()
	if c, ok := f.runs[key]; ok {
		f.mu.Unlock()
		<-c.done
		return c.res
	}
	c := &inflightCall{done: make(chan struct{})}
	f.runs[key] = c
	f.mu.Unlock()

	defer func() {
		f.mu.Lock()
		delete(f.runs, key)
		f.mu.Unlock()
		close(c.done)
	}()
	c.res = fn()
	return c.res
}

/* ---------- debounced cache persistence ----------
   The whole cache file was rewritten after every successful lookup, so a
   100-SKU bulk add did 100 full marshal+write cycles (and did them while
   holding lookupMu). Coalescing to one write shortly after the burst keeps
   the same durability in practice — the file is also flushed at exit. */

var cacheSaveTimer *time.Timer

func scheduleCacheSave() {
	lookupMu.Lock()
	defer lookupMu.Unlock()
	if cacheSaveTimer != nil {
		cacheSaveTimer.Stop()
	}
	cacheSaveTimer = time.AfterFunc(2*time.Second, flushDiskCache)
}

// flushDiskCache serializes the cache under the lock but writes outside it,
// so a slow disk never blocks a lookup. cacheWriteMu keeps two flushes (the
// timer firing as the app exits, say) from interleaving on the shared temp
// file and renaming a half-written one into place.
var cacheWriteMu sync.Mutex

func flushDiskCache() {
	lookupMu.Lock()
	if cacheSaveTimer != nil {
		cacheSaveTimer.Stop()
		cacheSaveTimer = nil
	}
	data, path := marshalDiskCache()
	lookupMu.Unlock()
	if data == nil {
		return
	}
	cacheWriteMu.Lock()
	defer cacheWriteMu.Unlock()
	tmp := path + ".tmp"
	if os.WriteFile(tmp, data, 0o644) == nil {
		_ = os.Rename(tmp, path)
	}
}

// marshalDiskCache renders the cache to JSON, pruning entries older than
// 7 days. Callers must hold lookupMu.
func marshalDiskCache() ([]byte, string) {
	p, err := lookupCachePath()
	if err != nil {
		return nil, ""
	}
	m := map[string]diskCacheEntry{}
	now := time.Now()
	for k, e := range lookupCache {
		if now.Sub(e.at) < diskCacheMaxAge {
			// The diagnostics trail only describes the lookup that produced
			// the entry; persisting it roughly doubled each entry's size.
			r := e.res
			r.Diagnostics = nil
			m[k] = diskCacheEntry{Res: r, At: e.at}
		}
	}
	data, err := json.Marshal(m)
	if err != nil {
		return nil, ""
	}
	return data, p
}

// getSession returns a shared HTTP client whose cookie jar has been warmed on
// a real product page, which is what authorizes the storefront API calls.
// The warm-up runs while holding sessionMu — every concurrent lookup queues
// behind it — so it is bounded by the caller's deadline (and an 8s cap of its
// own) rather than the client's full 20s timeout: a stalling site must not
// hold the lock past the lookup budget that the fallback chain promises.
func getSession(ctx context.Context, forceRefresh bool) *http.Client {
	sessionMu.Lock()
	defer sessionMu.Unlock()
	if session == nil || forceRefresh {
		jar, _ := cookiejar.New(nil)
		session = &http.Client{Jar: jar, Timeout: 20 * time.Second}
		wctx, cancel := context.WithTimeout(ctx, 8*time.Second)
		req, _ := http.NewRequestWithContext(wctx, "GET", warmupProductURL, nil)
		setBrowserHeaders(req, "")
		if resp, err := session.Do(req); err == nil {
			io.Copy(io.Discard, io.LimitReader(resp.Body, 1<<20))
			resp.Body.Close()
		}
		cancel()
	}
	return session
}

func siteGet(c *http.Client, rawURL string, accept string) (*http.Response, error) {
	return siteGetCtx(context.Background(), c, rawURL, accept)
}

// siteGetCtx is siteGet under a caller-supplied deadline, so the HTTP
// fallback chain as a whole can be bounded rather than each request
// independently waiting out the client timeout.
func siteGetCtx(ctx context.Context, c *http.Client, rawURL string, accept string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, "GET", rawURL, nil)
	if err != nil {
		return nil, err
	}
	setBrowserHeaders(req, accept)
	return c.Do(req)
}

// setBrowserHeaders makes requests present like a current Chrome on Windows —
// acehardware.com sits behind bot protection that scores stale user agents
// and header-less clients.
func setBrowserHeaders(req *http.Request, accept string) {
	req.Header.Set("User-Agent", userAgent)
	if accept != "" {
		req.Header.Set("Accept", accept)
		req.Header.Set("Referer", baseSite+"/")
		req.Header.Set("Sec-Fetch-Dest", "empty")
		req.Header.Set("Sec-Fetch-Mode", "cors")
		req.Header.Set("Sec-Fetch-Site", "same-origin")
	} else {
		req.Header.Set("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8")
		req.Header.Set("Sec-Fetch-Dest", "document")
		req.Header.Set("Sec-Fetch-Mode", "navigate")
		req.Header.Set("Sec-Fetch-Site", "none")
		req.Header.Set("Sec-Fetch-User", "?1")
		req.Header.Set("Upgrade-Insecure-Requests", "1")
	}
	req.Header.Set("Accept-Language", "en-US,en;q=0.9")
	req.Header.Set("sec-ch-ua", `"Google Chrome";v="137", "Chromium";v="137", "Not/A)Brand";v="24"`)
	req.Header.Set("sec-ch-ua-mobile", "?0")
	req.Header.Set("sec-ch-ua-platform", `"Windows"`)
}

// fetchStorePrice queries the Mozu storefront API for the store-specific
// price. Returns price, salePrice ("" when absent) plus whatever product
// content the API exposes (name/image) as bonus fields.
func fetchStorePrice(ctx context.Context, sku, store string, diag *[]string) (price, sale, apiName, apiImage string) {
	for attempt := 0; attempt < 2; attempt++ {
		if ctx.Err() != nil {
			*diag = append(*diag, "Store API lookup ran out of time")
			return
		}
		c := getSession(ctx, attempt > 0)
		u := storefrontAPI + url.PathEscape(sku) + "?purchaseLocation=" + url.QueryEscape(store)
		resp, err := siteGetCtx(ctx, c, u, "application/json")
		if err != nil {
			*diag = append(*diag, "Store API request failed: "+err.Error())
			continue
		}
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
		resp.Body.Close()
		if (resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden) && attempt == 0 {
			*diag = append(*diag, fmt.Sprintf("Store API returned %d — refreshing session cookies and retrying", resp.StatusCode))
			continue
		}
		if resp.StatusCode != http.StatusOK {
			*diag = append(*diag, fmt.Sprintf("Store API returned HTTP %d", resp.StatusCode))
			return
		}
		var payload map[string]any
		if err := json.Unmarshal(body, &payload); err != nil {
			*diag = append(*diag, "Store API returned unparseable JSON")
			return
		}
		if p, ok := payload["price"].(map[string]any); ok {
			price = money(p["price"])
			sale = money(p["salePrice"])
		}
		if content, ok := payload["content"].(map[string]any); ok {
			apiName, _ = content["productName"].(string)
			if imgs, ok := content["productImages"].([]any); ok && len(imgs) > 0 {
				if im, ok := imgs[0].(map[string]any); ok {
					if u, ok := im["imageUrl"].(string); ok {
						apiImage = cleanImageURL(u)
					}
				}
			}
		}
		if price != "" || sale != "" {
			*diag = append(*diag, fmt.Sprintf("Store API price for store %s: %s (sale: %s)", store, orDash(price), orDash(sale)))
		} else {
			*diag = append(*diag, "Store API response had no price fields")
		}
		return
	}
	return
}

func money(v any) string {
	switch n := v.(type) {
	case float64:
		return strconv.FormatFloat(n, 'f', 2, 64)
	case string:
		if f, err := strconv.ParseFloat(n, 64); err == nil {
			return strconv.FormatFloat(f, 'f', 2, 64)
		}
	}
	return ""
}

func orDash(s string) string {
	if s == "" {
		return "—"
	}
	return s
}

// cleanImageURL normalizes a product image URL to high-res HTTPS, matching
// the legacy _clean_image_url behavior.
func cleanImageURL(raw string) string {
	if raw == "" {
		return ""
	}
	u := raw
	if strings.HasPrefix(u, "//") {
		u = "https:" + u
	}
	if i := strings.Index(u, "?"); i >= 0 {
		u = u[:i]
	}
	return u + "?max=800"
}

var (
	jsonLDRe   = regexp.MustCompile(`(?is)<script[^>]*type=["']application/ld\+json["'][^>]*>(.*?)</script>`)
	ogImageRe  = regexp.MustCompile(`(?i)<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']`)
	ogTitleRe  = regexp.MustCompile(`(?i)<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']`)
	titleTagRe = regexp.MustCompile(`(?is)<title>(.*?)</title>`)
	prodLinkRe = regexp.MustCompile(`href=["'](/[^"']*?/(\d{5,9}))["']`)
	skuJSONRe  = regexp.MustCompile(`"productCode"\s*:\s*"(\d+)"`)
)

type pageProduct struct {
	name, brand, desc, image, price, sku string
}

// parseJSONLD walks all JSON-LD blocks on a product page and extracts the
// Product (or ProductGroup) entity, mirroring _parse_jsonld_product.
func parseJSONLD(html string) *pageProduct {
	for _, m := range jsonLDRe.FindAllStringSubmatch(html, -1) {
		var node any
		if err := json.Unmarshal([]byte(strings.TrimSpace(m[1])), &node); err != nil {
			continue
		}
		if p := findProductNode(node); p != nil {
			return p
		}
	}
	return nil
}

func findProductNode(node any) *pageProduct {
	switch v := node.(type) {
	case []any:
		for _, item := range v {
			if p := findProductNode(item); p != nil {
				return p
			}
		}
	case map[string]any:
		if g, ok := v["@graph"]; ok {
			if p := findProductNode(g); p != nil {
				return p
			}
		}
		t := typeString(v["@type"])
		if t == "Product" || t == "ProductGroup" {
			p := &pageProduct{}
			p.name, _ = v["name"].(string)
			p.desc, _ = v["description"].(string)
			p.sku = stringish(v["sku"])
			switch b := v["brand"].(type) {
			case string:
				p.brand = b
			case map[string]any:
				p.brand, _ = b["name"].(string)
			}
			p.image = firstImage(v["image"])
			p.price = offerPrice(v["offers"])
			if p.price == "" {
				if vars, ok := v["hasVariant"].([]any); ok && len(vars) > 0 {
					if vm, ok := vars[0].(map[string]any); ok {
						p.price = offerPrice(vm["offers"])
					}
				}
			}
			return p
		}
	}
	return nil
}

func typeString(v any) string {
	switch t := v.(type) {
	case string:
		return t
	case []any:
		for _, x := range t {
			if s, ok := x.(string); ok && (s == "Product" || s == "ProductGroup") {
				return s
			}
		}
	}
	return ""
}

func stringish(v any) string {
	switch s := v.(type) {
	case string:
		return s
	case float64:
		return strconv.FormatFloat(s, 'f', -1, 64)
	}
	return ""
}

func firstImage(v any) string {
	switch im := v.(type) {
	case string:
		return im
	case []any:
		if len(im) > 0 {
			if s, ok := im[0].(string); ok {
				return s
			}
		}
	case map[string]any:
		if u, ok := im["url"].(string); ok {
			return u
		}
	}
	return ""
}

func offerPrice(v any) string {
	switch o := v.(type) {
	case map[string]any:
		if p := money(o["price"]); p != "" {
			return p
		}
		if p := money(o["lowPrice"]); p != "" {
			return p
		}
	case []any:
		for _, item := range o {
			if p := offerPrice(item); p != "" {
				return p
			}
		}
	}
	return ""
}

func fetchProductPage(ctx context.Context, pageURL string, diag *[]string) (string, string, bool) {
	c := getSession(ctx, false)
	resp, err := siteGetCtx(ctx, c, pageURL, "")
	if err != nil {
		*diag = append(*diag, "Product page request failed: "+err.Error())
		return "", "", false
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 6<<20))
	finalURL := resp.Request.URL.String()
	if resp.StatusCode != http.StatusOK {
		*diag = append(*diag, fmt.Sprintf("Product page returned HTTP %d", resp.StatusCode))
		return "", finalURL, false
	}
	*diag = append(*diag, "Product page loaded: "+finalURL)
	return string(body), finalURL, true
}

var skuRe = regexp.MustCompile(`^\d{4,9}$`)

// lookupProduct resolves a SKU, pasted URL, or search phrase into sign-ready
// product data with the store-specific price. Fresh cache hits (<1h) serve
// directly; a stale entry (<7d) is kept as a fallback for failed live
// lookups so a flaky acehardware.com never blanks a sign.
func lookupProduct(query, store string, refresh bool) LookupResult {
	key := store + "|" + query
	var stale *cacheEntry
	if !refresh {
		lookupMu.Lock()
		loadDiskCache()
		if e, ok := lookupCache[key]; ok {
			age := time.Since(e.at)
			if age < cacheTTL {
				lookupMu.Unlock()
				cached := e.res
				cached.Diagnostics = append([]string{"Served from 1-hour cache"}, cached.Diagnostics...)
				return cached
			}
			if age < diskCacheMaxAge {
				ec := e
				stale = &ec
			}
		}
		lookupMu.Unlock()
	}

	res := shared.do(key, func() LookupResult { return doLookup(query, store) })
	if res.OK {
		res.FetchedAt = time.Now().UTC().Format(time.RFC3339)
		lookupMu.Lock()
		loadDiskCache()
		lookupCache[key] = cacheEntry{res: res, at: time.Now()}
		lookupMu.Unlock()
		scheduleCacheSave()
		return res
	}
	if stale != nil {
		cached := stale.res
		age := time.Since(stale.at).Round(time.Minute)
		cached.Diagnostics = append([]string{
			fmt.Sprintf("Live lookup failed — using cached data from %s ago (price may be stale)", age),
		}, cached.Diagnostics...)
		return cached
	}
	return res
}

// doLookup answers STIHL items from the STIHL catalog (priced at STIHL's
// MSRP, photo and promotions from stihlusa.com) and everything else from
// acehardware.com.
func doLookup(query, store string) LookupResult {
	res, m, ok := stihlLookup(query)
	if !ok {
		return doAceLookup(query, store)
	}
	applyStihlWeb(&res, m)
	ace := ""
	if m.item != nil {
		ace = m.item.Ace
	} else if len(res.Stihl.Setups) > 0 {
		ace = res.Stihl.Setups[0].Ace
	}
	// the sign's QR code opens the item's stihlusa.com page (Cody,
	// 2026-12-08); acehardware.com only when stihlusa.com has no page
	if res.Stihl.PageURL != "" {
		res.ProductURL = res.Stihl.PageURL
	} else if ace != "" {
		res.ProductURL = baseSite + "/product/" + ace
	}
	if res.ImageURL == "" && ace != "" {
		// no stihlusa.com photo (parts and accessories have no page there):
		// borrow the acehardware.com photo, keep STIHL's price
		a := doAceLookup(ace, store)
		res.Diagnostics = append(res.Diagnostics, "Looking up the photo on acehardware.com (Ace SKU "+ace+")")
		res.Diagnostics = append(res.Diagnostics, a.Diagnostics...)
		if a.OK {
			res.ImageURL = a.ImageURL
			if a.ProductURL != "" && res.Stihl.PageURL == "" {
				res.ProductURL = a.ProductURL
			}
			if p := a.SalePrice; p == "" && a.Price != "" && a.Price != res.Price {
				res.Diagnostics = append(res.Diagnostics, fmt.Sprintf("Note: acehardware.com shows $%s for this item; the sign uses STIHL MSRP $%s", a.Price, res.Price))
			}
		}
	}
	if res.ImageURL == "" {
		res.Diagnostics = append(res.Diagnostics, "No photo found — add one by clicking the photo box")
	}
	return res
}

func doAceLookup(query, store string) (res LookupResult) {
	diag := []string{}
	res = LookupResult{Query: query}
	// Feed /api/lookup-health: which path answered, or why it failed.
	via := "http"
	defer func() {
		if via != "" {
			health.noteLookup(res.OK, via, res.Error)
		}
	}()

	sku := ""
	pageURL := ""
	isSearch := false
	q := strings.TrimSpace(query)
	switch {
	case skuRe.MatchString(q):
		sku = q
		pageURL = baseSite + "/product/" + sku
		diag = append(diag, "Treating input as SKU "+sku)
	case strings.HasPrefix(q, "http://") || strings.HasPrefix(q, "https://"):
		// only acehardware.com URLs are fetchable — the lookup endpoint must
		// not be usable as a generic server-side URL fetcher
		if u, err := url.Parse(q); err != nil || !allowedLookupHost(strings.ToLower(u.Hostname())) {
			res.Error = "Only acehardware.com product URLs can be looked up."
			via = "" // rejected input says nothing about the site
			res.Diagnostics = append(diag, "Rejected non-acehardware.com URL")
			return res
		}
		pageURL = q
		diag = append(diag, "Treating input as a product URL")
	default:
		isSearch = true
		pageURL = baseSite + "/search?query=" + url.QueryEscape(q)
		diag = append(diag, "Treating input as a search phrase")
	}

	// Primary path: drive a real browser. acehardware.com's bot protection
	// serves a raw HTTP client an empty shell page and 401s the price API;
	// a real browser clears the challenge and authorizes the in-page price
	// fetch. This is how the original Mac app (a WKWebView) worked.
	if !lookupForceHTTP() {
		if page, sp, salep, finalURL, ok := lookupViaBrowser(pageURL, isSearch, sku, store, &diag); ok {
			if sku == "" && page.sku != "" {
				sku = page.sku
			}
			assembleResult(&res, sku, finalURL, page, sp, salep, "", "", &diag)
			if res.OK {
				res.Diagnostics = diag
				via = "browser"
				return res
			}
		}
		diag = append(diag, "Falling back to a direct HTTP request")
	}

	// Fallback path: raw HTTP (works when the site isn't challenging us, and
	// in headless/no-browser environments). The whole chain shares one
	// deadline: it can issue a page fetch, a search and two price attempts,
	// and against a site that accepts connections but never answers, each
	// waiting out its own 20s client timeout meant a single SKU could hang
	// for over a minute before the cached copy was offered.
	httpCtx, cancelHTTP := context.WithTimeout(context.Background(), httpFallbackBudget)
	defer cancelHTTP()

	if isSearch {
		found, d := searchForProduct(httpCtx, q)
		diag = append(diag, d...)
		if found == "" {
			res.Error = "Nothing matched \"" + q + "\" on acehardware.com."
			res.Diagnostics = diag
			return res
		}
		pageURL = found
	}
	html, finalURL, ok := fetchProductPage(httpCtx, pageURL, &diag)
	var page *pageProduct
	if ok {
		page = parseJSONLD(html)
		if page != nil {
			diag = append(diag, "Structured product data (JSON-LD) parsed")
			if sku == "" && page.sku != "" {
				sku = page.sku
				diag = append(diag, "Item number from page: "+sku)
			}
		} else {
			diag = append(diag, "No JSON-LD product block on the page — falling back to meta tags")
			page = &pageProduct{}
			if m := ogTitleRe.FindStringSubmatch(html); m != nil {
				page.name = htmlUnescape(m[1])
			} else if m := titleTagRe.FindStringSubmatch(html); m != nil {
				page.name = strings.TrimSpace(htmlUnescape(m[1]))
			}
			if m := ogImageRe.FindStringSubmatch(html); m != nil {
				page.image = m[1]
			}
			if sku == "" {
				if m := skuJSONRe.FindStringSubmatch(html); m != nil {
					sku = m[1]
					diag = append(diag, "Item number from embedded JSON: "+sku)
				}
			}
		}
	}

	if sku == "" {
		res.Error = "Couldn't determine an item number for \"" + query + "\"."
		res.Diagnostics = diag
		return res
	}

	price, sale, apiName, apiImage := fetchStorePrice(httpCtx, sku, store, &diag)
	assembleResult(&res, sku, finalURL, page, price, sale, apiName, apiImage, &diag)
	if !res.OK {
		res.Error = "No product data found for \"" + query + "\"."
	}
	res.Diagnostics = diag
	return res
}

// assembleResult fills a LookupResult from a parsed page plus store prices,
// applying the same precedence rules for both the browser and HTTP paths.
func assembleResult(res *LookupResult, sku, finalURL string, page *pageProduct, price, sale, apiName, apiImage string, diag *[]string) {
	res.SKU = sku
	res.ProductURL = finalURL
	if res.ProductURL == "" && sku != "" {
		res.ProductURL = baseSite + "/product/" + sku
	}
	if page != nil {
		res.Name = strings.TrimSpace(page.name)
		res.Brand = page.brand
		res.Description = page.desc
		res.ListPrice = page.price
		res.ImageURL = cleanImageURL(page.image)
	}
	if res.Name == "" && apiName != "" {
		res.Name = apiName
		*diag = append(*diag, "Product name taken from store API")
	}
	if apiImage != "" {
		// Store API image is authoritative when present (matches the Mac app).
		res.ImageURL = apiImage
		*diag = append(*diag, "Photo taken from the store API (authoritative)")
	}
	if price != "" {
		res.Price = price
	}
	if sale != "" {
		res.SalePrice = sale
	}
	if res.Price == "" && res.ListPrice != "" {
		*diag = append(*diag, "Store-specific price unavailable — using site price. Double-check the price on acehardware.com")
	}
	// SalePrice counts: the warm-tab path treats a sale-price-only payload as
	// a success, and discarding it here would burn the whole HTTP fallback
	// only to report "no product data" with a price in hand.
	res.OK = res.Name != "" || res.Price != "" || res.ListPrice != "" || res.SalePrice != ""
}

// lookupForceHTTP disables the browser path (ACE_LOOKUP_MODE=http), for
// environments where launching a browser is undesirable.
func lookupForceHTTP() bool {
	return strings.EqualFold(os.Getenv("ACE_LOOKUP_MODE"), "http")
}

// searchForProduct runs a site search and returns the first product page URL.
func searchForProduct(ctx context.Context, q string) (string, []string) {
	diag := []string{}
	c := getSession(ctx, false)
	u := baseSite + "/search?query=" + url.QueryEscape(q)
	resp, err := siteGetCtx(ctx, c, u, "")
	if err != nil {
		return "", append(diag, "Search request failed: "+err.Error())
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 6<<20))
	finalURL := resp.Request.URL.String()
	if strings.Contains(finalURL, "/product/") || strings.Contains(finalURL, "/p/") {
		diag = append(diag, "Search redirected straight to the product page")
		return finalURL, diag
	}
	html := string(body)
	if m := prodLinkRe.FindStringSubmatch(html); m != nil {
		diag = append(diag, "Search results page received — using first product link")
		href := m[1]
		if strings.HasPrefix(href, "/") {
			href = baseSite + href
		}
		return href, diag
	}
	if m := skuJSONRe.FindStringSubmatch(html); m != nil {
		diag = append(diag, "Search results had an embedded item number "+m[1])
		return baseSite + "/product/" + m[1], diag
	}
	return "", append(diag, "No product links in the search results")
}

func htmlUnescape(s string) string {
	r := strings.NewReplacer("&amp;", "&", "&lt;", "<", "&gt;", ">", "&quot;", `"`, "&#39;", "'", "&#34;", `"`)
	return r.Replace(s)
}

// allowedLookupHost limits pasted product URLs to acehardware.com (and the
// ACE_BASE_URL test override).
func allowedLookupHost(host string) bool {
	if host == "acehardware.com" || strings.HasSuffix(host, ".acehardware.com") {
		return true
	}
	if bu, err := url.Parse(baseSite); err == nil && strings.EqualFold(host, bu.Hostname()) {
		return true
	}
	return false
}

// allowedImageHost anchors the CDN allowlist: exact domain or a true
// subdomain. A plain suffix match would let evilacehardware.com through.
func allowedImageHost(host string) bool {
	for _, d := range []string{"acehardware.com", "mozu.com", "kibocommerce.com", "cloudfront.net", "scene7.com"} {
		if host == d || strings.HasSuffix(host, "."+d) {
			return true
		}
	}
	return allowedStihlImageHost(host)
}

// imageClient fetches product photos. Deliberately separate from the
// lookup session: the CDN hosts don't need acehardware.com's warmed
// cookies, and sharing the session meant the first thumbnail after a queue
// restore waited on that session's warm-up request.
//
// The host allowlist is re-applied to every redirect hop. Checking only the
// initial URL would leave /api/img a redirect-following fetcher: any AWS
// customer can obtain a *.cloudfront.net name, and a 302 from one could
// otherwise have its response proxied back into the page.
var imageClient = &http.Client{
	Timeout: 20 * time.Second,
	CheckRedirect: func(req *http.Request, via []*http.Request) error {
		if len(via) >= 10 {
			return fmt.Errorf("too many redirects")
		}
		if !allowedImageHost(strings.ToLower(req.URL.Hostname())) {
			return fmt.Errorf("image redirect to disallowed host: %s", req.URL.Hostname())
		}
		return nil
	},
}

// Concurrent renders (a queue rail plus its sheet previews) ask for the
// same photo at once; without this the first paint of a restored queue
// fetched every image several times over.
var (
	imgFlightMu sync.Mutex
	imgFlight   = map[string]chan struct{}{}
)

// pruneImageCache drops cached photos not read for 30 days. The cache lives
// in the OS temp dir and had no eviction at all, so it grew for the life of
// the install. Runs once per process, off the request path.
//
// Deleting inside a shared temp dir deserves care: on Unix os.TempDir() is
// world-writable, so a local user could pre-create our cache directory as a
// symlink to somewhere else and have this walk their target instead. (Not
// reachable on Windows, where %TEMP% is per-user, but the guard is cheap.)
// Entry names come from ReadDir, so they are single path components and
// can't traverse; the directory itself is the only thing worth checking.
func pruneImageCache(dir string) {
	if st, err := os.Lstat(dir); err != nil || st.Mode()&os.ModeSymlink != 0 {
		return
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	cutoff := time.Now().Add(-30 * 24 * time.Hour)
	for _, e := range entries {
		if info, err := e.Info(); err == nil && !info.IsDir() && info.ModTime().Before(cutoff) {
			_ = os.Remove(filepath.Join(dir, e.Name()))
		}
	}
}

// fetchImageCached downloads an image once per session, restricted to
// acehardware.com and its image CDNs.
func fetchImageCached(raw string) ([]byte, string, error) {
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") {
		return nil, "", fmt.Errorf("bad image url")
	}
	host := strings.ToLower(u.Hostname())
	if bu, err2 := url.Parse(baseSite); err2 == nil && strings.EqualFold(u.Host, bu.Host) {
		host = "www.acehardware.com" // ACE_BASE_URL test override
	}
	if !allowedImageHost(host) {
		return nil, "", fmt.Errorf("image host not allowed: %s", host)
	}

	imgCacheMu.Lock()
	if imgCacheDir == "" {
		imgCacheDir = filepath.Join(os.TempDir(), "ace-sign-studio-img")
		_ = os.MkdirAll(imgCacheDir, 0o755)
		go pruneImageCache(imgCacheDir)
	}
	dir := imgCacheDir
	imgCacheMu.Unlock()

	sum := sha1.Sum([]byte(raw))
	base := filepath.Join(dir, hex.EncodeToString(sum[:]))
	readCached := func() ([]byte, string, bool) {
		data, err := os.ReadFile(base)
		if err != nil {
			return nil, "", false
		}
		// No usable content type means the .ct sidecar write was lost (crash
		// between the two writes): serving an explicit empty Content-Type
		// suppresses browser sniffing and the photo renders broken forever.
		// Treat it as a miss so the re-download rewrites both files.
		ctype, _ := os.ReadFile(base + ".ct")
		if len(ctype) == 0 {
			return nil, "", false
		}
		return data, string(ctype), true
	}
	if data, ctype, ok := readCached(); ok {
		return data, ctype, nil
	}

	// Coalesce concurrent misses for the same photo onto one download.
	imgFlightMu.Lock()
	if wait, busy := imgFlight[base]; busy {
		imgFlightMu.Unlock()
		<-wait
		if data, ctype, ok := readCached(); ok {
			return data, ctype, nil
		}
	} else {
		done := make(chan struct{})
		imgFlight[base] = done
		imgFlightMu.Unlock()
		defer func() {
			imgFlightMu.Lock()
			delete(imgFlight, base)
			imgFlightMu.Unlock()
			close(done)
		}()
	}

	resp, err := siteGet(imageClient, raw, "")
	if err != nil {
		return nil, "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, "", fmt.Errorf("image fetch HTTP %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, 20<<20))
	if err != nil {
		return nil, "", err
	}
	ctype := resp.Header.Get("Content-Type")
	if ctype == "" {
		ctype = "image/jpeg"
	}
	// Content type first: readCached treats data-without-.ct as a miss, so
	// this order keeps a reader that races the two writes self-correcting.
	_ = os.WriteFile(base+".ct", []byte(ctype), 0o644)
	_ = os.WriteFile(base, data, 0o644)
	return data, ctype, nil
}
