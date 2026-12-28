package main

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestPG_CompanyPlanAndHistory(t *testing.T) {
	pgSetup(t)
	r := newTestRouter(t)
	id, owner := testAccount(t, r, "mine@example.test")
	_, other := testAccount(t, r, "theirs@example.test")
	const path = "/api/v1/company"
	expect := func(status int, hdr map[string]string, method, route string, body any) string {
		t.Helper()
		w := doJSON(r, method, route, body, hdr)
		if w.Code != status {
			t.Fatalf("%s %s: want %d, got %d %s", method, route, status, w.Code, w.Body.String())
		}
		return w.Body.String()
	}
	expect(401, nil, "GET", path, nil)
	asset := expect(201, owner, "POST", "/assets", map[string]any{"name": "Factory A", "lat": 0, "lon": 1})
	var a Asset
	if json.Unmarshal([]byte(asset), &a) != nil || a.ID == "" {
		t.Fatal("missing site")
	}
	row := map[string]any{"asset_id": a.ID, "replacement": 1000, "margin_per_day": 2, "outage_days": 5,
		"deductible": 0, "property_limit": 0, "damage_min_pct": 0, "damage_mode_pct": 10, "damage_max_pct": 20}
	plan := map[string]any{"scenario": "Heat", "basis": "Synthetic", "as_of": "2026-03-31", "seed": 42,
		"currency": "INR", "draws": 10000, "dependence": "common", "sites": []any{row}}
	in := map[string]any{"revision": 0, "plan": plan, "company": "Previous company"}
	expect(422, owner, "PUT", path, in)
	for _, h := range []map[string]string{owner, other} {
		expect(200, h, "PUT", "/me", map[string]string{"full_name": "User", "org_name": "Same company"})
	}
	expect(409, owner, "PUT", path, in)
	in["company"] = "Same company"
	expect(422, other, "PUT", path, in)
	expect(200, owner, "PUT", path, in)
	expect(409, owner, "PUT", path, in)
	req := map[string]any{"revision": 1}
	expect(409, other, "POST", path+"/runs", req)
	record := expect(201, owner, "POST", path+"/runs", req)
	if !strings.Contains(record, "Factory A") || !strings.Contains(record, "event-loss/1.0.0") {
		t.Fatal("incomplete run record")
	}
	expect(200, owner, "POST", path+"/runs", req)
	expect(404, other, "GET", path+"/runs/1", nil)
	if strings.Contains(expect(200, other, "GET", path, nil), "Heat") {
		t.Fatal("cross-account history")
	}
	in["revision"] = 1
	plan["scenario"] = "Flood"
	expect(200, owner, "PUT", path, in)
	expect(409, owner, "POST", path+"/runs", req)
	if !strings.Contains(expect(200, owner, "GET", path+"/runs/1", nil), "Heat") {
		t.Fatal("saved run changed after edit")
	}
	var summary struct{ Runs []any }
	if json.Unmarshal([]byte(expect(200, owner, "GET", path, nil)), &summary) != nil || len(summary.Runs) != 1 {
		t.Fatal("run replay duplicated the history")
	}
	if _, err := DB.Exec("UPDATE users SET role='viewer' WHERE id=$1", id); err != nil {
		t.Fatal(err)
	}
	expect(401, owner, "GET", path, nil)
}
