package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"log"
	"net/http"
	"net/mail"
	"os"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"golang.org/x/crypto/bcrypt"
)

const resetPage = "https://prexus.in/frontend/landing.html#reset="

var resetWorkers = make(chan struct{}, 8)

func requestPasswordReset(send func(string, string) error) gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		var body struct {
			Email string `json:"email" binding:"required,email,max=254"`
		}
		if c.ShouldBindJSON(&body) != nil {
			c.JSON(400, gin.H{"error": "Enter a valid email address."})
			return
		}
		if _, err := mail.ParseAddress(os.Getenv("NOTIFY_FROM")); err != nil || strings.TrimSpace(os.Getenv("RESEND_API_KEY")) == "" {
			c.JSON(503, gin.H{"error": "Password reset email is not available yet."})
			return
		}
		// Keep both the database lookup and mail delivery off the response path.
		select {
		case resetWorkers <- struct{}{}:
			go func(email string) {
				defer func() { <-resetWorkers }()
				if issueReset(email, send) != nil {
					log.Print("[recovery] could not issue reset email")
				}
			}(normalizeEmail(body.Email))
			c.JSON(202, gin.H{"status": "accepted"})
		default:
			c.JSON(503, gin.H{"error": "Please try again shortly."})
		}
	}
}

func issueReset(email string, send func(string, string) error) error {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return err
	}
	token := base64.RawURLEncoding.EncodeToString(raw)
	digest := sha256.Sum256([]byte(token))
	ctx, cancel := context.WithTimeout(context.Background(), authTimeout)
	defer cancel()
	var user string
	err := DB.QueryRowContext(ctx, `
		INSERT INTO prexus_private.account_secrets AS a(user_id,reset_digest,reset_until,requested_at)
		SELECT id,$2,now()+interval '15 minutes',now() FROM users WHERE email=$1
		ON CONFLICT (user_id) DO UPDATE SET reset_digest=excluded.reset_digest,
			reset_until=excluded.reset_until,requested_at=excluded.requested_at
		WHERE a.requested_at IS NULL OR a.requested_at <= now()-interval '60 seconds'
		RETURNING user_id`, email, digest[:]).Scan(&user)
	if err == sql.ErrNoRows {
		return nil
	}
	if err != nil {
		return err
	}
	if err = send(email, resetPage+token); err != nil {
		// A rejected message must not leave a usable link or block a retry.
		cleanup, stop := context.WithTimeout(context.Background(), authTimeout)
		defer stop()
		_, _ = DB.ExecContext(cleanup, `UPDATE prexus_private.account_secrets
			SET reset_digest=NULL,reset_until=NULL,requested_at=NULL
			WHERE user_id=$1 AND reset_digest=$2`, user, digest[:])
	}
	return err
}

func deliverReset(to, link string) error {
	data, err := json.Marshal(map[string]any{
		"from": os.Getenv("NOTIFY_FROM"), "to": []string{to},
		"subject": "Reset your Prexus password",
		"text": "Use this link within 15 minutes to choose a new password for Prexus Intelligence.\n\n" +
			link + "\n\nThis link works once. If you did not request a password reset, ignore this email.",
	})
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://api.resend.com/emails", bytes.NewReader(data))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+os.Getenv("RESEND_API_KEY"))
	res, err := sharedAIClient.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return http.ErrNotSupported
	}
	return nil
}

func resetPassword(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	var body struct {
		Token    string `json:"token"`
		Password string `json:"password"`
	}
	if c.ShouldBindJSON(&body) != nil || len(body.Token) != 43 || utf8.RuneCountInString(body.Password) < 12 || len(body.Password) > 72 {
		c.JSON(400, gin.H{"error": "Check the link and use at least 12 characters, up to 72 bytes."})
		return
	}
	digest := sha256.Sum256([]byte(body.Token))
	hash, err := bcrypt.GenerateFromPassword([]byte(body.Password), bcrypt.DefaultCost)
	if err != nil {
		c.JSON(500, gin.H{"error": "Unable to update password."})
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), authTimeout)
	defer cancel()
	var id string
	// A concurrent replay cannot consume the same row. Failure rolls back both writes.
	err = DB.QueryRowContext(ctx, `WITH claimed AS (
		UPDATE prexus_private.account_secrets SET reset_digest=NULL,reset_until=NULL
		WHERE reset_digest=$1 AND reset_until>now() RETURNING user_id
	) UPDATE users SET password_hash=$2,session_version=session_version+1,updated_at=now()
	FROM claimed WHERE users.id=claimed.user_id RETURNING users.id`, digest[:], string(hash)).Scan(&id)
	if err == sql.ErrNoRows {
		c.JSON(400, gin.H{"error": "This link is invalid or has expired. Request a new link."})
		return
	}
	if err != nil {
		c.JSON(503, gin.H{"error": "Unable to update password. Please try again."})
		return
	}
	c.Status(http.StatusNoContent)
}
