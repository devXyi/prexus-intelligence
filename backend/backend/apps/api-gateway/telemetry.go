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
	_, keyErr := readClaudeKey(c.Request.Context(), c.GetString("user_id"))
	_, storageErr := keyCipher()
	c.JSON(http.StatusOK, gin.H{
		"claude": keyErr == nil,
		"claude_storage": storageErr == nil,
		"gemini": os.Getenv("GEMINI_API_KEY") != "",
		"openai": openAIConfigured(),
	})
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
		status, body, err := callEngine(ctx, engineClientPost, http.MethodPost, "/telemetry",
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
		for _, name := range []string{"firms", "weather", "era5"} {
			var block struct {
				Status string `json:"status"`
			}
			_ = json.Unmarshal(result[name], &block)
			switch block.Status {
			case "live", "pending", "error", "not_configured", "partial":
				log.Printf("[feed-check] %s=%s", name, block.Status)
			default:
				log.Printf("[feed-check] %s=unknown", name)
			}
		}
		return
	}
}
