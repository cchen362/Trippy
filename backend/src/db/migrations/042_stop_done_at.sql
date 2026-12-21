-- Today's tick (Plan 41, D-41-7): the moment a traveller marked a place done.
--
-- Additive only - one new nullable column on stops, no change to any existing row. NULL means not
-- ticked, and every row written before this migration stays NULL. The value is the server's clock as
-- an ISO-8601 UTC string, written by PATCH /api/stops/:stopId with done: true and cleared by done: false.
-- It is Today's alone: never in the public share, MCP get_trip, the co-pilot's context or a fingerprint.
ALTER TABLE stops ADD COLUMN done_at TEXT NULL;
