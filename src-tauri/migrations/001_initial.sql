CREATE TABLE records (
  collection TEXT NOT NULL,
  id TEXT NOT NULL,
  payload TEXT NOT NULL CHECK (json_valid(payload)),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (collection, id)
);
CREATE INDEX records_by_collection_and_date ON records (collection, updated_at DESC);
PRAGMA user_version=1;
