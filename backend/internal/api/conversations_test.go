package api_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Conversation endpoints: list newest-updated first, thread in order with
// agent_run_id, and unknown or foreign ids 404 identically.

// conversationBody mirrors one row of the GET /api/conversations response.
type conversationBody struct {
	ID        string  `json:"id"`
	Title     *string `json:"title"`
	CreatedAt string  `json:"created_at"`
	UpdatedAt string  `json:"updated_at"`
}

// messageBody mirrors one row of GET /api/conversations/{id}/messages.
type messageBody struct {
	ID         string  `json:"id"`
	Role       string  `json:"role"`
	Content    string  `json:"content"`
	AgentRunID *string `json:"agent_run_id"`
	CreatedAt  string  `json:"created_at"`
}

// seedUserID inserts (or reuses) a user row.
func seedUserID(t *testing.T, pool *pgxpool.Pool, email string) uuid.UUID {
	t.Helper()
	var id uuid.UUID
	if err := pool.QueryRow(context.Background(),
		`INSERT INTO users (email) VALUES ($1)
		 ON CONFLICT (email) DO UPDATE SET email = excluded.email
		 RETURNING id`, email).Scan(&id); err != nil {
		t.Fatalf("insert user %s: %v", email, err)
	}
	return id
}

// seedConversationAt inserts a conversation with a controlled updated_at.
func seedConversationAt(t *testing.T, pool *pgxpool.Pool, userID uuid.UUID, title string, updatedAt time.Time) uuid.UUID {
	t.Helper()
	var id uuid.UUID
	if err := pool.QueryRow(context.Background(),
		`INSERT INTO conversations (user_id, title, updated_at) VALUES ($1, $2, $3) RETURNING id`,
		userID, title, updatedAt).Scan(&id); err != nil {
		t.Fatalf("insert conversation %q: %v", title, err)
	}
	return id
}

// seedMessageAt inserts one message with a controlled created_at and optional run link.
func seedMessageAt(t *testing.T, pool *pgxpool.Pool, conversationID uuid.UUID, role, content string, agentRunID *uuid.UUID, createdAt time.Time) uuid.UUID {
	t.Helper()
	var id uuid.UUID
	if err := pool.QueryRow(context.Background(),
		`INSERT INTO messages (conversation_id, role, content, agent_run_id, created_at)
		 VALUES ($1, $2, $3, $4, $5) RETURNING id`,
		conversationID, role, content, agentRunID, createdAt).Scan(&id); err != nil {
		t.Fatalf("insert %s message: %v", role, err)
	}
	return id
}

// seedAgentRun inserts a completed run in the conversation.
func seedAgentRun(t *testing.T, pool *pgxpool.Pool, conversationID uuid.UUID) uuid.UUID {
	t.Helper()
	var id uuid.UUID
	if err := pool.QueryRow(context.Background(),
		`INSERT INTO agent_runs (conversation_id, query, status, model)
		 VALUES ($1, 'q', 'completed', $2) RETURNING id`,
		conversationID, testModel).Scan(&id); err != nil {
		t.Fatalf("insert agent_run: %v", err)
	}
	return id
}

func getPath(t *testing.T, h http.Handler, path string) *httptest.ResponseRecorder {
	t.Helper()
	req := localRequest(http.MethodGet, path, nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

// Only the caller's conversations, ordered by updated_at desc.
func TestListConversationsOrdersByUpdatedAtDesc(t *testing.T) {
	pool := testPool(t)
	userID := seedUserID(t, pool, devUserEmail)

	base := time.Date(2026, 8, 29, 10, 0, 0, 0, time.UTC)
	oldest := seedConversationAt(t, pool, userID, "oldest", base)
	newest := seedConversationAt(t, pool, userID, "newest", base.Add(2*time.Hour))
	middle := seedConversationAt(t, pool, userID, "middle", base.Add(time.Hour))

	// Another user's conversation, newer than all of them: it must not appear.
	otherID := seedUserID(t, pool, "someone-else@cortex.test")
	seedConversationAt(t, pool, otherID, "foreign", base.Add(3*time.Hour))

	h := newChatRouter(pool, &stubEnqueuer{})
	rec := getPath(t, h, "/api/conversations")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (body %q)", rec.Code, rec.Body.String())
	}

	var got []conversationBody
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode response %q: %v", rec.Body.String(), err)
	}

	wantOrder := []uuid.UUID{newest, middle, oldest}
	if len(got) != len(wantOrder) {
		t.Fatalf("got %d conversations, want %d (body %q)", len(got), len(wantOrder), rec.Body.String())
	}
	for i, want := range wantOrder {
		if got[i].ID != want.String() {
			t.Errorf("conversations[%d].id = %s, want %s (order must be updated_at desc)", i, got[i].ID, want)
		}
	}
	for i, c := range got {
		if c.Title == nil {
			t.Errorf("conversations[%d].title = null, want a string", i)
		}
		if c.CreatedAt == "" || c.UpdatedAt == "" {
			t.Errorf("conversations[%d] timestamps = (%q, %q), want both set", i, c.CreatedAt, c.UpdatedAt)
		}
	}
}

// No conversations is [], never null.
func TestListConversationsEmptyIsAnArray(t *testing.T) {
	pool := testPool(t)
	h := newChatRouter(pool, &stubEnqueuer{})

	rec := getPath(t, h, "/api/conversations")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (body %q)", rec.Code, rec.Body.String())
	}
	if body := strings.TrimSpace(rec.Body.String()); body != "[]" {
		t.Errorf("body = %q, want []", body)
	}
}

// Messages are chronological; assistant messages carry agent_run_id, others null.
func TestListConversationMessagesCarriesAgentRunID(t *testing.T) {
	pool := testPool(t)
	userID := seedUserID(t, pool, devUserEmail)
	base := time.Date(2026, 8, 29, 10, 0, 0, 0, time.UTC)
	conversationID := seedConversationAt(t, pool, userID, "q", base)
	runID := seedAgentRun(t, pool, conversationID)

	userMsg := seedMessageAt(t, pool, conversationID, "user", "why is ATLAS-1 blocked?", nil, base)
	assistantMsg := seedMessageAt(t, pool, conversationID, "assistant", "It is blocked [1].", &runID, base.Add(time.Minute))
	legacyMsg := seedMessageAt(t, pool, conversationID, "assistant", "old answer [1]", nil, base.Add(2*time.Minute))

	h := newChatRouter(pool, &stubEnqueuer{})
	rec := getPath(t, h, "/api/conversations/"+conversationID.String()+"/messages")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (body %q)", rec.Code, rec.Body.String())
	}

	var got []messageBody
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode response %q: %v", rec.Body.String(), err)
	}
	if len(got) != 3 {
		t.Fatalf("got %d messages, want 3 (body %q)", len(got), rec.Body.String())
	}

	wantOrder := []uuid.UUID{userMsg, assistantMsg, legacyMsg}
	for i, want := range wantOrder {
		if got[i].ID != want.String() {
			t.Errorf("messages[%d].id = %s, want %s (order must be chronological)", i, got[i].ID, want)
		}
	}

	if got[0].Role != "user" || got[0].AgentRunID != nil {
		t.Errorf("user message = {role:%q agent_run_id:%v}, want {user null}", got[0].Role, got[0].AgentRunID)
	}
	if got[1].Role != "assistant" {
		t.Errorf("messages[1].role = %q, want assistant", got[1].Role)
	}
	if got[1].AgentRunID == nil || *got[1].AgentRunID != runID.String() {
		t.Errorf("assistant agent_run_id = %v, want %s", got[1].AgentRunID, runID)
	}
	if got[2].AgentRunID != nil {
		t.Errorf("legacy assistant agent_run_id = %q, want null", *got[2].AgentRunID)
	}
	if got[1].Content != "It is blocked [1]." {
		t.Errorf("assistant content = %q, want the stored answer verbatim", got[1].Content)
	}
}

// Unknown and foreign conversations are the same 404; a malformed id is 400.
func TestListConversationMessagesRejectsBadUnknownAndForeign(t *testing.T) {
	pool := testPool(t)

	otherID := seedUserID(t, pool, "someone-else@cortex.test")
	base := time.Date(2026, 8, 29, 10, 0, 0, 0, time.UTC)
	foreignConv := seedConversationAt(t, pool, otherID, "theirs", base)
	seedMessageAt(t, pool, foreignConv, "user", "their secret", nil, base)

	h := newChatRouter(pool, &stubEnqueuer{})

	tests := []struct {
		name       string
		id         string
		wantStatus int
	}{
		{name: "malformed id", id: "not-a-uuid", wantStatus: http.StatusBadRequest},
		{name: "unknown conversation", id: uuid.NewString(), wantStatus: http.StatusNotFound},
		{name: "another user's conversation", id: foreignConv.String(), wantStatus: http.StatusNotFound},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rec := getPath(t, h, "/api/conversations/"+tt.id+"/messages")
			if rec.Code != tt.wantStatus {
				t.Errorf("status = %d, want %d (body %q)", rec.Code, tt.wantStatus, rec.Body.String())
			}
			if strings.Contains(rec.Body.String(), "their secret") {
				t.Error("response leaked another user's message content")
			}
		})
	}
}

// The list reports a run still in progress so a reopened page can reattach.
// Finished and long-abandoned runs are not reported.
func TestListConversationsReportsTheRunStillInProgress(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	userID := seedUserID(t, pool, devUserEmail)
	base := time.Date(2026, 12, 11, 10, 0, 0, 0, time.UTC)
	working := seedConversationAt(t, pool, userID, "working", base)
	done := seedConversationAt(t, pool, userID, "done", base)
	stale := seedConversationAt(t, pool, userID, "stale", base)

	run := func(conv uuid.UUID, status, age string) uuid.UUID {
		var id uuid.UUID
		if err := pool.QueryRow(ctx,
			`INSERT INTO agent_runs (conversation_id, query, status, model, created_at)
			 VALUES ($1, 'q', $2, $3, now() - $4::interval) RETURNING id`,
			conv, status, testModel, age).Scan(&id); err != nil {
			t.Fatalf("insert %s run: %v", status, err)
		}
		return id
	}
	run(working, "completed", "5 minutes")
	live := run(working, "running", "1 minute")
	run(done, "completed", "1 minute")
	run(stale, "running", "2 hours")

	rec := getPath(t, newChatRouter(pool, &stubEnqueuer{}), "/api/conversations")
	var got []struct {
		ID          string  `json:"id"`
		ActiveRunID *string `json:"active_run_id"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode %q: %v", rec.Body.String(), err)
	}
	active := map[string]*string{}
	for _, c := range got {
		active[c.ID] = c.ActiveRunID
	}
	if a := active[working.String()]; a == nil || *a != live.String() {
		t.Errorf("working conversation active_run_id = %v, want %s", a, live)
	}
	if a := active[done.String()]; a != nil {
		t.Errorf("finished conversation reports active run %s", *a)
	}
	if a := active[stale.String()]; a != nil {
		t.Errorf("a run abandoned 2 hours ago still reads as in progress: %s", *a)
	}
}

func patchTitle(t *testing.T, h http.Handler, id, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := localRequest(http.MethodPatch, "/api/conversations/"+id, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

// Rename trims and stores the title without bumping updated_at; bad titles
// are 422, and foreign or unknown ids 404 without touching the row.
func TestRenameConversation(t *testing.T) {
	pool := testPool(t)
	userID := seedUserID(t, pool, devUserEmail)
	updated := time.Date(2026, 8, 29, 10, 0, 0, 0, time.UTC)
	mine := seedConversationAt(t, pool, userID, "hey can u check", updated)
	otherID := seedUserID(t, pool, "someone-else@cortex.test")
	foreign := seedConversationAt(t, pool, otherID, "foreign", updated)
	h := newChatRouter(pool, &stubEnqueuer{})

	rec := patchTitle(t, h, mine.String(), `{"title":"  Offer email from Acme  "}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (body %q)", rec.Code, rec.Body.String())
	}
	var got conversationBody
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode %q: %v", rec.Body.String(), err)
	}
	if got.Title == nil || *got.Title != "Offer email from Acme" {
		t.Errorf("title = %v, want the trimmed title", got.Title)
	}
	var stored string
	var storedAt time.Time
	if err := pool.QueryRow(context.Background(),
		`SELECT title, updated_at FROM conversations WHERE id = $1`, mine).Scan(&stored, &storedAt); err != nil {
		t.Fatal(err)
	}
	if stored != "Offer email from Acme" || !storedAt.Equal(updated) {
		t.Errorf("stored = (%q, %v), want the new title and updated_at unchanged", stored, storedAt)
	}

	for _, tc := range []struct {
		name, id, body string
		want           int
	}{
		{"blank title", mine.String(), `{"title":"   "}`, http.StatusUnprocessableEntity},
		{"title too long", mine.String(), `{"title":"` + strings.Repeat("é", 81) + `"}`, http.StatusUnprocessableEntity},
		{"malformed JSON", mine.String(), `{"title":`, http.StatusBadRequest},
		{"not a uuid", "nope", `{"title":"x"}`, http.StatusBadRequest},
		{"foreign conversation", foreign.String(), `{"title":"mine now"}`, http.StatusNotFound},
		{"unknown conversation", uuid.NewString(), `{"title":"x"}`, http.StatusNotFound},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if rec := patchTitle(t, h, tc.id, tc.body); rec.Code != tc.want {
				t.Errorf("status = %d, want %d (body %q)", rec.Code, tc.want, rec.Body.String())
			}
		})
	}
	if err := pool.QueryRow(context.Background(),
		`SELECT title FROM conversations WHERE id = $1`, foreign).Scan(&stored); err != nil || stored != "foreign" {
		t.Errorf("foreign title = %q (err %v), want it untouched", stored, err)
	}
	// An exactly-80-character title is allowed.
	if rec := patchTitle(t, h, mine.String(), `{"title":"`+strings.Repeat("é", 80)+`"}`); rec.Code != http.StatusOK {
		t.Errorf("80-rune title status = %d, want 200", rec.Code)
	}
}

func deletePath(t *testing.T, h http.Handler, id string) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, localRequest(http.MethodDelete, "/api/conversations/"+id, nil))
	return rec
}

func conversationExists(t *testing.T, pool *pgxpool.Pool, id uuid.UUID) bool {
	t.Helper()
	var ok bool
	if err := pool.QueryRow(context.Background(),
		`SELECT EXISTS (SELECT 1 FROM conversations WHERE id = $1)`, id).Scan(&ok); err != nil {
		t.Fatal(err)
	}
	return ok
}

// Delete removes the conversation with its messages and runs; foreign or
// unknown ids 404 untouched; a live run blocks it with 409, a run awaiting
// approval does not.
func TestDeleteConversation(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	userID := seedUserID(t, pool, devUserEmail)
	now := time.Now()
	h := newChatRouter(pool, &stubEnqueuer{})

	mine := seedConversationAt(t, pool, userID, "mine", now)
	runID := seedAgentRun(t, pool, mine)
	seedMessageAt(t, pool, mine, "assistant", "answer", &runID, now)
	if rec := deletePath(t, h, mine.String()); rec.Code != http.StatusNoContent {
		t.Fatalf("status = %d, want 204 (body %q)", rec.Code, rec.Body.String())
	}
	var left int
	if err := pool.QueryRow(ctx, `SELECT
		(SELECT count(*) FROM conversations WHERE id = $1) +
		(SELECT count(*) FROM messages WHERE conversation_id = $1) +
		(SELECT count(*) FROM agent_runs WHERE conversation_id = $1)`, mine).Scan(&left); err != nil {
		t.Fatal(err)
	}
	if left != 0 {
		t.Errorf("%d rows left behind, want the conversation, messages and runs gone", left)
	}

	otherID := seedUserID(t, pool, "someone-else@cortex.test")
	foreign := seedConversationAt(t, pool, otherID, "foreign", now)
	if rec := deletePath(t, h, foreign.String()); rec.Code != http.StatusNotFound {
		t.Errorf("foreign status = %d, want 404", rec.Code)
	}
	if !conversationExists(t, pool, foreign) {
		t.Error("foreign conversation was deleted")
	}
	if rec := deletePath(t, h, uuid.NewString()); rec.Code != http.StatusNotFound {
		t.Errorf("unknown status = %d, want 404", rec.Code)
	}
	if rec := deletePath(t, h, "nope"); rec.Code != http.StatusBadRequest {
		t.Errorf("bad id status = %d, want 400", rec.Code)
	}

	for _, tc := range []struct {
		status string
		want   int
	}{
		{"running", http.StatusConflict},
		{"pending", http.StatusConflict},
		{"awaiting_approval", http.StatusNoContent},
	} {
		t.Run(tc.status, func(t *testing.T) {
			c := seedConversationAt(t, pool, userID, tc.status, now)
			if _, err := pool.Exec(ctx,
				`INSERT INTO agent_runs (conversation_id, query, status, model) VALUES ($1, 'q', $2, $3)`,
				c, tc.status, testModel); err != nil {
				t.Fatal(err)
			}
			if rec := deletePath(t, h, c.String()); rec.Code != tc.want {
				t.Errorf("status = %d, want %d (body %q)", rec.Code, tc.want, rec.Body.String())
			}
			if exists := conversationExists(t, pool, c); exists != (tc.want == http.StatusConflict) {
				t.Errorf("exists = %v after %d", exists, tc.want)
			}
		})
	}
}

// Pinning: pinned conversations list first (most recently pinned on top),
// re-pinning keeps the pin time, unpinning returns it to date order, and
// title and pinned can change in one request. Foreign ids 404.
func TestPinConversation(t *testing.T) {
	pool := testPool(t)
	userID := seedUserID(t, pool, devUserEmail)
	base := time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC)
	old := seedConversationAt(t, pool, userID, "old", base)
	older := seedConversationAt(t, pool, userID, "older", base.Add(-time.Hour))
	newest := seedConversationAt(t, pool, userID, "newest", base.Add(time.Hour))
	otherID := seedUserID(t, pool, "someone-else@cortex.test")
	foreign := seedConversationAt(t, pool, otherID, "foreign", base)
	h := newChatRouter(pool, &stubEnqueuer{})

	order := func() (ids []string, pinned []bool) {
		t.Helper()
		var got []struct {
			ID     string `json:"id"`
			Pinned bool   `json:"pinned"`
		}
		if err := json.Unmarshal(getPath(t, h, "/api/conversations").Body.Bytes(), &got); err != nil {
			t.Fatal(err)
		}
		for _, c := range got {
			ids = append(ids, c.ID)
			pinned = append(pinned, c.Pinned)
		}
		return ids, pinned
	}
	pin := func(id uuid.UUID, body string) *httptest.ResponseRecorder {
		t.Helper()
		return patchTitle(t, h, id.String(), body)
	}

	if rec := pin(older, `{"pinned":true}`); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"pinned":true`) {
		t.Fatalf("pin older: %d %s", rec.Code, rec.Body.String())
	}
	if _, err := pool.Exec(context.Background(), `UPDATE conversations SET pinned_at = now() - interval '1 minute' WHERE id = $1`, older); err != nil {
		t.Fatal(err)
	}
	if rec := pin(old, `{"pinned":true,"title":"Old, pinned"}`); rec.Code != http.StatusOK ||
		!strings.Contains(rec.Body.String(), `"title":"Old, pinned"`) {
		t.Fatalf("pin+rename old: %d %s", rec.Code, rec.Body.String())
	}
	pin(older, `{"pinned":true}`) // re-pin keeps its earlier pin time
	ids, pinned := order()
	want := []string{old.String(), older.String(), newest.String()}
	if strings.Join(ids, ",") != strings.Join(want, ",") || !pinned[0] || !pinned[1] || pinned[2] {
		t.Errorf("order = %v pinned = %v, want old, older (pinned) then newest", ids, pinned)
	}

	pin(old, `{"pinned":false}`)
	if ids, _ := order(); strings.Join(ids, ",") != strings.Join([]string{older.String(), newest.String(), old.String()}, ",") {
		t.Errorf("after unpin order = %v, want older (pinned), newest, old", ids)
	}

	for name, tc := range map[string]struct {
		id   uuid.UUID
		body string
		want int
	}{
		"foreign":         {foreign, `{"pinned":true}`, http.StatusNotFound},
		"empty body":      {old, `{}`, http.StatusUnprocessableEntity},
		"pinned not bool": {old, `{"pinned":"yes"}`, http.StatusBadRequest},
	} {
		if rec := pin(tc.id, tc.body); rec.Code != tc.want {
			t.Errorf("%s: status = %d, want %d", name, rec.Code, tc.want)
		}
	}
	var pinnedAt *time.Time
	if err := pool.QueryRow(context.Background(), `SELECT pinned_at FROM conversations WHERE id = $1`, foreign).Scan(&pinnedAt); err != nil || pinnedAt != nil {
		t.Errorf("foreign pinned_at = %v (err %v), want untouched", pinnedAt, err)
	}
}
