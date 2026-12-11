"""One SQLite connection and explicit transaction per request."""
import sqlite3
import re
from contextlib import closing, contextmanager
from pathlib import Path

ROOT = Path(__file__).resolve().parent
MESSAGES_MIGRATION = "008_messages.sql"
PAIR_MIGRATION = "009_device_pair_sessions.sql"
SPRINT5_ORDER = """CREATE TABLE paired_observation_order(
    host INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    session_digest TEXT NOT NULL REFERENCES sessions(digest) ON DELETE CASCADE,
    generation INTEGER NOT NULL CHECK(generation BETWEEN 1 AND 4294967295),
    revoked INTEGER NOT NULL CHECK(revoked IN (0,1)),
    PRIMARY KEY(host, session_digest)
)"""
SQL_TOKEN = re.compile(r"'(?:[^']|'')*'|\"(?:[^\"]|\"\")*\"|\w+|[^\s]")


def connect(path):
    db = sqlite3.connect(str(path), timeout=3, isolation_level=None)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    return db


def _execute_sql(db, file):
    # Repository migrations contain plain statements, without triggers or quoted semicolons.
    # executescript() would commit the caller's transaction prematurely.
    for statement in file.read_text(encoding="utf-8").split(";"):
        if statement.strip():
            db.execute(statement)


def _base_schema(db):
    _execute_sql(db, ROOT / "schema.sql")
    columns = {row[1] for row in db.execute("PRAGMA table_info(users)")}
    for name, kind in (("email", "TEXT"), ("phone", "TEXT"), ("created_at", "INTEGER")):
        if name not in columns:
            db.execute(f"ALTER TABLE users ADD COLUMN {name} {kind}")
    db.execute("CREATE UNIQUE INDEX IF NOT EXISTS ux_users_email ON users(email) WHERE email IS NOT NULL")
    db.execute("CREATE UNIQUE INDEX IF NOT EXISTS ux_users_phone ON users(phone) WHERE phone IS NOT NULL")


def _schema_signature(db):
    return {(kind, name): tuple(token if token[0] in "'\"" else token.lower()
                                for token in SQL_TOKEN.findall(sql))
            for kind, name, sql in db.execute(
                "SELECT type,name,sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT GLOB 'sqlite_*'")}


def _is_sprint5(db, migrations, version):
    actual = _schema_signature(db)
    with closing(sqlite3.connect(":memory:")) as reference:
        _base_schema(reference)
        for target, file in migrations.items():
            if target <= version and (version != 8 or target != 8):
                _execute_sql(reference, file)
        if version == 8 and 8 in migrations and migrations[8].name == MESSAGES_MIGRATION:
            reference.execute(SPRINT5_ORDER)
            if actual == _schema_signature(reference):
                return True
            reference.execute("DROP TABLE paired_observation_order")
            _execute_sql(reference, migrations[8])
        if actual != _schema_signature(reference):
            raise RuntimeError(f"数据库结构与受支持的版本 {version} 不符，已停止迁移")
    return False


def _archive_sprint5(db):
    count = db.execute("SELECT count(*) FROM paired_observation_order").fetchone()[0]
    copied = db.execute("""INSERT INTO managed_device_sessions
        (host,session_digest,beacon,until_s,state,generation,revoked)
        SELECT o.host,o.session_digest,s.did,s.until_s,'archived',o.generation,o.revoked
        FROM paired_observation_order o JOIN sessions s ON s.digest=o.session_digest""").rowcount
    if copied != count:
        raise RuntimeError("Sprint 5 撤销记录无法完整映射")
    # Historical order is evidence, not current pair authorization.
    db.execute("""DELETE FROM observed WHERE EXISTS (SELECT 1 FROM managed_device_sessions s
        WHERE s.state='archived' AND s.host=observed.host AND s.beacon=observed.beacon)""")
    db.execute("DROP TABLE paired_observation_order")


def initialize(path):
    migrations = {}
    files = (ROOT / "migrations").glob("[0-9][0-9][0-9]_*.sql")
    for file in sorted(files, key=lambda item: item.name):
        target = int(file.name.split("_")[0])
        if target != len(migrations) + 2:
            raise RuntimeError("数据库迁移编号重复或不连续")
        migrations[target] = file
    latest = max(migrations, default=1)
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    with transaction(path) as db:
        version = db.execute("PRAGMA user_version").fetchone()[0]
        if not 0 <= version <= latest:
            raise RuntimeError("数据库版本不受当前程序支持")
        if version <= 1:
            _base_schema(db)
        sprint5 = _is_sprint5(db, migrations, max(version, 1))
        if sprint5:
            if 9 not in migrations or migrations[9].name != PAIR_MIGRATION:
                raise RuntimeError("缺少 Sprint 5 结构协调迁移")
            _execute_sql(db, migrations[8])
        for target, file in migrations.items():
            if target > version:
                _execute_sql(db, file)
                if sprint5 and target == 9:
                    _archive_sprint5(db)
        if version < latest:
            if db.execute("PRAGMA foreign_key_check").fetchone() is not None:
                raise RuntimeError("数据库外键检查失败，已回滚迁移")
            db.execute(f"PRAGMA user_version={latest}")


@contextmanager
def transaction(path, *, writing=True):
    db = connect(path)
    try:
        db.execute("BEGIN IMMEDIATE" if writing else "BEGIN")
        yield db
        db.commit()
    except BaseException:
        db.rollback()
        raise
    finally:
        db.close()
