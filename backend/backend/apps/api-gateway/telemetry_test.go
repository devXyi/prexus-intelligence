package main

import (
	"database/sql/driver"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestTelemetryEndToEnd(t *testing.T) {
	var hits atomic.Int32
	engine := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if (r.URL.Path != "/telemetry" && r.URL.Path != "/api/v1/observations") || r.Header.Get("Authorization") != "Bearer engine-test" {
			t.Error("incorrect upstream request")
		}
		hits.Add(1)
		w.Header().Set("Content-Type", "application/json")
		io.WriteString(w, `{"firms":{"status":"partial"}}`)
	}))
	defer engine.Close()
	t.Setenv("DATA_ENGINE_URL", engine.URL)
	t.Setenv("ENGINE_SECRET", "engine-test")
	t.Setenv("ALLOWED_ORIGINS", "https://prexus.in,https://www.prexus.in")
	t.Setenv("JWT_SECRET", strings.Repeat("t", 48))
	f := newFakeDB(t)
	f.QueryCols = []string{"session_version"}
	f.QueryRows = [][]driver.Value{{int64(0)}}
	r := buildRouter()
	w := doJSON(r, "OPTIONS", "/telemetry", nil, map[string]string{
		"Origin": "https://prexus.in", "Access-Control-Request-Method": "POST",
		"Access-Control-Request-Headers": "Content-Type,Authorization",
	})
	if w.Code != 204 || w.Header().Get("Access-Control-Allow-Origin") != "https://prexus.in" {
		t.Fatalf("preflight failed: %d", w.Code)
	}
	for role, want := range map[string]int{"viewer": 403, "user": 200} {
		token, err := issueToken("sample", "test@example.org", role)
		if err != nil {
			t.Fatal(err)
		}
		w = doJSON(r, "POST", "/telemetry", map[string]int{"lat": 0, "lon": 0},
			map[string]string{"Authorization": "Bearer " + token})
		if w.Code != want || (want == 200 && w.Header().Get("Cache-Control") != "private, no-store") {
			t.Errorf("role %s: status %d", role, w.Code)
		}
	}
	if w := doJSON(r, "POST", "/api/v1/observations", map[string]int{"lat": 0, "lon": 0}, nil); w.Code != 401 {
		t.Fatal("v1 accepted anonymous access")
	}
	token, err := issueToken("sample", "test@example.org", "user")
	if err != nil {
		t.Fatal(err)
	}
	w = doJSON(r, "POST", "/api/v1/observations", map[string]int{"lat": 0, "lon": 0},
		map[string]string{"Authorization": "Bearer " + token})
	if w.Code != 200 || w.Header().Get("Cache-Control") != "private, no-store" || hits.Load() != 2 {
		t.Fatal("expected two authenticated and uncached engine requests")
	}
}

type referenceTransport func(*http.Request) (*http.Response, error)

func (f referenceTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestReferenceMailAndPersistence(t *testing.T) {
	t.Setenv("NOTIFY_FROM", "alerts@example.org")
	t.Setenv("NOTIFY_EMAILS", "team@example.org")
	t.Setenv("RESEND_API_KEY", "local-test-value")
	if !mailConfigured() {
		t.Fatal("missing HTTPS notification configuration")
	}
	ref := "PRX-MET-AABBCCDD"
	client := &http.Client{Transport: referenceTransport(func(r *http.Request) (*http.Response, error) {
		b, _ := io.ReadAll(r.Body)
		if r.URL.String() != "https://api.resend.com/emails" || !strings.Contains(string(b), ref) ||
			r.Header.Get("Idempotency-Key") != "prexus/"+ref || strings.Contains(string(b), "local-test-value") {
			t.Error("invalid reference notification")
		}
		return &http.Response{StatusCode: 200, Body: http.NoBody}, nil
	})}
	if err := sendReference(client, ref); err != nil {
		t.Fatal(err)
	}
	DB = nil
	if w := doJSON(newTestRouter(t), "POST", "/apply", validApply(), nil); w.Code != 503 {
		t.Fatal("an email reference cannot replace a saved application")
	}
}

func TestReleaseCheckWindow(t *testing.T) {
	t.Setenv("METEORIUM_AI_MODE", "hosted")
	const key = "METEORIUM_FEED_CHECK_UNTIL"
	for _, deadline := range []string{"", "invalid", time.Now().Add(-time.Minute).Format(time.RFC3339), time.Now().Add(time.Hour).Format(time.RFC3339)} {
		t.Setenv(key, deadline)
		if checkWindow(key) {
			t.Fatal("accepted invalid release check window")
		}
	}
	t.Setenv(key, time.Now().Add(time.Minute).Format(time.RFC3339))
	if !checkWindow(key) {
		t.Fatal("missing release window")
	}
	t.Setenv("METEORIUM_AI_MODE", "local")
	if checkWindow(key) {
		t.Fatal("unexpected local deployment check")
	}
}
