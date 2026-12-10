package main

import (
	"os"
	"regexp"
	"strings"
	"testing"
)

// build.sh's VERSION line is the single source of the release number: it is
// stamped into the exe (-ldflags -X main.appVersion) and written to
// version.json, which store PCs compare against to self-update. main.go only
// carries a dev placeholder. 4.2.0 once shipped stamped as 4.1.0 because the
// number lived in two Go-visible places; these checks keep the remaining
// hand-written parts (the changelog entry and the banner NOTES) in step.
func buildShVersion(t *testing.T) (version string, sh []byte) {
	t.Helper()
	sh, err := os.ReadFile("build.sh")
	if err != nil {
		t.Fatal(err)
	}
	m := regexp.MustCompile(`(?m)^VERSION="([^"]+)"`).FindSubmatch(sh)
	if m == nil {
		t.Fatal("build.sh has no VERSION=\"...\" line")
	}
	return string(m[1]), sh
}

func TestReleaseVersionsAgree(t *testing.T) {
	buildVersion, sh := buildShVersion(t)

	cl, err := os.ReadFile("web/js/changelog.js")
	if err != nil {
		t.Fatal(err)
	}
	c := regexp.MustCompile(`version:\s*"([^"]+)"`).FindSubmatch(cl)
	if c == nil || string(c[1]) != buildVersion {
		got := ""
		if c != nil {
			got = string(c[1])
		}
		t.Errorf("newest changelog.js entry is %q but build.sh VERSION is %q: add a changelog entry", got, buildVersion)
	}

	// The update banner on older copies shows NOTES; it must describe this
	// release (e.g. "4.2" for 4.2.0), not an older one.
	n := regexp.MustCompile(`(?m)^NOTES="([^"]*)"`).FindSubmatch(sh)
	parts := strings.SplitN(buildVersion, ".", 3)
	if n == nil || len(parts) < 2 || !strings.Contains(string(n[1]), parts[0]+"."+parts[1]) {
		t.Errorf("build.sh NOTES should describe %s.%s (it's the update banner text)", parts[0], parts[1])
	}
}

// The binary's version must come from build.sh, never from a number typed
// into main.go: build.sh has to stamp main.appVersion from $VERSION, and the
// Go default has to stay the dev placeholder (so a forgotten stamp shows up
// as a dev build with self-update off, not as a stale release number).
func TestBuildStampsVersion(t *testing.T) {
	buildVersion, sh := buildShVersion(t)
	if !regexp.MustCompile(`-X main\.appVersion=\$VERSION\b`).Match(sh) {
		t.Error("build.sh must stamp the version: -ldflags \"-X main.appVersion=$VERSION\"")
	}
	if !strings.HasSuffix(devVersion, "-dev") || compareVersions(devVersion, buildVersion) >= 0 {
		t.Errorf("devVersion %q must be a -dev placeholder older than any release", devVersion)
	}
	src, err := os.ReadFile("main.go")
	if err != nil {
		t.Fatal(err)
	}
	if !regexp.MustCompile(`(?m)^var appVersion = devVersion$`).Match(src) {
		t.Error("main.go must declare `var appVersion = devVersion`; bump build.sh VERSION instead of main.go")
	}
}
