-- name: CreateConversation :one
INSERT INTO conversations (user_id, title)
VALUES ($1, $2)
RETURNING *;

-- name: GetConversation :one
-- Ownership predicate in the query, not left to the handler.
SELECT * FROM conversations
WHERE id = $1 AND user_id = $2;

-- name: ListConversationsByUser :many
-- Pinned first (most recently pinned on top), then newest-updated.
SELECT * FROM conversations
WHERE user_id = $1
ORDER BY pinned_at DESC NULLS LAST, updated_at DESC;

-- name: TouchConversation :exec
UPDATE conversations
SET updated_at = now()
WHERE id = $1;

-- name: RenameConversation :one
-- Leaves updated_at alone: a rename shouldn't reorder the sidebar.
UPDATE conversations
SET title = $3
WHERE id = $1 AND user_id = $2
RETURNING *;

-- name: DeleteConversation :execrows
-- Messages, runs and their traces cascade. Skipped (0 rows) while a run is
-- still working on it; a run awaiting approval has no worker and may go.
DELETE FROM conversations c
WHERE c.id = $1 AND c.user_id = $2
  AND NOT EXISTS (
    SELECT 1 FROM agent_runs r
    WHERE r.conversation_id = c.id
      AND r.status IN ('pending', 'running')
      AND r.created_at > now() - interval '30 minutes'
  );

-- name: SetConversationPinned :one
-- Re-pinning keeps the original pin time; updated_at is left alone.
UPDATE conversations
SET pinned_at = CASE WHEN sqlc.arg(pinned)::bool THEN coalesce(pinned_at, now()) END
WHERE id = $1 AND user_id = $2
RETURNING *;
