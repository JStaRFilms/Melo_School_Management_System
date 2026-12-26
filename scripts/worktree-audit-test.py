import csv
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

AUDIT = Path(__file__).with_name('worktree-audit.py')


def git(cwd, *args):
    return subprocess.check_output(['git', *args], cwd=cwd, stderr=subprocess.PIPE, text=True).strip()


class WorktreeAuditTest(unittest.TestCase):
    def test_inventory_preserves_untracked_and_unique_work(self):
        with tempfile.TemporaryDirectory() as work:
            repo, side = Path(work) / 'main', Path(work) / 'side space'
            repo.mkdir()
            git(repo, 'init', '-b', 'v2')
            git(repo, 'config', 'user.email', 'synthetic@example.test')
            git(repo, 'config', 'user.name', 'Synthetic Fixture')
            git(repo, 'commit', '--allow-empty', '-m', 'base')
            git(repo, 'worktree', 'add', '-b', 'fixture', str(side))
            git(side, 'commit', '--allow-empty', '-m', 'not merged')
            (side / 'untracked.txt').write_text('preserve me')
            ownership = Path(work) / 'owners.json'
            ownership.write_text(json.dumps({str(side): {'owner': 'fixture owner', 'thread': 'fixture-thread'}}))
            first = git(side, 'rev-parse', 'HEAD')
            output = subprocess.check_output([sys.executable, AUDIT, '--repo', repo, '--ref', 'v2',
                                              '--owners', ownership, '--sizes'], text=True)
            rows = {row['path']: row for row in csv.DictReader(io.StringIO(output))}
            self.assertEqual(rows[str(repo)]['merged_into'], 'v2')
            self.assertEqual(rows[str(side)]['thread'], 'fixture-thread')
            self.assertEqual(rows[str(side)]['untracked'], 'True')
            self.assertEqual(rows[str(side)]['merged_into'], '')
            self.assertEqual(rows[str(side)]['cleanup'], 'no')
            self.assertGreater(int(rows[str(side)]['kib']), 0)
            self.assertEqual(git(side, 'rev-parse', 'HEAD'), first)
            self.assertEqual((side / 'untracked.txt').read_text(), 'preserve me')
            summary = subprocess.check_output([sys.executable, AUDIT, '--repo', repo, '--ref', 'v2',
                                               '--owners', ownership, '--summary'], text=True)
            self.assertIn('worktrees: total=2 dirty=1 untracked=1', summary)
            self.assertIn('uncommitted work', summary)
            self.assertEqual((side / 'untracked.txt').read_text(), 'preserve me')


if __name__ == '__main__':
    unittest.main()
