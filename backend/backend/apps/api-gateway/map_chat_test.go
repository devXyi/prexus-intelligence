package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestPG_SelectedLocation(t *testing.T) {
	pgSetup(t)
	r := newTestRouter(t)
	_, mine := testAccount(t, r, "map-viewer@example.test")
	_, other := testAccount(t, r, "other-map@example.test")
	for _, body := range []string{`{"name":"A","lon":0}`, `{"name":"B","lat":91,"lon":5}`, `{"name":"C","lat":0,"lon":-181}`} {
		if doJSON(r, "POST", "/assets", []byte(body), mine).Code != 400 {
			t.Fatal("invalid point accepted")
		}
	}
	body := map[string]any{"name": "Test", "address": "User label", "lat": 0, "lon": 0, "type": "Site"}
	w := doJSON(r, "POST", "/assets", body, mine)
	var site Asset
	if w.Code != 201 || json.Unmarshal(w.Body.Bytes(), &site) != nil || site.ID == "" || site.Address != "User label" || site.ValueMM != nil {
		t.Fatalf("coordinate only save: %d %s", w.Code, w.Body.String())
	}
	w = doJSON(r, "GET", "/assets", nil, mine)
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"value_mm":null`) || !strings.Contains(w.Body.String(), "User label") {
		t.Fatal("missing location or invented valuation")
	}
	if strings.TrimSpace(doJSON(r, "GET", "/assets", nil, other).Body.String()) != "[]" {
		t.Fatal("cross-account location")
	}
	delete(body, "address")
	body["value_mm"] = 1.25
	w = doJSON(r, "PUT", "/assets/"+site.ID, body, mine)
	if w.Code != 200 || !strings.Contains(w.Body.String(), "User label") || !strings.Contains(w.Body.String(), `"value_mm":1.25`) {
		t.Fatalf("update lost location: %d %s", w.Code, w.Body.String())
	}
}

func TestFreeChatRoutesAndTimeout(t *testing.T) {
	t.Setenv("OPENAI_BASE_URL", "")
	t.Setenv("OPENROUTER_API_KEY", "local-fixture")
	t.Setenv("GEMINI_API_KEY", "local-fixture")
	original := sharedAIClient
	t.Cleanup(func() { sharedAIClient = original })
	for _, tc := range []struct {
		status int
		optIn  bool
		calls  int
		want   int
	}{
		{404, true, 2, 200}, {503, true, 2, 200}, {404, false, 1, 502},
		{200, true, 1, 200}, {429, true, 1, 429}, {403, true, 1, 502},
	} {
		calls := 0
		sharedAIClient = &http.Client{Transport: referenceTransport(func(req *http.Request) (*http.Response, error) {
			var sent map[string]any
			if err := json.NewDecoder(req.Body).Decode(&sent); err != nil {
				t.Fatal(err)
			}
			want, code := openRouterModel, tc.status
			if calls > 0 {
				want, code = "openrouter/free", 200
			}
			calls++
			if sent["model"] != want || sent["free_fallback"] != nil || req.URL.String() != "https://openrouter.ai/api/v1/chat/completions" {
				t.Fatal("model or endpoint outside approved free routes")
			}
			return &http.Response{StatusCode: code, Body: io.NopCloser(strings.NewReader(`{"choices":[{"message":{"content":"ok"}}]}`))}, nil
		})}
		body := map[string]any{"model": "paid", "messages": []string{"test"}, "free_fallback": tc.optIn}
		w := doJSON(claudeRouter(), "POST", "/openai", body, nil)
		if calls != tc.calls || w.Code != tc.want {
			t.Fatalf("%+v: calls=%d HTTP %d", tc, calls, w.Code)
		}
	}
	sharedAIClient = &http.Client{Transport: referenceTransport(func(req *http.Request) (*http.Response, error) {
		deadline, ok := req.Context().Deadline()
		if !ok || time.Until(deadline) < 60*time.Second || time.Until(deadline) > 70*time.Second {
			t.Fatal("unexpected deadline")
		}
		return nil, context.DeadlineExceeded
	})}
	if w := doJSON(claudeRouter(), "POST", "/gemini", map[string]any{"contents": []string{"test"}}, nil); w.Code != 504 {
		t.Fatalf("timeout misclassified: %d", w.Code)
	}
}
