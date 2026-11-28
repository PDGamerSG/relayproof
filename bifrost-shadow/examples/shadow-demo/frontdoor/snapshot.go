package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"
)

// snapshotTTL is how long one built snapshot is served before the next call
// rebuilds it from the gateway.
const snapshotTTL = 30 * time.Second

// snapshotCache holds the last snapshot built for GET /api/demo/snapshot.
type snapshotCache struct {
	build sync.Mutex // one build at a time
	mu    sync.Mutex
	at    time.Time
	body  []byte
}

// snapshotBody is the console's recorded-run format
// (site/src/live/recorded.ts, site/scripts/capture-snapshot.mjs).
type snapshotBody struct {
	CapturedAt    time.Time         `json:"captured_at"`
	Upstream      string            `json:"upstream"`
	Summary       json.RawMessage   `json:"summary"`
	Rollouts      json.RawMessage   `json:"rollouts"`
	Records       []json.RawMessage `json:"records"`
	NewestKept    int               `json:"newest_kept"`
	RecordsTotal  int               `json:"records_total"`
	ScorecardsCSV string            `json:"scorecards_csv"`
	RecordsCSV    string            `json:"records_csv"`
}

// snapshot serves GET /api/demo/snapshot: the gateway's current shadow data in
// one read-only document, so visitors see the latest results without Live
// data. It is not a console call: it never starts background traffic, and it
// makes no model calls. A built snapshot is reused for snapshotTTL; if a
// rebuild fails, the last good one is served.
func (d *door) snapshot(w http.ResponseWriter, r *http.Request) {
	body, err := d.snapshotJSON(r.Context())
	if err != nil {
		log.Printf("frontdoor: snapshot: %v", err)
		writeError(w, http.StatusBadGateway, "the gateway's data is not available yet")
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write(body)
}

func (d *door) cachedSnapshot(maxAge time.Duration) []byte {
	d.snap.mu.Lock()
	defer d.snap.mu.Unlock()
	if d.snap.body != nil && (maxAge < 0 || time.Since(d.snap.at) < maxAge) {
		return d.snap.body
	}
	return nil
}

func (d *door) snapshotJSON(ctx context.Context) ([]byte, error) {
	if b := d.cachedSnapshot(snapshotTTL); b != nil {
		return b, nil
	}
	d.snap.build.Lock()
	defer d.snap.build.Unlock()
	if b := d.cachedSnapshot(snapshotTTL); b != nil {
		return b, nil // another call built it while this one waited
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	b, err := d.buildSnapshot(ctx)
	if err != nil {
		if stale := d.cachedSnapshot(-1); stale != nil {
			return stale, nil
		}
		return nil, err
	}
	d.snap.mu.Lock()
	d.snap.at, d.snap.body = time.Now(), b
	d.snap.mu.Unlock()
	return b, nil
}

type recordsPage struct {
	Records []json.RawMessage `json:"records"`
	Total   int               `json:"total"`
}

// buildSnapshot reads what capture-snapshot.mjs reads: the newest 500
// comparisons plus every disagreement and candidate error, newest first.
func (d *door) buildSnapshot(ctx context.Context) ([]byte, error) {
	snap := snapshotBody{CapturedAt: time.Now().UTC(), Upstream: d.o.upstream}
	var page, fails, errs recordsPage
	steps := []struct {
		path string
		into any
	}{
		{"/api/shadow/summary", &snap.Summary},
		{"/api/shadow/rollouts", &snap.Rollouts},
		{"/api/shadow/records?limit=500", &page},
		{"/api/shadow/records?outcome=fail&limit=500", &fails},
		{"/api/shadow/records?outcome=error&limit=500", &errs},
		{"/api/shadow/export?format=csv&kind=scorecards", &snap.ScorecardsCSV},
		{"/api/shadow/export?format=csv&kind=records", &snap.RecordsCSV},
	}
	for _, s := range steps {
		raw, err := d.gatewayGet(ctx, s.path)
		if err != nil {
			return nil, err
		}
		if text, ok := s.into.(*string); ok {
			*text = string(raw)
			continue
		}
		if err := json.Unmarshal(raw, s.into); err != nil {
			return nil, fmt.Errorf("GET %s: %w", s.path, err)
		}
	}

	type keyed struct {
		raw     json.RawMessage
		created time.Time
	}
	byID := map[string]keyed{}
	for _, list := range [][]json.RawMessage{page.Records, fails.Records, errs.Records} {
		for _, raw := range list {
			var k struct {
				ID        string    `json:"id"`
				CreatedAt time.Time `json:"created_at"`
			}
			if json.Unmarshal(raw, &k) == nil && k.ID != "" {
				byID[k.ID] = keyed{raw, k.CreatedAt}
			}
		}
	}
	all := make([]keyed, 0, len(byID))
	for _, k := range byID {
		all = append(all, k)
	}
	sort.SliceStable(all, func(i, j int) bool { return all[i].created.After(all[j].created) })
	snap.Records = make([]json.RawMessage, len(all))
	for i, k := range all {
		snap.Records[i] = k.raw
	}
	snap.NewestKept, snap.RecordsTotal = len(page.Records), page.Total
	return json.Marshal(snap)
}

// gatewayGet reads one gateway route with the setup token and returns the body.
func (d *door) gatewayGet(ctx context.Context, path string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, d.o.gateway+path, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("X-Bifrost-Setup-Token", d.o.setupToken)
	resp, err := d.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	b, err := io.ReadAll(io.LimitReader(resp.Body, 32<<20))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode/100 != 2 {
		return nil, fmt.Errorf("GET %s: HTTP %d: %s", path, resp.StatusCode, strings.TrimSpace(string(b[:min(len(b), 200)])))
	}
	return b, nil
}
