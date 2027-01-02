package main

import (
	"database/sql/driver"
	"io"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
)

func TestLabProtectedAndScoped(t *testing.T) {
	var hits atomic.Int32
	engine := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer service-test" {
			t.Error("incorrect upstream identity")
		}
		hits.Add(1)
		io.WriteString(w, `{"status":"CONVERGED"}`)
	}))
	defer engine.Close()
	t.Setenv("DATA_ENGINE_URL", engine.URL)
	t.Setenv("ENGINE_SECRET", "service-test")
	f := newFakeDB(t)
	f.QueryCols = []string{"session_version"}
	f.QueryRows = [][]driver.Value{{int64(0)}}
	r := newTestRouter(t)
	for _, path := range []string{"sources", "sachet", "discover", "series", "runs", "review"} {
		before := hits.Load()
		method := http.MethodPost
		if path == "sources" || path == "sachet" {
			method = http.MethodGet
		}
		endpoint := "/api/v1/lab/" + path
		if doJSON(r, method, endpoint, nil, nil).Code != 401 {
			t.Fatal("anonymous access")
		}
		for _, user := range []string{"denied", "A", "B", "A"} {
			role, want := "user", 200
			if user == "denied" {
				role, want = "viewer", 403
			}
			tok, err := issueToken(user, "lab@example.org", role)
			if err != nil {
				t.Fatal(err)
			}
			resp := doJSON(r, method, endpoint, map[string]int{"seed": 1}, map[string]string{"Authorization": "Bearer " + tok})
			if resp.Code != want || (want == 200 && resp.Header().Get("Cache-Control") != "private, no-store") {
				t.Fatalf("%s %s %d", path, user, resp.Code)
			}
		}
		wantHits := int32(3)
		if path == "runs" {
			wantHits = 2 // Only the same account's repeated simulation is cached.
		}
		if got := hits.Load() - before; got != wantHits {
			t.Fatalf("%s: got %d upstream requests, want %d", path, got, wantHits)
		}
	}
}
