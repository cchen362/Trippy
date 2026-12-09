-- Co-pilot's clock: each user message records the zone of the device that sent it.
--
-- Additive only - one new nullable column on copilot_messages, no change to any existing row.
-- client_tz is the IANA time zone (for example Asia/Tokyo) of the device that sent a user message.
-- NULL means a row written before this migration, or by a client that sent none (no backfill by
-- design): such a row simply carries no Sent line when the history is replayed to the model.
ALTER TABLE copilot_messages ADD COLUMN client_tz TEXT;
