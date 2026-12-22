import json
from pathlib import Path
import runpy
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import Mock, patch
import os

BENCH = [sys.executable, str(Path(__file__).with_name('akanni-bench.py'))]
LANE = [sys.executable, str(Path(__file__).with_name('heavy-work.py'))]


class BenchmarkTest(unittest.TestCase):
    def test_term_from_operator_leaves_one_cancelled_sample(self):
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary)
            env = os.environ | {'AKANNI_HEAVY_DIR': str(path / 'locks')}
            output = path / 'result'
            ready = path / 'ready'
            cmd = [*BENCH, '--out', str(output), '--min-mib', '0', '--', 'sh', '-c',
                   'touch "$1"; sleep 30', 'fixture', str(ready)]
            job = subprocess.Popen(cmd, env=env, stdout=subprocess.DEVNULL)
            try:
                for _ in range(50):
                    if ready.exists():
                        break
                    time.sleep(0.05)
                self.assertTrue(ready.exists())
                job.send_signal(signal.SIGTERM)
                self.assertEqual(job.wait(timeout=10), 1)
                samples = json.loads((output / 'summary.json').read_text())['samples']
                self.assertEqual([x['exit'] for x in samples], [143])
                self.assertFalse(list((path / 'locks').glob('job-*.json')))
            finally:
                if job.poll() is None:
                    job.terminate()
                    job.wait(timeout=12)

    def test_term_during_spawn_is_forwarded(self):
        bench = runpy.run_path(BENCH[1])
        proc = Mock()
        proc.poll.return_value = -signal.SIGTERM
        proc.wait.return_value = -signal.SIGTERM

        def spawn(*_args, **_kwargs):
            signal.raise_signal(signal.SIGTERM)
            return proc

        with patch.object(subprocess, 'Popen', side_effect=spawn):
            sample = bench['sample'](['fixture'], None)
        proc.send_signal.assert_called_with(signal.SIGTERM)
        self.assertEqual(sample['exit'], 143)

    def test_refuses_nested_invocation(self):
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary)
            env = os.environ | {'AKANNI_HEAVY_DIR': str(path / 'locks')}
            output = path / 'result'
            result = subprocess.run([*LANE, '--min-mib', '0', '--', *BENCH, '--out', str(output), '--',
                                     'true'], env=env, capture_output=True, timeout=10)
            self.assertEqual(result.returncode, 2)
            self.assertFalse(output.exists())


if __name__ == '__main__':
    unittest.main()
