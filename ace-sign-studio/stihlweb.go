package main

// stihlusa.com: product photos and promotions for STIHL lookups.
//
// stihlusa.com has one page per machine family (MS 271 covers its 18" and
// 20" setups). Each page's structured data (JSON-LD) carries the photo and,
// per setup, the STIHL part number and today's price on the site — when
// that price is below MSRP, STIHL is running a promotion and the sign
// honors it.
//
// Pages are found through the site's sitemap (cached a week) by the model
// in their address ("…/p/chainsaws-ms-271-gasoline-chainsaw-1027150"). Page
// answers are cached for 6 hours on disk, so promotions stay current while
// a busy day's lookups don't refetch the same page. The photo itself goes
// through the app's image cache like every other product photo.
//
// Everything here is best effort: when stihlusa.com can't be reached the
// lookup still answers from the STIHL catalog, with the Ace photo.

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/chromedp/chromedp"
)

var stihlSite = "https://www.stihlusa.com"

func init() {
	if v := os.Getenv("ACE_STIHL_BASE_URL"); v != "" {
		stihlSite = strings.TrimRight(v, "/")
	}
}

const (
	stihlSitemapMaxAge = 7 * 24 * time.Hour
	stihlPageMaxAge    = 6 * time.Hour
	stihlWebBudget     = 10 * time.Second
)

type stihlPageModel struct {
	SKU   string  `json:"sku"` // normalized part number
	Name  string  `json:"name,omitempty"`
	Price float64 `json:"price,omitempty"`
}

type stihlPageInfo struct {
	At     time.Time        `json:"at"`
	Name   string           `json:"name,omitempty"`
	Image  string           `json:"image,omitempty"`
	Models []stihlPageModel `json:"models,omitempty"`
	Failed bool             `json:"failed,omitempty"`
}

type stihlWebCache struct {
	SitemapAt time.Time                 `json:"sitemapAt"`
	Pages     []string                  `json:"pages"`
	Info      map[string]*stihlPageInfo `json:"info"`
}

var (
	stihlWebMu     sync.Mutex
	stihlWeb       *stihlWebCache
	stihlWebClient = &http.Client{Timeout: 12 * time.Second}
)

func stihlWebCachePath() (string, error) {
	dir, err := configDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "stihlusa-cache.json"), nil
}

// loadStihlWeb returns the cache; callers hold stihlWebMu.
func loadStihlWeb() *stihlWebCache {
	if stihlWeb != nil {
		return stihlWeb
	}
	stihlWeb = &stihlWebCache{Info: map[string]*stihlPageInfo{}}
	if p, err := stihlWebCachePath(); err == nil {
		if data, err := os.ReadFile(p); err == nil {
			var c stihlWebCache
			if json.Unmarshal(data, &c) == nil {
				if c.Info == nil {
					c.Info = map[string]*stihlPageInfo{}
				}
				stihlWeb = &c
			}
		}
	}
	return stihlWeb
}

func saveStihlWeb() {
	stihlWebMu.Lock()
	data, err := json.Marshal(stihlWeb)
	stihlWebMu.Unlock()
	if err != nil {
		return
	}
	if p, err := stihlWebCachePath(); err == nil {
		if os.WriteFile(p+".tmp", data, 0o644) == nil {
			_ = os.Rename(p+".tmp", p)
		}
	}
}

// stihlGet fetches a stihlusa.com page as a browser would. When the site
// turns a plain request away (bot protection), the app's headless browser
// loads it instead — the same way acehardware.com lookups work.
func stihlGet(ctx context.Context, rawURL string, diag *[]string) (string, error) {
	req, err := http.NewRequestWithContext(ctx, "GET", rawURL, nil)
	if err != nil {
		return "", err
	}
	setBrowserHeaders(req, "")
	resp, err := stihlWebClient.Do(req)
	if err == nil {
		defer resp.Body.Close()
		body, rerr := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
		if rerr == nil && resp.StatusCode == http.StatusOK && len(body) > 200 {
			return string(body), nil
		}
		if rerr == nil {
			err = fmt.Errorf("HTTP %d", resp.StatusCode)
		} else {
			err = rerr
		}
	}
	if lookupForceHTTP() {
		return "", err
	}
	*diag = append(*diag, fmt.Sprintf("stihlusa.com refused a direct request (%v) — loading it in the browser", err))
	base, berr := ensureBrowser()
	if berr != nil {
		return "", berr
	}
	noteLookup()
	tab, cancel := chromedp.NewContext(base)
	defer cancel()
	tctx, tcancel := context.WithTimeout(tab, 20*time.Second)
	defer tcancel()
	var html string
	if err := chromedp.Run(tctx, chromedp.Navigate(rawURL), chromedp.OuterHTML("html", &html, chromedp.ByQuery)); err != nil {
		return "", err
	}
	return html, nil
}

var sitemapLocRe = regexp.MustCompile(`<loc>\s*([^<\s]+/p/[^<\s]+)\s*</loc>`)

// stihlPagesFor lists the product pages whose address names the model.
func stihlPagesFor(ctx context.Context, model string, diag *[]string) []string {
	stihlWebMu.Lock()
	c := loadStihlWeb()
	fresh := time.Since(c.SitemapAt) < stihlSitemapMaxAge && len(c.Pages) > 0
	pages := c.Pages
	stihlWebMu.Unlock()
	if !fresh {
		body, err := stihlGet(ctx, stihlSite+"/sitemap.xml", diag)
		if err != nil {
			*diag = append(*diag, "Couldn't read the stihlusa.com product list: "+err.Error())
		} else {
			var found []string
			seen := map[string]bool{}
			for _, m := range sitemapLocRe.FindAllStringSubmatch(body, -1) {
				u := m[1]
				// keep tests' mock host: rebase the path onto stihlSite
				if pu, err := url.Parse(u); err == nil {
					u = stihlSite + pu.Path
				}
				if !seen[u] {
					seen[u] = true
					found = append(found, u)
				}
			}
			if len(found) > 0 {
				pages = found
				stihlWebMu.Lock()
				c.Pages, c.SitemapAt = found, time.Now()
				stihlWebMu.Unlock()
				go saveStihlWeb()
			}
		}
	}
	f := strings.Fields(strings.ToLower(model))
	if len(f) != 2 {
		return nil
	}
	needle := "-" + f[0] + "-" + f[1] + "-"
	var out []string
	for _, p := range pages {
		slug := strings.ToLower(p[strings.LastIndex(p, "/")+1:])
		if strings.Contains("-"+slug, needle) {
			out = append(out, p)
		}
	}
	return out
}

// parseStihlPage reads a product page's JSON-LD: name, photo, and each
// setup's part number and price on the site. The page may describe its
// setups as the Product itself, as "model" / "hasVariant" entries, or inside
// an "@graph"; offers may be one offer, a list, or an AggregateOffer.
// Where the same part number shows more than one price, the lowest wins
// (a promotion is the lower one).
func parseStihlPage(html string) *stihlPageInfo {
	info := &stihlPageInfo{At: time.Now()}
	idx := map[string]int{}
	add := func(sku, name string, price float64) {
		if sku == "" {
			return
		}
		if i, ok := idx[sku]; ok {
			pm := &info.Models[i]
			if price > 0 && (pm.Price == 0 || price < pm.Price) {
				pm.Price = price
			}
			if pm.Name == "" {
				pm.Name = name
			}
			return
		}
		idx[sku] = len(info.Models)
		info.Models = append(info.Models, stihlPageModel{SKU: sku, Name: name, Price: price})
	}
	var walk func(v any, depth int)
	walk = func(v any, depth int) {
		if depth > 6 {
			return
		}
		switch n := v.(type) {
		case []any:
			for _, x := range n {
				walk(x, depth+1)
			}
		case map[string]any:
			if g, ok := n["@graph"]; ok {
				walk(g, depth+1)
			}
			t := typeString(n["@type"])
			if t != "Product" && t != "ProductGroup" && t != "ProductModel" && depth > 0 && n["sku"] == nil && n["mpn"] == nil {
				return
			}
			if t == "Product" || t == "ProductGroup" {
				if info.Name == "" {
					info.Name = stringish(n["name"])
				}
				if info.Image == "" {
					info.Image = firstImage(n["image"])
				}
			}
			sku := stihlNorm(stringish(n["sku"]))
			if sku == "" {
				sku = stihlNorm(stringish(n["mpn"]))
			}
			if sku != "" {
				add(sku, stringish(n["name"]), stihlOfferPrice(n["offers"]))
			}
			for _, k := range []string{"model", "hasVariant"} {
				if sub, ok := n[k]; ok {
					walk(sub, depth+1)
				}
			}
		}
	}
	for _, m := range jsonLDRe.FindAllStringSubmatch(html, -1) {
		var node any
		if json.Unmarshal([]byte(strings.TrimSpace(m[1])), &node) != nil {
			continue
		}
		walk(node, 0)
	}
	if info.Image == "" {
		if m := ogImageRe.FindStringSubmatch(html); m != nil {
			info.Image = m[1]
		}
	}
	if info.Image != "" && strings.HasPrefix(info.Image, "/") {
		info.Image = stihlSite + info.Image
	}
	return info
}

// stihlOfferPrice: the lowest price in an offers value (one offer, a list of
// offers, or an AggregateOffer's lowPrice).
func stihlOfferPrice(v any) float64 {
	best := 0.0
	take := func(x any) {
		p, err := strconv.ParseFloat(strings.TrimPrefix(strings.TrimSpace(stringish(x)), "$"), 64)
		if err == nil && p > 0 && (best == 0 || p < best) {
			best = p
		}
	}
	switch o := v.(type) {
	case []any:
		for _, x := range o {
			if p := stihlOfferPrice(x); p > 0 && (best == 0 || p < best) {
				best = p
			}
		}
	case map[string]any:
		take(o["price"])
		take(o["lowPrice"])
		if ps, ok := o["priceSpecification"]; ok {
			switch q := ps.(type) {
			case map[string]any:
				take(q["price"])
			case []any:
				for _, x := range q {
					if mm, ok := x.(map[string]any); ok {
						take(mm["price"])
					}
				}
			}
		}
		if inner, ok := o["offers"]; ok {
			if p := stihlOfferPrice(inner); p > 0 && (best == 0 || p < best) {
				best = p
			}
		}
	}
	return best
}

func stihlPage(ctx context.Context, pageURL string, diag *[]string) *stihlPageInfo {
	stihlWebMu.Lock()
	c := loadStihlWeb()
	cached := c.Info[pageURL]
	stihlWebMu.Unlock()
	if cached != nil && time.Since(cached.At) < stihlPageMaxAge {
		return cached
	}
	html, err := stihlGet(ctx, pageURL, diag)
	if err != nil {
		*diag = append(*diag, "Couldn't load "+pageURL+": "+err.Error())
		if cached != nil {
			return cached // an older answer beats none
		}
		return nil
	}
	info := parseStihlPage(html)
	stihlWebMu.Lock()
	c.Info[pageURL] = info
	stihlWebMu.Unlock()
	go saveStihlWeb()
	return info
}

type stihlWebAnswer struct {
	Page   string
	Image  string
	Prices map[string]float64 // normalized part number -> price on stihlusa.com
	Names  map[string]string  // normalized part number -> the site's name for it
}

// stihlWebFor reads the stihlusa.com pages for a lookup's model (up to 4)
// and merges their prices. The photo comes from the page that lists the
// looked-up part number (or one of the setups' part numbers), else the
// first page.
func stihlWebFor(m *stihlMatch, diag *[]string) *stihlWebAnswer {
	c := getStihl()
	model := c.base(m.model)
	if model == "" && m.item != nil {
		model = stihlModelKey(m.item.Desc)
	}
	if model == "" {
		return nil // parts and accessories have no stihlusa.com product page
	}
	ctx, cancel := context.WithTimeout(context.Background(), stihlWebBudget)
	defer cancel()
	pages := stihlPagesFor(ctx, model, diag)
	if len(pages) == 0 {
		*diag = append(*diag, "No stihlusa.com page found for "+model)
		return nil
	}
	var want []string
	if m.item != nil {
		want = append(want, m.item.PN)
	}
	if md, ok := c.models[m.model]; ok {
		for _, cf := range md.Configs {
			want = append(want, cf.PN)
		}
	}
	out := &stihlWebAnswer{Prices: map[string]float64{}, Names: map[string]string{}}
	best := -1 // how well the photo's page matches: 2 the item, 1 a setup
	for i, p := range pages {
		if i >= 4 || ctx.Err() != nil {
			break
		}
		info := stihlPage(ctx, p, diag)
		if info == nil {
			continue
		}
		score := 0
		for _, pm := range info.Models {
			if pm.Price > 0 {
				if old, ok := out.Prices[pm.SKU]; !ok || pm.Price < old {
					out.Prices[pm.SKU] = pm.Price
				}
			}
			if pm.Name != "" {
				out.Names[pm.SKU] = pm.Name
			}
			for j, w := range want {
				if c.samePN(pm.SKU, w) {
					if j == 0 && m.item != nil {
						score = 2
					} else if score < 1 {
						score = 1
					}
				}
			}
		}
		if score > best {
			best = score
			out.Page, out.Image = p, info.Image
		}
	}
	if best < 0 {
		return nil
	}
	return out
}

// sitePriceFor finds the stihlusa.com price for one setup: listed under its
// own part number, under the older part number Ace still uses for the same
// saw and bar, or (when the site names no part number we know) under a site
// setup whose name gives the same saw variant and bar length.
func (w *stihlWebAnswer) sitePriceFor(c *stihlCatalog, model string, s StihlSetup, all []StihlSetup) float64 {
	// The site can list the same saw and bar twice: the part number Ace
	// stocks (MS 271 18" = 11412000681, Ace SKU 7027315, on promo) and the
	// price file's newer one (11412000841, a Hexa-chain version at full
	// price). The sign prints the Ace SKU, so the lowest of those prices
	// wins: the promo on the saw the store stocks shows (Cody, 2026-12-08).
	best := 0.0
	for sku, p := range w.Prices {
		if p > 0 && c.samePN(sku, s.PN) && (best == 0 || p < best) {
			best = p
		}
	}
	if best > 0 {
		return best
	}
	b := barInRe.FindStringSubmatch(s.BarLen + " ")
	if b == nil {
		return 0
	}
	// only when exactly one of this saw's setups has that bar length
	n := 0
	for _, o := range all {
		if ob := barInRe.FindStringSubmatch(o.BarLen + " "); ob != nil && ob[1] == b[1] {
			n++
		}
	}
	if n != 1 {
		return 0
	}
	variant := variantSet(strings.TrimSpace(strings.TrimPrefix(model, c.base(model))))
	found, hits := 0.0, 0
	for sku, p := range w.Prices {
		if _, known := c.items[sku]; known || c.pnAlias[sku] != "" {
			continue // a part number we know belongs to some other setup
		}
		name := w.Names[sku]
		nb := barInRe.FindStringSubmatch(name)
		if nb == nil || nb[1] != b[1] || stihlModelKey(name) != c.base(model) {
			continue
		}
		if variantSet(stihlVariant(name)) != variant {
			continue
		}
		found, hits = p, hits+1
	}
	if hits == 1 {
		return found
	}
	return 0
}

// applyStihlWeb adds the stihlusa.com photo and any promotion to a STIHL
// lookup answer. A promotion is a site price below MSRP; it fills in as the
// sale price, so every sign type treats it like an acehardware.com sale.
func applyStihlWeb(res *LookupResult, m *stihlMatch) {
	w := stihlWebFor(m, &res.Diagnostics)
	if w == nil {
		return
	}
	applyStihlWebAnswer(res, m, w)
}

func applyStihlWebAnswer(res *LookupResult, m *stihlMatch, w *stihlWebAnswer) {
	res.Stihl.PageURL = w.Page
	if w.Image != "" {
		res.ImageURL = w.Image
		res.Diagnostics = append(res.Diagnostics, "Photo from stihlusa.com")
	}
	c := getStihl()
	promoFor := func(s StihlSetup) float64 {
		if p := w.sitePriceFor(c, m.model, s, res.Stihl.Setups); s.MSRP > 0 && p > 0 && p < s.MSRP-0.005 {
			return p
		}
		return 0
	}
	// stihlusa.com often shows a price only for the bar length it selects by
	// default. When the setups it does price agree on one dollar amount off,
	// the setups it shows no price for get the same amount off (Cody,
	// 2026-12-08).
	off, offOK, seen := 0.0, true, false
	var unpriced []int
	for i := range res.Stihl.Setups {
		s := &res.Stihl.Setups[i]
		site := w.sitePriceFor(c, m.model, *s, res.Stihl.Setups)
		if site <= 0 {
			unpriced = append(unpriced, i)
			continue
		}
		d := 0.0
		if p := promoFor(*s); p > 0 {
			s.Promo = p
			d = s.MSRP - p
			res.Diagnostics = append(res.Diagnostics, fmt.Sprintf("stihlusa.com promotion: %s %s $%.2f (MSRP $%.2f)", res.Stihl.ModelName, s.Label, p, s.MSRP))
		}
		if !seen {
			off, seen = d, true
		} else if math.Abs(d-off) > 0.005 {
			offOK = false // the site prices the bar lengths differently
		}
	}
	if offOK && off > 0 && len(unpriced) < len(res.Stihl.Setups) {
		for _, i := range unpriced {
			s := &res.Stihl.Setups[i]
			if s.MSRP-off > 0 {
				s.Promo = math.Round((s.MSRP-off)*100) / 100
				res.Diagnostics = append(res.Diagnostics, fmt.Sprintf("stihlusa.com shows no price for %s %s: same $%.2f off as the other bar length → $%.2f", res.Stihl.ModelName, s.Label, off, s.Promo))
			}
		}
	}
	one := StihlSetup{PN: res.Stihl.PN, MSRP: res.Stihl.MSRP}
	if one.PN == "" && len(res.Stihl.Setups) > 0 {
		one = res.Stihl.Setups[0]
	} else {
		for _, s := range res.Stihl.Setups {
			if c.samePN(s.PN, one.PN) {
				one.BarLen = s.BarLen
			}
		}
	}
	p := promoFor(one)
	if p == 0 {
		for _, s := range res.Stihl.Setups {
			if s.Promo > 0 && c.samePN(s.PN, one.PN) {
				p = s.Promo
			}
		}
	}
	if p > 0 {
		res.Stihl.Promo = p
		res.SalePrice = fmtMoney2(p)
	}
}

// allowedStihlImageHost: stihlusa.com's own media (and the test mock).
func allowedStihlImageHost(host string) bool {
	if host == "stihlusa.com" || strings.HasSuffix(host, ".stihlusa.com") {
		return true
	}
	if su, err := url.Parse(stihlSite); err == nil && strings.EqualFold(host, su.Hostname()) {
		return true
	}
	return false
}
