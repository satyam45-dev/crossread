-- +goose Up
-- When the user pinned the conversation; NULL means not pinned.
ALTER TABLE conversations ADD COLUMN pinned_at timestamptz;

-- +goose Down
ALTER TABLE conversations DROP COLUMN pinned_at;
