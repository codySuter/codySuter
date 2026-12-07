package main

import (
	"os"
	"regexp"
	"strings"
	"testing"
)

// The release version lives in three places that must move together:
// build.sh (stamped into the exe and written to version.json, which is what
// store PCs compare against to self-update), appVersion in main.go, and the
// newest entry in the in-app changelog. 4.2.0 shipped stamped as 4.1.0
// because only main.go was bumped, so store PCs never updated. These checks
// fail the build instead.
func TestReleaseVersionsAgree(t *testing.T) {
	sh, err := os.ReadFile("build.sh")
	if err != nil {
		t.Fatal(err)
	}
	m := regexp.MustCompile(`(?m)^VERSION="([^"]+)"`).FindSubmatch(sh)
	if m == nil {
		t.Fatal("build.sh has no VERSION=\"...\" line")
	}
	buildVersion := string(m[1])

	if buildVersion != appVersion {
		t.Errorf("build.sh VERSION is %q but main.go appVersion is %q: bump both", buildVersion, appVersion)
	}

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
