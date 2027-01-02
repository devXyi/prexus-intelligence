package main

import (
	"context"
	"encoding/json"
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
			strings.Contains(s, "Factory North") || strings.Contains(s, "Example Holdings") ||
			strings.Contains(s, "1m draws") || strings.Contains(s, "PRECTOTCORR") || strings.Contains(s, "Monte Carlo result") {
			t.Error("unexpected agent context")
		}
		io.WriteString(w, `{"model":"local-fixture","choices":[{"message":{"content":"### Browser test response\n**Safe text** <img src=bad>"}}]}`)
	}))
	defer model.Close()
	t.Setenv("METEORIUM_AI_MODE", "local")
	t.Setenv("OPENAI_BASE_URL", model.URL)
	t.Setenv("OPENAI_API_KEY", "")
	t.Setenv("OPENAI_MODEL", "local-fixture")
	// Verify the browser sends only the selected population and a digest.
	service := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/api/v1/lab/sources" {
			io.WriteString(w, `{"version":1,"sources":[]}`)
			return
		}
		raw, _ := io.ReadAll(r.Body)
		if r.URL.Path == "/api/v1/lab/sachet" {
			if len(raw) != 0 || r.URL.RawQuery != "" || r.Method != http.MethodGet {
				t.Error("district feed must not carry user data")
			}
			now := time.Now().UTC().Truncate(time.Second)
			json.NewEncoder(w).Encode(map[string]any{
				"version": "sachet-district-v1", "source": "https://sachet.ndma.gov.in/cap_public_website/rss/rss_india.xml",
				"checked_at": now, "refresh_by": now.Add(3 * time.Minute), "listed": 2, "attempted": 2,
				"invalid_links": 0, "unreadable": 1, "unmapped": 0, "ignored": 0, "superseded": 0,
				"records": []map[string]any{{
					"identifier": "test", "sender": "fixture", "sent": now, "link_id": "1", "kind": "Alert",
					"sha256": strings.Repeat("a", 64), "event": "Synthetic test", "severity": "Moderate",
					"language": "en-IN", "effective": now, "expires": now.Add(time.Hour), "districts": []string{"123"},
				}},
			})
			return
		}
		if r.URL.Path == "/api/v1/lab/series" {
			var params map[string]any
			if json.Unmarshal(raw, &params) != nil || len(params) != 5 || params["dataset"] != "power" ||
				params["lat"] != 19.076 || params["lon"] != 72.878 || params["start"] != "2024-06-01" || params["end"] != "2024-08-31" {
				t.Error("unexpected historical weather request")
			}
			first := time.Date(2024, 6, 1, 0, 0, 0, 0, time.UTC)
			rows := make([]map[string]any, 92)
			for i := range rows {
				rows[i] = map[string]any{"date": first.AddDate(0, 0, i).Format(time.DateOnly), "PRECTOTCORR": 40}
			}
			json.NewEncoder(w).Encode(map[string]any{
				"schema_version": "1.0", "dataset": "power", "requested": params, "data_class": "REANALYSIS",
				"rows": rows, "units": map[string]string{"PRECTOTCORR": "mm/day"}, "cadence_hours": 24,
				"snapshot_sha256": strings.Repeat("a", 64),
				"attribution": "Test only", "source": "fixture", "retrieved_at": time.Now().UTC(),
			})
			return
		}
		if r.URL.Path == "/api/v1/lab/review" {
			var params map[string]any
			if json.Unmarshal(raw, &params) != nil || len(params) != 4 ||
				params["lat"] != 19.076 || params["lon"] != 72.878 ||
				params["metric"] != "precipitation" || params["threshold"] != float64(10) {
				t.Error("unexpected site review request")
			}
			w.WriteHeader(http.StatusFailedDependency)
			io.WriteString(w, `{"detail":"no verified forecasts"}`)
			return
		}
		var q struct {
			Rows     int
			Seed     int64
			Manifest string `json:"manifest_sha256"`
			Points   [][]any
			Budget   int
			Periods  int
			Stopping string
			Primary  map[string]any
		}
		if r.URL.Path != "/api/v1/lab/runs" || json.Unmarshal(raw, &q) != nil || len(q.Manifest) != 64 ||
			strings.Contains(string(raw), "private-marker") || strings.Contains(string(raw), "rain_amount") {
			t.Error("unexpected simulation request")
			w.WriteHeader(422)
			return
		}
		if q.Stopping == "fixed" {
			if q.Rows != 92 || q.Budget != 1000000 || q.Periods != 3 || len(q.Points) != 1 ||
				len(q.Points[0]) != 3 || q.Points[0][0] != float64(40) || q.Points[0][2] != float64(92) ||
				q.Primary["threshold"] != float64(100) || q.Primary["reducer"] != "sum" ||
				q.Primary["unit"] != "mm" || q.Primary["comparison"] != "gt" {
				t.Error("unexpected fixed simulation inputs")
			}
			json.NewEncoder(w).Encode(map[string]any{
				"schema_version": "1.0", "simulation_id": strings.Repeat("b", 64), "data_class": "MODELLED",
				"status": "CONVERGED", "calibrated": false, "probability": 1,
				"provenance": map[string]any{"client_manifest_sha256": q.Manifest, "rows": 92, "random_seed": q.Seed,
					"model": "joint-empirical-v1", "input_snapshot_id": strings.Repeat("c", 64)},
				"sampling": map[string]any{"mc_ci_95": []float64{.99999, 1}, "draws": q.Budget, "budget": q.Budget,
					"event_count": q.Budget, "stopping": "fixed", "trace": []map[string]any{{"draws": q.Budget, "hits": q.Budget, "probability": 1}}},
				"primary_quantiles": map[string]any{"p05": 120, "p50": 120, "p95": 120},
			})
			return
		}
		if q.Rows != 4 || len(q.Points) != 3 {
			t.Error("unexpected Data lab records")
		}
		json.NewEncoder(w).Encode(map[string]any{
			"simulation_id": "fixture", "status": "PRECISION_TARGET_NOT_MET",
			"calibrated": false, "probability": .5, "warnings": []string{"fixture"},
			"provenance": map[string]any{"client_manifest_sha256": q.Manifest, "rows": 4, "random_seed": q.Seed},
			"sampling": map[string]any{"mc_ci_95": []float64{.49, .51}, "draws": 10000, "event_count": 5000, "trace": []int{}},
			"primary_quantiles": map[string]any{"p05": 0, "p50": 10, "p95": 20, "rank_error_95": .02},
		})
	}))
	defer service.Close()
	t.Setenv("DATA_ENGINE_URL", service.URL)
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
	files := strings.Fields("landing.html account.js access.js account.css meteorium.html company.html lab.html review.html")
	for _, name := range strings.Fields("category.css category.js desk.css watch.css watch-core.js watch.js desk-core.js desk-map.js desk-report.js desk.js layers.js appearance.css appearance.js guide.js meto-tools.js meto-run.js review.css review.js review-core.js review-sample.js controls.js earth.js globe.js map2d.js mode.js telemetry.js workspace.js workspace.css company.js company.css lab.js lab-reader.js lab.css land-110m.json") {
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
