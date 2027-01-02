// backend/apps/api-gateway/db.go
// Prexus Intelligence — Hardened DB Layer (v3.0)
// Production-safe: timeouts, SSL, logging, no leaks, no collisions.

package main

import (
	"context"
	"database/sql"
	"fmt"
	"log"
	"os"
	"time"

	"github.com/gin-gonic/gin"
	_ "github.com/lib/pq"
)

var DB *sql.DB

const dbTimeout = 5 * time.Second

type Asset struct {
	ID        string    `json:"id"`
	UserID    string    `json:"user_id,omitempty"`
	Name      string    `json:"name"`
	Type      string    `json:"type"`
	Address   string    `json:"address,omitempty"`
	Country   string    `json:"country"`
	CC        string    `json:"cc"`
	Lat       float64   `json:"lat"`
	Lon       float64   `json:"lon"`
	ValueMM   *float64   `json:"value_mm"`
	PR        float64   `json:"pr"`
	TR        float64   `json:"tr"`
	CR        float64   `json:"cr"`
	Alerts    int       `json:"alerts"`
	UpdatedAt time.Time `json:"updated_at"`
}

type AssetRequest struct {
	Name    string  `json:"name" binding:"required"`
	Type    string  `json:"type"`
	Address *string `json:"address" binding:"omitempty,max=500"`
	Country string  `json:"country"`
	CC      string  `json:"cc"`
	Lat     *float64 `json:"lat" binding:"required,gte=-90,lte=90"`
	Lon     *float64 `json:"lon" binding:"required,gte=-180,lte=180"`
	ValueMM *float64 `json:"value_mm" binding:"omitempty,gt=0,lte=1000000"`
	PR      float64 `json:"pr"`
	TR      float64 `json:"tr"`
	CR      float64 `json:"cr"`
	Alerts  int     `json:"alerts"`
}

func InitDB() error {
	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		dsn = fmt.Sprintf("host=%s port=%s user=%s password=%s dbname=%s sslmode=require",
			getEnv("DB_HOST", "localhost"), getEnv("DB_PORT", "5432"), getEnv("DB_USER", "postgres"),
			getEnv("DB_PASS", "postgres"), getEnv("DB_NAME", "prexus"))
	}
	db, err := sql.Open("postgres", dsn)
	if err != nil {
		return fmt.Errorf("sql.Open: %w", err)
	}
	db.SetMaxOpenConns(25)
	db.SetMaxIdleConns(5)
	db.SetConnMaxLifetime(5 * time.Minute)
	ctx, cancel := context.WithTimeout(context.Background(), dbTimeout)
	defer cancel()
	if err := db.PingContext(ctx); err != nil {
		_ = db.Close()
		return fmt.Errorf("db.Ping: %w", err)
	}
	DB = db
	log.Println("✓ Database connected")
	return migrate()
}

func CloseDB() {
	if DB != nil {
		_ = DB.Close()
		DB = nil
	}
}

// InitDBWithRetry rides out a cold/paused database (e.g. free-tier Postgres)
// instead of crash-looping the whole gateway on the first failed ping.
func InitDBWithRetry(attempts int, base time.Duration) error {
	var err error
	for i := 0; i < attempts; i++ {
		if err = InitDB(); err == nil {
			return nil
		}
		CloseDB()
		wait := base << uint(i)
		if wait > 20*time.Second {
			wait = 20 * time.Second
		}
		log.Printf("database not ready (attempt %d/%d): %v — retrying in %v", i+1, attempts, err, wait)
		time.Sleep(wait)
	}
	return err
}

// DBReady is used by the /ready probe.
func DBReady(ctx context.Context) error {
	if DB == nil {
		return fmt.Errorf("database not initialised")
	}
	return DB.PingContext(ctx)
}

func migrate() error {
	ctx, cancel := context.WithTimeout(context.Background(), dbTimeout)
	defer cancel()
	_, err := DB.ExecContext(ctx, `
	CREATE TABLE IF NOT EXISTS users (
		id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
		email TEXT NOT NULL UNIQUE,
		password_hash TEXT NOT NULL,
		full_name TEXT,
		org_name TEXT,
		role TEXT NOT NULL DEFAULT 'user',
		created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
		updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
	);
	ALTER TABLE users ADD COLUMN IF NOT EXISTS session_version BIGINT NOT NULL DEFAULT 0;
	ALTER TABLE users ADD COLUMN IF NOT EXISTS work_category TEXT
        CHECK (work_category IN ('research','finance','government','other'));
	CREATE SCHEMA IF NOT EXISTS prexus_private;
	REVOKE ALL ON SCHEMA prexus_private FROM PUBLIC;
	CREATE TABLE IF NOT EXISTS prexus_private.account_secrets (
		user_id UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
		reset_digest BYTEA UNIQUE,
		reset_until TIMESTAMPTZ,
		requested_at TIMESTAMPTZ,
		claude_key BYTEA
	);
	ALTER TABLE prexus_private.account_secrets ENABLE ROW LEVEL SECURITY;
	CREATE TABLE IF NOT EXISTS prexus_private.company_plans (
		user_id UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
		revision BIGINT NOT NULL CHECK (revision > 0),
		plan JSONB NOT NULL,
		company TEXT NOT NULL,
		updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
	);
	CREATE TABLE IF NOT EXISTS prexus_private.company_runs (
		user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
		revision BIGINT NOT NULL,
		record JSONB NOT NULL,
		created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
		PRIMARY KEY (user_id, revision)
	);
	CREATE TABLE IF NOT EXISTS prexus_private.agents (
		user_id UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
		provider TEXT NOT NULL,
		model TEXT NOT NULL,
		label TEXT NOT NULL,
		instructions TEXT NOT NULL,
		credential BYTEA,
		version UUID NOT NULL DEFAULT gen_random_uuid()
	);
	ALTER TABLE prexus_private.company_plans ENABLE ROW LEVEL SECURITY;
	ALTER TABLE prexus_private.company_runs ENABLE ROW LEVEL SECURITY;
	ALTER TABLE prexus_private.agents ENABLE ROW LEVEL SECURITY;
	REVOKE ALL ON prexus_private.company_plans, prexus_private.company_runs, prexus_private.agents FROM PUBLIC;
	REVOKE ALL ON prexus_private.account_secrets FROM PUBLIC;
	CREATE TABLE IF NOT EXISTS assets (
		id TEXT PRIMARY KEY,
		user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
		name TEXT NOT NULL,
		type TEXT NOT NULL DEFAULT 'Infrastructure',
		country TEXT,
		cc TEXT,
		lat DOUBLE PRECISION NOT NULL DEFAULT 0,
		lon DOUBLE PRECISION NOT NULL DEFAULT 0,
		value_mm DOUBLE PRECISION NOT NULL DEFAULT 0,
		pr DOUBLE PRECISION NOT NULL DEFAULT 0.5,
		tr DOUBLE PRECISION NOT NULL DEFAULT 0.5,
		cr DOUBLE PRECISION NOT NULL DEFAULT 0.5,
		alerts INTEGER NOT NULL DEFAULT 0,
		updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
	);
	ALTER TABLE assets ADD COLUMN IF NOT EXISTS address TEXT;
	ALTER TABLE assets ADD COLUMN IF NOT EXISTS value_provided BOOLEAN NOT NULL DEFAULT TRUE;
	CREATE INDEX IF NOT EXISTS idx_assets_user_id ON assets(user_id);
		CREATE TABLE IF NOT EXISTS applications (
			ref TEXT PRIMARY KEY,
			module TEXT NOT NULL,
			plan TEXT NOT NULL,
			deployment TEXT,
			name TEXT NOT NULL,
			title TEXT,
			email TEXT NOT NULL,
			org TEXT NOT NULL,
			country TEXT NOT NULL,
			org_type TEXT NOT NULL,
			use_case TEXT,
			ip TEXT,
			notified BOOLEAN NOT NULL DEFAULT FALSE,
			notify_error TEXT,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
		);
		CREATE INDEX IF NOT EXISTS idx_applications_created ON applications(created_at DESC);
	`)
	if err != nil {
		return fmt.Errorf("migration: %w", err)
	}
	// Best-effort defence in depth for API roles exposed through PostgREST.
	// If the runtime role is not table owner, apply hardening using a privileged migration role.
	if _, hardenErr := DB.ExecContext(ctx, hardenSQL); hardenErr != nil {
		log.Printf("⚠ could not apply row-level-security hardening: %v", hardenErr)
	}
	log.Println("✓ Database schema ready")
	return nil
}

const hardenSQL = `
DO $$
BEGIN
  ALTER TABLE users ENABLE ROW LEVEL SECURITY;
  ALTER TABLE assets ENABLE ROW LEVEL SECURITY;
  ALTER TABLE applications ENABLE ROW LEVEL SECURITY;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE users, assets, applications FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE users, assets, applications FROM authenticated;
  END IF;
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'RLS hardening skipped (database role is not table owner)';
END $$;`

func handleGetAssets(c *gin.Context) {
	userID := c.GetString("user_id")
	ctx, cancel := context.WithTimeout(c.Request.Context(), dbTimeout)
	defer cancel()
	rows, err := DB.QueryContext(ctx, `SELECT id,name,type,COALESCE(country,''),COALESCE(cc,''),COALESCE(address,''),lat,lon,CASE WHEN value_provided THEN value_mm END,pr,tr,cr,alerts,updated_at FROM assets WHERE user_id=$1 ORDER BY cr DESC`, userID)
	if err != nil {
		log.Printf("DB error (get assets): %v", err)
		c.JSON(500, gin.H{"error": "Database error"})
		return
	}
	defer rows.Close()
	assets := make([]Asset, 0)
	for rows.Next() {
		var a Asset
		a.UserID = userID
		if err := rows.Scan(&a.ID, &a.Name, &a.Type, &a.Country, &a.CC, &a.Address, &a.Lat, &a.Lon, &a.ValueMM, &a.PR, &a.TR, &a.CR, &a.Alerts, &a.UpdatedAt); err != nil {
			log.Printf("Scan error: %v", err)
			c.JSON(500, gin.H{"error": "Database error"})
			return
		}
		assets = append(assets, a)
	}
	if err := rows.Err(); err != nil {
		log.Printf("Row iteration error: %v", err)
		c.JSON(500, gin.H{"error": "Database error"})
		return
	}
	c.JSON(200, assets)
}

func handleCreateAsset(c *gin.Context) {
	userID := c.GetString("user_id")
	var req AssetRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(400, gin.H{"error": err.Error()})
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), dbTimeout)
	defer cancel()
	assetID := generateAssetID(req.CC, req.Type, userID)
	var a Asset
	err := DB.QueryRowContext(ctx, `INSERT INTO assets (id,user_id,name,type,country,cc,lat,lon,value_mm,pr,tr,cr,alerts,updated_at,address,value_provided) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,COALESCE($9::double precision,0),$10,$11,$12,$13,$14,$15,$9::double precision IS NOT NULL) RETURNING id,name,type,COALESCE(country,''),COALESCE(cc,''),COALESCE(address,''),lat,lon,CASE WHEN value_provided THEN value_mm END,pr,tr,cr,alerts,updated_at`,
		assetID, userID, req.Name, req.Type, req.Country, req.CC, req.Lat, req.Lon, req.ValueMM, clamp01(req.PR), clamp01(req.TR), clamp01(req.CR), req.Alerts, time.Now().UTC(), req.Address).Scan(&a.ID, &a.Name, &a.Type, &a.Country, &a.CC, &a.Address, &a.Lat, &a.Lon, &a.ValueMM, &a.PR, &a.TR, &a.CR, &a.Alerts, &a.UpdatedAt)
	if err != nil {
		log.Printf("Create asset error: %v", err)
		c.JSON(500, gin.H{"error": "Failed to create asset"})
		return
	}
	a.UserID = userID
	c.JSON(201, a)
}

func generateAssetID(cc, assetType, userID string) string {
	prefix := "AST"
	if len(cc) >= 2 {
		prefix = cc
	}
	if len(cc) > 3 {
		prefix = cc[:3]
	}
	abbrev := assetType
	if len(abbrev) > 3 {
		abbrev = abbrev[:3]
	}
	if abbrev == "" {
		abbrev = "AST"
	}
	return fmt.Sprintf("%s-%s-%d", prefix, abbrev, time.Now().UnixNano())
}

func clamp01(v float64) float64 {
	if v < 0 {
		return 0
	}
	if v > 1 {
		return 1
	}
	return v
}
func getEnv(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
