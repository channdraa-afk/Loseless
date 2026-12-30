package main

import (
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"
)

func TestReadConfigDefaultsToStrict(t *testing.T) {
	dir := t.TempDir()
	orig, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chdir(orig) })
	if err := os.Chdir(dir); err != nil {
		t.Fatal(err)
	}

	cfg := readConfig()
	if cfg.AriseMode != "strict" {
		t.Fatalf("expected default ariseMode 'strict', got %q", cfg.AriseMode)
	}
	if resolveGateKeyword(cfg) != "Arise" {
		t.Fatalf("expected default gateKeyword 'Arise', got %q", resolveGateKeyword(cfg))
	}
	if resolveGateKeyword(ConfigState{GateKeyword: ""}) != "Arise" {
		t.Fatalf("expected empty gateKeyword to fall back to 'Arise'")
	}
	if resolveGateKeyword(ConfigState{GateKeyword: "Sikat"}) != "Sikat" {
		t.Fatalf("expected custom gateKeyword 'Sikat'")
	}
}

func TestSaveAndReadSessionAndTTL(t *testing.T) {
	sessionDir := t.TempDir()
	t.Setenv("LOSELESS_SESSION_DIR", sessionDir)

	if got := getSessionPath(); got != filepath.Join(sessionDir, "session.json") {
		t.Fatalf("unexpected session path: %q", got)
	}

	if err := saveSession(SessionState{Phase: 2, Bypassed: false, LastKeyword: "Arise"}); err != nil {
		t.Fatalf("saveSession failed: %v", err)
	}
	got := readSession()
	if got.Phase != 2 || got.LastKeyword != "Arise" {
		t.Fatalf("unexpected loaded session: %+v", got)
	}

	staleMs := time.Now().Add(-15 * time.Minute).UnixMilli()
	data := []byte(`{"phase":2,"bypassed":false,"updatedAt":` + strconv.FormatInt(staleMs, 10) + `}`)
	if err := os.WriteFile(getSessionPath(), data, 0644); err != nil {
		t.Fatal(err)
	}
	expired := readSession()
	if expired.Phase != 1 {
		t.Fatalf("expected expired session to auto-relock to Phase 1, got %d", expired.Phase)
	}
}

func TestSaveSessionReturnsErrorOnDirTarget(t *testing.T) {
	sessionDir := t.TempDir()
	t.Setenv("LOSELESS_SESSION_DIR", sessionDir)
	if err := os.Mkdir(filepath.Join(sessionDir, "session.json"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := saveSession(SessionState{Phase: 2}); err == nil {
		t.Fatalf("expected saveSession to return error when target is a directory")
	}
}
