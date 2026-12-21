#!/usr/bin/env python3
"""Reconcile audit session counts or summarize explicit T3 per-run exports, offline."""

import argparse
import csv
import json
from collections import Counter, defaultdict


def audit_sessions(rows):
    core = [row for row in rows if row['scope'] == 'v2_core']
    known = {row['session_id'] for row in core if row['session_id']}
    active = {row['session_id'] for row in core if row['session_id'] and int(row['requests']) > 0}
    return {'export_rows': len(core), 'unique_export_ids': len(known), 'unique_ids_with_requests': len(active),
            'requests': sum(int(row['requests']) for row in core), 'tokens': sum(int(row['total_tokens']) for row in core)}


def summarize_runs(rows):
    seen = {}
    groups = defaultdict(Counter)
    for row in rows:
        run = row['runId']
        task = row['taskId']
        thread = row['threadId']
        status = row['status']
        model = row.get('executedModel') or row.get('model') or 'unknown'
        provider = row.get('providerInstanceId') or 'unknown'
        usage = row.get('turnTokenUsage') or {}
        # T3 main_agent counts exclude child usage. Do not mix in provider-wide totals.
        valid = usage.get('usageScope') == 'main_agent' and usage.get('usageStatus') == 'complete'
        values = tuple(usage.get(key) for key in ('inputTokens', 'outputTokens', 'cachedInputTokens')) if valid else ()
        identity = (task, thread, status, model, provider, values)
        if run in seen:
            if seen[run] != identity:
                raise ValueError(f'conflicting export rows for run {run}; choose one authoritative snapshot')
            continue
        seen[run] = identity
        group = groups[(task, provider, model)]
        group['runs'] += 1
        group[f'status_{status}'] += 1
        if len(values) != 3 or any(type(value) is not int or value < 0 for value in values[:2]):
            group['missing_or_partial_usage'] += 1
            continue
        group['input_tokens'] += values[0]
        group['output_tokens'] += values[1]
        if type(values[2]) is int and values[2] >= 0:
            group['cached_input_tokens'] += values[2]
            group['input_tokens_with_cache_breakdown'] += values[0]
    return [{'task': task, 'provider': provider, 'model': model, **counts}
            for (task, provider, model), counts in sorted(groups.items())]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('kind', choices=('sessions-csv', 't3-runs-jsonl'))
    parser.add_argument('filename', type=argparse.FileType('r'))
    args = parser.parse_args()
    with args.filename as source:
        if args.kind == 'sessions-csv':
            result = audit_sessions(csv.DictReader(source))
        else:
            result = summarize_runs(json.loads(line) for line in source if line.strip())
    print(json.dumps(result, indent=2))


if __name__ == '__main__':
    main()
