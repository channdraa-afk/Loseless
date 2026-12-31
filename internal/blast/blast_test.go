package blast

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestClassifyTier(t *testing.T) {
	if got := ClassifyTier("authToken", 1, 1); !strings.HasPrefix(got, "Tier 2") {
		t.Fatalf("expected Tier 2 for authToken, got %q", got)
	}
	if got := ClassifyTier("helper", 3, 3); !strings.HasPrefix(got, "Tier 2") {
		t.Fatalf("expected Tier 2 for 3 distinct modules, got %q", got)
	}
	if got := ClassifyTier("helper", 3, 1); !strings.HasPrefix(got, "Tier 1") {
		t.Fatalf("expected Tier 1 for 3 matches in 1 module, got %q", got)
	}
	if got := ClassifyTier("helper", 1, 1); !strings.HasPrefix(got, "Tier 0") {
		t.Fatalf("expected Tier 0 for 1 match in 1 module, got %q", got)
	}
}

func TestScanSpecialSymbolsAndModules(t *testing.T) {
	root := t.TempDir()
	files := map[string]string{
		"a/one.js":   "const count = $state(0);\n",
		"b/two.ts":   "const view = @Directive();\n$state(1);\n",
		"c/three.go": "package c\nvar _ = $state\n",
	}
	for rel, content := range files {
		full := filepath.Join(root, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(full), 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte(content), 0644); err != nil {
			t.Fatal(err)
		}
	}

	res, err := Scan(root, "$state")
	if err != nil {
		t.Fatal(err)
	}
	if res.TotalMatches != 3 || res.DistinctModules != 3 {
		t.Fatalf("expected 3 matches across 3 modules, got %d matches / %d modules", res.TotalMatches, res.DistinctModules)
	}
	if !strings.HasPrefix(res.Tier, "Tier 2") {
		t.Fatalf("expected Tier 2 for 3 modules, got %q", res.Tier)
	}

	dirRes, err := Scan(root, "@Directive")
	if err != nil {
		t.Fatal(err)
	}
	if dirRes.TotalMatches != 1 {
		t.Fatalf("expected 1 match for @Directive, got %d", dirRes.TotalMatches)
	}
}
