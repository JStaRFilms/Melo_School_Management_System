# Akanni operator guide

## Daily use

Run this from Melo's checkout. The absolute path to the Python script can be used from other repositories with the same Linux UID. No daemon, package install or global configuration is needed.

```sh
python3 scripts/heavy-work.py --status
ps -eo pid,comm,rss --sort=-rss | head -15
python3 scripts/heavy-work.py -- pnpm exec turbo run typecheck --filter=@school/admin --concurrency=1
python3 scripts/heavy-work.py --min-mib 4096 --run-timeout 600 -- pnpm build
# When the lane is quiet and a QA profile is installed:
pnpm qa:check --role admin --path /billing/collections --mobile
```

Start with one heavy job. Reading, editing and small checks don't use the slot. The lane is cooperative across repos for this UID; it does not limit unwrapped work or other accounts. All participants must use the same path under `/tmp` and the same slot count. `AKANNI_HEAVY_SLOTS` changes the count; leave it at 1 on Akanni. The default 3 GiB admission floor is the smaller of host `MemAvailable` and cgroup v2 ancestor headroom. It is not a reservation or a memory cap, and swap is not counted. Use a higher floor for multi-worker checks. Avoid a global `NODE_OPTIONS` change; set a heap cap only when comparing like-for-like runs or when a specific app tolerates it. A Node heap cap is not a process-tree RSS limit.

`--status` lists running and queued wrappers, the admission budget, PSI, swap, top five same-UID resident-memory processes (`comm` + PID + MiB, no command-line arguments), and visible cgroup OOM counters. Low-memory queue timeouts include the same top-RSS summary on stderr. Cgroup counters are hierarchical, so don't add them together. `ps` shows process command names and RSS, not arguments or an authoritative thread count. For thread identity and actual active turns, use the T3 running threads view. Use `vmstat 1 5` for live wait and swap activity. Prefer `pnpm exec turbo run typecheck --filter=<pkg> --concurrency=1` over direct `pnpm --filter <pkg> typecheck` on Akanni: Turbo 2.9.3 natively shares `.turbo/cache` across Git worktrees, avoiding cold ~80–93 s / ~1.8–2.0 GiB typechecks on unchanged packages. The QA runner and persistent servers are outside the lane. Check status and coordinate with other users before starting QA; use QA's supervisor, not a generic timeout. A run can reuse an existing owned server. Following an interrupted run, use `pnpm qa:stop` in the same worktree and check only owned children and leases. For lane jobs, cancel with Ctrl-C or send TERM to the wrapper PID.

Queue timeout defaults to 900 seconds; set `--queue-timeout` for short jobs. A timeout is 124, interrupted runs preserve the conventional signal status, and ordinary commands keep their own exit status. Slots use kernel-owned locks; do not delete the lock files. On normal exit or a handled cancellation, the Linux wrapper releases the slot after cleaning up its process group and adopted descendants. SIGKILL or an OOM kill of the wrapper itself can bypass cleanup; check for remaining processes before resubmitting. A nested call in the same job inherits the outer reservation and timeout. Locks are not FIFO. For a wedged wrapper, inspect the owner first. Don't restart Takomi or kill unrelated services to clear a queue.

```sh
python3 scripts/akanni-bench.py --out tmp/bench-sites-warm --samples 3 -- \
  pnpm exec turbo run typecheck --filter=@school/sites --concurrency=1
python3 scripts/worktree-audit.py --summary
python3 scripts/worktree-audit.py > tmp/worktrees.csv
pnpm --filter @school/convex schema:inspect --drift
```

Use a new private output directory, separate cold and warm runs, and record the commit, Node/pnpm versions, command and env mode. Benchmark RSS sums sampled descendant RSS and can double-count shared pages or miss short peaks; it is not cgroup peak accounting. Keep raw logs private. Don't drop OS caches or clear another checkout's outputs. The inventory reads local refs, status and process working directories; `--sizes` adds a slower disk scan. `--owners` can supply a private path-to-owner/thread map. Index mtime is a proxy, not proof of abandonment; squash merges and unknown ownership remain manual review. The inventory never cleans anything. Do not remove active, unknown, dirty or unique work. Confirm with the owner and remove explicitly scoped disposable worktrees with ordinary `git worktree remove`, never `--force`.

## Recovery on this host

| Condition | Action |
| --- | --- |
| Usage limit with a known reset | Let T3's configured native resume handle it if enabled. The native worker uses stable command/message IDs and skips archived, settled or blocked threads. Verify any uncertain external writes first; don't send a duplicate resume. |
| Temporary read-only transport error | Where the tool documents a transient error, retry at most twice with backoff and jitter, honoring reset or `Retry-After`. A deterministic error, bad credentials, cancellation or protected action is not retryable. |
| OOM or interrupted command | Check PSI, cgroup counters, partial outputs and resident services. Requeue a reproducible local check once enough headroom returns; don't re-run a deployment, file deletion, payment, notification, or uncertain remote write. |
| Provider not available and no native recovery | Save the [checkpoint](../v2/WORKSTREAM_STATE.md). Check the live catalog and authorization. A suitable provider may take over only incomplete, still-authorized work with intact permissions and a verified branch. Respect a pinned model. No automatic cross-provider fallback or entitlement change is installed by this repository. |
| Stalled or compacted thread, failed handoff | Read the current task and verify existing worktree/PR state before redispatch. Stop a confirmed duplicate or cancelled run; do not treat silence as completion. |
| Missing QA profile or wrong target | Diagnose with `pnpm setup:qa --check` and [the setup guide](../testing/AgentQa.md). Use a prepared machine if Akanni lacks the profile or headroom. Do not use normal dev, copied-data Preview, or real customer accounts as a substitute. |

Escalate only if the task needs product judgment, protected permission, missing access or exhausted retries. Include what failed, what you already tried, what remains blocked and the smallest decision needed. Continue the unrelated work. No scheduled bot should replay arbitrary commands or redeliver cancelled tasks.

## Swap preparation and rollback

**Not applied.** The T3 agent was launched with `NoNewPrivs: 1`; `sudo -n -l` failed before authenticating. No host files, services or limits changed. An administrator can apply this from the real host console. Host baseline was 56 GiB free on the ext4 `/` filesystem with no swap and swappiness 60. Start with **8 GiB** as an emergency buffer, not the audit's simultaneous 16 GiB swapfile plus zram. Avoid zram initially; compressed swap uses RAM and CPU and doesn't address disk budget. Keep the one-job limit after provisioning.

From a confirmed privileged console on Akanni, check `hostname`, `findmnt -no SOURCE,FSTYPE /`, `df -BG /`, `/usr/sbin/swapon --show` and `free -h`. Require ext4, at least 48 GiB free before allocation, no existing `/swap-akanni` file or symlink, and no existing entry for it in `/etc/fstab`. If anything differs, stop. Record current `/proc/sys/vm/swappiness`. No service restart or reboot is needed for the initial test.

```sh
umask 077
cp -a --backup=numbered /etc/fstab /etc/fstab.akanni-before
# Use noclobber for allocation. If interrupted, inspect the new file before retrying.
( set -C; dd if=/dev/zero bs=1M count=8192 status=progress > /swap-akanni )
stat -c '%U %a %s %n' /swap-akanni     # must be root 600 8589934592
/usr/sbin/mkswap /swap-akanni
/usr/sbin/swapon /swap-akanni
/usr/sbin/sysctl -w vm.swappiness=20
/usr/sbin/swapon --show
vmstat 1 5
```

Stop on any error. Verify free space remains above 40 GiB, `free -h` shows the buffer, and resident services are responsive. Run one representative job and compare memory PSI, `si`/`so`, I/O wait and OOM counters. Only after a healthy trial add `/swap-akanni none swap sw 0 0` once to `/etc/fstab` and `vm.swappiness=20` in a new `/etc/sysctl.d/90-akanni-swap.conf`. Verify with `findmnt --verify` and inspect other `vm.swappiness` settings for conflicts. Do not reboot solely to test it.

Rollback: remove only the new fstab entry and new sysctl file, restore the recorded swappiness with `/usr/sbin/sysctl -w`, and schedule `swapoff /swap-akanni` only when available RAM exceeds live used swap plus at least 3 GiB. If it doesn't, leave the file active and defer rollback until idle. Confirm `swapon --show` no longer lists it before deleting only `/swap-akanni`. Retain the fstab backup; do not restore it wholesale over unrelated later edits. To roll back the repository changes, revert the operation commits on their branch; no service owns the lane and no root package was installed.
