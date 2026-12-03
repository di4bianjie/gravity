PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    login TEXT NOT NULL UNIQUE,
    salt BLOB NOT NULL,
    verifier BLOB NOT NULL,
    nickname TEXT NOT NULL,
    tags TEXT NOT NULL DEFAULT '[]',
    public INTEGER NOT NULL DEFAULT 0,
    discover INTEGER NOT NULL DEFAULT 0,
    email TEXT,
    phone TEXT,
    created_at INTEGER
);
CREATE TABLE IF NOT EXISTS logins(
    digest TEXT PRIMARY KEY,
    uid INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    until_s INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS devices(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    uid INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK(kind IN ('host','beacon')),
    host_digest TEXT UNIQUE
);
CREATE TABLE IF NOT EXISTS sessions(
    did INTEGER PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
    digest TEXT NOT NULL UNIQUE,
    until_s INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS observed(
    host INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    beacon INTEGER NOT NULL REFERENCES sessions(did) ON DELETE CASCADE,
    seen INTEGER NOT NULL,
    rssi INTEGER NOT NULL,
    PRIMARY KEY(host,beacon)
);
CREATE TABLE IF NOT EXISTS receipts(
    host INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    event_id TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    PRIMARY KEY(host,event_id)
);
CREATE INDEX IF NOT EXISTS devices_uid ON devices(uid);
CREATE TABLE IF NOT EXISTS availability_requests(
    client TEXT NOT NULL,
    seen INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS availability_window ON availability_requests(client,seen);
