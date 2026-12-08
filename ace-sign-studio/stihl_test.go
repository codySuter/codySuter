package main

import (
	"fmt"
	"strings"
	"testing"
)

func TestStihlNorm(t *testing.T) {
	for in, want := range map[string]string{
		"1141 200 0841 US": "11412000841",
		"11412000841US":    "11412000841",
		"1141-200-0841":    "11412000841",
		"GA01 011 6911 US": "GA010116911",
		"ma04 011 5861":    "MA040115861",
	} {
		if got := stihlNorm(in); got != want {
			t.Errorf("stihlNorm(%q) = %q, want %q", in, got, want)
		}
	}
	if aceSkuNorm("7027304D") != "7027304" {
		t.Error("Ace SKU suffix not dropped")
	}
	for in, want := range map[string]string{"MS 271": "MS 271", "ms271": "MS 271", "STIHL MS-271 Farm Boss": "MS 271", "FSA 57.0": "FSA 57", "hello": ""} {
		if got := stihlModelKey(in); got != want {
			t.Errorf("stihlModelKey(%q) = %q, want %q", in, got, want)
		}
	}
}

// The bundled catalog answers every way staff can name a STIHL item, and
// prices it at MSRP.
func TestStihlBundledCatalog(t *testing.T) {
	c := getStihl()
	if len(c.items) < 10000 || len(c.models) < 100 {
		t.Fatalf("catalog looks empty: %d items, %d models", len(c.items), len(c.models))
	}
	cases := []struct{ q, wantPN, wantModel string }{
		{"1141 200 0841 US", "1141 200 0841 US", "MS 271"},
		{"11412000841", "1141 200 0841 US", "MS 271"},
		{"198520116452", "1141 200 0841 US", "MS 271"}, // UPC
		{"7027332", "3003 812 3317", ""},               // Ace SKU of an 18" bar
		{"7027332D", "3003 812 3317", ""},
		{"MS 271", "", "MS 271"},
		{"ms271", "", "MS 271"},
	}
	for _, tc := range cases {
		m := c.match(tc.q)
		if m == nil {
			t.Errorf("%q: no match", tc.q)
			continue
		}
		if tc.wantPN != "" && (m.item == nil || m.item.PN != tc.wantPN) {
			t.Errorf("%q: item %+v, want %s", tc.q, m.item, tc.wantPN)
		}
		if m.model != tc.wantModel {
			t.Errorf("%q: model %q, want %q", tc.q, m.model, tc.wantModel)
		}
	}
	// ordinary Ace SKUs and search phrases stay with acehardware.com
	for _, q := range []string{"2837301", "81995", "wild bird food", "https://www.acehardware.com/product/1"} {
		if m := c.match(q); m != nil {
			t.Errorf("%q matched STIHL: %+v", q, m)
		}
	}

	res, _, ok := stihlLookup("MS 271")
	if !ok || res.Price != "529.99" || len(res.Stihl.Setups) != 2 {
		t.Fatalf("MS 271: %+v", res)
	}
	s := res.Stihl.Setups[0]
	if s.Bar == nil || s.Bar.PN != "3003 812 3317" || s.Bar.MSRP != 58.99 || s.Chain == nil || s.Chain.PN != "3695 005 0074" {
		t.Errorf("18\" setup bar/chain: %+v %+v", s.Bar, s.Chain)
	}
	// a chain loop fits the saws its bar runs on
	res, _, _ = stihlLookup("3695 005 0074")
	if !containsStr(res.Stihl.Fits, "MS 271") {
		t.Errorf("23 RM3 74 chain fits: %v", res.Stihl.Fits)
	}
}

// An imported price file keeps MSRP and drops dealer cost entirely.
func TestParseStihlPriceCSVDropsDealerPrice(t *testing.T) {
	csv := "\ufeffSTIHL Material Number,Material Description,MSRP,Dealer Price,UPC,ACE SKU,MOQ,Category,Category Description\n"
	for i := 0; i < 12; i++ {
		csv += fmt.Sprintf("1141 200 08%02d US,\"MS 271-Z CHAINSAW,45CM/18 in.\",529.99,111.11,1985201164%02d,7027304D,2,0CS,Chain Saws\n", i, i)
	}
	items, err := parseStihlPriceCSV(strings.NewReader(csv))
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 12 || items[0].MSRP != 529.99 || items[0].Ace != "7027304" {
		t.Fatalf("parsed %+v", items[0])
	}
	for _, it := range items {
		if strings.Contains(strings.Join([]string{it.PN, it.Desc, it.UPC, it.Ace, it.Cat}, "|"), "111.11") {
			t.Fatal("dealer price leaked into an item")
		}
	}
	if _, err := parseStihlPriceCSV(strings.NewReader("a,b,c\n1,2,3\n")); err == nil {
		t.Error("a non-STIHL file should be refused")
	}
}

// stihlusa.com page: photo plus per-setup site prices; a price under MSRP
// is a promotion.
func TestParseStihlPage(t *testing.T) {
	html := `<html><head><meta property="og:image" content="https://www.stihlusa.com/og.jpg">
<script type="application/ld+json">{"@type":"Product","name":"MS 271 Gasoline Chainsaw","image":["https://www.stihlusa.com/content/dam/stihl/media/pim/153220.jpg"],
"model":[{"@type":"ProductModel","sku":"11412000841US","offers":{"@type":"Offer","price":"479.99"}},{"@type":"ProductModel","sku":"11412000860US","offers":{"price":"539.99"}}]}</script></head></html>`
	info := parseStihlPage(html)
	if info.Image != "https://www.stihlusa.com/content/dam/stihl/media/pim/153220.jpg" {
		t.Errorf("image %q", info.Image)
	}
	if len(info.Models) != 2 || info.Models[0].SKU != "11412000841" || info.Models[0].Price != 479.99 {
		t.Errorf("models %+v", info.Models)
	}
	if !allowedImageHost("www.stihlusa.com") || allowedImageHost("evilstihlusa.com") {
		t.Error("stihlusa.com image allowlist")
	}
}

// Different saws in one manual line get their own models and signs
// (MS 251 vs MS 251 C-BE), each setup with its own Ace SKU.
func TestStihlVariantsAreSeparateSaws(t *testing.T) {
	c := getStihl()
	if _, ok := c.models["MS 251 C-BE"]; !ok {
		t.Fatal("MS 251 C-BE should be its own model")
	}
	for _, cf := range c.models["MS 251"].Configs {
		if it, ok := c.items[stihlNorm(cf.PN)]; ok && stihlVariant(it.Desc) != "" {
			t.Fatalf("MS 251 sign lists another saw: %s", it.Desc)
		}
	}
	cases := map[string]string{
		"MS 251": "MS 251", "MS 251 C-BE": "MS 251 C-BE", "ms251cbe": "MS 251 C-BE",
		"1143 200 0699 US": "MS 251 C-BE", "MSA 220 TC-O": "MSA 220 TC-O",
	}
	for q, want := range cases {
		m := c.match(q)
		if m == nil || m.model != want {
			t.Errorf("%q -> %+v, want %s", q, m, want)
		}
	}
	for v, want := range map[string]string{
		"MS 251 C-BE Z Chainsaw,45cm/18 in.": "C-BE", "MS 194 T-Z Chainsaw": "T", "MS 251-Z Chainsaw": "",
		"MS 462 C-M RZ 3/8 in.": "C-M R", "FSA 80.0 R SET Cordless trimmer": "R", "STIHL MS 271 18 in. Gas Chainsaw": "",
	} {
		if got := stihlVariant(v); got != want {
			t.Errorf("stihlVariant(%q) = %q, want %q", v, got, want)
		}
	}
	inf := c.info(c.match("MS 271"))
	for _, s := range inf.Setups {
		if s.Ace == "" {
			t.Errorf("MS 271 %s has no Ace SKU", s.Label)
		}
	}
}

// stihlusa.com (and Ace's SKU list) still name the MS 271 setups by older
// part numbers than the price file; a promotion listed under one must still
// reach the matching bar length (Cody, 2026-12-08).
func TestStihlSitePriceUnderOlderPartNumber(t *testing.T) {
	c := getStihl()
	if !c.samePN("11412000682US", "1141 200 0860 US") || !c.samePN("11412000681", "1141 200 0841 US") {
		t.Fatalf("MS 271 aliases missing: %v / %v", c.pnAlias["11412000682"], c.pnAlias["11412000681"])
	}
	if c.samePN("11412000682", "1141 200 0841 US") {
		t.Fatal("20\" part number matched the 18\" setup")
	}
	html := `<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Product","name":"MS 271","sku":"11412000682US",` +
		`"offers":[{"@type":"Offer","price":"539.99"},{"@type":"Offer","price":"489.99"}],` +
		`"hasVariant":[{"@type":"Product","name":"MS 271 18\"","sku":"11412000681US","offers":{"@type":"AggregateOffer","lowPrice":"479.99"}}]}]}</script>`
	info := parseStihlPage(html)
	w := &stihlWebAnswer{Prices: map[string]float64{}, Names: map[string]string{}}
	for _, pm := range info.Models {
		w.Prices[pm.SKU] = pm.Price
		w.Names[pm.SKU] = pm.Name
	}
	setups := []StihlSetup{{PN: "1141 200 0841 US", BarLen: `18"`, MSRP: 529.99}, {PN: "1141 200 0860 US", BarLen: `20"`, MSRP: 539.99}}
	if p := w.sitePriceFor(c, "MS 271", setups[0], setups); p != 479.99 {
		t.Errorf("18\" site price = %v, want 479.99 (%+v)", p, info.Models)
	}
	if p := w.sitePriceFor(c, "MS 271", setups[1], setups); p != 489.99 {
		t.Errorf("20\" site price = %v, want 489.99 (%+v)", p, info.Models)
	}
}

// stihlusa.com prices only its default bar length; the saw's other bar
// lengths get the same dollar amount off (Cody, 2026-12-08), unless the
// site prices another bar length without that discount.
func TestStihlPromoSameDollarsOff(t *testing.T) {
	c := getStihl()
	m := c.match("MS 271")
	if m == nil {
		t.Fatal("no MS 271")
	}
	run := func(prices map[string]float64) []StihlSetup {
		res := &LookupResult{Stihl: &StihlInfo{ModelName: "MS 271", Setups: []StihlSetup{
			{PN: "1141 200 0841 US", Label: `18"`, BarLen: `18"`, MSRP: 529.99},
			{PN: "1141 200 0860 US", Label: `20"`, BarLen: `20"`, MSRP: 539.99},
		}}}
		w := &stihlWebAnswer{Prices: prices, Names: map[string]string{}}
		applyStihlWebAnswer(res, m, w)
		return res.Stihl.Setups
	}
	s := run(map[string]float64{"11412000682": 489.99})
	if s[1].Promo != 489.99 || s[0].Promo != 479.99 {
		t.Errorf("same $ off: got %v / %v", s[0].Promo, s[1].Promo)
	}
	s = run(map[string]float64{"11412000682": 489.99, "11412000681": 529.99})
	if s[0].Promo != 0 {
		t.Errorf("18\" priced at MSRP on the site must stay at MSRP, got %v", s[0].Promo)
	}
	s = run(map[string]float64{"11412000682": 539.99})
	if s[0].Promo != 0 || s[1].Promo != 0 {
		t.Errorf("no promo on the site, got %v / %v", s[0].Promo, s[1].Promo)
	}
}

// The real MS 271 page (2026-12-08) lists Ace's part numbers on promo and the
// price file's Hexa-chain part numbers at full price; the promo must win.
func TestStihlPromoPrefersAceStockedSaw(t *testing.T) {
	c := getStihl()
	m := c.match("MS 271")
	res := &LookupResult{Stihl: &StihlInfo{ModelName: "MS 271", Setups: []StihlSetup{
		{PN: "1141 200 0841 US", Label: `18"`, BarLen: `18"`, MSRP: 529.99},
		{PN: "1141 200 0860 US", Label: `20"`, BarLen: `20"`, MSRP: 539.99},
	}}}
	w := &stihlWebAnswer{Prices: map[string]float64{"11412000682": 489.99, "11412000681": 479.99, "11412000841": 529.99, "11412000860": 539.99}, Names: map[string]string{}}
	applyStihlWebAnswer(res, m, w)
	if s := res.Stihl.Setups; s[0].Promo != 479.99 || s[1].Promo != 489.99 {
		t.Errorf("promos = %v / %v, want 479.99 / 489.99", s[0].Promo, s[1].Promo)
	}
}
