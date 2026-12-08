package main

// STIHL catalog: the store sells STIHL at STIHL's MSRP, so STIHL items are
// priced from STIHL's own price file instead of acehardware.com.
//
// The catalog ships inside the exe (stihldata/catalog.json.gz, built by
// tools/build_stihl.py from the dealer price file, the SKU master list, the
// dealer support manual and the bar & chain guide). It holds MSRP only:
// the dealer price column is dropped when the file is built, and again when
// staff import a newer price file from Settings — dealer cost never reaches
// the app, a sign, or the repository.
//
// A lookup can name a STIHL item by Ace SKU, STIHL part number (any
// spacing, with or without the US suffix), UPC, or model ("MS 271"). The
// answer carries everything the STIHL sign needs: a price per setup (bar
// length, kit), the bar and chain each setup ships with and their own
// prices, accessories that fit, and — for a bar, chain or attachment — the
// machines it fits. Photos and promotions come from stihlusa.com
// (stihlweb.go).

import (
	"bytes"
	"compress/gzip"
	_ "embed"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

//go:embed stihldata/catalog.json.gz
var stihlBundledGz []byte

type stihlItem struct {
	PN     string  `json:"pn"`
	Desc   string  `json:"desc"`
	MSRP   float64 `json:"msrp,omitempty"`
	UPC    string  `json:"upc,omitempty"`
	Ace    string  `json:"ace,omitempty"`
	Cat    string  `json:"cat,omitempty"`
	Name   string  `json:"name,omitempty"`   // Ace's customer-facing description
	Status string  `json:"status,omitempty"` // Ace item status: A active, C closeout, N new
	Repl   string  `json:"repl,omitempty"`   // Ace replacement SKU
	UPCs   []string
	Mkt    string // chain marketing number (13RM 100R)
}

type stihlConfig struct {
	PN       string  `json:"pn"`
	Label    string  `json:"label"`
	MSRP     float64 `json:"msrp"`
	BarLen   string  `json:"barLen"`
	Bar      string  `json:"bar"`
	Scabbard string  `json:"scabbard"`
	Chain    string  `json:"chain"`
	ChainPn  string  `json:"chainPn"`
	Src      string  `json:"src"`
	Ace      string  `json:"-"` // Ace SKU from the SKU list when the price file's part has none
}

type stihlModel struct {
	Name     string        `json:"name"`
	Configs  []stihlConfig `json:"configs"`
	Specs    []string      `json:"specs"`
	Includes string        `json:"includes"`
}

type stihlGroup struct {
	Title  string   `json:"title"`
	Models []string `json:"models"`
	Items  []string `json:"items"`
}

type stihlCatalogFile struct {
	Built      string                `json:"built"`
	Items      [][]any               `json:"items"`
	Categories map[string]string     `json:"categories"`
	Models     map[string]stihlModel `json:"models"`
	Groups     []stihlGroup          `json:"groups"`
	BarModels  map[string][]string   `json:"barModels"`
	BarLoops   map[string][]string   `json:"barLoops"`
	// machines on Ace's SKU list under an older part number than the
	// price file's: [STIHL part, Ace SKU, Ace name, status]
	AceMachines [][]string `json:"aceMachines"`
}

type stihlCatalog struct {
	built, pricesFrom string
	imported          bool
	items             map[string]*stihlItem // by normalized part number
	byUPC             map[string]*stihlItem
	byAce             map[string]*stihlItem
	cats              map[string]string
	models            map[string]stihlModel // by model key "MS 271"
	groups            []stihlGroup
	barModels         map[string][]string
	barLoops          map[string][]string
	baseOf            map[string]string   // "MS 251 C-BE" -> "MS 251"
	variantsOf        map[string][]string // "MS 251" -> ["MS 251", "MS 251 C-BE"]
	// pnAlias: the part number Ace (and stihlusa.com) still use for a saw
	// setup -> the price file's newer part number for the same saw, variant
	// and bar ("11412000682" -> "11412000860", MS 271 20")
	pnAlias map[string]string
}

var (
	stihlMu  sync.RWMutex
	stihlCat *stihlCatalog
)

// stihlNorm is the part-number key: letters and digits only, upper case,
// without the trailing US market suffix ("1141 200 0841 US" -> 11412000841).
func stihlNorm(pn string) string {
	var b strings.Builder
	for _, r := range strings.ToUpper(pn) {
		if (r >= '0' && r <= '9') || (r >= 'A' && r <= 'Z') {
			b.WriteRune(r)
		}
	}
	k := b.String()
	if strings.HasSuffix(k, "US") && len(k) > 11 {
		k = k[:len(k)-2]
	}
	return k
}

// aceSkuNorm: the SKU list writes Ace SKUs with a trailing letter
// (7027304D); acehardware.com and the sign use the digits.
func aceSkuNorm(s string) string {
	s = strings.TrimSpace(strings.ToUpper(s))
	return strings.TrimRight(s, "ABCDEFGHIJKLMNOPQRSTUVWXYZ")
}

func anyStr(v any) string {
	switch t := v.(type) {
	case string:
		return t
	case float64:
		return strconv.FormatFloat(t, 'f', -1, 64)
	}
	return ""
}

func anyNum(v any) float64 {
	if f, ok := v.(float64); ok {
		return f
	}
	return 0
}

func loadStihlFile(gz []byte) (*stihlCatalogFile, error) {
	zr, err := gzip.NewReader(bytes.NewReader(gz))
	if err != nil {
		return nil, err
	}
	defer zr.Close()
	var f stihlCatalogFile
	if err := json.NewDecoder(zr).Decode(&f); err != nil {
		return nil, err
	}
	return &f, nil
}

func newStihlCatalog(f *stihlCatalogFile) *stihlCatalog {
	c := &stihlCatalog{
		built:     f.Built,
		items:     map[string]*stihlItem{},
		byUPC:     map[string]*stihlItem{},
		byAce:     map[string]*stihlItem{},
		cats:      f.Categories,
		models:    f.Models,
		groups:    f.Groups,
		barModels: f.BarModels,
		barLoops:  f.BarLoops,
	}
	c.pricesFrom = "STIHL price file bundled with the app (" + f.Built + ")"
	for _, row := range f.Items {
		if len(row) < 11 {
			continue
		}
		it := &stihlItem{
			PN: anyStr(row[0]), Desc: anyStr(row[1]), MSRP: anyNum(row[2]), UPC: anyStr(row[3]),
			Ace: aceSkuNorm(anyStr(row[4])), Cat: anyStr(row[5]), Name: anyStr(row[6]), Status: anyStr(row[7]),
			Repl: aceSkuNorm(anyStr(row[8])), Mkt: anyStr(row[10]),
		}
		if x := strings.Fields(anyStr(row[9])); len(x) > 0 {
			it.UPCs = x
		}
		c.add(it)
	}
	c.splitVariants()
	c.fillAceSkus(f.AceMachines)
	return c
}

var barInRe = regexp.MustCompile(`(\d{2})\s?(?:in\.|")`)

func variantSet(v string) string {
	f := strings.Fields(v)
	sort.Strings(f)
	return strings.Join(f, " ")
}

// fillAceSkus gives a setup the Ace SKU Ace stocks it under when the price
// file's (newer) part number has none on the SKU list: same saw, same
// variant, same bar length, and only when exactly one active Ace item fits.
// The same match records the older part number as an alias of the setup, so
// a stihlusa.com price listed under it still finds the setup.
func (c *stihlCatalog) fillAceSkus(list [][]string) {
	type cand struct{ pn, ace, model, variant, bar string }
	var cands []cand
	for _, r := range list {
		if len(r) < 4 || r[1] == "" {
			continue
		}
		name := r[2]
		low := strings.ToLower(name)
		if strings.Contains(low, "kit") || strings.Contains(low, "powerhead") {
			continue
		}
		mk := stihlModelKey(strings.TrimSpace(strings.TrimPrefix(strings.TrimPrefix(name, "STIHL "), "Farm Boss ")))
		if mk == "" {
			if m := stihlModelLooseRe.FindStringSubmatch(name); m != nil {
				mk = strings.ToUpper(m[1]) + " " + m[2]
			}
		}
		b := barInRe.FindStringSubmatch(name)
		if mk == "" || b == nil {
			continue
		}
		cands = append(cands, cand{stihlNorm(r[0]), aceSkuNorm(r[1]), mk, variantSet(stihlVariant(name)), b[1]})
	}
	if c.pnAlias == nil {
		c.pnAlias = map[string]string{}
	}
	for key, md := range c.models {
		base := c.base(key)
		v := variantSet(strings.TrimSpace(strings.TrimPrefix(key, base)))
		for i, cf := range md.Configs {
			b := barInRe.FindStringSubmatch(cf.BarLen + " ")
			if b == nil {
				continue
			}
			var hits []cand
			aces := map[string]bool{}
			for _, cd := range cands {
				if cd.model == base && cd.variant == v && cd.bar == b[1] {
					hits = append(hits, cd)
					aces[cd.ace] = true
				}
			}
			if len(aces) != 1 {
				continue
			}
			own := stihlNorm(cf.PN)
			for _, h := range hits {
				// a part number still in the price file is its own item, not an alias
				if _, listed := c.items[h.pn]; h.pn != "" && h.pn != own && !listed {
					c.pnAlias[h.pn] = own
				}
			}
			if it, ok := c.items[own]; ok && it.Ace != "" {
				continue
			}
			md.Configs[i].Ace = hits[0].ace
		}
		c.models[key] = md
	}
}

// samePN: a and b name the same saw setup, directly or through an alias.
func (c *stihlCatalog) samePN(a, b string) bool {
	a, b = stihlNorm(a), stihlNorm(b)
	if a == "" || b == "" {
		return false
	}
	return a == b || c.pnAlias[a] == b || c.pnAlias[b] == a
}

/* ---------- one model per saw ----------

The dealer manual groups a model line together ("MS 251" holds the MS 251
and the MS 251 C-BE; "MS 194" holds the T and C-E saws). Those are
different saws with their own Ace SKUs, so each variant becomes its own
model here and gets its own sign (Cody, 2026-12-08). Kits of one tool
("SET", with battery and charger) stay on the tool's sign. */

var variantTokRe = regexp.MustCompile(`^[A-Z]{1,3}(?:-[A-Z]{1,3})*$`)

// stihlVariant reads the variant code out of a price-file description:
// "MS 251 C-BE Z Chainsaw" -> "C-BE", "MS 194 T-Z ..." -> "T",
// "MS 462 C-M RZ ..." -> "C-M R", "MS 251-Z ..." -> "", "FSA 80 R SET ..." -> "R".
func stihlVariant(desc string) string {
	m := stihlModelLooseRe.FindStringSubmatchIndex(desc)
	if m == nil {
		return ""
	}
	rest := strings.ToUpper(desc[m[1]:])
	rest = strings.TrimLeft(rest, "0123456789.") // "FSA 80.0 R" decimal
	rest = strings.ReplaceAll(rest, ",", " ")
	var out []string
	for _, tok := range strings.Fields(strings.TrimLeft(rest, " -")) {
		switch {
		case tok == "Z" || tok == "(USA)" || tok == "(US)":
			continue
		case tok == "RZ":
			out = append(out, "R")
			continue
		case strings.HasSuffix(tok, "-RZ"):
			out = append(out, strings.TrimSuffix(tok, "-RZ"), "R")
			continue
		case strings.HasSuffix(tok, "-Z"):
			tok = strings.TrimSuffix(tok, "-Z")
		}
		if tok == "SET" || tok == "PLUS" || !variantTokRe.MatchString(tok) {
			break
		}
		out = append(out, tok)
	}
	return strings.Join(out, " ")
}

func (c *stihlCatalog) splitVariants() {
	c.baseOf = map[string]string{}
	c.variantsOf = map[string][]string{}
	split := map[string]stihlModel{}
	for k, md := range c.models {
		groups := map[string][]stihlConfig{}
		var order []string
		for _, cf := range md.Configs {
			v := ""
			if it, ok := c.items[stihlNorm(cf.PN)]; ok {
				v = stihlVariant(it.Desc)
			}
			if _, seen := groups[v]; !seen {
				order = append(order, v)
			}
			groups[v] = append(groups[v], cf)
		}
		if len(order) <= 1 && (len(order) == 0 || order[0] == "") {
			split[k] = md
			c.baseOf[k] = k
			c.variantsOf[k] = []string{k}
			continue
		}
		sort.Strings(order) // the plain saw ("") first
		for _, v := range order {
			key := strings.TrimSpace(k + " " + v)
			nm := md
			nm.Configs = nil
			for _, cf := range groups[v] {
				// the label no longer needs the variant: "C-BE 18\"" -> "18\"",
				// "C-M RZ 3/8 in. R STIHL M-Troni Chain" -> "20\""
				if v != "" {
					cf.Label = variantLabel(cf, v)
				}
				nm.Configs = append(nm.Configs, cf)
			}
			dedupeLabels(nm.Configs)
			// the manual's name may belong to another variant of the line
			if v != "" && !strings.Contains(strings.ToUpper(md.Name), " "+v) {
				nm.Name = key
			} else if v == "" && md.Name != k && !strings.HasPrefix(strings.ToUpper(md.Name), k+" ") {
				nm.Name = k
			} else if v == "" {
				// "MS 194 C-E" named the line; the plain saw is just "MS 194"
				rest := strings.TrimSpace(strings.TrimPrefix(md.Name, k))
				if rest != "" && variantTokRe.MatchString(strings.Fields(rest)[0]) {
					nm.Name = k
				}
			}
			split[key] = nm
			c.baseOf[key] = k
			c.variantsOf[k] = append(c.variantsOf[k], key)
		}
	}
	c.models = split
}

func variantLabel(cf stihlConfig, v string) string {
	drop := map[string]bool{"Z": true, "RZ": true}
	for _, t := range strings.Fields(v) {
		drop[t] = true
	}
	f := strings.Fields(cf.Label)
	for len(f) > 0 && (drop[strings.ToUpper(f[0])] || drop[strings.TrimSuffix(strings.ToUpper(f[0]), "-Z")]) {
		f = f[1:]
	}
	l := strings.Join(f, " ")
	if cf.BarLen != "" && !strings.Contains(l, "\"") {
		return cf.BarLen
	}
	if l == "" {
		return "Standard"
	}
	return l
}

// two setups with the same label (same bar length, different chain) say
// which chain they come with: "14\" 61PMM3", "14\" 63PM3"
func dedupeLabels(cfs []stihlConfig) {
	n := map[string]int{}
	for _, cf := range cfs {
		n[cf.Label]++
	}
	for i, cf := range cfs {
		if n[cf.Label] > 1 && cf.Chain != "" {
			f := strings.Fields(cf.Chain) // "61 PMM3 55": type then loop count
			if len(f) > 1 {
				f = f[:len(f)-1]
			}
			cfs[i].Label = cf.Label + " " + strings.Join(f, "")
		}
	}
}

// base is the manual's model line for a (variant) model key: accessory
// tables, the bar guide and stihlusa.com pages are listed by the line.
func (c *stihlCatalog) base(model string) string {
	if b, ok := c.baseOf[model]; ok {
		return b
	}
	return model
}

// modelFor picks the model a query or description names, variant included
// ("ms251cbe", "MS 251 C-BE" -> "MS 251 C-BE"; "MS 251" -> "MS 251").
var glued = regexp.MustCompile(`(?i)^(\s*(?:stihl\s+)?[A-Z]{2,3}\s*-?\d{2,4})([A-Z][A-Z-]*)\s*$`)

// unglue "ms251cbe" -> "ms251 cbe" so the model and variant read apart
func unglueModel(s string) string {
	return glued.ReplaceAllString(s, "$1 $2")
}

func (c *stihlCatalog) modelFor(s string) string {
	s = unglueModel(s)
	k := stihlModelKey(s)
	if k == "" {
		if m := stihlModelLooseRe.FindStringSubmatch(s); m != nil {
			k = strings.ToUpper(m[1]) + " " + m[2]
		}
	}
	vs := c.variantsOf[k]
	if len(vs) == 0 {
		return ""
	}
	if len(vs) == 1 {
		return vs[0]
	}
	if v := stihlVariant(s); v != "" {
		if _, ok := c.models[k+" "+v]; ok {
			return k + " " + v
		}
	}
	// typed without hyphens or spaces: "ms 251 cbe"
	m := stihlModelLooseRe.FindStringSubmatchIndex(s)
	compact := func(x string) string {
		return strings.NewReplacer("-", "", " ", "", ".", "").Replace(strings.ToUpper(x))
	}
	if m != nil {
		rest := compact(strings.TrimLeft(s[m[1]:], "0123456789."))
		best := ""
		for _, full := range vs {
			v := compact(strings.TrimPrefix(full, k))
			if v != "" && strings.HasPrefix(rest, v) && len(v) > len(compact(strings.TrimPrefix(best, k))) {
				best = full
			}
		}
		if best != "" {
			return best
		}
	}
	return vs[0]
}

func (c *stihlCatalog) add(it *stihlItem) {
	c.items[stihlNorm(it.PN)] = it
	if it.UPC != "" {
		c.byUPC[it.UPC] = it
	}
	for _, u := range it.UPCs {
		if _, taken := c.byUPC[u]; !taken {
			c.byUPC[u] = it
		}
	}
	if it.Ace != "" {
		c.byAce[it.Ace] = it
	}
}

func stihlImportPath() (string, error) {
	dir, err := configDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "stihl-prices.json"), nil
}

// stihlImported is a price file staff imported from Settings, saved without
// its dealer price column.
type stihlImported struct {
	ImportedAt string      `json:"importedAt"`
	FileName   string      `json:"fileName"`
	Items      []stihlItem `json:"items"`
}

// getStihl returns the catalog, loading it on first use: the bundled file,
// with a staff-imported price file (if any) laid over it.
func getStihl() *stihlCatalog {
	stihlMu.RLock()
	c := stihlCat
	stihlMu.RUnlock()
	if c != nil {
		return c
	}
	stihlMu.Lock()
	defer stihlMu.Unlock()
	if stihlCat != nil {
		return stihlCat
	}
	f, err := loadStihlFile(stihlBundledGz)
	if err != nil {
		f = &stihlCatalogFile{}
	}
	c = newStihlCatalog(f)
	if p, err := stihlImportPath(); err == nil {
		if data, err := os.ReadFile(p); err == nil {
			var imp stihlImported
			if json.Unmarshal(data, &imp) == nil && len(imp.Items) > 0 {
				c.overlay(&imp)
			}
		}
	}
	stihlCat = c
	return c
}

// overlay replaces prices with an imported price file. The Ace SKU, Ace
// name and status from the bundled SKU list carry over for parts the new
// file has no Ace SKU for (the price file only fills that column in for
// some parts).
func (c *stihlCatalog) overlay(imp *stihlImported) {
	old := c.items
	c.items = map[string]*stihlItem{}
	c.byUPC = map[string]*stihlItem{}
	c.byAce = map[string]*stihlItem{}
	for i := range imp.Items {
		it := imp.Items[i]
		if o, ok := old[stihlNorm(it.PN)]; ok {
			if it.Ace == "" {
				it.Ace = o.Ace
			}
			if it.Name == "" {
				it.Name = o.Name
			}
			if it.Status == "" {
				it.Status = o.Status
			}
			it.Repl, it.UPCs, it.Mkt = o.Repl, o.UPCs, o.Mkt
		}
		c.add(&it)
	}
	// parts only the bundled file knows stay findable
	for k, o := range old {
		if _, ok := c.items[k]; !ok {
			c.add(o)
		}
	}
	c.imported = true
	when := imp.ImportedAt
	if t, err := time.Parse(time.RFC3339, imp.ImportedAt); err == nil {
		when = t.Local().Format("Jan 2, 2006")
	}
	c.pricesFrom = fmt.Sprintf("%s, imported %s", imp.FileName, when)
}

/* ---------- matching a lookup query ---------- */

var (
	stihlModelRe = regexp.MustCompile(`(?i)^\s*(?:stihl\s+)?(MSA|MSE|MS|FSA|FSE|FS|FCA|FC|BGA|BGE|BG|BRA|BR|HSA|HSE|HS|HLA|HL|HTA|HT|KMA|KM|RMA|RME|RM|REA|RE|SHA|SHE|SH|TSA|TS|GTA|SEA|SE|SGA|SG|SFA|SR|KGA|WSA|RCA|PS|BT|KOA|RZA|RZ|AZA|WP|MM)[\s-]?(\d{1,4})(?:\.\d)?\b`)
	upcRe        = regexp.MustCompile(`^\d{11,14}$`)
	stihlPNRe    = regexp.MustCompile(`^(?:\d{11}|[A-Z]{2}\d{9})$`)
)

// stihlModelKey reads a model out of free text: "ms271", "STIHL MS-271
// Farm Boss", "FSA 57" -> "MS 271", "FSA 57".
func stihlModelKey(s string) string {
	m := stihlModelRe.FindStringSubmatch(s)
	if m == nil {
		return ""
	}
	return strings.ToUpper(m[1]) + " " + m[2]
}

type stihlMatch struct {
	item  *stihlItem
	model string // model key, when the item is a machine or the query named one
	how   string
}

func (c *stihlCatalog) match(q string) *stihlMatch {
	q = strings.TrimSpace(q)
	if q == "" || strings.HasPrefix(q, "http") {
		return nil
	}
	// a scanned/typed UPC (12 digits; EAN-13 / GTIN-14 with leading zeros)
	if upcRe.MatchString(q) {
		for _, u := range []string{q, strings.TrimLeft(q, "0"), "0" + q} {
			if it, ok := c.byUPC[u]; ok {
				return c.withModel(&stihlMatch{item: it, how: "UPC " + q})
			}
		}
	}
	// a STIHL part number, any spacing
	if k := stihlNorm(q); stihlPNRe.MatchString(k) {
		if it, ok := c.items[k]; ok {
			return c.withModel(&stihlMatch{item: it, how: "STIHL part number " + it.PN})
		}
	}
	// an Ace SKU (digits, optionally with the list's trailing letter)
	if a := aceSkuNorm(q); skuRe.MatchString(a) {
		if it, ok := c.byAce[a]; ok {
			return c.withModel(&stihlMatch{item: it, how: "Ace SKU " + a + " is STIHL part " + it.PN})
		}
		return nil // an ordinary Ace SKU — not ours
	}
	// a model name
	if stihlModelKey(unglueModel(q)) != "" {
		if k := c.modelFor(q); k != "" {
			return &stihlMatch{model: k, how: "STIHL model " + k}
		}
	}
	return nil
}

func (c *stihlCatalog) withModel(m *stihlMatch) *stihlMatch {
	if m.item != nil && isMachineCat(m.item.Cat) {
		// the variant's own model: its configs list this part number
		for _, k := range c.variantsOf[stihlModelKey(m.item.Desc)] {
			for _, cf := range c.models[k].Configs {
				if stihlNorm(cf.PN) == stihlNorm(m.item.PN) {
					m.model = k
				}
			}
		}
		if m.model == "" {
			m.model = c.modelFor(m.item.Desc)
		}
		// a machine the manual lists under a different model line
		if m.model == "" {
			for k, md := range c.models {
				for _, cf := range md.Configs {
					if stihlNorm(cf.PN) == stihlNorm(m.item.PN) {
						m.model = k
					}
				}
			}
		}
	}
	return m
}

func isMachineCat(cat string) bool {
	return strings.HasPrefix(cat, "0") || strings.HasPrefix(cat, "1") || strings.HasPrefix(cat, "9K")
}

/* ---------- the answer ---------- */

type StihlPart struct {
	PN    string  `json:"pn"`
	Desc  string  `json:"desc"`
	MSRP  float64 `json:"msrp,omitempty"`
	Ace   string  `json:"ace,omitempty"`
	Label string  `json:"label,omitempty"`
}

type StihlSetup struct {
	PN       string     `json:"pn"`
	Label    string     `json:"label"`
	MSRP     float64    `json:"msrp"`
	Promo    float64    `json:"promo,omitempty"` // stihlusa.com sale price, when lower
	Ace      string     `json:"ace,omitempty"`
	BarLen   string     `json:"barLen,omitempty"`
	Bar      *StihlPart `json:"bar,omitempty"`
	Chain    *StihlPart `json:"chain,omitempty"`
	FromBook bool       `json:"fromManual,omitempty"` // price from the dealer manual, not the price file
}

type StihlInfo struct {
	PN          string       `json:"pn,omitempty"`
	Model       string       `json:"model,omitempty"`
	ModelName   string       `json:"modelName,omitempty"`
	Category    string       `json:"category,omitempty"`
	MSRP        float64      `json:"msrp,omitempty"`
	Promo       float64      `json:"promo,omitempty"`
	Status      string       `json:"status,omitempty"`
	Replacement string       `json:"replacement,omitempty"`
	Setups      []StihlSetup `json:"setups,omitempty"`
	Specs       []string     `json:"specs,omitempty"`
	Includes    string       `json:"includes,omitempty"`
	Fits        []string     `json:"fits,omitempty"`      // machines a part fits
	WorksWith   []StihlPart  `json:"worksWith,omitempty"` // accessories for a machine
	OtherBars   []StihlPart  `json:"otherBars,omitempty"` // other bars that fit a saw
	PricesFrom  string       `json:"pricesFrom"`
	PageURL     string       `json:"pageUrl,omitempty"`
}

func (c *stihlCatalog) part(pn string) *StihlPart {
	if pn == "" {
		return nil
	}
	p := &StihlPart{PN: pn}
	if it, ok := c.items[stihlNorm(pn)]; ok {
		p.Desc, p.MSRP, p.Ace = it.Desc, it.MSRP, it.Ace
	}
	return p
}

// info assembles the STIHL side of a lookup answer.
func (c *stihlCatalog) info(m *stihlMatch) *StihlInfo {
	inf := &StihlInfo{PricesFrom: c.pricesFrom, Model: m.model}
	if it := m.item; it != nil {
		inf.PN, inf.MSRP, inf.Status = it.PN, it.MSRP, it.Status
		inf.Category = c.cats[it.Cat]
		if it.Repl != "" && it.Repl != "NOREPLACEMENT" {
			inf.Replacement = it.Repl
		}
	}
	if md, ok := c.models[m.model]; ok {
		inf.ModelName = md.Name
		inf.Specs = md.Specs
		inf.Includes = md.Includes
		for _, cf := range md.Configs {
			s := StihlSetup{PN: cf.PN, Label: cf.Label, MSRP: cf.MSRP, BarLen: cf.BarLen, FromBook: cf.Src == "manual"}
			s.Ace = cf.Ace
			if it, ok := c.items[stihlNorm(cf.PN)]; ok {
				if it.Ace != "" {
					s.Ace = it.Ace
				}
				if it.MSRP > 0 { // an imported price file moves setup prices too
					s.MSRP, s.FromBook = it.MSRP, false
				}
			}
			if cf.Bar != "" {
				s.Bar = c.part(cf.Bar)
				s.Bar.Label = cf.BarLen + " bar"
			}
			if cf.ChainPn != "" {
				s.Chain = c.part(cf.ChainPn)
				s.Chain.Label = cf.Chain
			}
			inf.Setups = append(inf.Setups, s)
		}
		// accessories listed for this model
		seen := map[string]bool{}
		for _, g := range c.groups {
			if !containsStr(g.Models, c.base(m.model)) {
				continue
			}
			for _, pn := range g.Items {
				k := stihlNorm(pn)
				if seen[k] {
					continue
				}
				seen[k] = true
				if p := c.part(pn); p != nil && p.Desc != "" && p.MSRP > 0 {
					inf.WorksWith = append(inf.WorksWith, *p)
				}
			}
		}
		// other guide bars the bar & chain guide lists for this saw
		std := map[string]bool{}
		for _, s := range inf.Setups {
			if s.Bar != nil {
				std[stihlNorm(s.Bar.PN)] = true
			}
		}
		var bars []string
		for b, ms := range c.barModels {
			if containsStr(ms, c.base(m.model)) && !std[stihlNorm(b)] {
				bars = append(bars, b)
			}
		}
		sort.Strings(bars)
		for _, b := range bars {
			if p := c.part(b); p != nil && p.MSRP > 0 {
				inf.OtherBars = append(inf.OtherBars, *p)
			}
		}
		if inf.MSRP == 0 && len(inf.Setups) > 0 {
			inf.MSRP = inf.Setups[0].MSRP
		}
	}
	if m.item != nil && m.model == "" {
		inf.Fits = c.fits(m.item.PN)
	}
	return inf
}

// fits lists the machines a part is listed for: accessory tables in the
// manual, bars in the bar & chain guide, and chain loops through the bars
// (and the setups) they run on.
func (c *stihlCatalog) fits(pn string) []string {
	k := stihlNorm(pn)
	set := map[string]bool{}
	for _, g := range c.groups {
		for _, p := range g.Items {
			if stihlNorm(p) == k {
				for _, m := range g.Models {
					set[m] = true
				}
			}
		}
	}
	for b, ms := range c.barModels {
		if stihlNorm(b) == k {
			for _, m := range ms {
				set[m] = true
			}
		}
	}
	for b, loops := range c.barLoops {
		for _, l := range loops {
			if stihlNorm(l) == k {
				for _, m := range c.barModels[b] {
					set[m] = true
				}
			}
		}
	}
	for mk, md := range c.models {
		for _, cf := range md.Configs {
			if stihlNorm(cf.ChainPn) == k || stihlNorm(cf.Bar) == k {
				set[mk] = true
			}
		}
	}
	// a cutting head fits the machines that come with it ("FS 56 RC-E,
	// AutoCut C26-2")
	if it, ok := c.items[k]; ok {
		if head := headKey(it.Desc + " " + it.Name); head != "" {
			for mk, md := range c.models {
				for _, cf := range md.Configs {
					if headKey(cf.Label) == head || headKey(md.Includes) == head {
						set[mk] = true
					}
				}
			}
		}
	}
	out := make([]string, 0, len(set))
	for m := range set {
		out = append(out, m)
	}
	sort.Slice(out, func(i, j int) bool { return modelLess(out[i], out[j]) })
	return out
}

var headRe = regexp.MustCompile(`(?i)(AutoCut|PolyCut|DuroCut|TrimCut|SuperCut|FixCut)\W*(C)?\W*(\d{1,2})\s*-\s*(\d)`)

// headKey names a trimmer head the same way however it is spelled:
// "AutoCut® C 26-2", "Autocut C26-2" -> "AUTOCUTC26-2".
func headKey(s string) string {
	m := headRe.FindStringSubmatch(s)
	if m == nil {
		return ""
	}
	return strings.ToUpper(m[1]+m[2]) + m[3] + "-" + m[4]
}

// modelLess orders "MS 162" before "MS 1000" and groups by prefix.
func modelLess(a, b string) bool {
	pa, na := splitModel(a)
	pb, nb := splitModel(b)
	if pa != pb {
		return pa < pb
	}
	return na < nb
}

func splitModel(s string) (string, int) {
	f := strings.Fields(s)
	if len(f) != 2 {
		return s, 0
	}
	n, _ := strconv.Atoi(f[1])
	return f[0], n
}

func containsStr(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}

func fmtMoney2(v float64) string {
	if v <= 0 {
		return ""
	}
	return strconv.FormatFloat(v, 'f', 2, 64)
}

// stihlDisplayName is the sign's product name: Ace's customer-facing
// description when there is one, else the model name, else a tidied
// STIHL description.
func stihlDisplayName(m *stihlMatch, inf *StihlInfo) string {
	if m.item != nil && m.item.Name != "" && m.model == "" {
		return m.item.Name
	}
	if inf.ModelName != "" {
		n := inf.ModelName
		if !strings.HasPrefix(strings.ToUpper(n), "STIHL") {
			n = "STIHL " + n
		}
		return n
	}
	if m.item != nil {
		if m.item.Name != "" {
			return m.item.Name
		}
		return "STIHL " + m.item.Desc
	}
	return "STIHL " + m.model
}

// stihlLookup answers a query from the STIHL catalog, or returns ok=false
// when the query is not a STIHL item. It never touches the network itself;
// photos and promotions are added by the caller.
func stihlLookup(q string) (LookupResult, *stihlMatch, bool) {
	c := getStihl()
	m := c.match(q)
	if m == nil {
		return LookupResult{}, nil, false
	}
	inf := c.info(m)
	res := LookupResult{Query: q, OK: true, Brand: "STIHL", Stihl: inf}
	res.Name = stihlDisplayName(m, inf)
	res.Price = fmtMoney2(inf.MSRP)
	switch {
	case m.item != nil && m.item.Ace != "":
		res.SKU = m.item.Ace
	case m.item != nil:
		res.SKU = m.item.PN
	case len(inf.Setups) > 0 && inf.Setups[0].Ace != "":
		res.SKU = inf.Setups[0].Ace
	case len(inf.Setups) > 0:
		res.SKU = inf.Setups[0].PN
	}
	res.Diagnostics = append(res.Diagnostics, "STIHL item: "+m.how, "Price is STIHL MSRP from the "+inf.PricesFrom)
	if inf.Status == "C" {
		res.Diagnostics = append(res.Diagnostics, "Ace lists this item as closeout")
	}
	return res, m, true
}

/* ---------- Settings: import a new STIHL price file ---------- */

// parseStihlPriceCSV reads STIHL's dealer price file. Columns are found by
// header name so a reordered export still imports; the dealer price column
// is never read.
func parseStihlPriceCSV(r io.Reader) ([]stihlItem, error) {
	cr := csv.NewReader(r)
	cr.FieldsPerRecord = -1
	cr.LazyQuotes = true
	head, err := cr.Read()
	if err != nil {
		return nil, fmt.Errorf("could not read the file: %v", err)
	}
	col := map[string]int{}
	for i, h := range head {
		col[strings.ToLower(strings.TrimSpace(strings.TrimPrefix(h, "\ufeff")))] = i
	}
	need := func(names ...string) (int, error) {
		for _, n := range names {
			if i, ok := col[n]; ok {
				return i, nil
			}
		}
		return -1, fmt.Errorf("this doesn't look like the STIHL price file: no %q column", names[0])
	}
	iPN, err := need("stihl material number", "material number")
	if err != nil {
		return nil, err
	}
	iDesc, err := need("material description", "description")
	if err != nil {
		return nil, err
	}
	iMSRP, err := need("msrp", "srp")
	if err != nil {
		return nil, err
	}
	opt := func(n string) int {
		if i, ok := col[n]; ok {
			return i
		}
		return -1
	}
	iUPC, iAce, iCat := opt("upc"), opt("ace sku"), opt("category")
	get := func(rec []string, i int) string {
		if i < 0 || i >= len(rec) {
			return ""
		}
		return strings.TrimSpace(rec[i])
	}
	var out []stihlItem
	for {
		rec, err := cr.Read()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, fmt.Errorf("could not read the file: %v", err)
		}
		pn := get(rec, iPN)
		if pn == "" {
			continue
		}
		msrp, _ := strconv.ParseFloat(strings.ReplaceAll(strings.TrimPrefix(get(rec, iMSRP), "$"), ",", ""), 64)
		out = append(out, stihlItem{
			PN: pn, Desc: get(rec, iDesc), MSRP: msrp, UPC: get(rec, iUPC),
			Ace: aceSkuNorm(get(rec, iAce)), Cat: get(rec, iCat),
		})
	}
	if len(out) < 10 {
		return nil, fmt.Errorf("the file has only %d items — is it the full STIHL price file?", len(out))
	}
	return out, nil
}

func handleStihlStatus(w http.ResponseWriter, _ *http.Request) {
	c := getStihl()
	writeJSON(w, map[string]any{
		"pricesFrom": c.pricesFrom, "imported": c.imported, "items": len(c.items), "models": len(c.models),
	})
}

// handleStihlImport takes the price file's bytes (POST, text/csv) and
// keeps them, minus dealer cost, as the price source on this computer.
// DELETE goes back to the prices bundled with the app.
func handleStihlImport(w http.ResponseWriter, r *http.Request) {
	p, err := stihlImportPath()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	switch r.Method {
	case http.MethodDelete:
		_ = os.Remove(p)
		stihlMu.Lock()
		stihlCat = nil
		stihlMu.Unlock()
		resetStihlLookups()
		handleStihlStatus(w, r)
	case http.MethodPost:
		// a raw text/csv body only: no cross-site form can produce it
		if ct := r.Header.Get("Content-Type"); !strings.HasPrefix(ct, "text/csv") {
			http.Error(w, "Content-Type must be text/csv", http.StatusUnsupportedMediaType)
			return
		}
		items, err := parseStihlPriceCSV(io.LimitReader(r.Body, 64<<20))
		if err != nil {
			writeJSON(w, map[string]any{"ok": false, "error": err.Error()})
			return
		}
		name := strings.TrimSpace(r.URL.Query().Get("name"))
		if name == "" {
			name = "STIHL price file"
		}
		imp := stihlImported{ImportedAt: time.Now().UTC().Format(time.RFC3339), FileName: name, Items: items}
		data, _ := json.Marshal(imp)
		if err := os.WriteFile(p+".tmp", data, 0o644); err == nil {
			err = os.Rename(p+".tmp", p)
		}
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		stihlMu.Lock()
		stihlCat = nil
		stihlMu.Unlock()
		resetStihlLookups()
		c := getStihl()
		writeJSON(w, map[string]any{"ok": true, "pricesFrom": c.pricesFrom, "imported": true, "items": len(items)})
	default:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}

// resetStihlLookups drops cached STIHL answers so new prices show at once.
func resetStihlLookups() {
	lookupMu.Lock()
	for k, e := range lookupCache {
		if e.res.Stihl != nil {
			delete(lookupCache, k)
		}
	}
	lookupMu.Unlock()
	scheduleCacheSave()
}
