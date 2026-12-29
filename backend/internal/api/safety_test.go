package api_test

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"cortex/internal/api"
)

// HTTP-layer safety rails: per-user run rate limit.

// The N+1th run inside an hour is a 429, and nothing is created for it.
func TestChatRateLimitsTheNPlusFirstRun(t *testing.T) {
	const limit = 2

	pool := testPool(t)
	giveLLMKey(t, pool, devUserEmail)
	enqueuer := &stubEnqueuer{}
	h := api.NewRouter(withTestAuth(api.Deps{
		DB:                 pool,
		Enqueuer:           enqueuer,
		Model:              testModel,
		Logger:             discardLogger(),
		RunsPerUserPerHour: limit,
	}))

	for i := 1; i <= limit; i++ {
		rec := postChat(t, h, `{"message":"question number `+strings.Repeat("i", i)+`"}`)
		if rec.Code != http.StatusAccepted {
			t.Fatalf("run %d status = %d, want 202 (body %q)", i, rec.Code, rec.Body.String())
		}
	}

	rec := postChat(t, h, `{"message":"one over the limit"}`)
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("run %d status = %d, want 429 (body %q)", limit+1, rec.Code, rec.Body.String())
	}
	if enqueuer.callCount() != limit {
		t.Errorf("enqueued runs = %d, want %d (the rejected run must not queue)", enqueuer.callCount(), limit)
	}
	if n := queryInt(t, pool, `SELECT count(*) FROM agent_runs`); n != limit {
		t.Errorf("agent_runs = %d, want %d", n, limit)
	}

	// The limit is per user: another user's first run still goes through.
	otherCookie, _ := createSessionForEmail(t, pool, "other@example.com")
	giveLLMKey(t, pool, "other@example.com")
	req := sessionRequest(http.MethodPost, "/api/chat", strings.NewReader(`{"message":"hello"}`), otherCookie)
	req.Header.Set("Content-Type", "application/json")
	other := httptest.NewRecorder()
	h.ServeHTTP(other, req)
	if other.Code != http.StatusAccepted {
		t.Errorf("another user's run = %d, want 202 (the limit must be per user; body %q)",
			other.Code, other.Body.String())
	}
}
