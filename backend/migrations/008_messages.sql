CREATE TABLE messages(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 sender_uid INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 recipient_uid INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 body TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 read_at INTEGER,
 CHECK(sender_uid<>recipient_uid)
);
CREATE INDEX messages_pair ON messages(min(sender_uid,recipient_uid),max(sender_uid,recipient_uid),created_at);
CREATE INDEX messages_recipient ON messages(recipient_uid,read_at,created_at);
