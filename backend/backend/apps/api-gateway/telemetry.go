package main

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"time"

	"github.com/gin-gonic/gin"
	"golang.org/x/time/rate"
)

// Rate limit by the authenticated account so a shared reverse proxy cannot
// consume the whole quota for every user. Bound aggregate provider traffic too.
func telemetryLimit() gin.HandlerFunc {
	users := newLimiterSet(rate.Every(2*time.Second), 12)
	global := rate.NewLimiter(rate.Every(time.Second), 24)
	return func(c *gin.Context) {
		c.Header("Cache-Control", "private, no-store")
		if !users.allow(c.GetString("user_id")) || !global.Allow() {
			c.Header("Retry-After", "3")
			c.AbortWithStatusJSON(http.StatusTooManyRequests, gin.H{"error": "Telemetry busy. Retry shortly."})
			return
		}
		c.Next()
	}
}

// Configuration indicates which providers can be selected. It is not a
// health check and never requires sending a prompt to an external model.
func handleAIProviders(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	uid := c.GetString("user_id")
	_, keyErr := readClaudeKey(c.Request.Context(), uid)
	_, storageErr := keyCipher()
	model := "GPT-OSS 120B"
	if !openRouterSelected() {
		model = envOr("OPENAI_MODEL", "gpt-4o")
	}
	state := gin.H{
		"claude": !localAI() && keyErr == nil, "claude_storage": !localAI() && storageErr == nil,
		"gemini": !localAI() && os.Getenv("GEMINI_API_KEY") != "",
		"openai": openAIConfigured(), "openai_label": model,
		"router": openRouterSelected(), "local_only": localAI(),
		"free_router": openRouterSelected() && openAIConfigured() && !localAI(),
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), dbTimeout)
	defer cancel()
	if a, _, err := loadAgent(ctx, uid); err == nil && agentEnabled(a.Provider) {
		state["agent"] = gin.H{"label": a.Label, "provider": a.Provider, "model": a.Model, "version": a.Version}
	}
	c.JSON(http.StatusOK, state)
}

// Optional post-deploy check using public Mumbai coordinates. Never load a
// customer asset or log the response body. Allow time for the Python rollout.
func verifyFeeds(parent context.Context) {
	ctx, cancel := context.WithTimeout(parent, 3*time.Minute)
	defer cancel()
	for attempt := 0; attempt < 4; attempt++ {
		if !sleepCtx(ctx, 25*time.Second) {
			return
		}
		status, body, err := callEngine(ctx, engineClientPost, http.MethodPost, "/api/v1/observations",
			[]byte(`{"lat":19.076,"lon":72.878}`))
		if err != nil || status != http.StatusOK {
			log.Printf("[feed-check] engine HTTP %d", status)
			continue
		}
		var result map[string]json.RawMessage
		if json.Unmarshal(body, &result) != nil {
			log.Print("[feed-check] invalid engine response")
			continue
		}
		pending := false
		for _, name := range []string{"firms", "weather", "era5"} {
			var block struct {
				Status string `json:"status"`
			}
			_ = json.Unmarshal(result[name], &block)
			switch block.Status {
			case "live", "pending", "error", "not_configured", "partial", "stale":
				pending = pending || block.Status == "pending"
				log.Printf("[feed-check] %s=%s", name, block.Status)
			default:
				log.Printf("[feed-check] %s=unknown", name)
			}
		}
		if !pending {
			return
		}
	}
}
