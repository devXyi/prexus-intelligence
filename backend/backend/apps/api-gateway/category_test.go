package main

import (
	"encoding/json"
	"net/http"
	"testing"
)

func TestPG_WorkCategoryIsAnAccountPreference(t *testing.T) {
	pgSetup(t)
	r := newTestRouter(t)
	_, first := testAccount(t, r, "first-work@example.test")
	_, second := testAccount(t, r, "second-work@example.test")
	profile := func(headers map[string]string) UserDTO {
		t.Helper()
		response := doJSON(r, "GET", "/me", nil, headers)
		var u UserDTO
		if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &u) != nil {
			t.Fatalf("profile status %d", response.Code)
		}
		return u
	}
	before := profile(first)
	if before.WorkCategory != "" {
		t.Fatal("new accounts should choose their category")
	}
	for _, category := range []string{"", "ORG_ADMIN", "research ", "unknown"} {
		if doJSON(r, "PUT", "/me", map[string]string{"work_category": category}, first).Code != http.StatusBadRequest {
			t.Fatal("accepted unknown work category")
		}
	}
	for _, category := range []string{"research", "finance", "government", "other"} {
		body := map[string]string{"work_category": category, "role": "ORG_ADMIN"}
		if doJSON(r, "PUT", "/me", body, first).Code != http.StatusOK {
			t.Fatal("update failed")
		}
		u := profile(first)
		if u.WorkCategory != category || u.Role != before.Role || u.FullName != before.FullName || u.OrgName != before.OrgName {
			t.Fatal("category changed unrelated profile fields")
		}
	}
	if doJSON(r, "PUT", "/me", map[string]string{"full_name": "Edited"}, first).Code != http.StatusOK ||
		profile(first).WorkCategory != "other" || profile(second).WorkCategory != "" {
		t.Fatal("category lost on name change or crossed accounts")
	}
	w := doJSON(r, "POST", "/login", map[string]string{"email": "first-work@example.test", "password": "initial-long-password"}, nil)
	var session AuthResponse
	if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &session) != nil || session.User.WorkCategory != "other" {
		t.Fatal("category missing on next login")
	}
}
