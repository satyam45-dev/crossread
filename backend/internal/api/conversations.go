package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"cortex/internal/auth"
	"cortex/internal/store"
)

// conversationResponse is one row of the GET /api/conversations body.
type conversationResponse struct {
	ID        uuid.UUID `json:"id"`
	Title     *string   `json:"title"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
	Pinned    bool      `json:"pinned"`
	// ActiveRunID is the run still in progress (or awaiting approval), so a
	// reopened page can reattach.
	ActiveRunID *uuid.UUID `json:"active_run_id,omitempty"`
}

// messageResponse is one row of the GET /api/conversations/{id}/messages body.
// AgentRunID links an assistant message to its run trace (for citations).
type messageResponse struct {
	ID         uuid.UUID  `json:"id"`
	Role       string     `json:"role"`
	Content    string     `json:"content"`
	AgentRunID *uuid.UUID `json:"agent_run_id"`
	CreatedAt  time.Time  `json:"created_at"`
}

func toConversationResponse(c store.Conversation) conversationResponse {
	return conversationResponse{
		ID:        c.ID,
		Title:     c.Title,
		CreatedAt: c.CreatedAt.Time.UTC(),
		UpdatedAt: c.UpdatedAt.Time.UTC(),
		Pinned:    c.PinnedAt.Valid,
	}
}

// handleListConversations lists the user's conversations: pinned first, then newest-updated.
func (s *Server) handleListConversations(w http.ResponseWriter, r *http.Request) {
	logger := s.deps.Logger
	ctx := r.Context()

	q := store.New(s.deps.DB)
	user, ok := auth.UserFrom(ctx)
	if !ok {
		writeError(w, logger, http.StatusInternalServerError, "failed to list conversations")
		return
	}

	conversations, err := q.ListConversationsByUser(ctx, user.ID)
	if err != nil {
		logger.Error("conversations: failed to list conversations", "error", err)
		writeError(w, logger, http.StatusInternalServerError, "failed to list conversations")
		return
	}

	active, err := q.ListActiveRunsByUser(ctx, user.ID)
	if err != nil {
		logger.Error("conversations: failed to list active runs", "error", err)
		writeError(w, logger, http.StatusInternalServerError, "failed to list conversations")
		return
	}
	// Newest run first, so the first one seen per conversation wins.
	activeRun := make(map[uuid.UUID]uuid.UUID, len(active))
	for _, r := range active {
		if _, seen := activeRun[r.ConversationID]; !seen {
			activeRun[r.ConversationID] = r.ID
		}
	}

	// Never null: return [] for no conversations.
	out := make([]conversationResponse, 0, len(conversations))
	for _, c := range conversations {
		resp := toConversationResponse(c)
		if id, ok := activeRun[c.ID]; ok {
			resp.ActiveRunID = &id
		}
		out = append(out, resp)
	}
	writeJSON(w, logger, http.StatusOK, out)
}

// handleListConversationMessages lists one conversation's messages in order.
// 404 for both unknown and not-owned ids, so existence isn't leaked.
func (s *Server) handleListConversationMessages(w http.ResponseWriter, r *http.Request) {
	logger := s.deps.Logger
	ctx := r.Context()

	conversationID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, logger, http.StatusBadRequest, "conversation id must be a UUID")
		return
	}

	q := store.New(s.deps.DB)
	user, ok := auth.UserFrom(ctx)
	if !ok {
		writeError(w, logger, http.StatusInternalServerError, "failed to list messages")
		return
	}

	// Ownership check before listing.
	if _, err := q.GetConversation(ctx, store.GetConversationParams{
		ID:     conversationID,
		UserID: user.ID,
	}); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, logger, http.StatusNotFound, "conversation not found")
			return
		}
		logger.Error("messages: failed to load conversation",
			"conversation_id", conversationID, "error", err)
		writeError(w, logger, http.StatusInternalServerError, "failed to list messages")
		return
	}

	messages, err := q.ListMessagesByConversation(ctx, conversationID)
	if err != nil {
		logger.Error("messages: failed to list messages",
			"conversation_id", conversationID, "error", err)
		writeError(w, logger, http.StatusInternalServerError, "failed to list messages")
		return
	}

	out := make([]messageResponse, 0, len(messages))
	for _, m := range messages {
		out = append(out, messageResponse{
			ID:         m.ID,
			Role:       m.Role,
			Content:    m.Content,
			AgentRunID: m.AgentRunID,
			CreatedAt:  m.CreatedAt.Time.UTC(),
		})
	}
	writeJSON(w, logger, http.StatusOK, out)
}

// updateConversationRequest is the PATCH /api/conversations/{id} body; each
// field is optional, at least one is required.
type updateConversationRequest struct {
	Title  *string `json:"title"`
	Pinned *bool   `json:"pinned"`
}

// handleUpdateConversation renames and/or pins a conversation. 404 for
// unknown and not-owned ids alike.
func (s *Server) handleUpdateConversation(w http.ResponseWriter, r *http.Request) {
	logger := s.deps.Logger
	ctx := r.Context()

	conversationID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, logger, http.StatusBadRequest, "conversation id must be a UUID")
		return
	}
	user, ok := auth.UserFrom(ctx)
	if !ok {
		writeError(w, logger, http.StatusInternalServerError, "failed to update conversation")
		return
	}
	if !hasJSONContentType(r) {
		writeError(w, logger, http.StatusUnsupportedMediaType, "content-type must be application/json")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxRequestBytes)
	var req updateConversationRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, logger, http.StatusBadRequest, "invalid JSON body")
		return
	}
	if req.Title == nil && req.Pinned == nil {
		writeError(w, logger, http.StatusUnprocessableEntity, "nothing to change: send title and/or pinned")
		return
	}
	var title string
	if req.Title != nil {
		title = strings.TrimSpace(*req.Title)
		if title == "" {
			writeError(w, logger, http.StatusUnprocessableEntity, "title is required")
			return
		}
		if utf8.RuneCountInString(title) > maxTitleRunes {
			writeError(w, logger, http.StatusUnprocessableEntity, "title must be at most 80 characters")
			return
		}
	}

	q := store.New(s.deps.DB)
	var c store.Conversation
	if req.Title != nil {
		c, err = q.RenameConversation(ctx, store.RenameConversationParams{ID: conversationID, UserID: user.ID, Title: &title})
	}
	if err == nil && req.Pinned != nil {
		c, err = q.SetConversationPinned(ctx, store.SetConversationPinnedParams{ID: conversationID, UserID: user.ID, Pinned: *req.Pinned})
	}
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, logger, http.StatusNotFound, "conversation not found")
			return
		}
		logger.Error("conversations: failed to update", "conversation_id", conversationID, "error", err)
		writeError(w, logger, http.StatusInternalServerError, "failed to update conversation")
		return
	}
	writeJSON(w, logger, http.StatusOK, toConversationResponse(c))
}

// handleDeleteConversation deletes a conversation and everything under it.
// 404 for unknown and not-owned ids alike; 409 while a run is still working.
func (s *Server) handleDeleteConversation(w http.ResponseWriter, r *http.Request) {
	logger := s.deps.Logger
	ctx := r.Context()

	conversationID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, logger, http.StatusBadRequest, "conversation id must be a UUID")
		return
	}
	user, ok := auth.UserFrom(ctx)
	if !ok {
		writeError(w, logger, http.StatusInternalServerError, "failed to delete conversation")
		return
	}

	q := store.New(s.deps.DB)
	if _, err := q.GetConversation(ctx, store.GetConversationParams{ID: conversationID, UserID: user.ID}); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, logger, http.StatusNotFound, "conversation not found")
			return
		}
		logger.Error("conversations: failed to load for delete", "conversation_id", conversationID, "error", err)
		writeError(w, logger, http.StatusInternalServerError, "failed to delete conversation")
		return
	}
	n, err := q.DeleteConversation(ctx, store.DeleteConversationParams{ID: conversationID, UserID: user.ID})
	if err != nil {
		logger.Error("conversations: failed to delete", "conversation_id", conversationID, "error", err)
		writeError(w, logger, http.StatusInternalServerError, "failed to delete conversation")
		return
	}
	if n == 0 {
		writeError(w, logger, http.StatusConflict, "an answer is still being worked on; delete it once that finishes")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
