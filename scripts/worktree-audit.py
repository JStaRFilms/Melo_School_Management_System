#!/usr/bin/env python3
"""Inventory Git worktrees without pruning branches, files, or Git metadata."""

import argparse
from collections import Counter
import csv
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import subprocess
import sys
import time


def command(*args, cwd=None):
    return subprocess.run(args, cwd=cwd, env=os.environ | {'GIT_OPTIONAL_LOCKS': '0'},
                          capture_output=True, timeout=30, check=False)


def inventory(data):
    records = []
    record = {}
    for value in os.fsdecode(data).split('\0'):
        if not value:
            if record:
                records.append(record)
                record = {}
            continue
        key, _, content = value.partition(' ')
        record[key] = content or True
    if record:
        records.append(record)
    return records


def live_cwds():
    results = set()
    for path in Path('/proc').glob('[0-9]*/cwd'):
        try:
            results.add(Path(path.readlink()))
        except OSError:
            continue
    return results


def inspect(record, refs, active_dirs, ownership, sizes):
    path = Path(record['worktree'])
    branch = str(record.get('branch', '')).removeprefix('refs/heads/')
    metadata = ownership.get(str(path), {})
    row = {'path': str(path), 'branch': branch, 'head': record.get('HEAD', ''),
           'owner': metadata.get('owner', ''), 'thread': metadata.get('thread', ''),
           'activity_utc': '', 'dirty': '', 'untracked': '', 'merged_into': '',
           'kib': '', 'classification': '', 'cleanup': 'no'}
    if not path.is_dir() or 'prunable' in record:
        row['classification'] = 'orphaned metadata (confirm mount first)'
        return row
    if 'bare' in record:
        row['classification'] = 'protected bare repository'
        return row
    index = command('git', 'rev-parse', '--path-format=absolute', '--git-path', 'index', cwd=path)
    index_path = Path(os.fsdecode(index.stdout).rstrip('\n'))
    try:
        modified = index_path.stat().st_mtime if index.returncode == 0 else None
    except OSError:
        modified = None
    if modified is not None:
        row['activity_utc'] = datetime.fromtimestamp(modified, timezone.utc).isoformat()
    status = command('git', 'status', '--porcelain=v1', '-z', '--untracked-files=normal', cwd=path)
    if status.returncode == 0:
        entries = status.stdout.split(b'\0')
        row['dirty'] = bool(status.stdout)
        # Each rename/copy has a second entry without a status prefix. Ignore it.
        iterator = iter(entries)
        for entry in iterator:
            if entry.startswith(b'?? '):
                row['untracked'] = True
                break
            if entry[:1] in (b'R', b'C') or entry[1:2] in (b'R', b'C'):
                next(iterator, None)
        if row['untracked'] == '':
            row['untracked'] = False
    matches = []
    ancestry_known = bool(refs)
    for ref, sha in refs.items():
        answer = command('git', 'merge-base', '--is-ancestor', str(row['head']), sha, cwd=path)
        if answer.returncode == 0:
            matches.append(ref)
        elif answer.returncode != 1:
            ancestry_known = False
    row['merged_into'] = ' '.join(matches)
    if sizes:
        try:
            size = command('du', '-skx', '--', str(path))
            if size.returncode == 0:
                row['kib'] = int(size.stdout.split(b'\t', 1)[0])
        except subprocess.TimeoutExpired:
            pass
    if 'locked' in record or metadata.get('active') is True or any(path == cwd or path in cwd.parents for cwd in active_dirs):
        row['classification'] = 'active or locked'
    elif row['dirty'] is True:
        row['classification'] = 'uncommitted work'
    elif row['dirty'] == '' or modified is None:
        row['classification'] = 'unknown worktree state'
    elif time.time() - modified < 48 * 3600:
        row['classification'] = 'recently active'
    elif not matches:
        row['classification'] = 'not proven merged (may contain unique work)' if ancestry_known else 'unknown ancestry'
    elif not row['owner']:
        row['classification'] = 'merged, unknown ownership'
    else:
        row['classification'] = 'merged, owner review required'
        row['cleanup'] = 'manual review only'
    return row


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo', default='.')
    parser.add_argument('--ref', action='append', default=[])
    parser.add_argument('--owners', type=Path, help='Private JSON map of absolute path to owner, thread, active')
    parser.add_argument('--sizes', action='store_true', help='Slow scan; hardlinks may be counted in separate worktrees')
    parser.add_argument('--summary', action='store_true', help='Print compact classification counts instead of CSV rows')
    args = parser.parse_args()
    records = command('git', 'worktree', 'list', '--porcelain', '-z', cwd=args.repo)
    if records.returncode:
        parser.error(os.fsdecode(records.stderr).strip())
    refs = {}
    for ref in args.ref or ['origin/v2', 'origin/preview', 'origin/pilot', 'origin/master']:
        sha = command('git', 'rev-parse', '--verify', '--end-of-options', f'{ref}^{{commit}}', cwd=args.repo)
        if sha.returncode == 0:
            refs[ref] = sha.stdout.decode().strip()
    ownership = json.loads(args.owners.read_text()) if args.owners else {}
    active = live_cwds()
    try:
        if args.summary:
            counts = Counter()
            total = dirty = untracked = total_kib = 0
            for record in inventory(records.stdout):
                row = inspect(record, refs, active, ownership, args.sizes)
                total += 1
                counts[row['classification']] += 1
                if row['dirty'] is True:
                    dirty += 1
                if row['untracked'] is True:
                    untracked += 1
                if isinstance(row['kib'], int):
                    total_kib += row['kib']
            print(f'worktrees: total={total} dirty={dirty} untracked={untracked}'
                  + (f' total_kib={total_kib}' if args.sizes else ''))
            for label, count in counts.most_common():
                print(f'  {count:4d}  {label}')
            return
        writer = None
        for record in inventory(records.stdout):
            row = inspect(record, refs, active, ownership, args.sizes)
            if writer is None:
                writer = csv.DictWriter(sys.stdout, row.keys())
                writer.writeheader()
            writer.writerow(row)
    except BrokenPipeError:
        sys.stderr.close()


if __name__ == '__main__':
    main()
