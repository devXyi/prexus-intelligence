package main

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"time"
)

// One opt-in release test, no user identity or private records. Use public
// daily rainfall on a historical Mumbai point. Never send the results to AI.
func verifyLab(parent context.Context) {
	ctx, cancel := context.WithTimeout(parent, 3*time.Minute)
	defer cancel()
	query := []byte(`{"dataset":"power","lat":19.076,"lon":72.878,"start":"2024-06-01","end":"2024-08-31"}`)
	for try := 0; try < 3; try++ {
		if !sleepCtx(ctx, 25*time.Second) {
			return
		}
		code, data, err := callEngine(ctx, engineClientPost, http.MethodPost, "/api/v1/lab/series", query)
		var series struct {
			Rows []struct {
				Rain *float64 `json:"PRECTOTCORR"`
			} `json:"rows"`
			Hash string `json:"snapshot_sha256"`
		}
		if err != nil || code != 200 || json.Unmarshal(data, &series) != nil || len(series.Rows) != 92 {
			log.Printf("[lab-check] POWER HTTP %d incomplete", code)
			continue
		}
		var points [][]any
		idx := make(map[float64]int)
		for _, row := range series.Rows {
			if row.Rain == nil {
				log.Print("[lab-check] incomplete rainfall")
				return
			}
			x := *row.Rain
			if i, ok := idx[x]; ok {
				points[i][2] = points[i][2].(int) + 1
			} else {
				idx[x] = len(points)
				points = append(points, []any{x, nil, 1})
			}
		}
		body, err := json.Marshal(map[string]any{
			"version": "joint-empirical-v1", "points": points, "rows": len(series.Rows),
			"manifest_sha256": series.Hash, "periods": 3, "budget": 1000000, "seed": 92841, "stopping": "fixed",
			"primary": map[string]any{"unit": "mm", "reducer": "sum", "threshold": 100, "comparison": "gt"},
			"secondary": nil,
		})
		if err != nil {
			return
		}
		code, data, err = callEngine(ctx, engineClientPost, http.MethodPost, "/api/v1/lab/runs", body)
		var run struct {
			Status   string
			Sampling struct {
				Stopping string
				Draws    int
				Hits     int        `json:"event_count"`
				CI       [2]float64 `json:"mc_ci_95"`
			}
		}
		if err != nil || code != 200 || json.Unmarshal(data, &run) != nil ||
			run.Sampling.Stopping != "fixed" || run.Sampling.Draws != 1000000 {
			log.Printf("[lab-check] simulation HTTP %d incomplete", code)
			continue
		}
		log.Printf("[lab-check] POWER rows=%d status=%s draws=%d hits=%d interval=%v", len(series.Rows), run.Status, run.Sampling.Draws, run.Sampling.Hits, run.Sampling.CI)
		return
	}
}

// Window-limited deployment check. No account, portfolio or persistent writes.
// The threshold exercises the endpoint and has no operational significance.
func verifySiteReview(parent context.Context) {
	ctx, cancel := context.WithTimeout(parent, 3*time.Minute)
	defer cancel()
	query := []byte(`{"lat":19.076,"lon":72.878,"metric":"precipitation","threshold":1}`)
	for try := 0; try < 3; try++ {
		if !sleepCtx(ctx, 25*time.Second) {
			return
		}
		status, body, err := callEngine(ctx, engineClientPost, http.MethodPost, "/api/v1/lab/review", query)
		var report struct {
			Version string            `json:"version"`
			Paired  int               `json:"paired"`
			Windows []json.RawMessage `json:"windows"`
			Sources []struct {
				Status string `json:"status"`
			} `json:"sources"`
		}
		if err != nil || status != 200 || json.Unmarshal(body, &report) != nil ||
			report.Version != "site-review-v1" || len(report.Sources) != 2 || len(report.Windows) < 3 {
			log.Printf("[site-review-check] engine HTTP %d incomplete", status)
			continue
		}
		log.Printf("[site-review-check] Mumbai IFS=%s GFS=%s paired=%d windows=%d",
			report.Sources[0].Status, report.Sources[1].Status, report.Paired, len(report.Windows))
		if report.Paired == len(report.Windows) {
			return
		}
	}
}
