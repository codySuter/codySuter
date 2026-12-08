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
// setup's part number and price on the site.
func parseStihlPage(html string) *stihlPageInfo {
	info := &stihlPageInfo{At: time.Now()}
	for _, m := range jsonLDRe.FindAllStringSubmatch(html, -1) {
		var node map[string]any
		if json.Unmarshal([]byte(strings.TrimSpace(m[1])), &node) != nil {
			continue
		}
		if typeString(node["@type"]) != "Product" {
			continue
		}
		info.Name = stringish(node["name"])
		info.Image = firstImage(node["image"])
		addModel := func(v any) {
			mm, ok := v.(map[string]any)
			if !ok {
				return
			}
			sku := stihlNorm(stringish(mm["sku"]))
			if sku == "" {
				sku = stihlNorm(stringish(mm["mpn"]))
			}
			if sku == "" {
				return
			}
			pm := stihlPageModel{SKU: sku, Name: stringish(mm["name"])}
			if off, ok := mm["offers"].(map[string]any); ok {
				pm.Price, _ = strconv.ParseFloat(stringish(off["price"]), 64)
			}
			info.Models = append(info.Models, pm)
		}
		switch ms := node["model"].(type) {
		case []any:
			for _, v := range ms {
				addModel(v)
			}
		case map[string]any:
			addModel(ms)
		}
		if vs, ok := node["hasVariant"].([]any); ok {
			for _, v := range vs {
				addModel(v)
			}
		}
		break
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
}

// stihlWebFor finds the stihlusa.com page for a lookup: the page that lists
// the looked-up part number, else the first page for its model.
func stihlWebFor(m *stihlMatch, diag *[]string) *stihlWebAnswer {
	model := getStihl().base(m.model)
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
	want := ""
	if m.item != nil {
		want = stihlNorm(m.item.PN)
	}
	var first *stihlWebAnswer
	for i, p := range pages {
		if i >= 4 || ctx.Err() != nil {
			break
		}
		info := stihlPage(ctx, p, diag)
		if info == nil {
			continue
		}
		a := &stihlWebAnswer{Page: p, Image: info.Image, Prices: map[string]float64{}}
		has := false
		for _, pm := range info.Models {
			if pm.Price > 0 {
				a.Prices[pm.SKU] = pm.Price
			}
			if pm.SKU == want {
				has = true
			}
		}
		if has || want == "" {
			return a
		}
		if first == nil {
			first = a
		}
	}
	return first
}

// applyStihlWeb adds the stihlusa.com photo and any promotion to a STIHL
// lookup answer. A promotion is a site price below MSRP; it fills in as the
// sale price, so every sign type treats it like an acehardware.com sale.
func applyStihlWeb(res *LookupResult, m *stihlMatch) {
	w := stihlWebFor(m, &res.Diagnostics)
	if w == nil {
		return
	}
	res.Stihl.PageURL = w.Page
	if w.Image != "" {
		res.ImageURL = w.Image
		res.Diagnostics = append(res.Diagnostics, "Photo from stihlusa.com")
	}
	promoFor := func(pn string, msrp float64) float64 {
		if p, ok := w.Prices[stihlNorm(pn)]; ok && msrp > 0 && p > 0 && p < msrp-0.005 {
			return p
		}
		return 0
	}
	for i := range res.Stihl.Setups {
		s := &res.Stihl.Setups[i]
		if p := promoFor(s.PN, s.MSRP); p > 0 {
			s.Promo = p
			res.Diagnostics = append(res.Diagnostics, fmt.Sprintf("stihlusa.com promotion: %s %s $%.2f (MSRP $%.2f)", res.Stihl.ModelName, s.Label, p, s.MSRP))
		}
	}
	pn := res.Stihl.PN
	msrp := res.Stihl.MSRP
	if pn == "" && len(res.Stihl.Setups) > 0 {
		pn, msrp = res.Stihl.Setups[0].PN, res.Stihl.Setups[0].MSRP
	}
	if p := promoFor(pn, msrp); p > 0 {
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
