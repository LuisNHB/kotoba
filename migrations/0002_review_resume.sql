ALTER TABLE review_runs ADD COLUMN started_at INTEGER NOT NULL DEFAULT 0;
CREATE INDEX review_runs_deck ON review_runs(deck_id, started_at);
