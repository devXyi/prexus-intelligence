package exposure

import (
	"context"
	"math"
	"reflect"
	"testing"
)

func number(n float64) *float64 { return &n }

func fixture() Plan {
	return Plan{
		Scenario: "One flood", Basis: "Synthetic test fixture", Currency: "INR", AsOf: "2026-01-01",
		Draws: 10000, Seed: 42, Dependence: "common",
		Sites: []Site{{ID: "a", Value: number(100), Low: number(20), Mode: number(20), High: number(20),
			Days: number(3), Margin: number(2), Deductible: number(5), Limit: number(8)}},
	}
}

func TestTermsAndDegenerateDistribution(t *testing.T) {
	p := fixture()
	r, err := Run(context.Background(), p)
	if err != nil || r.Gross != 26 || r.Recovery != 8 || r.Mean != 18 || r.P99 != 18 ||
		r.TailMean != 18 || r.StdError != 0 || r.Histogram[0] != p.Draws || r.Calibrated {
		t.Fatalf("deterministic calculation: %+v %v", r, err)
	}
	p.Sites[0].Limit = number(100)
	r, _ = Run(context.Background(), p)
	if r.Mean != 11 {
		t.Fatal("cover must exclude interruption and deductible")
	}
	p.Sites[0].Limit = number(0)
	r, _ = Run(context.Background(), p)
	if r.Mean != 26 {
		t.Fatal("zero cover")
	}
}

func TestReproducibilityAnalyticMeanAndDependence(t *testing.T) {
	p := fixture()
	p.Draws = 50000
	s := &p.Sites[0]
	s.Low, s.Mode, s.High, s.Limit = number(0), number(20), number(100), number(0)
	p.Sites = append(p.Sites, *s)
	p.Sites[1].ID = "b"
	a, err := Run(context.Background(), p)
	b, _ := Run(context.Background(), p)
	// Mean triangular severity = (0+20+100)/3. Two sites lose six each in margin.
	if err != nil || !reflect.DeepEqual(a, b) || math.Abs(a.Mean-92) > 1 || a.StdError <= 0 ||
		a.TailMean < a.P95 || a.Min < 12 || a.P99 < a.P90 || a.Max > 212 {
		t.Fatalf("incorrect moments or unstable seeded run: %+v", a)
	}
	count := 0
	for _, n := range a.Histogram {
		count += n
	}
	p.Dependence = "independent"
	c, _ := Run(context.Background(), p)
	if count != p.Draws || c.P95 >= a.P95 || math.Abs(c.Mean-92) > 1 {
		t.Fatal("correlation or histogram")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := Run(ctx, p); err != context.Canceled {
		t.Fatal("ignored cancellation")
	}
}

func TestRejectIncompleteAssumptions(t *testing.T) {
	for i, change := range []func(*Plan){
		func(p *Plan) { p.Sites[0].Low = nil },
		func(p *Plan) { p.Sites[0].Limit = nil },
		func(p *Plan) { p.Sites[0].Mode = number(101) },
		func(p *Plan) { p.Sites[0].Low = number(21) },
		func(p *Plan) { p.Sites[0].Days = number(-1) },
		func(p *Plan) { p.Sites = append(p.Sites, p.Sites[0]) },
		func(p *Plan) { p.Sites = nil },
		func(p *Plan) { p.Draws = 99999999 },
		func(p *Plan) { p.Currency = "" },
		func(p *Plan) { p.Basis = " " },
	} {
		p := fixture()
		change(&p)
		if p.Validate() == nil {
			t.Fatalf("accepted invalid case %d", i)
		}
	}
}
