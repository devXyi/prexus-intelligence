package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/devXyi/prexus-intelligence/backend/internal/exposure"
	"github.com/gin-gonic/gin"
	"github.com/lib/pq"
	"golang.org/x/time/rate"
)

func strictBody(c *gin.Context, dst any) bool {
	dec := json.NewDecoder(c.Request.Body)
	dec.DisallowUnknownFields()
	if dec.Decode(dst) != nil || dec.Decode(new(any)) != io.EOF {
		c.JSON(400, gin.H{"error": "Check the submitted fields and numeric values."})
		return false
	}
	return true
}

func storageError(c *gin.Context) {
	c.JSON(503, gin.H{"error": "Storage unavailable. Reload before retrying."})
}

func companyState(c *gin.Context) {
	uid := c.GetString("user_id")
	ctx, cancel := context.WithTimeout(c.Request.Context(), dbTimeout)
	defer cancel()
	var data []byte
	err := DB.QueryRowContext(ctx, `SELECT jsonb_build_object(
		'revision', COALESCE(p.revision, 0), 'plan', p.plan, 'company', p.company,
		'updated_at', p.updated_at, 'runs', COALESCE((
			SELECT jsonb_agg(jsonb_build_object('revision', revision, 'created_at', created_at,
				'scenario', record->'plan'->'scenario', 'currency', record->'plan'->'currency',
				'mean_retained', record->'result'->'mean_retained') ORDER BY revision DESC)
			FROM prexus_private.company_runs WHERE user_id=u.id
		), '[]'::jsonb))
		FROM users u LEFT JOIN prexus_private.company_plans p ON p.user_id=u.id WHERE u.id=$1`, uid).Scan(&data)
	if err != nil {
		storageError(c)
		return
	}
	c.Data(200, "application/json", data)
}

func changed(c *gin.Context) {
	c.JSON(409, gin.H{"error": "Your company or plan changed. Reload the saved inputs and review them before continuing."})
}

// Resolve names from the authenticated register, never from browser metadata.
// IDs must be unique (Plan.Validate). Missing and foreign IDs look identical.
func ownedSites(ctx context.Context, tx *sql.Tx, uid string, p exposure.Plan) (map[string]string, error) {
	ids := make([]string, len(p.Sites))
	for i, s := range p.Sites {
		ids[i] = s.ID
	}
	rows, err := tx.QueryContext(ctx, "SELECT id,name FROM assets WHERE user_id=$1 AND id=ANY($2::text[]) FOR SHARE", uid, pq.Array(ids))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	names := make(map[string]string, len(ids))
	for rows.Next() {
		var id, name string
		if err := rows.Scan(&id, &name); err != nil {
			return nil, err
		}
		names[id] = name
	}
	return names, rows.Err()
}

func saveCompanyPlan(c *gin.Context) {
	var in struct {
		Revision *int64        `json:"revision"`
		Company  string        `json:"company"`
		Plan     exposure.Plan `json:"plan"`
	}
	if !strictBody(c, &in) {
		return
	}
	if in.Revision == nil || *in.Revision < 0 {
		c.JSON(400, gin.H{"error": "A saved revision is required."})
		return
	}
	if err := in.Plan.Validate(); err != nil {
		c.JSON(422, gin.H{"error": err.Error()})
		return
	}
	uid := c.GetString("user_id")
	ctx, cancel := context.WithTimeout(c.Request.Context(), dbTimeout)
	defer cancel()
	tx, err := DB.BeginTx(ctx, nil)
	if err != nil {
		storageError(c)
		return
	}
	defer tx.Rollback()
	var name string
	if err = tx.QueryRowContext(ctx, "SELECT COALESCE(org_name,'') FROM users WHERE id=$1 FOR UPDATE", uid).Scan(&name); err != nil {
		storageError(c)
		return
	}
	if strings.TrimSpace(name) == "" {
		c.JSON(422, gin.H{"error": "Save your company name in Profile first."})
		return
	}
	if name != in.Company {
		changed(c)
		return
	}
	var current int64
	err = tx.QueryRowContext(ctx, "SELECT revision FROM prexus_private.company_plans WHERE user_id=$1", uid).Scan(&current)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		storageError(c)
		return
	}
	if current != *in.Revision {
		changed(c)
		return
	}
	names, err := ownedSites(ctx, tx, uid, in.Plan)
	if err != nil {
		storageError(c)
		return
	}
	if len(names) != len(in.Plan.Sites) {
		c.JSON(422, gin.H{"error": "Select sites from your current asset register."})
		return
	}
	data, err := json.Marshal(in.Plan)
	if err != nil {
		c.Status(400)
		return
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO prexus_private.company_plans(user_id,revision,plan,company)
		VALUES ($1,$2,$3,$4) ON CONFLICT (user_id) DO UPDATE SET
		revision=excluded.revision,plan=excluded.plan,company=excluded.company,updated_at=now()`, uid, current+1, string(data), name)
	if err != nil || tx.Commit() != nil {
		storageError(c)
		return
	}
	c.JSON(200, gin.H{"revision": current + 1, "company": name})
}

// Two simultaneous large portfolios are enough for the small gateway instance.
// A duplicate run for the same saved revision returns its original receipt.
var companySlots = make(chan struct{}, 2)

func companyRunLimit() gin.HandlerFunc {
	users := newLimiterSet(rate.Every(2*time.Second), 6)
	return func(c *gin.Context) {
		if !users.allow(c.GetString("user_id")) {
			c.Header("Retry-After", "2")
			c.AbortWithStatusJSON(429, gin.H{"error": "Please wait two seconds before running again."})
			return
		}
		c.Next()
	}
}

func runCompanyPlan(c *gin.Context) {
	var in struct {
		Revision int64 `json:"revision"`
	}
	if !strictBody(c, &in) {
		return
	}
	if in.Revision <= 0 {
		c.JSON(422, gin.H{"error": "Save your inputs before running the analysis."})
		return
	}
	select {
	case companySlots <- struct{}{}:
		defer func() { <-companySlots }()
	default:
		c.Header("Retry-After", "2")
		c.JSON(http.StatusTooManyRequests, gin.H{"error": "Both simulation slots are busy. Retry shortly."})
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 10*time.Second)
	defer cancel()
	uid := c.GetString("user_id")
	tx, err := DB.BeginTx(ctx, nil)
	if err != nil {
		storageError(c)
		return
	}
	defer tx.Rollback()
	var body, existing []byte
	var name string
	// Always acquire the account lock before reading the plan. A competing
	// save or profile update must finish before we take the revision snapshot.
	if err = tx.QueryRowContext(ctx, "SELECT COALESCE(org_name,'') FROM users WHERE id=$1 FOR UPDATE", uid).Scan(&name); err != nil {
		storageError(c)
		return
	}
	err = tx.QueryRowContext(ctx, `SELECT plan FROM prexus_private.company_plans
		WHERE user_id=$1 AND revision=$2 AND company=$3`, uid, in.Revision, name).Scan(&body)
	if errors.Is(err, sql.ErrNoRows) {
		changed(c)
		return
	}
	var p exposure.Plan
	if err != nil || json.Unmarshal(body, &p) != nil || p.Validate() != nil {
		storageError(c)
		return
	}
	err = tx.QueryRowContext(ctx, readRunSQL, uid, in.Revision).Scan(&existing)
	if err == nil {
		c.Data(200, "application/json", existing)
		return
	}
	if !errors.Is(err, sql.ErrNoRows) {
		storageError(c)
		return
	}
	names, err := ownedSites(ctx, tx, uid, p)
	if err != nil {
		storageError(c)
		return
	}
	if len(names) != len(p.Sites) {
		c.JSON(409, gin.H{"error": "A site is no longer available. Review and save your plan."})
		return
	}
	out, err := exposure.Run(ctx, p)
	if err != nil {
		c.JSON(503, gin.H{"error": "Simulation interrupted. Retry the saved revision."})
		return
	}
	record, err := json.Marshal(gin.H{
		"schema_version": "1.0", "created_at": time.Now().UTC(), "revision": in.Revision,
		"company": name, "plan": p, "asset_names": names, "result": out,
		"scope": "Conditional on one event. User assumptions only. No frequency, forecast or calibration.",
	})
	if err != nil {
		storageError(c)
		return
	}
	_, err = tx.ExecContext(ctx, "INSERT INTO prexus_private.company_runs(user_id,revision,record) VALUES ($1,$2,$3)", uid, in.Revision, string(record))
	if err == nil {
		_, err = tx.ExecContext(ctx, `DELETE FROM prexus_private.company_runs WHERE user_id=$1 AND revision IN
			(SELECT revision FROM prexus_private.company_runs WHERE user_id=$1 ORDER BY revision DESC OFFSET 30)`, uid)
	}
	if err != nil || tx.Commit() != nil {
		storageError(c)
		return
	}
	c.Data(201, "application/json", record)
}

const readRunSQL = "SELECT record FROM prexus_private.company_runs WHERE user_id=$1 AND revision=$2"

func readCompanyRun(c *gin.Context) {
	rev, err := strconv.ParseInt(c.Param("revision"), 10, 64)
	if err != nil || rev < 1 {
		c.Status(404)
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), dbTimeout)
	defer cancel()
	var record []byte
	err = DB.QueryRowContext(ctx, readRunSQL, c.GetString("user_id"), rev).Scan(&record)
	if errors.Is(err, sql.ErrNoRows) {
		c.JSON(404, gin.H{"error": "Run unavailable."})
	} else if err != nil {
		storageError(c)
	} else {
		c.Data(200, "application/json", record)
	}
}
