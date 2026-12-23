package main

import (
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
	c.JSON(http.StatusOK, gin.H{
		"claude": os.Getenv("ANTHROPIC_API_KEY") != "",
		"gemini": os.Getenv("GEMINI_API_KEY") != "",
		"openai": os.Getenv("OPENAI_API_KEY") != "" || os.Getenv("OPENAI_BASE_URL") != "",
	})
}
