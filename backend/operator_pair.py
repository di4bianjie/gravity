"""Offline provisioning for the Phase 2A-1 lab. No HTTP management endpoint."""
import argparse
import json
import os
import sqlite3
import time
from pathlib import Path

from database import transaction
from device_v2 import provision_test_pair, revoke_pair

LAB_ROOT = Path(__file__).resolve().parent / '.local' / 'phase2a-1'


def lab_path(value):
    path = Path(value).resolve()
    if not path.is_relative_to(LAB_ROOT.resolve()):
        raise ValueError('操作路径必须在隔离目录 backend/.local/phase2a-1 内')
    return path


def provision(path, host, beacon, ttl, output):
    # Exclusive creation protects existing credential files. Windows inherits the lab directory ACL.
    with _output_file(output) as file:
        try:
            with transaction(path) as db:
                credentials = provision_test_pair(db, host, beacon, int(time.time()), ttl)
                json.dump(credentials, file)
                file.write('\n')
                file.flush()
                os.fsync(file.fileno())
        except Exception:
            file.close()
            output.unlink()
            raise


def _output_file(path):
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    return os.fdopen(descriptor, 'w', encoding='utf-8')


def revoke(path, host, beacon):
    with transaction(path) as db:
        pair = db.execute('SELECT beacon FROM managed_device_pairs WHERE host=?', (host,)).fetchone()
        if pair and pair[0] != beacon:
            raise ValueError('Beacon 编号与当前测试配对不符')
        histories = db.execute("""SELECT 1 FROM managed_device_sessions m
            JOIN expiring_host_credentials c ON c.host=m.host
            WHERE m.host=? AND m.beacon=? AND m.state<>'archived'""", (host, beacon)).fetchone()
        if not histories:
            raise ValueError('未找到待撤销的测试配对')
        revoke_pair(db, host, beacon)
        db.execute("UPDATE devices SET host_digest=NULL WHERE id=?", (host,))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--db', required=True)
    parser.add_argument('--host', type=int, required=True)
    parser.add_argument('--beacon', type=int, required=True)
    commands = parser.add_subparsers(dest='action', required=True)
    issue = commands.add_parser('provision')
    issue.add_argument('--ttl', type=int, default=600)
    issue.add_argument('--output', required=True)
    commands.add_parser('revoke')
    args = parser.parse_args()
    try:
        path = lab_path(args.db)
        if not path.is_file():
            raise ValueError('请先启动隔离后端并绑定两台测试设备')
        if args.action == 'provision':
            provision(path, args.host, args.beacon, args.ttl, lab_path(args.output))
            print('测试配对已签发，凭证仅写入指定文件。')
        else:
            revoke(path, args.host, args.beacon)
            print('测试配对、会话及主机凭证已撤销。')
    except (OSError, sqlite3.Error):
        parser.exit(1, '隔离数据库或凭证文件操作失败。\n')
    except ValueError as error:
        parser.exit(1, f'{error}\n')


if __name__ == '__main__':
    main()
