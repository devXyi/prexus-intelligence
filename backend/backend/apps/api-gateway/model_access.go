package main

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"strings"
	"time"
)

// Opt-in startup diagnostics for hosted providers. Only log HTTP status.
// The metadata check never forwards personal keys or local-provider credentials.
func verifyModelAccess(parent context.Context, client *http.Client) {
	defer checkFreeChat(parent)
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

// Time-limited release checks remain disabled when a window expires, a
// deadline is malformed, or the installation uses loopback-only inference.
func checkWindow(key string) bool {
	until, err := time.Parse(time.RFC3339, os.Getenv(key))
	remaining := time.Until(until)
	return !localAI() && err == nil && remaining > 0 && remaining <= 10*time.Minute
}

// Optional, time-boxed deployment check. Only exercise zero-price routing.
// Expires automatically, logs no response text and cannot use personal keys.
func checkFreeChat(parent context.Context) {
	if !checkWindow("METEORIUM_FREE_CHAT_CHECK_UNTIL") || !openRouterSelected() || !openAIConfigured() {
		return
	}
	ctx, cancel := context.WithTimeout(parent, chatTimeout)
	defer cancel()
	status, body, err := callProvider(ctx, "openai", map[string]any{
		"free_fallback": true,
		"messages": []map[string]string{{"role": "user", "content": "Reply only with OK."}},
		"max_tokens": 256,
	})
	var result struct {
		Choices []struct{ Message struct{ Content string } }
	}
	ok := err == nil && status == 200 && json.Unmarshal(body, &result) == nil &&
		len(result.Choices) > 0 && strings.TrimSpace(result.Choices[0].Message.Content) != ""
	log.Printf("[free-chat-check] HTTP %d text_received=%t", status, ok)
}
