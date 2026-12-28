package main

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestPG_PersonalAgentBoundary(t *testing.T) {
	pgSetup(t)
	t.Setenv("CLAUDE_KEY_ENCRYPTION_KEY", strings.Repeat("1e", 32))
	t.Setenv("METEORIUM_AI_MODE", "hosted")
	t.Setenv("OPENROUTER_API_KEY", "unused")
	t.Setenv("OPENAI_BASE_URL", "")
	r := newTestRouter(t)
	uid, mine := testAccount(t, r, "owner@example.test")
	_, other := testAccount(t, r, "other@example.test")
	key := strings.Repeat("example", 5)
	model := "accounts/test/models/sample#accounts/test/deployments/alpha"
	req := map[string]string{"provider": "fireworks", "model": model, "label": "Analyst", "instructions": "Be brief.", "key": key}
	orig := sharedAIClient
	t.Cleanup(func() { sharedAIClient = orig })
	status, posts := 200, 0
	sharedAIClient = &http.Client{Transport: referenceTransport(func(r *http.Request) (*http.Response, error) {
		if r.Header.Get("Authorization") != "Bearer "+key || r.URL.Host != "api.fireworks.ai" {
			t.Fatal("credential misrouted")
		}
		if r.Method == "GET" && r.URL.Path != "/v1/accounts/test/models/sample" {
			t.Fatal("incorrect verification")
		}
		if r.Method == "GET" {
			return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(`{"name":"accounts/test/models/sample"}`))}, nil
		}
		if r.Method == "POST" {
			posts++
			body, _ := io.ReadAll(r.Body)
			if r.URL.Path != "/inference/v1/chat/completions" || !bytes.Contains(body, []byte(model)) ||
				!bytes.Contains(body, []byte("Be brief.")) || bytes.Contains(body, []byte(key)) || bytes.Contains(body, []byte("owner@example.test")) {
				t.Fatal("incorrect data sent")
			}
		}
		return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(`{"choices":[{"message":{"content":"Hello"}}]}`))}, nil
	})}
	put := func(want int) agentConfig {
		w := doJSON(r, "PUT", "/me/agent", req, mine)
		var cfg agentConfig
		if w.Code != want || strings.Contains(w.Body.String(), key) || json.Unmarshal(w.Body.Bytes(), &cfg) != nil {
			t.Fatalf("agent settings HTTP %d, want %d", w.Code, want)
		}
		return cfg
	}
	status = 403
	put(422)
	status = 200
	cfg := put(200)
	if cfg.Label != "Analyst" || cfg.Version == "" {
		t.Fatal("agent missing")
	}
	var encrypted []byte
	if DB.QueryRow("SELECT credential FROM prexus_private.agents WHERE user_id=$1", uid).Scan(&encrypted) != nil ||
		bytes.Contains(encrypted, []byte(key)) || strings.Contains(doJSON(r, "GET", "/me/agent", nil, mine).Body.String(), key) {
		t.Fatal("plaintext credential")
	}
	if _, err := agentKey("other", cfg, encrypted); err == nil {
		t.Fatal("cross-account decryption")
	}
	const chat = "/api/v1/agent/chat"
	msg := map[string]any{"messages": []agentMessage{{"user", "Hello"}}, "version": cfg.Version}
	if doJSON(r, "POST", chat, msg, other).Code != 409 || doJSON(r, "POST", chat, msg, mine).Code != 200 || posts != 1 {
		t.Fatal("account boundary or chat")
	}
	status = 503
	if doJSON(r, "POST", chat, msg, mine).Code != 502 || posts != 2 {
		t.Fatal("unexpected agent fallback")
	}
	status = 200
	req["key"], req["version"] = "", cfg.Version
	updated := put(200)
	if doJSON(r, "POST", chat, msg, mine).Code != 409 || posts != 2 {
		t.Fatal("stale conversation routed to a changed model")
	}
	path := "/me/agent/" + updated.Version
	if doJSON(r, "DELETE", path, nil, other).Code != 409 || doJSON(r, "DELETE", path, nil, mine).Code != 204 ||
		strings.Contains(doJSON(r, "GET", "/me/agent", nil, mine).Body.String(), "Analyst") {
		t.Fatal("agent deletion")
	}
}

func TestPG_LocalOnlyRoutes(t *testing.T) {
	pgSetup(t)
	t.Setenv("METEORIUM_AI_MODE", "local")
	t.Setenv("OPENAI_BASE_URL", "https://api.openai.com/v1")
	t.Setenv("OPENAI_MODEL", "site-model")
	if validLocalModel() || agentEnabled("router") || agentEnabled("fireworks") {
		t.Fatal("hosted model enabled in local mode")
	}
	local := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/chat/completions" {
			t.Error("wrong local endpoint")
		}
		io.WriteString(w, `{"choices":[{"message":{"content":"offline test"}}]}`)
	}))
	defer local.Close()
	t.Setenv("OPENAI_BASE_URL", local.URL)
	t.Setenv("OPENAI_API_KEY", "")
	r := newTestRouter(t)
	_, mine := testAccount(t, r, "local@example.test")
	for _, path := range []string{"/gemini", "/chat", "/analyze", "/claude", "/api/v1/ai/free"} {
		if doJSON(r, "POST", path, nil, mine).Code != 403 {
			t.Fatalf("unexpected hosted route %s", path)
		}
	}
	a := doJSON(r, "PUT", "/me/agent", agentConfig{Label: "Plant", Provider: "local", Instructions: "Keep it short"}, mine)
	var cfg agentConfig
	if json.Unmarshal(a.Body.Bytes(), &cfg) != nil || cfg.Model != "site-model" {
		t.Fatalf("local agent HTTP %d", a.Code)
	}
	msg := map[string]any{"messages": []agentMessage{{"user", "Hi"}}, "version": cfg.Version}
	if w := doJSON(r, "POST", "/api/v1/agent/chat", msg, mine); w.Code != 200 || !strings.Contains(w.Body.String(), "offline test") {
		t.Fatal("local inference unavailable")
	}
}

func TestModelDestinations(t *testing.T) {
	for _, model := range []string{"https://host.invalid", "accounts/test/models/..", "accounts/a/models/x/../../z", "ft:abc:a::x?bad"} {
		for _, provider := range []string{"openai", "fireworks"} {
			if metadataURL(agentConfig{Provider: provider, Model: model}) != "" {
				t.Fatal("unsafe model identifier")
			}
		}
	}
	const model = "ft:gpt-4.1-mini-2025-04-14:org::abc"
	if metadataURL(agentConfig{Provider: "openai", Model: model}) != "https://api.openai.com/v1/models/"+model {
		t.Fatal("unsupported fine-tuned model")
	}
}

func TestAgentRegistryID(t *testing.T) {
	a := agentConfig{Provider: "openai", Model: "ft:gpt-4.1-mini-2025-04-14:org::abc"}
	if !modelMatches(a, strings.NewReader(`{"id":"`+a.Model+`"}`)) {
		t.Fatal("expected registry identity")
	}
	for _, data := range []string{`{"id":"wrong"}`, `{"name":"` + a.Model + `"}`, `{}`, `ok`} {
		if modelMatches(a, strings.NewReader(data)) {
			t.Fatal("accepted a different model or invalid response")
		}
	}
}

func TestPG_ExplicitFreeRouter(t *testing.T) {
	pgSetup(t)
	t.Setenv("METEORIUM_AI_MODE", "hosted")
	t.Setenv("OPENROUTER_API_KEY", "fixture")
	t.Setenv("OPENAI_BASE_URL", "")
	r := newTestRouter(t)
	_, mine := testAccount(t, r, "router@example.test")
	const route = "/api/v1/ai/free"
	if doJSON(r, "POST", route, nil, nil).Code != 401 {
		t.Fatal("anonymous inference")
	}
	orig := sharedAIClient
	t.Cleanup(func() { sharedAIClient = orig })
	calls := 0
	sharedAIClient = &http.Client{Transport: referenceTransport(func(req *http.Request) (*http.Response, error) {
		calls++
		var sent map[string]any
		if req.URL.String() != "https://openrouter.ai/api/v1/chat/completions" || req.Header.Get("Authorization") != "Bearer fixture" ||
			json.NewDecoder(req.Body).Decode(&sent) != nil || sent["model"] != "openrouter/free" || sent["free_fallback"] != nil || sent["tools"] != nil {
			t.Fatal("unexpected destination or request")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"model":"provider/test:free","choices":[{"message":{"content":"Response"}}]}`))}, nil
	})}
	var cfg struct {
		Free bool `json:"free_router"`
	}
	if json.Unmarshal(doJSON(r, "GET", "/ai/providers", nil, mine).Body.Bytes(), &cfg) != nil || !cfg.Free {
		t.Fatal("missing routing capability")
	}
	messages := []agentMessage{{"user", "Explain P95"}}
	body := map[string]any{"model": "paid", "tools": []string{"ignored"}, "messages": messages, "free_fallback": true}
	if w := doJSON(r, "POST", route, body, mine); w.Code != 200 || calls != 1 || !strings.Contains(w.Body.String(), "provider/test:free") {
		t.Fatal("expected a single direct request and model attribution")
	}
	var a agentConfig
	w := doJSON(r, "PUT", "/me/agent", agentConfig{Provider: "free", Label: "Analyst", Instructions: "Explain assumptions"}, mine)
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &a) != nil || a.Model != freeRouterModel {
		t.Fatal("unable to save automatic route")
	}
	chat := map[string]any{"messages": messages, "version": a.Version}
	if w := doJSON(r, "POST", "/api/v1/agent/chat", chat, mine); w.Code != 200 || calls != 2 || !strings.Contains(w.Body.String(), "provider/test:free") {
		t.Fatal("agent inference or attribution")
	}
	t.Setenv("OPENAI_BASE_URL", "http://127.0.0.1:8001/v1")
	if doJSON(r, "POST", route, body, mine).Code != 503 || doJSON(r, "POST", "/api/v1/agent/chat", chat, mine).Code != 409 || calls != 2 {
		t.Fatal("agent followed a changed endpoint")
	}
}
