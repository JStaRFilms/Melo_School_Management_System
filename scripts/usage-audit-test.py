import runpy
from pathlib import Path
import unittest

ops = runpy.run_path(str(Path(__file__).with_name('usage-audit.py')))


class UsageAuditTest(unittest.TestCase):
    def test_request_bearing_sessions_exclude_zero_request_exports(self):
        rows = [dict(scope='v2_core', session_id='a', requests=2, total_tokens=11),
                dict(scope='v2_core', session_id='a', requests=0, total_tokens=0),
                dict(scope='v2_core', session_id='b', requests=0, total_tokens=0)]
        self.assertEqual(ops['audit_sessions'](rows), dict(export_rows=3, unique_export_ids=2,
                                                          unique_ids_with_requests=1, requests=2, tokens=11))

    def test_run_usage_dedupes_repeated_exports_but_not_children(self):
        parent = dict(taskId='task', threadId='parent', runId='r1', status='completed',
                      model='sol', providerInstanceId='takomi', turnTokenUsage=dict(usageScope='main_agent',
                      usageStatus='complete', inputTokens=100, outputTokens=10, cachedInputTokens=90))
        child = parent | dict(threadId='child', runId='r2')
        partial = parent | dict(runId='r3', status='failed', turnTokenUsage=dict(usageStatus='partial'))
        [result] = ops['summarize_runs']([parent, parent, child, partial])
        self.assertEqual((result['runs'], result['input_tokens'], result['output_tokens']), (3, 200, 20))
        self.assertEqual((result['cached_input_tokens'], result['missing_or_partial_usage']), (180, 1))
        with self.assertRaises(ValueError):
            ops['summarize_runs']([parent, parent | dict(taskId='conflicting')])


if __name__ == '__main__':
    unittest.main()
