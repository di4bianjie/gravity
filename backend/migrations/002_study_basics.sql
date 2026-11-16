CREATE TABLE study_groups(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 uid INTEGER NOT NULL REFERENCES users(id),
 name TEXT NOT NULL,
 position INTEGER NOT NULL DEFAULT 0,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 deleted_at INTEGER,
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),
 UNIQUE(id,uid)
);
CREATE INDEX study_groups_owner ON study_groups(uid,deleted_at,position,id);
CREATE TABLE user_preferences(
 uid INTEGER PRIMARY KEY REFERENCES users(id),
 primary_group_id INTEGER,
 timezone TEXT NOT NULL DEFAULT 'Asia/Shanghai',
 revision INTEGER NOT NULL DEFAULT 1,
 FOREIGN KEY(primary_group_id,uid) REFERENCES study_groups(id,uid)
);
CREATE TABLE study_tasks(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 uid INTEGER NOT NULL REFERENCES users(id),
 group_id INTEGER NOT NULL,
 title TEXT NOT NULL,
 due_date TEXT,
 done INTEGER NOT NULL DEFAULT 0 CHECK(done IN (0,1)),
 completed_at INTEGER,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 deleted_at INTEGER,
 revision INTEGER NOT NULL DEFAULT 1,
 UNIQUE(id,uid),
 FOREIGN KEY(group_id,uid) REFERENCES study_groups(id,uid)
);
CREATE INDEX tasks_owner ON study_tasks(uid,group_id,deleted_at);
CREATE TABLE study_topics(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 uid INTEGER NOT NULL REFERENCES users(id),
 group_id INTEGER NOT NULL,
 title TEXT NOT NULL,
 mastered INTEGER NOT NULL DEFAULT 0 CHECK(mastered IN (0,1)),
 mastered_at INTEGER,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 deleted_at INTEGER,
 revision INTEGER NOT NULL DEFAULT 1,
 UNIQUE(id,uid),
 FOREIGN KEY(group_id,uid) REFERENCES study_groups(id,uid)
);
CREATE INDEX topics_owner ON study_topics(uid,group_id,deleted_at);
