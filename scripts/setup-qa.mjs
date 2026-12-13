import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { connectQaInfisical, qaBootstrapPath, qaInfisicalScope, readQaBootstrap } from './qa/infisical.mjs';
import {
  ROOT, QA_PROFILE_SETUP, assertTarget, isEntryModule, machineQaProfilePath, parseEnv, readQaConfig, resolveQaProfilePath,
} from './qa/core.mjs';

const usage = 'Usage: pnpm setup:qa [--infisical] [--save-bootstrap] [--from <checkout-or-env-file>] | --check | --print-path';
const requiredKeys = [
  'CONVEX_DEPLOYMENT', 'CONVEX_URL', 'CONVEX_SITE_URL', 'NEXT_PUBLIC_CONVEX_URL', 'NEXT_PUBLIC_CONVEX_SITE_URL',
  'DEMO_SEED_EXPECTED_CLOUD_URL', 'DEMO_SEED_DEPLOYMENT_ENV', 'DEMO_SEED_OPERATOR_TOKEN', 'DEMO_SEED_DEPLOYMENT_IDENTITY',
];
const profileKeys = [...requiredKeys, 'E2E_ADMIN_PASSWORD', 'E2E_TEACHER_PASSWORD', 'E2E_PORTAL_PASSWORD'];

function readSource(from) {
  const source = path.resolve(from);
  const filename = fs.statSync(source, { throwIfNoEntry: false })?.isDirectory() ? path.join(source, '.env.qa.local') : source;
  if (!fs.statSync(filename, { throwIfNoEntry: false })?.isFile()) throw new Error(`Source QA profile not found. ${QA_PROFILE_SETUP}`);
  return fs.readFileSync(filename, 'utf8');
}

function encodeEnv(values) {
  return Object.entries(values).map(([key, value]) => {
    // Use the reader's grammar and verify the round trip before installing the file.
    if (!/[\r\n\0]/.test(value)) {
      for (const encoded of [value, `"${value}"`, `'${value}'`]) {
        const line = `${key}=${encoded}`;
        try { if (parseEnv(line)[key] === value) return line; }
        catch { /* Try the next quoting form. */ }
      }
    }
    throw new Error(`Cannot store ${key} in a QA env file without changing its value.`);
  }).join('\n') + '\n';
}

function writePrivateEnv(destination, contents) {
  const parent = path.dirname(destination);
  fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
  const temporary = fs.mkdtempSync(path.join(parent, '.setup-qa-'));
  try {
    const file = path.join(temporary, path.basename(destination));
    fs.writeFileSync(file, contents, { flag: 'wx', mode: 0o600 });
    fs.renameSync(file, destination);
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}

export async function setupQa(args, { root = ROOT, env = process.env, homedir, client } = {}) {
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
  let opts;
  try {
    ({ values: opts } = parseArgs({ args, options: {
      from: { type: 'string' }, infisical: { type: 'boolean' }, 'save-bootstrap': { type: 'boolean' },
    } }));
  } catch { throw new Error(usage); }
  const saveBootstrap = opts['save-bootstrap'];
  if (opts.from === '' || (opts.from && saveBootstrap && !opts.infisical)) throw new Error(usage);
  const source = opts.from ? readSource(opts.from) : undefined;
  const local = source === undefined ? {} : parseEnv(source);
  if (source !== undefined) {
    assertTarget(local, 'QA profile', !opts.infisical);
    if (!opts.infisical) {
      writePrivateEnv(destination, source);
      return `${destination}\nOK`;
    }
  }

  const useCache = reason => {
    if (opts.infisical || saveBootstrap || !fs.existsSync(destination)) throw new Error(`${reason} ${QA_PROFILE_SETUP}`);
    assertTarget(parseEnv(fs.readFileSync(destination, 'utf8')), 'Cached QA profile', true);
    return `${destination}\n${reason} Using the cached QA profile.`;
  };
  const bootstrap = readQaBootstrap({ env, homedir, local });
  if (!bootstrap) return useCache('QA Infisical credentials are not configured.');
  let result;
  try {
    const secrets = await connectQaInfisical(bootstrap.credentials, client);
    result = await secrets.listSecrets({
      ...qaInfisicalScope, projectId: bootstrap.credentials.QA_INFISICAL_PROJECT_ID, viewSecretValue: true,
    });
  } catch {
    return useCache('Could not read Infisical dev /qa. Check the QA identity, folder permissions, and connection.');
  }

  // A bad remote profile is a configuration error, not a reason to use older credentials.
  if (!Array.isArray(result?.secrets)) throw new Error('Infisical dev /qa did not return a secret list.');
  const values = Object.fromEntries(result.secrets
    .filter(secret => profileKeys.includes(secret?.secretKey) && typeof secret.secretValue === 'string')
    .map(({ secretKey, secretValue }) => [secretKey, secretValue]));
  assertTarget(values, 'Infisical dev /qa', true);
  for (const key of requiredKeys) if (!values[key]) throw new Error(`Infisical dev /qa: ${key} is required.`);
  const contents = encodeEnv(bootstrap.fromCache && !saveBootstrap ? { ...values, ...bootstrap.credentials } : values);
  if (saveBootstrap) writePrivateEnv(qaBootstrapPath(env, homedir), encodeEnv(bootstrap.credentials));
  writePrivateEnv(destination, contents);
  return `${destination}\nOK (Infisical dev /qa)`;
}

if (isEntryModule(process.argv[1], import.meta.url)) {
  try { console.log(await setupQa(process.argv.slice(2))); }
  catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
