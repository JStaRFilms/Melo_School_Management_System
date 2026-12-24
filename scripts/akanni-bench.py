#!/usr/bin/env python3
"""Measure one foreground command repeatedly. Use a fresh checkout for a cold sample."""

import argparse
import json
import os
from pathlib import Path
import signal
import statistics
import subprocess
import sys
import time

from datetime import datetime, timezone


def rss_tree_kib(pid):
    root = Path('/proc')
    parents = {}
    rss = {}
    for path in root.iterdir():
        if not path.name.isdecimal():
            continue
        try:
            fields = (path / 'stat').read_text().rsplit(')', 1)[1].split()
            process_id = int(path.name)
            parents.setdefault(int(fields[1]), []).append(process_id)
            rss[process_id] = max(0, int(fields[21]))
        except (OSError, ValueError, IndexError):
            continue
    pending = [pid]
    total_pages = 0
    while pending:
        current = pending.pop()
        total_pages += rss.get(current, 0)
        pending.extend(parents.get(current, ()))
    return total_pages * PAGE_KIB


def oom_counters():
    group = next(line[3:] for line in Path('/proc/self/cgroup').read_text().splitlines() if line.startswith('0::'))
    mount = Path('/sys/fs/cgroup')
    scope = mount / group.lstrip('/')
    result = {}
    for path in (scope, *scope.parents):
        if path == mount.parent:
            break
        file = path / 'memory.events'
        if file.is_file():
            result[str(path.relative_to(mount))] = int(dict(line.split() for line in file.read_text().splitlines())['oom_kill'])
    return result


def sample(command, output):
    before = oom_counters()
    started = time.monotonic()
    proc = None
    interrupted = 0
    peak = 0

    def stop(signum, _frame):
        nonlocal interrupted
        if not interrupted:
            interrupted = signum
            if proc is not None:
                proc.send_signal(signum)

    handlers = {sig: signal.signal(sig, stop) for sig in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP)}
    try:
        proc = subprocess.Popen(command, stdout=output, stderr=subprocess.STDOUT, start_new_session=True)
        if interrupted:
            proc.send_signal(interrupted)
        while proc.poll() is None:
            peak = max(peak, rss_tree_kib(proc.pid))
            time.sleep(0.25)
        status = proc.wait()
    finally:
        if proc is not None and proc.poll() is None:
            proc.terminate()
            proc.wait()
        for sig, previous in handlers.items():
            signal.signal(sig, previous)
    after = oom_counters()
    return {'wall_s': round(time.monotonic() - started, 2), 'peak_tree_rss_mib': round(peak / 1024, 1),
            'exit': 128 + interrupted if interrupted else status, 'oom_kill_delta': {k: after[k] - before[k] for k in sorted(before.keys() & after.keys())}}


if __name__ == '__main__':
    PAGE_KIB = os.sysconf('SC_PAGE_SIZE') // 1024
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', required=True, type=Path, help='New directory for private logs and summary')
    parser.add_argument('--samples', type=int, default=3)
    parser.add_argument('--seconds', type=int, default=300)
    parser.add_argument('--min-mib', type=int, default=3072)
    parser.add_argument('command', nargs=argparse.REMAINDER)
    args = parser.parse_args()
    if args.command[:1] == ['--']:
        args.command.pop(0)
    if not args.command or args.samples < 1 or args.seconds < 1 or args.min_mib < 0:
        parser.error('specify a command and valid sample, time, and memory limits')
    if os.environ.get('AKANNI_HEAVY_OWNER'):
        parser.error('run the benchmark directly, not inside another heavy-work job')
    args.out.mkdir(mode=0o700, parents=True)
    lane = Path(__file__).with_name('heavy-work.py')
    command = [sys.executable, str(lane), '--queue-timeout', '0', '--run-timeout', str(args.seconds),
               '--min-mib', str(args.min_mib), '--', *args.command]
    results = []
    for i in range(args.samples):
        with (args.out / f'{i + 1}.log').open('x') as output:
            results.append(sample(command, output))
        if results[-1]['exit'] in (129, 130, 143, -1, -2, -15):
            break
    successful = [item for item in results if item['exit'] == 0]
    summary = {'utc': datetime.now(timezone.utc).isoformat(), 'samples': results,
               'median_success_wall_s': statistics.median(x['wall_s'] for x in successful) if successful else None}
    data = json.dumps(summary, indent=2)
    (args.out / 'summary.json').write_text(data + '\n')
    print(data)
    sys.exit(0 if len(successful) == len(results) else 1)
