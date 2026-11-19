"""Consistent SQLite + attachment snapshots; restore only to a new location."""
import argparse
import hashlib
import json
import shutil
import sqlite3
from contextlib import closing
from pathlib import Path
from study_files import file_path, upload_root


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def check_database(path):
    with closing(sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True)) as db:
        if db.execute("PRAGMA integrity_check").fetchone()[0] != "ok" or db.execute("PRAGMA foreign_key_check").fetchall():
            raise RuntimeError("数据库完整性或外键检查失败")


def create_snapshot(database, destination):
    database, destination = Path(database).resolve(), Path(destination).resolve()
    if not database.is_file():
        raise ValueError("源数据库不存在")
    destination.mkdir(parents=True, exist_ok=False)
    with closing(sqlite3.connect(database, isolation_level=None, timeout=10)) as lock:
        lock.execute("BEGIN IMMEDIATE")
        try:
            with closing(sqlite3.connect(f"{database.as_uri()}?mode=ro", uri=True)) as source:
                with closing(sqlite3.connect(destination / "database.sqlite3")) as target:
                    source.backup(target)
            check_database(destination / "database.sqlite3")
            with closing(sqlite3.connect(destination / "database.sqlite3")) as snapshot:
                snapshot.row_factory = sqlite3.Row
                has_files = snapshot.execute("SELECT 1 FROM sqlite_master WHERE name='attachments'").fetchone()
                rows = snapshot.execute("SELECT storage_key,size,sha256 FROM attachments WHERE state='ready'").fetchall() if has_files else []
            (destination / "uploads").mkdir()
            files = []
            for row in rows:
                source_file = file_path(database, row["storage_key"])
                if not source_file.is_file() or source_file.stat().st_size != row["size"] or sha(source_file) != row["sha256"]:
                    raise RuntimeError("附件缺失或校验失败，快照未完成")
                target_file = destination / "uploads" / row["storage_key"]
                shutil.copyfile(source_file, target_file)
                files.append(dict(row))
            manifest = {"database_sha256": sha(destination / "database.sqlite3"), "files": files, "status": "complete"}
            (destination / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
        finally:
            lock.rollback()
    return manifest


def restore_snapshot(snapshot, database):
    snapshot, database = Path(snapshot).resolve(), Path(database).resolve()
    target_files = upload_root(database)
    if database.exists() or target_files.exists():
        raise ValueError("恢复目标必须是全新数据库及附件目录，禁止覆盖已有数据")
    manifest = json.loads((snapshot / "manifest.json").read_text(encoding="utf-8"))
    if manifest.get("status") != "complete" or sha(snapshot / "database.sqlite3") != manifest["database_sha256"]:
        raise RuntimeError("快照清单或数据库校验失败")
    check_database(snapshot / "database.sqlite3")
    for item in manifest["files"]:
        key = item["storage_key"]
        file_path(database, key)  # validates the manifest key before accessing any file
        source = snapshot / "uploads" / key
        if not source.is_file() or source.stat().st_size != item["size"] or sha(source) != item["sha256"]:
            raise RuntimeError("附件快照校验失败")
    database.parent.mkdir(parents=True, exist_ok=True)
    target_files.mkdir()
    for item in manifest["files"]:
        shutil.copyfile(snapshot / "uploads" / item["storage_key"], file_path(database, item["storage_key"]))
    # Exclusive file creation also rejects another process claiming the target after validation.
    with database.open("xb") as stream, (snapshot / "database.sqlite3").open("rb") as source:
        shutil.copyfileobj(source, stream)
    check_database(database)
    return {"status": "restored", "attachments": len(manifest["files"])}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["create", "restore"])
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    result = create_snapshot(args.source, args.destination) if args.action == "create" else restore_snapshot(args.source, args.destination)
    print(json.dumps({"status": result["status"], "attachments": len(result.get("files", [])) if args.action == "create" else result["attachments"]}))
