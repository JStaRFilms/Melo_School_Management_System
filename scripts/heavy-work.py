#!/usr/bin/env python3
"""Cooperative Linux workload slots shared by repositories under the same UID."""

import argparse
import ctypes
import fcntl
import json
import os
from pathlib import Path
import signal
import stat
import subprocess
import sys
import time

MIB = 1024 * 1024
PROC = Path('/proc')
CGROUP = Path('/sys/fs/cgroup')


def process(pid):
    try:
        fields = (PROC / str(pid) / 'stat').read_text().rsplit(')', 1)[1].split()
        return fields[0], int(fields[1]), fields[19]
    except (OSError, ValueError, IndexError):
        return None


def cgroup_ancestors():
    for line in (PROC / 'self/cgroup').read_text().splitlines():
        if line.startswith('0::'):
            group = CGROUP / line[3:].lstrip('/')
            yield group
            yield from (path for path in group.parents if path == CGROUP or CGROUP in path.parents)
            break


def top_rss_processes(limit=5):
    uid = os.getuid()
    found = []
    for entry in PROC.iterdir():
        if not entry.name.isdigit():
            continue
        try:
            text = (entry / 'status').read_text()
        except OSError:
            continue
        name = ''
        rss_kib = None
        proc_uid = None
        for line in text.splitlines():
            if line.startswith('Name:'):
                name = line.split(':', 1)[1].strip()
            elif line.startswith('Uid:'):
                parts = line.split()
                if len(parts) >= 2:
                    proc_uid = int(parts[1])
            elif line.startswith('VmRSS:'):
                parts = line.split()
                if len(parts) >= 2:
                    rss_kib = int(parts[1])
        if proc_uid == uid and rss_kib:
            found.append((rss_kib, int(entry.name), name or '?'))
    found.sort(reverse=True)
    return [(pid, name, rss_kib // 1024) for rss_kib, pid, name in found[:limit]]


def format_top_rss(limit=5):
    top = top_rss_processes(limit)
    if not top:
        return ''
    return 'top rss (uid): ' + ', '.join(f'{name}(pid={pid})={mib}MiB' for pid, name, mib in top)


def available_mib():
    host = next(int(line.split()[1]) * 1024 for line in (PROC / 'meminfo').read_text().splitlines()
                if line.startswith('MemAvailable:'))
    for path in cgroup_ancestors():
        try:
            current = int((path / 'memory.current').read_text())
            for key in ('memory.max', 'memory.high'):
                limit = (path / key).read_text().strip()
                if limit != 'max':
                    host = min(host, max(0, int(limit) - current))
        except FileNotFoundError:
            if path != CGROUP:
                raise
    return host // MIB


def state_dir():
    # Use one host-local path even when XDG_RUNTIME_DIR differs across sessions.
    configured = Path(os.environ.get('AKANNI_HEAVY_DIR', f'/tmp/akanni-heavy-{os.getuid()}'))
    path = configured.parent.resolve() / configured.name
    path.mkdir(mode=0o700, exist_ok=True)
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise ValueError(f'not a private directory owned by this user: {path}')
    return path


def rows(directory):
    for file in sorted(directory.glob('job-*.json')):
        try:
            row = json.loads(file.read_text())
            current = process(row['pid'])
            if current and current[0] != 'Z' and current[2] == row['start']:
                yield row
        except (OSError, ValueError, KeyError):
            continue


def inside_job(directory):
    owner = os.environ.get('AKANNI_HEAVY_OWNER')
    if not owner:
        return False
    pid = os.getppid()
    while pid > 1:
        current = process(pid)
        if current is None:
            break
        if f'{pid}:{current[2]}:{directory}' == owner:
            return True
        pid = current[1]
    return False


def run(directory, args):
    command = args.command
    if inside_job(directory):
        os.execvp(command[0], command)
    pid = os.getpid()
    start = process(pid)[2]
    record = directory / f'job-{pid}-{start}.json'
    pending = record.with_suffix('.tmp')
    row = {'pid': pid, 'start': start, 'state': 'queued', 'name': Path(command[0]).name,
           'queued_at': time.time(), 'min_mib': args.min_mib}
    received = 0
    child = None
    lock = None

    def stop(signum, _frame):
        nonlocal received
        if not received:
            received = signum

    def publish():
        pending.write_text(json.dumps(row))
        pending.replace(record)

    def signal_group(signum):
        try:
            os.killpg(child.pid, signum)
        except ProcessLookupError:
            pass

    def reap_adopted():
        # When the launcher exits, subreaper ownership keeps detached descendants
        # attributable to this job rather than handing them to the host's init.
        try:
            while os.waitpid(-1, os.WNOHANG)[0]:
                pass
        except ChildProcessError:
            return []
        owned = PROC / str(pid) / 'task' / str(pid) / 'children'
        return [int(value) for value in owned.read_text().split()]

    def finish_descendants(signum, grace=5):
        until = time.monotonic() + grace
        signaled = set()
        while adopted := reap_adopted():
            sig = signum if time.monotonic() < until else signal.SIGKILL
            for descendant in adopted:
                if (descendant, sig) not in signaled:
                    try:
                        os.kill(descendant, sig)
                    except ProcessLookupError:
                        pass
                    signaled.add((descendant, sig))
            time.sleep(0.05)

    # PR_SET_CHILD_SUBREAPER: preserve identity of orphaned job descendants.
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.prctl(36, 1, 0, 0, 0):
        raise OSError(ctypes.get_errno(), 'cannot supervise workload descendants')
    for sig in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(sig, stop)
    deadline = time.monotonic() + args.queue_timeout
    publish()
    try:
        while not received:
            for i in range(args.slots):
                if available_mib() < args.min_mib:
                    break
                fd = os.open(directory / f'slot-{i + 1}.lock', os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
                try:
                    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                except BlockingIOError:
                    os.close(fd)
                    continue
                if available_mib() >= args.min_mib:
                    lock = fd
                    row.update(state='running', slot=i + 1, started_at=time.time())
                    break
                os.close(fd)
            if lock is not None:
                break
            if time.monotonic() >= deadline:
                avail = available_mib()
                top = format_top_rss(5) if avail < args.min_mib else ''
                detail = f' ({top})' if top else ''
                print(f'heavy-work: queue timeout, {avail} MiB available{detail}', file=sys.stderr)
                return 124
            time.sleep(0.25)
        if received:
            return 128 + received
        publish()
        env = os.environ | {'AKANNI_HEAVY_OWNER': f'{pid}:{start}:{directory}'}
        child = subprocess.Popen(command, env=env, start_new_session=True)
        deadline = time.monotonic() + args.run_timeout if args.run_timeout else float('inf')
        while child.poll() is None:
            expired = time.monotonic() >= deadline
            if received or expired:
                signal_group(received or signal.SIGTERM)
                try:
                    child.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    signal_group(signal.SIGKILL)
                    child.wait()
                finish_descendants(received or signal.SIGTERM)
                return 128 + received if received else 124
            time.sleep(0.1)
        finish_descendants(received or signal.SIGTERM)
        if received:
            return 128 + received
        return child.returncode if child.returncode >= 0 else 128 - child.returncode
    finally:
        if child is not None and child.poll() is None:
            signal_group(signal.SIGKILL)
            child.wait()
            finish_descendants(signal.SIGKILL, grace=0)
        if lock is not None:
            os.close(lock)
        record.unlink(missing_ok=True)
        pending.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--status', action='store_true')
    parser.add_argument('--slots', type=int, default=os.environ.get('AKANNI_HEAVY_SLOTS', '1'))
    parser.add_argument('--min-mib', type=int, default=os.environ.get('AKANNI_HEAVY_MIN_MIB', '3072'))
    parser.add_argument('--queue-timeout', type=int, default=900)
    parser.add_argument('--run-timeout', type=int, default=0)
    parser.add_argument('command', nargs=argparse.REMAINDER)
    args = parser.parse_args()
    if args.command[:1] == ['--']:
        args.command.pop(0)
    if not 1 <= args.slots <= 64 or min(args.min_mib, args.queue_timeout, args.run_timeout) < 0:
        parser.error('slots must be 1–64; limits must be nonnegative')
    if bool(args.command) == args.status:
        parser.error('specify --status or a command after --')
    try:
        directory = state_dir()
        if args.status:
            print(f'{available_mib()} MiB available after host and cgroup limits')
            for resource in ('memory', 'cpu', 'io'):
                print(f'{resource} PSI: {(PROC / "pressure" / resource).read_text().splitlines()[0]}')
            swap = (PROC / 'swaps').read_text().splitlines()
            print('swap: ' + ('; '.join(swap[1:]) if len(swap) > 1 else 'disabled'))
            top_rss = format_top_rss(5)
            if top_rss:
                print(top_rss)
            for path in cgroup_ancestors():
                events = path / 'memory.events'
                if events.is_file():
                    counts = dict(line.split() for line in events.read_text().splitlines())
                    if counts.get('oom_kill') != '0':
                        print(f'{path.name}: oom_kill={counts["oom_kill"]} (hierarchical, do not sum)')
            active = sorted(rows(directory), key=lambda row: row['queued_at'])
            for row in active:
                print(f"{row['state']:7} pid={row['pid']} {row['name']} min_mib={row['min_mib']}"
                      f" waiting_or_running_s={int(time.time() - row.get('started_at', row['queued_at']))}")
            for path in sorted(directory.glob('slot-*.lock')):
                with path.open('rb') as lockfile:
                    try:
                        fcntl.flock(lockfile, fcntl.LOCK_SH | fcntl.LOCK_NB)
                    except BlockingIOError:
                        if not any(path.name == f"slot-{row.get('slot')}.lock" for row in active):
                            print(f'{path.name}: occupied, owner metadata unavailable')
            return 0
        return run(directory, args)
    except FileNotFoundError as error:
        print(f'heavy-work: {error}', file=sys.stderr)
        return 127
    except PermissionError as error:
        print(f'heavy-work: {error}', file=sys.stderr)
        return 126
    except (OSError, ValueError) as error:
        print(f'heavy-work: {error}', file=sys.stderr)
        return 125


if __name__ == '__main__':
    sys.exit(main())
