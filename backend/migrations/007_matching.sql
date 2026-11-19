CREATE TABLE matching_profiles(
 uid INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 payload TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL
);
CREATE TABLE question_matching(
 question_id INTEGER PRIMARY KEY REFERENCES questions(id) ON DELETE CASCADE,
 payload TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL
);
CREATE TABLE research_projects(
 id INTEGER PRIMARY KEY AUTOINCREMENT, owner_uid INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 payload TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL
);
CREATE INDEX research_projects_owner ON research_projects(owner_uid);
CREATE TABLE matching_feedback(
 id INTEGER PRIMARY KEY AUTOINCREMENT, viewer_uid INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 target_uid INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 action TEXT NOT NULL CHECK(action IN ('useful','irrelevant')), algorithm_version TEXT NOT NULL,
 created_at INTEGER NOT NULL
);
CREATE TABLE matching_notifications(
 host_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
 target_uid INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 notification_id TEXT NOT NULL UNIQUE, target_handle TEXT NOT NULL,
 created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, last_attempt_at INTEGER NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('pending','sent','received','expired')),
 PRIMARY KEY(host_id,target_uid)
);
