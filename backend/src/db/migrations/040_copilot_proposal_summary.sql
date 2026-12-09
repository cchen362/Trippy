-- Co-pilot's proposal memory: each proposal records, in plain English, what it asked for.
--
-- Additive only - one new nullable column on copilot_proposals, no change to any existing row.
-- summary is written once at creation from the sanitized operations, using the stop titles and day
-- numbers of that moment. It is stored rather than recomputed because a later read could no longer
-- name a stop an applied remove_stop deleted, and the model is shown it in the conversation history.
-- NULL means a row written before this migration (no backfill by design): its description is
-- derived best-effort from operations_json when the history is replayed.
ALTER TABLE copilot_proposals ADD COLUMN summary TEXT;
