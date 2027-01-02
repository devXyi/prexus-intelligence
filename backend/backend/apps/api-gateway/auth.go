// backend/apps/api-gateway/auth.go
// Prexus Intelligence — Hardened Auth Layer (v3.1)

package main

import (
	"context"
	"database/sql"
	"log"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
	"golang.org/x/crypto/bcrypt"
)

const authTimeout = 5 * time.Second

type RegisterRequest struct {
	Email    string `json:"email"     binding:"required,email"`
	Password string `json:"password"  binding:"required,min=6"`
	FullName string `json:"full_name"`
	OrgName  string `json:"org_name"`
}

type LoginRequest struct {
	Email    string `json:"email"    binding:"required,email"`
	Password string `json:"password" binding:"required"`
}

type AuthResponse struct {
	Token string  `json:"token"`
	User  UserDTO `json:"user"`
}

type UserDTO struct {
	// A workspace preference only. Never include it in claims or permission checks.
	WorkCategory string `json:"work_category"`
	ID       string `json:"id"`
	Email    string `json:"email"`
	FullName string `json:"full_name"`
	OrgName  string `json:"org_name"`
	Role     string `json:"role"`
}

type Claims struct {
	UserID string `json:"user_id"`
	Email  string `json:"email"`
	Role   string `json:"role"`
	Generation int64 `json:"generation,omitempty"`
	jwt.RegisteredClaims
}

func handleRegister(c *gin.Context) {
	var req RegisterRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	email := normalizeEmail(req.Email)
	ctx, cancel := context.WithTimeout(c.Request.Context(), authTimeout)
	defer cancel()

	var existingID string
	err := DB.QueryRowContext(ctx, "SELECT id FROM users WHERE email=$1", email).Scan(&existingID)
	if err == nil {
		c.JSON(http.StatusConflict, gin.H{"error": "Email already registered"})
		return
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(req.Password), bcrypt.DefaultCost)
	if err != nil {
		log.Printf("bcrypt error: %v", err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to process password"})
		return
	}

	now := time.Now().UTC()
	var userID string
	err = DB.QueryRowContext(ctx,
		`INSERT INTO users (email, password_hash, full_name, org_name, role, created_at, updated_at)
		 VALUES ($1, $2, $3, $4, 'user', $5, $6)
		 RETURNING id`,
		email, string(hash), req.FullName, req.OrgName, now, now,
	).Scan(&userID)

	if err != nil {
		log.Printf("register DB error: %v", err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to create account"})
		return
	}

	token, err := issueToken(userID, email, "user")
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Token generation failed"})
		return
	}

	c.JSON(http.StatusCreated, AuthResponse{
		Token: token,
		User:  UserDTO{ID: userID, Email: email, FullName: req.FullName, OrgName: req.OrgName, Role: "user"},
	})
}

func handleLogin(c *gin.Context) {
	var req LoginRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	email := normalizeEmail(req.Email)
	ctx, cancel := context.WithTimeout(c.Request.Context(), authTimeout)
	defer cancel()

	var id string
	var generation int64
	var passHash, fullName, orgName, role, category string

	err := DB.QueryRowContext(ctx,
		`SELECT id, password_hash, COALESCE(full_name,''), COALESCE(org_name,''), role, session_version, COALESCE(work_category,'')
		 FROM users WHERE email=$1`,
		email,
	).Scan(&id, &passHash, &fullName, &orgName, &role, &generation, &category)

	dummyHash := "$2a$10$7EqJtq98hPqEX7fNZaFWoO5uX0ZQ5Y9z3rroWAt4EvsC0BpFkOukC"
	if err != nil {
		_ = bcrypt.CompareHashAndPassword([]byte(dummyHash), []byte(req.Password))
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Invalid credentials"})
		return
	}

	if bcrypt.CompareHashAndPassword([]byte(passHash), []byte(req.Password)) != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Invalid credentials"})
		return
	}

	token, err := issueVersionedToken(id, email, role, generation)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Token generation failed"})
		return
	}

	c.JSON(http.StatusOK, AuthResponse{
		Token: token,
		User:  UserDTO{ID: id, Email: email, FullName: fullName, OrgName: orgName, Role: role, WorkCategory: category},
	})
}

func handleGetMe(c *gin.Context) {
	userID := c.GetString("user_id")
	ctx, cancel := context.WithTimeout(c.Request.Context(), authTimeout)
	defer cancel()

	var fullName, orgName, category string
	err := DB.QueryRowContext(ctx,
		"SELECT COALESCE(full_name,''), COALESCE(org_name,''), COALESCE(work_category,'') FROM users WHERE id=$1",
		userID,
	).Scan(&fullName, &orgName, &category)

	if err != nil {
		log.Printf("getMe error user=%s: %v", userID, err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "User fetch failed"})
		return
	}

	c.JSON(http.StatusOK, UserDTO{ID: userID, Email: c.GetString("email"), FullName: fullName, OrgName: orgName, Role: c.GetString("role"), WorkCategory: category})
}

func handleUpdateMe(c *gin.Context) {
	userID := c.GetString("user_id")
	var req struct {
		WorkCategory *string `json:"work_category"`
		FullName     string  `json:"full_name"`
		OrgName      string  `json:"org_name"`
	}

	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	req.FullName = strings.TrimSpace(req.FullName)
	req.OrgName = strings.TrimSpace(req.OrgName)
	if len([]rune(req.FullName)) > 120 || len([]rune(req.OrgName)) > 160 {
		c.JSON(400, gin.H{"error": "Shorten the name or company."})
		return
	}
	if req.WorkCategory != nil {
		switch *req.WorkCategory {
		case "research", "finance", "government", "other":
		default:
			c.JSON(http.StatusBadRequest, gin.H{"error": "Choose a supported work category."})
			return
		}
	}
	if req.FullName == "" && req.OrgName == "" && req.WorkCategory == nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "no fields to update"})
		return
	}

	ctx, cancel := context.WithTimeout(c.Request.Context(), authTimeout)
	defer cancel()
	_, err := DB.ExecContext(ctx,
		`UPDATE users
		 SET full_name = COALESCE(NULLIF($1, ''), full_name),
		     org_name = COALESCE(NULLIF($2, ''), org_name),
		     work_category = COALESCE($5, work_category),
		     updated_at = $3
		 WHERE id = $4`,
		req.FullName, req.OrgName, time.Now().UTC(), userID, req.WorkCategory,
	)
	if err != nil {
		log.Printf("updateMe error user=%s: %v", userID, err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Update failed"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"status": "updated"})
}

func jwtSecret() []byte {
	s := os.Getenv("JWT_SECRET")
	if s == "" {
		log.Fatal("JWT_SECRET not set")
	}
	return []byte(s)
}

func issueToken(userID string, email, role string) (string, error) {
	return issueVersionedToken(userID, email, role, 0)
}

func issueVersionedToken(userID, email, role string, generation int64) (string, error) {
	claims := Claims{
		Generation: generation,
		UserID: userID,
		Email:  email,
		Role:   role,
		RegisteredClaims: jwt.RegisteredClaims{
			IssuedAt:  jwt.NewNumericDate(time.Now()),
			ExpiresAt: jwt.NewNumericDate(time.Now().Add(24 * time.Hour)),
			Issuer:    "prexus-gateway",
		},
	}
	return jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(jwtSecret())
}

func AuthMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		h := c.GetHeader("Authorization")
		if h == "" || !strings.HasPrefix(h, "Bearer ") {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "Authorization required"})
			return
		}
		tokenStr := strings.TrimPrefix(h, "Bearer ")
		claims := &Claims{}
		token, err := jwt.ParseWithClaims(tokenStr, claims, func(t *jwt.Token) (interface{}, error) {
			return jwtSecret(), nil
		}, jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}),
			jwt.WithExpirationRequired(), jwt.WithIssuer("prexus-gateway"))
		if err != nil || !token.Valid || strings.TrimSpace(claims.UserID) == "" {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "Invalid or expired token"})
			return
		}
		ctx, cancel := context.WithTimeout(c.Request.Context(), authTimeout)
		defer cancel()
		var current int64
		err = DB.QueryRowContext(ctx, "SELECT session_version FROM users WHERE id=$1 AND role=$2", claims.UserID, claims.Role).Scan(&current)
		if err == sql.ErrNoRows || (err == nil && current != claims.Generation) {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "Sign in again"})
			return
		}
		if err != nil {
			c.AbortWithStatusJSON(http.StatusServiceUnavailable, gin.H{"error": "Session check unavailable"})
			return
		}
		c.Header("Cache-Control", "private, no-store")
		c.Set("user_id", claims.UserID)
		c.Set("email", claims.Email)
		c.Set("role", claims.Role)
		c.Next()
	}
}

func normalizeEmail(e string) string {
	return strings.ToLower(strings.TrimSpace(e))
}
