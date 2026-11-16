CREATE TABLE user_public_profiles(
 uid INTEGER PRIMARY KEY REFERENCES users(id),
 school TEXT, department TEXT, learning_intro TEXT, discussion_intro TEXT
);
CREATE TABLE contact_requests(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 sender_uid INTEGER NOT NULL REFERENCES users(id), recipient_uid INTEGER NOT NULL REFERENCES users(id),
 message TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','rejected','cancelled')),
 handled_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
 CHECK(sender_uid<>recipient_uid)
);
CREATE UNIQUE INDEX contact_pending_pair ON contact_requests(min(sender_uid,recipient_uid),max(sender_uid,recipient_uid)) WHERE status='pending';
CREATE INDEX contacts_sender ON contact_requests(sender_uid,created_at);
CREATE INDEX contacts_recipient ON contact_requests(recipient_uid,created_at);
