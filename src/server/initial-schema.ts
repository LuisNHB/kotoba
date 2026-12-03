export const initialSchema = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, password_hash TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'none' CHECK(mode IN ('none','external')), onboarded INTEGER NOT NULL DEFAULT 0,
  theme TEXT NOT NULL DEFAULT 'light' CHECK(theme IN ('light','dark')),
  selected_connection TEXT, active_deck TEXT, active_review TEXT NOT NULL DEFAULT '', epoch INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sessions (
  digest TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_owner ON sessions(user_id);
CREATE TABLE IF NOT EXISTS login_limits (
  bucket TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS decks (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, description TEXT NOT NULL, difficulty TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS decks_owner ON decks(user_id, created_at);
CREATE TABLE IF NOT EXISTS cards (
  id TEXT PRIMARY KEY, deck_id TEXT NOT NULL REFERENCES decks(id) ON DELETE CASCADE, position INTEGER NOT NULL,
  english TEXT NOT NULL, answers TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS cards_order ON cards(deck_id, position);
CREATE TABLE IF NOT EXISTS attempts (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  deck_id TEXT NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE, revision INTEGER NOT NULL,
  epoch INTEGER NOT NULL, round TEXT NOT NULL, seq INTEGER NOT NULL, mode TEXT NOT NULL,
  original TEXT NOT NULL, local_day TEXT NOT NULL, created_at INTEGER NOT NULL, correct INTEGER, result TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS one_graded_turn ON attempts(card_id, round, seq) WHERE correct IS NOT NULL;
CREATE INDEX IF NOT EXISTS attempt_progress ON attempts(deck_id, round, card_id, correct);
CREATE TABLE IF NOT EXISTS review_runs (
  id TEXT PRIMARY KEY, deck_id TEXT NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  started_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS review_runs_deck ON review_runs(deck_id, started_at);
CREATE TABLE IF NOT EXISTS review_cards (
  run_id TEXT NOT NULL REFERENCES review_runs(id) ON DELETE CASCADE,
  card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE, PRIMARY KEY(run_id, card_id)
);

CREATE TABLE IF NOT EXISTS provider_connections (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, name TEXT NOT NULL, model TEXT NOT NULL, models TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1, position INTEGER NOT NULL, secret TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ready'
);
CREATE INDEX IF NOT EXISTS providers_owner ON provider_connections(user_id, position);
CREATE TABLE IF NOT EXISTS oauth_states (
  state TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_hash TEXT NOT NULL, payload TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS generated_jobs (
  id TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  deck_id TEXT REFERENCES decks(id) ON DELETE SET NULL, PRIMARY KEY(user_id, id)
);

CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  topic TEXT NOT NULL, difficulty TEXT NOT NULL CHECK(difficulty IN ('N5','N4','N3','N2','N1')),
  starter TEXT NOT NULL CHECK(starter IN ('ai','you')),
  mode TEXT NOT NULL DEFAULT 'type' CHECK(mode IN ('type','speak')),
  speech_provider TEXT NOT NULL DEFAULT 'google' CHECK(speech_provider IN ('google','openai')), revision INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS conversations_owner ON conversations(user_id, updated_at DESC);
CREATE TABLE IF NOT EXISTS conversation_turns (
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  position INTEGER NOT NULL, id TEXT NOT NULL, message TEXT, reply TEXT, feedback TEXT NOT NULL,
  PRIMARY KEY(conversation_id, position), UNIQUE(conversation_id, id), CHECK(message IS NOT NULL OR reply IS NOT NULL)
);
`;
