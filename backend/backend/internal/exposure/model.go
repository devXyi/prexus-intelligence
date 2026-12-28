// Package exposure models losses conditional on a single specified event.
// There are no built-in event probabilities, exchange rates or damage curves.
package exposure

import (
	"context"
	"errors"
	"fmt"
	"math"
	"math/rand/v2"
	"sort"
	"strings"
	"time"
	"unicode/utf8"
)

const Version = "event-loss/1.0.0"

// Pointers distinguish an explicit zero from an absent assumption.
type Site struct {
	ID         string   `json:"asset_id"`
	Value      *float64 `json:"replacement"`
	Low        *float64 `json:"damage_min_pct"`
	Mode       *float64 `json:"damage_mode_pct"`
	High       *float64 `json:"damage_max_pct"`
	Days       *float64 `json:"outage_days"`
	Margin     *float64 `json:"margin_per_day"`
	Deductible *float64 `json:"deductible"`
	Limit      *float64 `json:"property_limit"`
}

type Plan struct {
	Scenario   string `json:"scenario"`
	AsOf       string `json:"as_of"`
	Basis      string `json:"basis"`
	Currency   string `json:"currency"`
	Dependence string `json:"dependence"`
	Seed       uint32 `json:"seed"`
	Draws      int    `json:"draws"`
	Sites      []Site `json:"sites"`
}

type Contribution struct {
	ID           string  `json:"asset_id"`
	MeanProperty float64 `json:"mean_property"`
	Interruption float64 `json:"interruption"`
	MeanRecovery float64 `json:"mean_recovery"`
	MeanRetained float64 `json:"mean_retained"`
}

type Result struct {
	Version        string         `json:"model_version"`
	Class          string         `json:"data_class"`
	Calibrated     bool           `json:"calibrated"`
	Mean           float64        `json:"mean_retained"`
	Gross          float64        `json:"mean_gross"`
	Recovery       float64        `json:"mean_recovery"`
	StdError       float64        `json:"mean_standard_error"`
	Median         float64        `json:"p50"`
	P90            float64        `json:"p90"`
	P95            float64        `json:"p95"`
	P99            float64        `json:"p99"`
	TailMean       float64        `json:"worst_5pct_mean"`
	Min            float64        `json:"sample_min"`
	Max            float64        `json:"sample_max"`
	Histogram      [20]int        `json:"counts"`
	Sites          []Contribution `json:"sites"`
}

func bounded(v *float64, max float64) bool {
	return v != nil && *v >= 0 && *v <= max
}

func (p Plan) Validate() error {
	if strings.TrimSpace(p.Scenario) == "" || utf8.RuneCountInString(p.Scenario) > 120 ||
		strings.TrimSpace(p.Basis) == "" || utf8.RuneCountInString(p.Basis) > 600 {
		return errors.New("Name the event and record the basis of your estimates.")
	}
	if _, err := time.Parse("2006-01-02", p.AsOf); err != nil {
		return errors.New("Enter the valuation date as YYYY-MM-DD.")
	}
	if p.Currency != "INR" && p.Currency != "USD" {
		return errors.New("Choose one currency for all sites.")
	}
	if p.Dependence != "independent" && p.Dependence != "common" {
		return errors.New("Choose independent or common damage percentiles.")
	}
	if (p.Draws != 10000 && p.Draws != 50000) || p.Seed == 0 {
		return errors.New("Choose 10,000 or 50,000 trials and a positive 32-bit seed.")
	}
	if len(p.Sites) < 1 || len(p.Sites) > 50 {
		return errors.New("Select between 1 and 50 saved assets.")
	}
	seen := map[string]bool{}
	for i, s := range p.Sites {
		if s.ID == "" || len(s.ID) > 256 || seen[s.ID] {
			return fmt.Errorf("Site %d needs a unique saved asset.", i+1)
		}
		seen[s.ID] = true
		if !bounded(s.Value, 1e14) || *s.Value == 0 || !bounded(s.Days, 365) ||
			!bounded(s.Margin, 1e12) || !bounded(s.Deductible, 1e14) || !bounded(s.Limit, 1e14) {
			return fmt.Errorf("Site %d needs a positive replacement value, 0–365 outage days and explicit financial terms.", i+1)
		}
		if !bounded(s.Low, 100) || !bounded(s.Mode, 100) || !bounded(s.High, 100) ||
			*s.Low > *s.Mode || *s.Mode > *s.High {
			return fmt.Errorf("Site %d needs minimum ≤ most likely ≤ maximum damage, from 0 to 100%%.", i+1)
		}
	}
	return nil
}

func triangular(u, low, mode, high float64) float64 {
	width := high - low
	if width == 0 {
		return low
	}
	if u < (mode-low)/width {
		return low + math.Sqrt(u*width*(mode-low))
	}
	return high - math.Sqrt((1-u)*width*(high-mode))
}

// Run uses PCG with a fixed stream and the supplied seed. The order of sites
// is part of the saved input. Property cover never offsets lost margin.
func Run(ctx context.Context, p Plan) (Result, error) {
	if err := p.Validate(); err != nil {
		return Result{}, err
	}
	out := Result{Version: Version, Class: "MODELLED", Sites: make([]Contribution, len(p.Sites))}
	for i, s := range p.Sites {
		out.Sites[i] = Contribution{ID: s.ID, Interruption: *s.Days * *s.Margin}
	}
	rng := rand.New(rand.NewPCG(uint64(p.Seed), 1))
	loss := make([]float64, p.Draws)
	n := float64(p.Draws)
	var m2 float64
	for j := range loss {
		if j%256 == 0 && ctx.Err() != nil {
			return Result{}, ctx.Err()
		}
		u := rng.Float64()
		for i, s := range p.Sites {
			if i > 0 && p.Dependence == "independent" {
				u = rng.Float64()
			}
			property := *s.Value * (triangular(u, *s.Low, *s.Mode, *s.High) / 100)
			recovery := math.Min(*s.Limit, math.Max(0, property-*s.Deductible))
			row := &out.Sites[i]
			row.MeanProperty += property
			row.MeanRecovery += recovery
			loss[j] += (property - recovery) + row.Interruption
		}
		delta := loss[j] - out.Mean
		out.Mean += delta / float64(j+1)
		m2 += delta * (loss[j] - out.Mean)
	}
	for i := range out.Sites {
		s := &out.Sites[i]
		s.MeanProperty /= n
		s.MeanRecovery /= n
		s.MeanRetained = (s.MeanProperty - s.MeanRecovery) + s.Interruption
		out.Gross += s.MeanProperty + s.Interruption
		out.Recovery += s.MeanRecovery
	}
	out.StdError = math.Sqrt(m2 / (n * (n - 1)))
	sort.Float64s(loss)
	// Supported sample sizes are multiples of 100. Use nearest-rank quantiles
	// and the top 5% by count, including ties only up to that fixed count.
	q := func(pct int) float64 { return loss[p.Draws*pct/100-1] }
	out.Median, out.P90, out.P95, out.P99 = q(50), q(90), q(95), q(99)
	out.Min, out.Max = loss[0], loss[p.Draws-1]
	for i, v := range loss {
		bin := 0
		if out.Max > out.Min {
			bin = min(19, int(20*((v-out.Min)/(out.Max-out.Min))))
		}
		out.Histogram[bin]++
		if i >= p.Draws*95/100 {
			out.TailMean += v
		}
	}
	out.TailMean /= n / 20
	return out, nil
}
