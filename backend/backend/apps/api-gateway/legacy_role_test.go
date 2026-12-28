package main

import (
	"encoding/json"
	"testing"
)

func TestPG_LegacyOrgAdminPortfolio(t *testing.T) {
	pgSetup(t)
	r := newTestRouter(t)
	email := "early@example.test"
	id, _ := testAccount(t, r, email)
	_, other := testAccount(t, r, "other@example.test")
	login := func(role string) map[string]string {
		if _, err := DB.Exec("UPDATE users SET role=$1 WHERE id=$2", role, id); err != nil {
			t.Fatal(err)
		}
		w := doJSON(r, "POST", "/login", map[string]string{"email": email, "password": "initial-long-password"}, nil)
		var a AuthResponse
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &a) != nil || a.User.Role != role {
			t.Fatalf("login with %s: %d", role, w.Code)
		}
		return map[string]string{"Authorization": "Bearer " + a.Token}
	}
	mine := login("ORG_ADMIN")
	body := map[string]any{"name": "Site", "lat": 32.454369, "lon": 80.741062, "address": "x"}
	w := doJSON(r, "POST", "/assets", body, mine)
	var site Asset
	if w.Code != 201 || json.Unmarshal(w.Body.Bytes(), &site) != nil || site.UserID != id {
		t.Fatalf("create failed: %d", w.Code)
	}
	w = doJSON(r, "GET", "/assets", nil, mine)
	var sites []Asset
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &sites) != nil || len(sites) != 1 || sites[0].ID != site.ID {
		t.Fatal("saved asset missing on reload")
	}
	if doJSON(r, "PUT", "/assets/"+site.ID, body, other).Code != 404 ||
		doJSON(r, "DELETE", "/assets/"+site.ID, nil, mine).Code != 403 ||
		doJSON(r, "GET", "/admin/applications", nil, mine).Code != 403 {
		t.Fatal("asset ownership or administrator boundary violated")
	}
	for _, role := range []string{"viewer", "org_admin", "unknown"} {
		if doJSON(r, "POST", "/assets", body, login(role)).Code != 403 {
			t.Fatalf("unexpected write for %q", role)
		}
	}
}
