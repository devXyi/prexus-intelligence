package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"os/exec"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func testAccount(t *testing.T, r http.Handler, email string) (string, map[string]string) {
	t.Helper()
	w := doJSON(r, "POST", "/register", gin.H{"email": email, "password": "initial-long-password"}, nil)
	var a AuthResponse
	if w.Code != 201 || json.Unmarshal(w.Body.Bytes(), &a) != nil || a.Token == "" {
		t.Fatalf("register: %d", w.Code)
	}
	return a.User.ID, map[string]string{"Authorization": "Bearer " + a.Token}
}

func TestPG_PasswordReset(t *testing.T) {
	pgSetup(t)
	r := newTestRouter(t)
	email := "person@example.test"
	_, first := testAccount(t, r, email)
	_, other := testAccount(t, r, "other@example.test")
	t.Setenv("RESEND_API_KEY", "")
	if doJSON(r, "POST", "/auth/forgot-password", gin.H{"email": email}, nil).Code != 503 {
		t.Fatal("no mail configuration")
	}
	var link string
	count := 0
	send := func(to, url string) error {
		if to != email || !strings.HasPrefix(url, resetPage) {
			t.Fatal("wrong destination")
		}
		count++
		link = strings.TrimPrefix(url, resetPage)
		return nil
	}
	for _, addr := range []string{"unknown@example.test", email, email} {
		if err := issueReset(addr, send); err != nil {
			t.Fatal(err)
		}
	}
	if count != 1 || len(link) != 43 {
		t.Fatal("cooldown or enumeration failure")
	}
	post := func() int {
		return doJSON(r, "POST", "/auth/reset-password", gin.H{"token": link, "password": "a-new-long-password"}, nil).Code
	}
	if _, err := DB.Exec("UPDATE prexus_private.account_secrets SET reset_until=now(),requested_at=NULL"); err != nil || post() != 400 {
		t.Fatal("expired token")
	}
	if issueReset(email, func(string, string) error { return errors.New("offline") }) == nil {
		t.Fatal("delivery failure not detected")
	}
	if issueReset(email, send) != nil || count != 2 || post() != 204 || post() != 400 {
		t.Fatal("retry or single-use failure")
	}
	if doJSON(r, "GET", "/me", nil, first).Code != 401 || doJSON(r, "GET", "/me", nil, other).Code != 200 {
		t.Fatal("incorrect session revocation")
	}
	for pass, want := range map[string]int{"initial-long-password": 401, "a-new-long-password": 200} {
		w := doJSON(r, "POST", "/login", gin.H{"email": email, "password": pass}, nil)
		if w.Code != want {
			t.Fatal("password replacement failed")
		}
		if want == 200 {
			var login AuthResponse
			if json.Unmarshal(w.Body.Bytes(), &login) != nil || doJSON(r, "GET", "/me", nil, map[string]string{"Authorization": "Bearer " + login.Token}).Code != 200 {
				t.Fatal("new session rejected")
			}
		}
	}
}

func TestPG_PersonalKeyIsolation(t *testing.T) {
	pgSetup(t)
	t.Setenv("CLAUDE_KEY_ENCRYPTION_KEY", strings.Repeat("ab", 32))
	t.Setenv("ANTHROPIC_API_KEY", "shared-must-not-enable")
	r := newTestRouter(t)
	a, hdr := testAccount(t, r, "one@example.test")
	b, second := testAccount(t, r, "two@example.test")
	key := "sk-ant-" + strings.Repeat("x", 32)
	code := 200
	client := &http.Client{Transport: referenceTransport(func(req *http.Request) (*http.Response, error) {
		if req.URL.String() != "https://api.anthropic.com/v1/models/"+defaultModel || req.Method != "GET" || req.Header.Get("x-api-key") != key {
			t.Fatal("wrong credential destination")
		}
		return &http.Response{StatusCode: code, Body: io.NopCloser(strings.NewReader(""))}, nil
	})}
	r.PUT("/test-save", AuthMiddleware(), saveClaudeKey(client))
	if doJSON(r, "PUT", "/me/claude-key", nil, nil).Code != 401 || doJSON(r, "PUT", "/test-save", gin.H{"key": key}, hdr).Code != 204 {
		t.Fatal("credential write")
	}
	code = 401
	if doJSON(r, "PUT", "/test-save", gin.H{"key": key}, hdr).Code != 422 {
		t.Fatal("unverified key accepted")
	}
	ctx := context.Background()
	var boxed []byte
	if DB.QueryRow("SELECT claude_key FROM prexus_private.account_secrets WHERE user_id=$1", a).Scan(&boxed) != nil || bytes.Contains(boxed, []byte(key)) {
		t.Fatal("plaintext storage")
	}
	if raw, err := readClaudeKey(ctx, a); err != nil || raw != key {
		t.Fatal("cannot decrypt own key")
	}
	if _, err := DB.Exec("INSERT INTO prexus_private.account_secrets(user_id,claude_key) VALUES ($1,$2)", b, boxed); err != nil {
		t.Fatal(err)
	}
	if _, err := readClaudeKey(ctx, b); err == nil || doJSON(r, "POST", "/claude", gin.H{}, second).Code != 403 {
		t.Fatal("cross-account access or server-key fallback")
	}
	w := doJSON(r, "GET", "/ai/providers", nil, hdr)
	if !strings.Contains(w.Body.String(), `"claude":true`) || strings.Contains(w.Body.String(), key) {
		t.Fatal("provider visibility")
	}
	if doJSON(r, "DELETE", "/me/claude-key", nil, hdr).Code != 204 || doJSON(r, "POST", "/claude", gin.H{}, hdr).Code != 403 {
		t.Fatal("credential not removed")
	}
}

// Exercise the consumer side of the gateway contract in full repository checkouts.
func TestPortalContract(t *testing.T) {
	const dir = "../../../../frontend/tests/"
	if _, err := os.Stat(dir); os.IsNotExist(err) {
		t.Skip("isolated gateway checkout")
	}
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node unavailable")
	}
	out, err := exec.Command(node, "--test", dir+"access.test.cjs", dir+"meteorium.test.cjs", dir+"lab.test.cjs", dir+"review.test.cjs", dir+"desk.test.cjs").CombinedOutput()
	if err != nil {
		t.Fatalf("frontend contract: %v\n%s", err, out)
	}
	t.Logf("%s", out)
}

func TestModelAccessChecksAreReadOnlyAndProviderSpecific(t *testing.T) {
	t.Setenv("OPENAI_BASE_URL", "")
	t.Setenv("GEMINI_BASE_URL", "")
	t.Setenv("OPENROUTER_API_KEY", "router-test")
	t.Setenv("GEMINI_API_KEY", "google-test")
	calls := 0
	client := &http.Client{Transport: referenceTransport(func(req *http.Request) (*http.Response, error) {
		calls++
		if req.Method != "GET" || req.Body != nil || req.URL.Scheme != "https" || req.URL.RawQuery != "" {
			t.Fatal("unexpected request")
		}
		switch req.URL.Host {
		case "openrouter.ai":
			if req.Header.Get("Authorization") != "Bearer router-test" || req.Header.Get("x-goog-api-key") != "" {
				t.Fatal("OpenRouter credential routing")
			}
		case "generativelanguage.googleapis.com":
			if req.Header.Get("x-goog-api-key") != "google-test" || req.Header.Get("Authorization") != "" {
				t.Fatal("Gemini credential routing")
			}
		default:
			t.Fatal("unexpected destination")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(""))}, nil
	})}
	verifyModelAccess(context.Background(), client)
	t.Setenv("OPENAI_BASE_URL", "http://localhost")
	t.Setenv("GEMINI_BASE_URL", "http://localhost")
	verifyModelAccess(context.Background(), client)
	if calls != 3 {
		t.Fatalf("expected three hosted checks only, got %d", calls)
	}
}
