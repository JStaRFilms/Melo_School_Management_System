import fs from 'node:fs';
import path from 'node:path';
import {
  ROOT, QA_PROFILE_SETUP, assertTarget, isEntryModule, machineQaProfilePath, parseEnv, readQaConfig, resolveQaProfilePath,
} from './qa/core.mjs';

export function setupQa(args, { root = ROOT, env = process.env, homedir } = {}) {
  const destination = machineQaProfilePath(env, homedir);
  if (args.length === 1 && args[0] === '--print-path') return destination;
  if (args.length === 1 && args[0] === '--check') {
    try {
      const { profile: previousProfile } = readQaConfig(path.join(root, '.qa/config.json'));
      const filename = resolveQaProfilePath({ env, previousProfile, root, homedir });
      assertTarget(parseEnv(fs.readFileSync(filename, 'utf8')), 'QA profile', true);
      assertTarget(env, 'Shell');
      return `${filename}\nOK`;
    } catch (error) {
      if (error.message.includes(QA_PROFILE_SETUP)) throw error;
      throw new Error(`${error.message} ${QA_PROFILE_SETUP}`);
    }
  }
  if (args.length !== 2 || args[0] !== '--from' || !args[1] || args[1].startsWith('--')) {
    throw new Error('Usage: pnpm setup:qa --from <checkout-or-env-file> | --check | --print-path');
  }
  const from = path.resolve(args[1]);
  const source = fs.statSync(from, { throwIfNoEntry: false });
  const filename = source?.isDirectory() ? path.join(from, '.env.qa.local') : from;
  if (!fs.statSync(filename, { throwIfNoEntry: false })?.isFile()) throw new Error(`Source QA profile not found. ${QA_PROFILE_SETUP}`);
  const contents = fs.readFileSync(filename, 'utf8');
  assertTarget(parseEnv(contents), 'QA profile', true);

  const parent = path.dirname(destination);
  fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
  const temporary = fs.mkdtempSync(path.join(parent, '.setup-qa-'));
  try {
    const file = path.join(temporary, 'qa.env.local');
    fs.writeFileSync(file, contents, { flag: 'wx', mode: 0o600 });
    fs.renameSync(file, destination);
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
  return `${destination}\nOK`;
}

if (isEntryModule(process.argv[1], import.meta.url)) {
  try { console.log(setupQa(process.argv.slice(2))); }
  catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
