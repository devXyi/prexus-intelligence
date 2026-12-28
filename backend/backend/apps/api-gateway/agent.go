package main

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
)

// Only administrators configure endpoints. User input is a model identifier,
// never a URL, custom header, executable, tool or system credential.
const (
	fireworksAPI = "https://api.fireworks.ai"
	openAIAPI    = "https://api.openai.com/v1"
)

var (
	fireworksID = regexp.MustCompile(`^accounts/[a-zA-Z0-9_-]+/models/[a-zA-Z0-9_.-]+(#accounts/[a-zA-Z0-9_-]+/deployments/[a-zA-Z0-9_-]+)?$`)
	tunedID     = regexp.MustCompile(`^ft:[A-Za-z0-9_.-]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]*:[A-Za-z0-9_-]+$`)
)

type agentConfig struct {
	Label        string `json:"label"`
	Provider     string `json:"provider"`
	Model        string `json:"model"`
	Instructions string `json:"instructions"`
	Version      string `json:"version"`
}

// Local mode is an AI routing policy only. It cannot certify network isolation.
func localAI() bool { return os.Getenv("METEORIUM_AI_MODE") == "local" }

func validLocalModel() bool {
	u, err := url.Parse(strings.TrimSpace(os.Getenv("OPENAI_BASE_URL")))
	return err == nil && (u.Scheme == "http" || u.Scheme == "https") &&
		net.ParseIP(u.Hostname()).IsLoopback() && u.User == nil && u.RawQuery == "" &&
		u.Fragment == "" && strings.TrimSpace(os.Getenv("OPENAI_MODEL")) != ""
}

func blockHostedAI(c *gin.Context) {
	if localAI() {
		c.AbortWithStatusJSON(403, gin.H{"error": "Hosted inference disabled."})
		return
	}
	c.Next()
}

func agentOptions() []string {
	if localAI() {
		if validLocalModel() {
			return []string{"local"}
		}
		return []string{}
	}
	opts := []string{}
	if openRouterSelected() && openAIConfigured() {
		opts = append(opts, "free", "router")
	}
	if _, err := keyCipher(); err == nil {
		opts = append(opts, "fireworks", "openai")
	}
	return opts
}

func agentEnabled(provider string) bool {
	for _, opt := range agentOptions() {
		if opt == provider {
			return true
		}
	}
	return false
}

func loadAgent(ctx context.Context, uid string) (agentConfig, []byte, error) {
	var cfg agentConfig
	var data []byte
	err := DB.QueryRowContext(ctx, `SELECT label,provider,model,instructions,version,credential
		FROM prexus_private.agents WHERE user_id=$1`, uid).Scan(&cfg.Label, &cfg.Provider, &cfg.Model, &cfg.Instructions, &cfg.Version, &data)
	return cfg, data, err
}

func agentScope(uid string, a agentConfig) []byte {
	return []byte("prexus/agent/v1/" + uid + "/" + a.Provider + "/" + a.Model)
}

func agentKey(uid string, a agentConfig, data []byte) (string, error) {
	box, err := keyCipher()
	if err != nil || len(data) <= box.NonceSize()+box.Overhead() {
		return "", errKeyUnavailable
	}
	n := box.NonceSize()
	key, err := box.Open(nil, data[:n], data[n:], agentScope(uid, a))
	if err != nil {
		return "", errKeyUnavailable
	}
	return string(key), nil
}

func agentSettings(c *gin.Context) {
	ctx, cancel := context.WithTimeout(c.Request.Context(), dbTimeout)
	defer cancel()
	a, _, err := loadAgent(ctx, c.GetString("user_id"))
	state := gin.H{"providers": agentOptions(), "agent": nil, "local_only": localAI()}
	if err == nil {
		state["agent"] = a
	} else if !errors.Is(err, sql.ErrNoRows) {
		storageError(c)
		return
	}
	c.JSON(200, state)
}

func metadataURL(a agentConfig) string {
	if a.Provider == "openai" && tunedID.MatchString(a.Model) {
		return openAIAPI + "/models/" + a.Model
	}
	if a.Provider == "fireworks" && fireworksID.MatchString(a.Model) {
		model, _, _ := strings.Cut(a.Model, "#")
		if strings.HasSuffix(model, "/.") || strings.HasSuffix(model, "/..") {
			return ""
		}
		return fireworksAPI + "/v1/" + model
	}
	return ""
}

// The registry identifies the model object. Inference (especially a specific
// LoRA deployment) can still be unavailable and is checked on first use.
func modelMatches(a agentConfig, response io.Reader) bool {
	body, err := io.ReadAll(io.LimitReader(response, (1<<20)+1))
	var item struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	}
	if err != nil || len(body) > 1<<20 || json.Unmarshal(body, &item) != nil {
		return false
	}
	model, _, _ := strings.Cut(a.Model, "#")
	return model != "" && ((a.Provider == "fireworks" && item.Name == model) ||
		(a.Provider == "openai" && item.ID == model))
}

func saveAgent(c *gin.Context) {
	var in struct {
		agentConfig
		Key string `json:"key"`
	}
	if !strictBody(c, &in) {
		return
	}
	a := in.agentConfig
	a.Label = strings.TrimSpace(a.Label)
	a.Instructions = strings.TrimSpace(a.Instructions)
	a.Model = strings.TrimSpace(a.Model)
	if !agentEnabled(a.Provider) || a.Label == "" || utf8.RuneCountInString(a.Label) > 48 ||
		a.Instructions == "" || utf8.RuneCountInString(a.Instructions) > 2000 || len(a.Model) > 240 {
		c.JSON(422, gin.H{"error": "Choose an enabled provider and supply a name and instructions."})
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 16*time.Second)
	defer cancel()
	uid := c.GetString("user_id")
	var data []byte
	if a.Provider == "local" || a.Provider == "router" || a.Provider == "free" {
		if in.Key != "" {
			c.JSON(422, gin.H{"error": "This route does not accept a personal key."})
			return
		}
		a.Model = openRouterModel
		if a.Provider == "free" {
			a.Model = freeRouterModel
		}
		if a.Provider == "local" {
			a.Model = strings.TrimSpace(os.Getenv("OPENAI_MODEL"))
		}
	} else {
		endpoint := metadataURL(a)
		if endpoint == "" {
			c.JSON(422, gin.H{"error": "Enter an existing fine-tuned model ID for this provider."})
			return
		}
		key := strings.TrimSpace(in.Key)
		if key == "" {
			old, encrypted, err := loadAgent(ctx, uid)
			if err == nil && old.Provider == a.Provider && old.Model == a.Model && old.Version == a.Version {
				key, _ = agentKey(uid, old, encrypted)
			}
		}
		if len(key) < 16 || len(key) > 512 || strings.ContainsAny(key, " \r\n\t") {
			c.JSON(422, gin.H{"error": "Provide a key for this provider and model."})
			return
		}
		req, err := http.NewRequestWithContext(ctx, "GET", endpoint, nil)
		if err != nil {
			c.Status(400)
			return
		}
		req.Header.Set("Authorization", "Bearer "+key)
		res, err := sharedAIClient.Do(req)
		if err != nil {
			c.JSON(502, gin.H{"error": "Cannot reach the model registry. No change was made."})
			return
		}
		matched := res.StatusCode == http.StatusOK && modelMatches(a, res.Body)
		res.Body.Close()
		if !matched {
			c.JSON(422, gin.H{"error": "Could not verify model access. Check the model ID and key permissions."})
			return
		}
		box, err := keyCipher()
		if err != nil {
			storageError(c)
			return
		}
		nonce := make([]byte, box.NonceSize())
		if _, err := rand.Read(nonce); err != nil {
			c.Status(500)
			return
		}
		data = box.Seal(nonce, nonce, []byte(key), agentScope(uid, a))
	}
	var err error
	if a.Version == "" {
		err = DB.QueryRowContext(ctx, `INSERT INTO prexus_private.agents(user_id,provider,model,label,instructions,credential)
			VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT (user_id) DO NOTHING RETURNING version`,
			uid, a.Provider, a.Model, a.Label, a.Instructions, data).Scan(&a.Version)
	} else {
		err = DB.QueryRowContext(ctx, `UPDATE prexus_private.agents SET provider=$2,model=$3,label=$4,instructions=$5,
			credential=$6,version=gen_random_uuid() WHERE user_id=$1 AND version::text=$7 RETURNING version`,
			uid, a.Provider, a.Model, a.Label, a.Instructions, data, a.Version).Scan(&a.Version)
	}
	if errors.Is(err, sql.ErrNoRows) {
		c.JSON(409, gin.H{"error": "Agent changed. Reload settings first."})
	} else if err != nil {
		storageError(c)
	} else {
		c.JSON(200, a)
	}
}

func deleteAgent(c *gin.Context) {
	ctx, cancel := context.WithTimeout(c.Request.Context(), dbTimeout)
	defer cancel()
	res, err := DB.ExecContext(ctx, "DELETE FROM prexus_private.agents WHERE user_id=$1 AND version::text=$2",
		c.GetString("user_id"), c.Param("version"))
	if err != nil {
		storageError(c)
	} else if n, err := res.RowsAffected(); err != nil || n != 1 {
		c.JSON(409, gin.H{"error": "Agent changed. Reload settings first."})
	} else {
		c.Status(204)
	}
}

type agentMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

func agentChat(c *gin.Context) {
	var in struct {
		Version  string         `json:"version"`
		Messages []agentMessage `json:"messages"`
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxAIPayloadBytes)
	if !strictBody(c, &in) {
		return
	}
	n := len(in.Messages)
	if n == 0 || n > 9 || n%2 == 0 {
		c.Status(400)
		return
	}
	for i, m := range in.Messages {
		if strings.TrimSpace(m.Content) == "" || (i%2 == 0 && m.Role != "user") || (i%2 == 1 && m.Role != "assistant") {
			c.Status(400)
			return
		}
	}
	uid := c.GetString("user_id")
	ctx, cancel := context.WithTimeout(c.Request.Context(), chatTimeout)
	defer cancel()
	a, data, err := loadAgent(ctx, uid)
	if err != nil || a.Version != in.Version || !agentEnabled(a.Provider) ||
		(a.Provider == "local" && a.Model != strings.TrimSpace(os.Getenv("OPENAI_MODEL"))) ||
		(a.Provider == "free" && a.Model != freeRouterModel) ||
		(a.Provider == "router" && a.Model != openRouterModel) {
		c.JSON(409, gin.H{"error": "Agent configuration changed.", "code": "agent_changed"})
		return
	}
	// No account fields, computed output, file access or tools are attached here.
	system := "You are a climate analyst. Label uncertain estimates. Never claim direct access to company records, live observations or validated forecasts. Follow these personal preferences when consistent with those limits:\n"
	messages := append([]agentMessage{{"system", system + a.Instructions}}, in.Messages...)
	payload := map[string]any{"messages": messages, "max_tokens": 1200}
	var status int
	var raw []byte
	if a.Provider == "free" {
		status, raw, err = callProvider(ctx, "free", payload)
	} else if a.Provider == "local" || a.Provider == "router" {
		status, raw, err = callProvider(ctx, "openai", payload)
	} else {
		key, keyErr := agentKey(uid, a, data)
		if keyErr != nil || metadataURL(a) == "" {
			c.JSON(403, gin.H{"error": "Reconnect your agent.", "code": "provider_access"})
			return
		}
		endpoint := fireworksAPI + "/inference/v1/chat/completions"
		if a.Provider == "openai" {
			endpoint = openAIAPI + "/chat/completions"
			delete(payload, "max_tokens")
			payload["max_completion_tokens"] = 1200
			payload["store"] = false
		}
		payload["model"] = a.Model
		status, raw, err = postJSON(ctx, endpoint, map[string]string{"Authorization": "Bearer " + key}, payload)
	}
	if err != nil || status != 200 {
		code := "provider_unavailable"
		switch status {
		case 401, 402, 403:
			code = "provider_access"
		case 404:
			code = "model_unavailable"
		case 429:
			code = "provider_limit"
		}
		c.JSON(502, gin.H{"error": "Agent unavailable.", "code": code})
		return
	}
	var reply struct {
		Model   string
		Choices []struct{ Message agentMessage }
	}
	if json.Unmarshal(raw, &reply) != nil || len(reply.Choices) == 0 || strings.TrimSpace(reply.Choices[0].Message.Content) == "" {
		c.JSON(502, gin.H{"error": "No usable text returned."})
		return
	}
	if reply.Model == "" {
		reply.Model = a.Model + " (requested)"
	}
	c.JSON(200, gin.H{"model": reply.Model, "reply": reply.Choices[0].Message.Content})
}
