#!/usr/bin/env python3
"""Nightly backup of swift's data: the database, uploaded media and the API config.

Installed on the VPS as /usr/local/bin/swift-backup and run by swift-backup.timer (server/systemd/).

- The database is copied with SQLite's online backup API, never a plain file copy: most of swift's
  data sits in swift.db-wal until a checkpoint, and the API keeps writing while this runs.
- Every copy is checked (PRAGMA integrity_check) before it is kept; a bad copy fails the run loudly.
- Kept: every backup from the last 14 days, plus one per week (the newest of each ISO week) for 8 weeks.

Restore (stop the API first):
  systemctl stop swift-api
  gunzip -c /var/backups/swift/db-<stamp>.sqlite.gz > /var/lib/swift-api/swift.db
  rm -f /var/lib/swift-api/swift.db-wal /var/lib/swift-api/swift.db-shm
  chown swiftapi:swiftapi /var/lib/swift-api/swift.db
  tar -xzf /var/backups/swift/files-<stamp>.tar.gz -C /     # media + config, if needed
  systemctl start swift-api
"""
import datetime
import gzip
import os
import shutil
import sqlite3
import sys
import tarfile
import tempfile

DB = os.environ.get('DB', '/var/lib/swift-api/swift.db')
MEDIA = os.environ.get('MEDIA', '/var/lib/swift-api/media')
CONF = os.environ.get('CONF', '/etc/swift-api/config.json')
DEST = os.environ.get('DEST', '/var/backups/swift')
KEEP_DAYS = int(os.environ.get('KEEP_DAYS', '14'))
KEEP_WEEKS = int(os.environ.get('KEEP_WEEKS', '8'))


def log(msg):
    print(msg, flush=True)


def backup_db(stamp):
    tmp = tempfile.NamedTemporaryFile(dir=DEST, suffix='.sqlite', delete=False).name
    try:
        src = sqlite3.connect(DB, timeout=30)
        dst = sqlite3.connect(tmp)
        with dst:
            src.backup(dst)  # consistent snapshot, WAL included, while the API keeps running
        src.close()
        ok = dst.execute('PRAGMA integrity_check').fetchone()[0]
        tables = [r[0] for r in dst.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")]
        rows = sum(dst.execute(f'SELECT COUNT(*) FROM "{t}"').fetchone()[0] for t in tables)
        dst.close()
        if ok != 'ok':
            raise RuntimeError(f'integrity_check failed on the copy: {ok}')
        out = os.path.join(DEST, f'db-{stamp}.sqlite.gz')
        with open(tmp, 'rb') as f, gzip.open(out + '.part', 'wb', compresslevel=6) as g:
            shutil.copyfileobj(f, g)
        os.replace(out + '.part', out)
        os.chmod(out, 0o600)
        log(f'database: {len(tables)} tables, {rows} rows -> {out} ({os.path.getsize(out) // 1024} KB)')
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)


def backup_files(stamp):
    out = os.path.join(DEST, f'files-{stamp}.tar.gz')
    with tarfile.open(out + '.part', 'w:gz') as tar:
        for path in (MEDIA, CONF):
            if os.path.exists(path):
                tar.add(path)
    os.replace(out + '.part', out)
    os.chmod(out, 0o600)
    log(f'media + config -> {out} ({os.path.getsize(out) // 1024} KB)')


def rotate(now):
    """Keep everything from the last KEEP_DAYS days, and the newest backup of each of the last KEEP_WEEKS weeks."""
    stamps = sorted({n.split('-', 1)[1].split('.', 1)[0] for n in os.listdir(DEST)
                     if n.startswith(('db-', 'files-')) and not n.endswith('.part')}, reverse=True)
    keep, weeks = set(), set()
    for s in stamps:
        try:
            t = datetime.datetime.strptime(s, '%Y-%m-%d_%H%M').replace(tzinfo=datetime.timezone.utc)
        except ValueError:
            keep.add(s)  # not ours to judge
            continue
        age = (now - t).days
        week = t.isocalendar()[:2]
        if age < KEEP_DAYS:
            keep.add(s)
        elif age < KEEP_WEEKS * 7 and week not in weeks:
            keep.add(s)
        weeks.add(week)
    removed = 0
    for n in os.listdir(DEST):
        if n.startswith(('db-', 'files-')) and n.split('-', 1)[1].split('.', 1)[0] not in keep:
            os.remove(os.path.join(DEST, n))
            removed += 1
    log(f'rotation: kept {len(keep)} backups, removed {removed} old files')


def main():
    os.makedirs(DEST, mode=0o700, exist_ok=True)
    os.chmod(DEST, 0o700)  # the config holds secrets
    now = datetime.datetime.now(datetime.timezone.utc)
    stamp = now.strftime('%Y-%m-%d_%H%M')
    backup_db(stamp)
    backup_files(stamp)
    rotate(now)
    free = shutil.disk_usage(DEST).free // (1024 ** 3)
    log(f'done; {free} GB free on the backup disk')


if __name__ == '__main__':
    try:
        main()
    except Exception as e:  # make the systemd unit fail so `systemctl --failed` shows it
        print(f'swift-backup FAILED: {e}', file=sys.stderr, flush=True)
        sys.exit(1)
