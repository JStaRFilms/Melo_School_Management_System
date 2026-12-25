import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import time
import unittest

RUN = [sys.executable, str(Path(__file__).with_name('heavy-work.py'))]


class HeavyWorkTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.directory = Path(temp.name)
        self.env = os.environ | {'AKANNI_HEAVY_DIR': temp.name, 'AKANNI_HEAVY_SLOTS': '1',
                                 'AKANNI_HEAVY_MIN_MIB': '0'}

    def run_slot(self, *args):
        return subprocess.run([*RUN, *args], env=self.env, capture_output=True, text=True, timeout=10)

    def start_slot(self, *args):
        job = subprocess.Popen([*RUN, *args], env=self.env, stdout=subprocess.DEVNULL)
        self.addCleanup(self.stop_slot, job)
        return job

    @staticmethod
    def stop_slot(job):
        if job.poll() is None:
            job.terminate()
            job.wait(timeout=8)

    def await_state(self, pid, state):
        for _ in range(40):
            lines = self.run_slot('--status').stdout.splitlines()
            if any(line.startswith(state) and f'pid={pid} ' in line for line in lines):
                return
            time.sleep(0.05)
        self.fail(f'{pid} did not become {state}')

    def test_queue_and_cancel(self):
        active = self.start_slot('--', 'sleep', '30')
        self.await_state(active.pid, 'running')
        queued = self.start_slot('--', 'sleep', '30')
        self.await_state(queued.pid, 'queued')
        queued.terminate()
        self.assertEqual(queued.wait(timeout=5), 143)
        active.send_signal(signal.SIGINT)
        self.assertEqual(active.wait(timeout=8), 130)
        self.assertEqual(self.run_slot('--', 'true').returncode, 0)

    def test_nested_and_exit_code(self):
        result = self.run_slot('--', *RUN, '--queue-timeout', '0', '--', 'sh', '-c', 'exit 47')
        self.assertEqual(result.returncode, 47, result.stderr)
        self.assertEqual(self.run_slot('--', 'nonexistent-akanni-fixture').returncode, 127)

    def test_admission_and_execution_timeouts(self):
        result = self.run_slot('--min-mib', '999999999', '--queue-timeout', '0', '--', 'false')
        self.assertEqual(result.returncode, 124)
        self.assertIn('top rss (uid):', result.stderr)
        status = self.run_slot('--status')
        self.assertEqual(status.returncode, 0)
        self.assertIn('top rss (uid):', status.stdout)
        result = self.run_slot('--run-timeout', '1', '--', 'sleep', '30')
        self.assertEqual(result.returncode, 124)
        self.assertEqual(self.run_slot('--', 'true').returncode, 0)

    def test_launcher_exit_waits_for_detached_child_cleanup(self):
        ready = self.directory / 'ready'
        stopped = self.directory / 'stopped'
        worker = ('import pathlib,signal,sys,time; '
                  'signal.signal(signal.SIGTERM, lambda *_: '
                  '(time.sleep(0.35), pathlib.Path(sys.argv[2]).touch(), sys.exit(0))); '
                  'pathlib.Path(sys.argv[1]).touch(); time.sleep(20)')
        launcher = ('import pathlib,subprocess,sys,time\n'
                    'subprocess.Popen([sys.executable,"-c",*sys.argv[1:]], start_new_session=True)\n'
                    'while not pathlib.Path(sys.argv[2]).exists(): time.sleep(0.01)\n')
        result = self.run_slot('--', sys.executable, '-c', launcher, worker, str(ready), str(stopped))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(stopped.exists(), 'wrapper returned before the detached cleanup')
        self.assertEqual(self.run_slot('--', 'true').returncode, 0)

    def test_kills_term_resistant_fixture(self):
        result = self.run_slot('--run-timeout', '1', '--', 'sh', '-c', 'trap "" TERM; sleep 30')
        self.assertEqual(result.returncode, 124)
        self.assertEqual(self.run_slot('--', 'true').returncode, 0)

    def test_stale_status_and_locks(self):
        (self.directory / 'job-999999999-1.json').write_text('{"pid":999999999,"start":"1"}')
        (self.directory / 'slot-1.lock').touch()
        self.assertNotIn('999999999', self.run_slot('--status').stdout)
        self.assertEqual(self.run_slot('--', 'true').returncode, 0)

    def test_two_slots(self):
        jobs = [self.start_slot('--slots', '2', '--', 'sleep', '30') for _ in range(2)]
        for job in jobs:
            self.await_state(job.pid, 'running')
        self.assertEqual(self.run_slot('--slots', '2', '--queue-timeout', '0', '--', 'true').returncode, 124)


if __name__ == '__main__':
    unittest.main()
