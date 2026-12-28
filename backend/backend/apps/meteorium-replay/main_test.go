package main

import (
	"bytes"
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/devXyi/prexus-intelligence/backend/internal/exposure"
)

func TestReplay(t *testing.T) {
	var plan exposure.Plan
	err := json.Unmarshal([]byte(`{
		"scenario":"Test","basis":"Synthetic","as_of":"2026-06-01","seed":93,
		"currency":"USD","draws":10000,"dependence":"independent",
		"sites":[{"asset_id":"a","replacement":12000,"damage_min_pct":2,
			"damage_mode_pct":8,"damage_max_pct":53,"margin_per_day":25,
			"outage_days":3,"deductible":500,"property_limit":7000}]
	}`), &plan)
	if err != nil {
		t.Fatal(err)
	}
	out, err := exposure.Run(context.Background(), plan)
	if err != nil {
		t.Fatal(err)
	}
	b, err := json.Marshal(map[string]any{"schema_version": "1.0", "plan": plan, "result": out, "revision": 1})
	if err != nil || verify(bytes.NewReader(b)) != nil {
		t.Fatal("valid export failed")
	}
	for _, changed := range []string{
		strings.Replace(string(b), `"seed":93`, `"seed":94`, 1),
		strings.Replace(string(b), `"calibrated":false`, `"calibrated":true`, 1),
		strings.Replace(string(b), `"p95":`, `"incorrect":`, 1),
		strings.Replace(string(b), `"schema_version":"1.0"`, `"schema_version":"2.0"`, 1),
		string(b) + "{}",
		string(b) + strings.Repeat(" ", maxFile),
	} {
		if verify(strings.NewReader(changed)) == nil {
			t.Fatal("accepted mismatching or invalid export")
		}
	}
}
