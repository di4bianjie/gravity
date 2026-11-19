CREATE TABLE daily_reviews(
 id INTEGER PRIMARY KEY AUTOINCREMENT, uid INTEGER NOT NULL REFERENCES users(id),
 review_date TEXT NOT NULL, learned TEXT NOT NULL DEFAULT '', blocked TEXT NOT NULL DEFAULT '', tomorrow_plan TEXT NOT NULL DEFAULT '',
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER, revision INTEGER NOT NULL DEFAULT 1,
 UNIQUE(uid,review_date)
);
CREATE TABLE recent_visits(
 uid INTEGER NOT NULL REFERENCES users(id), object_type TEXT NOT NULL CHECK(object_type IN ('note','mistake','resource')),
 object_id INTEGER NOT NULL, last_visited_at INTEGER NOT NULL, PRIMARY KEY(uid,object_type,object_id)
);
CREATE TABLE study_import_batches(
 id INTEGER PRIMARY KEY AUTOINCREMENT, uid INTEGER NOT NULL REFERENCES users(id), source_id TEXT NOT NULL,
 schema_version INTEGER NOT NULL, payload_hash TEXT NOT NULL, status TEXT NOT NULL, result TEXT NOT NULL,
 created_at INTEGER NOT NULL, UNIQUE(uid,source_id)
);
CREATE TABLE study_import_items(
 batch_id INTEGER NOT NULL REFERENCES study_import_batches(id), object_type TEXT NOT NULL, local_id TEXT NOT NULL,
 target_id INTEGER NOT NULL, PRIMARY KEY(batch_id,object_type,local_id)
);
CREATE INDEX reviews_owner_date ON daily_reviews(uid,deleted_at,review_date);
CREATE INDEX visits_owner_time ON recent_visits(uid,last_visited_at);
