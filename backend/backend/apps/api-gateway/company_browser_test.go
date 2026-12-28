package main

import (
	"context"
	"io"
	"mime"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Full portal test against the real router and disposable Postgres. The only
// model server is a loopback fixture. Never open the public portal in CI.
func TestPG_MeteoriumBrowser(t *testing.T) {
	pgSetup(t)
	chrome, err := exec.LookPath("google-chrome")
	if err != nil {
		if os.Getenv("GITHUB_ACTIONS") == "true" {
			t.Fatal("CI requires Chrome")
		}
		t.Skip("Chrome not installed")
	}
	model := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		s := string(body)
		if !strings.Contains(s, "Explain loss drivers") || !strings.Contains(s, "What is P95") ||
			strings.Contains(s, "Factory North") || strings.Contains(s, "Example Holdings") {
			t.Error("unexpected agent context")
		}
		io.WriteString(w, `{"model":"local-fixture","choices":[{"message":{"content":"Browser test response"}}]}`)
	}))
	defer model.Close()
	t.Setenv("METEORIUM_AI_MODE", "local")
	t.Setenv("OPENAI_BASE_URL", model.URL)
	t.Setenv("OPENAI_API_KEY", "")
	t.Setenv("OPENAI_MODEL", "local-fixture")
	r := newTestRouter(t)
	id, _ := testAccount(t, r, "browser@example.test")
	if _, err := DB.Exec("UPDATE users SET role='ORG_ADMIN' WHERE id=$1", id); err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	mux.Handle("/", r)
	result := make(chan string, 1)
	mux.HandleFunc("/done", func(w http.ResponseWriter, req *http.Request) {
		data, _ := io.ReadAll(io.LimitReader(req.Body, 200))
		select {
		case result <- string(data):
		default:
		}
	})
	srv := httptest.NewUnstartedServer(mux)
	origin := "http://" + srv.Listener.Addr().String()
	mux.HandleFunc("/start", func(w http.ResponseWriter, req *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		io.WriteString(w, `<!doctype html><iframe width="1250" height="820" src="/frontend/landing.html"></iframe><script src="/verify.js"></script>`)
	})
	mux.HandleFunc("/verify.js", func(w http.ResponseWriter, req *http.Request) {
		http.ServeFile(w, req, "testdata/company-flow.js")
	})
	root := repoRoot(t)
	files := strings.Fields("landing.html account.js access.js account.css meteorium.html company.html")
	for _, name := range strings.Fields("controls.js earth.js globe.js map2d.js mode.js telemetry.js workspace.js workspace.css company.js company.css land-110m.json") {
		files = append(files, "modules/meteorium/"+name)
	}
	for _, file := range files {
		raw, err := os.ReadFile(filepath.Join(root, "frontend", file))
		if err != nil {
			t.Fatal(err)
		}
		lines := strings.Split(string(raw), "\n")
		for i, line := range lines {
			if strings.HasPrefix(line, `<link `) && strings.Contains(line, "https://") || strings.HasPrefix(line, `<script async src="https://`) {
				lines[i] = ""
			}
		}
		data := strings.ReplaceAll(strings.Join(lines, "\n"), "https://prexus-intelligence.onrender.com", origin)
		mux.HandleFunc("/frontend/"+file, func(w http.ResponseWriter, req *http.Request) {
			w.Header().Set("Content-Type", mime.TypeByExtension(filepath.Ext(file)))
			io.WriteString(w, data)
		})
	}
	srv.Start()
	defer srv.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 55*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, chrome, "--headless", "--no-first-run", "--disable-background-networking",
		"--disable-dev-shm-usage", "--window-size=1440,940", "--user-data-dir="+t.TempDir(), origin+"/start")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() {
		_ = cmd.Process.Signal(os.Interrupt)
		_ = cmd.Wait()
	}()
	select {
	case stage := <-result:
		if stage != "ok" {
			t.Fatalf("Meteorium browser stopped at %s", stage)
		}
	case <-ctx.Done():
		t.Fatal("no browser receipt")
	}
}
