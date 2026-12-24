package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"strings"
	"time"
)

// Opt-in startup diagnostics for hosted providers. Only log HTTP status.
// Never probe personal keys, submit prompts or send local-provider credentials.
func verifyModelAccess(parent context.Context, client *http.Client) {
	probe := func(label, url, header, value string) {
		ctx, cancel := context.WithTimeout(parent, 8*time.Second)
		defer cancel()
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
		if err != nil {
			return
		}
		req.Header.Set(header, value)
		resp, err := client.Do(req)
		if err != nil {
			log.Printf("[model-check] %s unreachable", label)
			return
		}
		resp.Body.Close()
		log.Printf("[model-check] %s HTTP %d", label, resp.StatusCode)
	}
	if key := strings.TrimSpace(os.Getenv("OPENROUTER_API_KEY")); openRouterSelected() && key != "" {
		probe("openrouter-key", "https://openrouter.ai/api/v1/key", "Authorization", "Bearer "+key)
	}
	const google = "https://generativelanguage.googleapis.com"
	if key := strings.TrimSpace(os.Getenv("GEMINI_API_KEY")); baseURL("GEMINI_BASE_URL", google) == google && key != "" {
		for _, model := range []string{geminiHydrogen, geminiHelium} {
			probe(model, google+"/v1beta/models/"+model, "x-goog-api-key", key)
		}
	}
}
