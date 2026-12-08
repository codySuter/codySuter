package main

// Forgiving search: the helpers that let the home search box find things
// the way staff actually type them — typos, plurals, any word order, part
// of a word, glued or spaced model numbers ("ms271c", "MS 271 C-BE"), and
// extra words after a STIHL model ("ms 250 bar") — and that pick a looser
// search when the exact words find nothing.

import (
	"regexp"
	"strings"
)

// cleanSearchQuery tidies what was typed: smart quotes, doubled spaces and
// stray punctuation at the ends.
func cleanSearchQuery(q string) string {
	q = strings.NewReplacer("“", `"`, "”", `"`, "″", `"`, "‘", "'", "’", "'", "′", "'", " ", " ").Replace(q)
	q = strings.Join(strings.Fields(q), " ")
	return strings.Trim(q, " .,;:!?")
}

/* ---------- words ---------- */

// misspellings of the brand that staff type; they mean "STIHL"
var stihlSpellings = map[string]bool{
	"stihl": true, "stil": true, "sthil": true, "stihil": true, "stilh": true, "sithl": true,
	"stiehl": true, "stihls": true, "stihll": true, "stiel": true, "sthl": true, "stihel": true,
}

// words only STIHL products use: these searches look STIHL-related even
// without the brand name ("ak 20 battery", "rollomatic e bar")
var stihlOnlyRe = regexp.MustCompile(`(?i)\b(rollomatic|picco|farm\s?boss|a[kp]\s?-?\d{2,3}|hp\s?(?:ultra|plus)|moto\s?mix|autocut|polycut|durocut|kombi(?:system|motor)?|oilomatic|ematic)\b`)

// fixStihlSpelling writes a misspelled brand as STIHL ("stil ms 250" ->
// "STIHL ms 250"), so model and part lookups see it.
func fixStihlSpelling(q string) string {
	f := strings.Fields(q)
	for i, w := range f {
		if stihlSpellings[strings.ToLower(w)] {
			f[i] = "STIHL"
		}
	}
	return strings.Join(f, " ")
}

func namesStihl(q string) bool {
	for _, w := range strings.Fields(strings.ToLower(q)) {
		if stihlSpellings[strings.Trim(w, ".,'\"")] {
			return true
		}
	}
	return false
}

// singular gives the singular form of an English plural ("batteries" ->
// "battery", "boxes" -> "box", "drills" -> "drill"), or the word unchanged.
func singular(w string) string {
	switch {
	case len(w) > 4 && strings.HasSuffix(w, "ies"):
		return w[:len(w)-3] + "y"
	case len(w) > 4 && (strings.HasSuffix(w, "ches") || strings.HasSuffix(w, "shes") ||
		strings.HasSuffix(w, "xes") || strings.HasSuffix(w, "zes") || strings.HasSuffix(w, "sses")):
		return w[:len(w)-2]
	case len(w) > 3 && strings.HasSuffix(w, "s") && !strings.HasSuffix(w, "ss") && !strings.HasSuffix(w, "us"):
		return w[:len(w)-1]
	}
	return w
}

// editDistance is the Damerau-Levenshtein distance (a swap of two
// neighbouring letters counts as one typo), giving up early past max.
func editDistance(a, b string, max int) int {
	if a == b {
		return 0
	}
	la, lb := len(a), len(b)
	if la-lb > max || lb-la > max {
		return max + 1
	}
	prev2 := make([]int, lb+1)
	prev := make([]int, lb+1)
	cur := make([]int, lb+1)
	for j := 0; j <= lb; j++ {
		prev[j] = j
	}
	for i := 1; i <= la; i++ {
		cur[0] = i
		best := cur[0]
		for j := 1; j <= lb; j++ {
			cost := 1
			if a[i-1] == b[j-1] {
				cost = 0
			}
			v := prev[j] + 1
			if cur[j-1]+1 < v {
				v = cur[j-1] + 1
			}
			if prev[j-1]+cost < v {
				v = prev[j-1] + cost
			}
			if i > 1 && j > 1 && a[i-1] == b[j-2] && a[i-2] == b[j-1] && prev2[j-2]+1 < v {
				v = prev2[j-2] + 1
			}
			cur[j] = v
			if v < best {
				best = v
			}
		}
		if best > max {
			return max + 1
		}
		prev2, prev, cur = prev, cur, prev2
	}
	return prev[lb]
}

// typoAllowance is how many typos a word of this length may carry and
// still count: none for short words and numbers, where one letter changes
// the meaning ("ms 250" vs "ms 251").
func typoAllowance(w string) int {
	if strings.IndexFunc(w, func(r rune) bool { return r >= '0' && r <= '9' }) >= 0 {
		return 0
	}
	switch {
	case len(w) >= 8:
		return 2
	case len(w) >= 4:
		return 1
	}
	return 0
}

var tokenRe = regexp.MustCompile(`[a-z0-9]+`)

// wordMatcher checks product text against the searched words. Strict
// matching wants every word inside the text, as typed or singular, and
// ignores spaces in the text ("chainsaw" finds "Chain Saw"). Loose
// matching also forgives typos ("trimer", "blowr", "chiansaw").
type wordMatcher struct {
	words []string
	loose bool
	skip  int // words that may be missing (for long searches)
}

func (m wordMatcher) match(text string) bool {
	hay := strings.ToLower(text)
	glued := strings.ReplaceAll(hay, " ", "")
	var toks []string
	if m.loose {
		toks = tokenRe.FindAllString(hay, -1)
		// neighbouring words glued too: "chiansaw" against "chain saws"
		for i, n := 0, len(toks); i+1 < n; i++ {
			toks = append(toks, toks[i]+toks[i+1])
		}
	}
	missing := 0
	for _, w := range m.words {
		if m.has(hay, glued, toks, w) {
			continue
		}
		missing++
		if missing > m.skip {
			return false
		}
	}
	return true
}

func (m wordMatcher) has(hay, glued string, toks []string, w string) bool {
	s := singular(w)
	if strings.Contains(hay, s) || strings.Contains(glued, s) {
		return true
	}
	// "battery" in "batteries"
	if len(s) > 4 && strings.HasSuffix(s, "y") && strings.Contains(hay, s[:len(s)-1]+"ies") {
		return true
	}
	if !m.loose {
		return false
	}
	max := typoAllowance(s)
	if max == 0 {
		return false
	}
	for _, t := range toks {
		if editDistance(s, singular(t), max) <= max {
			return true
		}
		// a typo in the start of a longer word: "chainsw" in "chainsaws"
		if len(t) > len(s) && editDistance(s, t[:len(s)], max) <= max && len(s) >= 5 {
			return true
		}
	}
	return false
}

/* ---------- looser acehardware.com searches ---------- */

var (
	searchFiller = map[string]bool{"for": true, "with": true, "and": true, "the": true, "a": true, "an": true, "of": true, "to": true, "some": true, "my": true}
	gluedNumRe   = regexp.MustCompile(`(?i)([a-z])(\d)|(\d)([a-z])`)
)

// searchFallbacks lists looser versions of a search, most specific first,
// to try when the words as typed find nothing on acehardware.com: without
// filler words, singular, letters and numbers split apart ("wd40" ->
// "wd 40"), then with one word left out at a time.
func searchFallbacks(q string) []string {
	q = strings.ToLower(cleanSearchQuery(q))
	var out []string
	seen := map[string]bool{q: true}
	add := func(s string) {
		s = strings.Join(strings.Fields(s), " ")
		if s != "" && !seen[s] {
			seen[s] = true
			out = append(out, s)
		}
	}
	raw := strings.Fields(strings.NewReplacer("#", " ", "(", " ", ")", " ", ",", " ", "&", " ", "+", " ").Replace(q))
	var words []string
	for _, w := range raw {
		if !searchFiller[w] {
			words = append(words, w)
		}
	}
	add(strings.Join(words, " "))
	sing := make([]string, len(words))
	for i, w := range words {
		sing[i] = singular(w)
	}
	add(strings.Join(sing, " "))
	add(gluedNumRe.ReplaceAllString(strings.Join(sing, " "), "$1$3 $2$4"))
	if len(sing) >= 2 {
		// drop one word at a time: the last word first (usually a size or
		// detail), then the first, then the middle ones
		order := []int{len(sing) - 1, 0}
		for i := 1; i < len(sing)-1; i++ {
			order = append(order, i)
		}
		for _, skip := range order {
			var rest []string
			for i, w := range sing {
				if i != skip {
					rest = append(rest, w)
				}
			}
			add(strings.Join(rest, " "))
		}
	}
	if len(out) > 6 {
		out = out[:6]
	}
	return out
}

/* ---------- STIHL models typed with extra words ---------- */

// stihlModelSpan finds a STIHL model in the search and returns its base
// key ("MS 271"), the full model when a variant was typed with it ("MS 251
// C-BE"), and the rest of the search with the model taken out.
func (c *stihlCatalog) stihlModelSpan(q string) (base, full, rest string) {
	s := unglueModel(strings.TrimSpace(q))
	s = stihlGlueRe.ReplaceAllString(s, "$1 $2 $3") // "ms271c chain" -> "ms 271 c chain"
	m := stihlModelLooseRe.FindStringSubmatchIndex(s)
	if m == nil {
		return "", "", q
	}
	base = strings.ToUpper(s[m[2]:m[3]]) + " " + s[m[4]:m[5]]
	after := strings.TrimLeft(s[m[1]:], "0123456789.")
	before := s[:m[0]]
	// the longest known variant of this model that the next words spell
	compact := func(x string) string {
		return strings.NewReplacer("-", "", " ", "", ".", "").Replace(strings.ToUpper(x))
	}
	toks := strings.Fields(after)
	full = ""
	used := 0
	for _, v := range c.variantsOf[base] {
		suf := compact(strings.TrimPrefix(v, base))
		if suf == "" {
			continue
		}
		acc := ""
		for i, t := range toks {
			acc += compact(t)
			if acc == suf && len(suf) > len(compact(strings.TrimPrefix(full, base))) {
				full, used = v, i+1
				break
			}
			if !strings.HasPrefix(suf, acc) {
				break
			}
		}
	}
	rest = strings.TrimSpace(before + " " + strings.Join(toks[used:], " "))
	return base, full, rest
}

var (
	stihlPrefixes = regexp.MustCompile(`\(([A-Z|]+)\)`).FindStringSubmatch(stihlModelRe.String())[1]
	stihlGlueRe   = regexp.MustCompile(`(?i)\b(` + stihlPrefixes + `)\s*-?(\d{1,4})([a-z])`)
	// words that just say what kind of machine the model is
	machineWords = map[string]bool{
		"saw": true, "saws": true, "chainsaw": true, "chainsaws": true, "trimmer": true, "trimmers": true,
		"string": true, "weed": true, "eater": true, "wacker": true, "whacker": true, "blower": true, "blowers": true,
		"leaf": true, "backpack": true, "hedge": true, "edger": true, "auger": true, "sprayer": true,
		"pruner": true, "brushcutter": true, "machine": true, "gas": true, "kit": true,
	}
)

// stihlModelOnly: the search is a STIHL model and nothing else ("ms271c",
// "stihl MS 251 C-BE") — open its sign. With other words after it ("ms 250
// bar") staff want a list to pick from.
func (c *stihlCatalog) stihlModelOnly(q string) bool {
	base, _, rest := c.stihlModelSpan(q)
	if base == "" || len(c.variantsOf[base]) == 0 {
		return false
	}
	for _, w := range strings.Fields(strings.ToLower(rest)) {
		w = strings.Trim(w, ".,-")
		if !stihlSpellings[w] && !machineWords[w] {
			return false
		}
	}
	return true
}
