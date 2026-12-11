CREATE TABLE managed_device_pairs(
 host INTEGER PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
 beacon INTEGER NOT NULL UNIQUE REFERENCES devices(id) ON DELETE CASCADE,
 CHECK(host<>beacon)
);
CREATE TABLE managed_device_sessions(
 host INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
 session_digest TEXT NOT NULL,
 beacon INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
 until_s INTEGER NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('current','retired','revoked','archived')),
 generation INTEGER NOT NULL DEFAULT 0 CHECK(generation BETWEEN 0 AND 4294967295),
 revoked INTEGER NOT NULL DEFAULT 0 CHECK(revoked IN (0,1)),
 PRIMARY KEY(host,session_digest)
);
CREATE INDEX managed_sessions_digest ON managed_device_sessions(session_digest);
CREATE UNIQUE INDEX managed_sessions_current ON managed_device_sessions(host,beacon) WHERE state='current';
CREATE TABLE v2_event_receipts(
 host INTEGER NOT NULL,
 event_id TEXT NOT NULL,
 session_digest TEXT NOT NULL,
 generation INTEGER NOT NULL CHECK(generation BETWEEN 1 AND 4294967295),
 accepted_at INTEGER NOT NULL,
 matched_until INTEGER,
 PRIMARY KEY(host,event_id),
 FOREIGN KEY(host,event_id) REFERENCES receipts(host,event_id) ON DELETE CASCADE
);
CREATE TABLE expiring_host_credentials(
 host INTEGER PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
 until_s INTEGER NOT NULL
);
