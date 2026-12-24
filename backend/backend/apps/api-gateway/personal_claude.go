package main

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

// A personal credential is never forwarded to a configurable provider URL.
type claudeCredential struct{}

var errKeyUnavailable = errors.New("personal credential unavailable")

func keyCipher() (cipher.AEAD, error) {
	key, err := hex.DecodeString(os.Getenv("CLAUDE_KEY_ENCRYPTION_KEY"))
	if err != nil || len(key) != 32 {
		return nil, errKeyUnavailable
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

func keyScope(uid string) []byte { return []byte("prexus/claude/v1/" + uid) }

func readClaudeKey(parent context.Context, uid string) (string, error) {
	aead, err := keyCipher()
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(parent, authTimeout)
	defer cancel()
	var data []byte
	err = DB.QueryRowContext(ctx, "SELECT claude_key FROM prexus_private.account_secrets WHERE user_id=$1", uid).Scan(&data)
	if err != nil || len(data) <= aead.NonceSize()+aead.Overhead() {
		return "", errKeyUnavailable
	}
	n := aead.NonceSize()
	raw, err := aead.Open(nil, data[:n], data[n:], keyScope(uid))
	if err != nil {
		return "", errKeyUnavailable
	}
	return string(raw), nil
}

func saveClaudeKey(client *http.Client) gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		uid := c.GetString("user_id")
		var body struct {
			Key string `json:"key"`
		}
		if c.ShouldBindJSON(&body) != nil || !strings.HasPrefix(body.Key, "sk-ant-") ||
			len(body.Key) < 24 || len(body.Key) > 512 || strings.ContainsAny(body.Key, " \t\r\n") {
			c.JSON(400, gin.H{"error": "Enter an Anthropic API key."})
			return
		}
		aead, err := keyCipher()
		if err != nil {
			c.JSON(503, gin.H{"error": "Key storage unavailable."})
			return
		}
		// Verify model access without sending a prompt or creating a completion.
		ctx, cancel := context.WithTimeout(c.Request.Context(), 12*time.Second)
		defer cancel()
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://api.anthropic.com/v1/models/"+defaultModel, nil)
		if err != nil {
			c.Status(500)
			return
		}
		req.Header.Set("x-api-key", body.Key)
		req.Header.Set("anthropic-version", "2023-06-01")
		res, err := client.Do(req)
		if err != nil {
			c.JSON(502, gin.H{"error": "Cannot reach Anthropic. No change was made."})
			return
		}
		res.Body.Close()
		if res.StatusCode == 401 || res.StatusCode == 403 {
			c.JSON(422, gin.H{"error": "Anthropic rejected this key or its model permissions."})
			return
		}
		if res.StatusCode != http.StatusOK {
			c.JSON(502, gin.H{"error": "Could not verify Claude access. Try again later."})
			return
		}
		nonce := make([]byte, aead.NonceSize())
		if _, err = rand.Read(nonce); err != nil {
			c.Status(500)
			return
		}
		data := aead.Seal(nonce, nonce, []byte(body.Key), keyScope(uid))
		_, err = DB.ExecContext(ctx, `INSERT INTO prexus_private.account_secrets(user_id,claude_key)
			VALUES ($1,$2) ON CONFLICT (user_id) DO UPDATE SET claude_key=excluded.claude_key`, uid, data)
		if err != nil {
			c.JSON(503, gin.H{"error": "Unable to save key."})
			return
		}
		c.Status(http.StatusNoContent)
	}
}

func deleteClaudeKey(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	ctx, cancel := context.WithTimeout(c.Request.Context(), authTimeout)
	defer cancel()
	_, err := DB.ExecContext(ctx, "UPDATE prexus_private.account_secrets SET claude_key=NULL WHERE user_id=$1", c.GetString("user_id"))
	if err != nil {
		c.JSON(503, gin.H{"error": "Unable to remove key."})
		return
	}
	c.Status(http.StatusNoContent)
}

func personalClaude(c *gin.Context) {
	key, err := readClaudeKey(c.Request.Context(), c.GetString("user_id"))
	if err != nil {
		c.AbortWithStatusJSON(403, gin.H{"error": "Connect your own Claude API key in settings."})
		return
	}
	c.Request = c.Request.WithContext(context.WithValue(c.Request.Context(), claudeCredential{}, key))
	c.Next()
}
