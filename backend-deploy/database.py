"""One SQLite connection and explicit transaction per request."""
import sqlite3
from contextlib import contextmanager
from pathlib import Path


def connect(path):
    db = sqlite3.connect(str(path), timeout=3, isolation_level=None)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    return db


def initialize(path):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    with transaction(path) as db:
        migrations = sorted(Path(__file__).with_name("migrations").glob("[0-9][0-9][0-9]_*.sql"))
        latest = max([1] + [int(file.name.split("_")[0]) for file in migrations])
        version = db.execute("PRAGMA user_version").fetchone()[0]
        if version > latest:
            raise RuntimeError("数据库版本高于当前程序支持版本，请使用配套后端")
        # execute() keeps DDL and upgrades inside the same explicit transaction.
        # This schema contains plain statements, with no triggers or quoted semicolons.
        for statement in Path(__file__).with_name("schema.sql").read_text(encoding="utf-8").split(";"):
            if statement.strip():
                db.execute(statement)
        columns = {row["name"] for row in db.execute("PRAGMA table_info(users)")}
        for name, kind in (("email", "TEXT"), ("phone", "TEXT"), ("created_at", "INTEGER")):
            if name not in columns:
                db.execute(f"ALTER TABLE users ADD COLUMN {name} {kind}")
        db.execute("CREATE UNIQUE INDEX IF NOT EXISTS ux_users_email ON users(email) WHERE email IS NOT NULL")
        db.execute("CREATE UNIQUE INDEX IF NOT EXISTS ux_users_phone ON users(phone) WHERE phone IS NOT NULL")
        if version < 1:
            version = 1
            db.execute("PRAGMA user_version=1")
        for file in migrations:
            target = int(file.name.split("_")[0])
            if target > version:
                if target != version + 1:
                    raise RuntimeError("数据库迁移版本不连续")
                for statement in file.read_text(encoding="utf-8").split(";"):
                    if statement.strip():
                        db.execute(statement)
                db.execute(f"PRAGMA user_version={target}")
                version = target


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
