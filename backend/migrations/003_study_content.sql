CREATE TABLE study_notes(
 id INTEGER PRIMARY KEY AUTOINCREMENT, uid INTEGER NOT NULL REFERENCES users(id), group_id INTEGER NOT NULL,
 title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '',
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER, revision INTEGER NOT NULL DEFAULT 1,
 UNIQUE(id,uid), FOREIGN KEY(group_id,uid) REFERENCES study_groups(id,uid)
);
CREATE TABLE study_resources(
 id INTEGER PRIMARY KEY AUTOINCREMENT, uid INTEGER NOT NULL REFERENCES users(id), group_id INTEGER NOT NULL,
 title TEXT NOT NULL, url TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', position INTEGER NOT NULL DEFAULT 0,
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER, revision INTEGER NOT NULL DEFAULT 1,
 UNIQUE(id,uid), FOREIGN KEY(group_id,uid) REFERENCES study_groups(id,uid)
);
CREATE TABLE study_mistakes(
 id INTEGER PRIMARY KEY AUTOINCREMENT, uid INTEGER NOT NULL REFERENCES users(id), group_id INTEGER NOT NULL,
 title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', explanation TEXT NOT NULL DEFAULT '',
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','discussion','understood')), resolved_at INTEGER,
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER, revision INTEGER NOT NULL DEFAULT 1,
 UNIQUE(id,uid), FOREIGN KEY(group_id,uid) REFERENCES study_groups(id,uid)
);
CREATE TABLE attachments(
 id INTEGER PRIMARY KEY AUTOINCREMENT, uid INTEGER NOT NULL REFERENCES users(id), storage_key TEXT NOT NULL UNIQUE,
 original_name TEXT NOT NULL, media_type TEXT NOT NULL, size INTEGER NOT NULL CHECK(size>=0), sha256 TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('ready','failed')),
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER, revision INTEGER NOT NULL DEFAULT 1,
 UNIQUE(id,uid)
);
CREATE TABLE note_attachments(
 parent_id INTEGER NOT NULL, attachment_id INTEGER NOT NULL UNIQUE, uid INTEGER NOT NULL,
 position INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(parent_id,attachment_id),
 FOREIGN KEY(parent_id,uid) REFERENCES study_notes(id,uid),
 FOREIGN KEY(attachment_id,uid) REFERENCES attachments(id,uid)
);
CREATE TABLE mistake_attachments(
 parent_id INTEGER NOT NULL, attachment_id INTEGER NOT NULL UNIQUE, uid INTEGER NOT NULL,
 position INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(parent_id,attachment_id),
 FOREIGN KEY(parent_id,uid) REFERENCES study_mistakes(id,uid),
 FOREIGN KEY(attachment_id,uid) REFERENCES attachments(id,uid)
);
CREATE INDEX notes_owner ON study_notes(uid,group_id,deleted_at);
CREATE INDEX resources_owner ON study_resources(uid,group_id,deleted_at,position);
CREATE INDEX mistakes_owner ON study_mistakes(uid,group_id,deleted_at,status);
CREATE INDEX attachments_owner ON attachments(uid,deleted_at);
