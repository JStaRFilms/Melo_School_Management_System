import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, parseEnv } from 'node:util';
import { InfisicalSDK } from '@infisical/sdk';
import { isEntryModule, ROOT, TARGET } from './core.mjs';

const bucket = 'https://3f05e415bd0b60e86ac3602d82e8fff3.r2.cloudflarestorage.com/melo-pr-evidence';
const publicHost = 'https://files.jstarstudios.com';
const infisicalPath = '/qa';
const maxImageBytes = 10 * 1024 * 1024;
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const usage = `Usage: pnpm qa:evidence --run <qa-run-id> --pr <number> --head <full-pr-head-sha>
  --image <reviewed-filename.png> [--image <another.png>] [--publish-reviewed]
Review and stage only synthetic PNGs in .qa/runs/<qa-run-id>/approved/.
Without --publish-reviewed, this command only prints the local upload plan.`;

export function evidenceOptions(args) {
  let values;
  try {
    ({ values } = parseArgs({ args, options: {
      run: { type: 'string' }, pr: { type: 'string' }, head: { type: 'string' },
      image: { type: 'string', multiple: true }, 'publish-reviewed': { type: 'boolean' },
    } }));
  } catch { throw new Error(usage); }
  const { run, pr, head, image: names, 'publish-reviewed': publish = false } = values;
  if (!/^qa-[a-z0-9-]+$/.test(run ?? '') || !/^[1-9]\d*$/.test(pr ?? '') || !/^[a-f0-9]{40}$/.test(head ?? '') ||
    !names?.length || new Set(names).size !== names.length || names.some(name => !/^[a-z0-9][a-z0-9-]*\.png$/.test(name))) {
    throw new Error(usage);
  }
  return { run, pr, head, names, publish };
}

export function prepareEvidence({ run, pr, head, names }, root = ROOT) {
  const directory = path.join(root, '.qa', 'runs', run);
  for (const dir of [path.join(root, '.qa'), path.dirname(directory), directory, path.join(directory, 'approved')]) {
    if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
      throw new Error('Use a local QA run with a regular approved/ directory. Symlinked directories are refused.');
    }
  }
  const resultPath = path.join(directory, 'result.json');
  if (!fs.lstatSync(resultPath, { throwIfNoEntry: false })?.isFile()) throw new Error('The local QA result is missing or not a regular file.');
  let result;
  try { result = JSON.parse(fs.readFileSync(resultPath, 'utf8')); }
  catch { throw new Error('Could not read the local QA result.'); }
  if (result?.id !== run || result.deployment !== TARGET.deployment ||
    result.inspection?.deployment !== TARGET.deployment || result.inspection.originsTrusted !== true ||
    result.inspection.school !== 'Demo Academy') {
    throw new Error('Evidence must come from the isolated synthetic QA run.');
  }
  if (result.workspace?.checkoutRevision !== head || result.workspace.sourceDirty !== false) {
    throw new Error('Evidence must come from a clean checkout of the supplied PR head.');
  }
  if (result.status !== 'passed' || !Array.isArray(result.checks) || !result.checks.length ||
    !result.checks.every(check => check?.status === 'passed')) {
    throw new Error('Only completed, passing QA runs can be published.');
  }
  const images = names.map(name => {
    if (!Array.isArray(result.screenshots) || !result.screenshots.includes(name)) {
      throw new Error(`${name} is not listed in this QA run.`);
    }
    const filename = path.join(directory, 'approved', name);
    const stat = fs.lstatSync(filename, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size > maxImageBytes) throw new Error(`${name} must be a regular file in approved/ and at most 10 MiB.`);
    const bytes = fs.readFileSync(filename);
    if (bytes.length > maxImageBytes || !bytes.subarray(0, 8).equals(pngSignature)) throw new Error(`${name} must be a PNG no larger than 10 MiB.`);
    const key = `melo/pr-${pr}/${head}/${run}/${name}`;
    return { name, filename, key, url: `${publicHost}/${key}`, bytes, sha: createHash('sha256').update(bytes).digest('hex') };
  });
  return { head, run, checks: result.checks.length, images };
}

export async function loadEvidenceCredentials({ root = ROOT, env = process.env, client } = {}) {
  const bootstrapPath = path.join(root, '.env.qa.local');
  const bootstrap = { ...(fs.existsSync(bootstrapPath) ? parseEnv(fs.readFileSync(bootstrapPath, 'utf8')) : {}), ...env };
  const { QA_INFISICAL_CLIENT_ID: clientId, QA_INFISICAL_CLIENT_SECRET: clientSecret,
    QA_INFISICAL_PROJECT_ID: projectId } = bootstrap;
  if (!clientId || !clientSecret || !projectId) {
    throw new Error('Set the QA Infisical identity in .env.qa.local or the shell. See docs/testing/AgentQa.md.');
  }
  let accessKey, secretKey;
  try {
    const sdk = client ?? new InfisicalSDK({ siteUrl: 'https://app.infisical.com' });
    await sdk.auth().universalAuth.login({ clientId, clientSecret });
    const secrets = sdk.secrets();
    const opts = { projectId, environment: 'dev', secretPath: infisicalPath, includeImports: false, expandSecretReferences: false };
    const [access, secret] = await Promise.all(['R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY'].map(secretName => secrets.getSecret({ ...opts, secretName })));
    accessKey = access.secretValue?.trim();
    secretKey = secret.secretValue?.trim();
  } catch { throw new Error(`Could not read the two Infisical secrets in dev ${infisicalPath}. Check the identity and folder permissions.`); }
  if (!/^[a-f0-9]{32}$/i.test(accessKey ?? '') || !/^[a-f0-9]{64}$/i.test(secretKey ?? '')) {
    throw new Error('Infisical must contain the R2 S3 access key pair, not a Cloudflare API token.');
  }
  return { accessKey, secretKey };
}

function putImage(image, { accessKey, secretKey }) {
  // Use the tested curl SigV4 path. Credentials go through stdin, not argv or the environment.
  const result = spawnSync('curl', ['--disable', '--config', '-', '--silent', '--proto', '=https',
    '--aws-sigv4', 'aws:amz:auto:s3', '--max-time', '30', '--output', process.platform === 'win32' ? 'NUL' : '/dev/null',
    '--write-out', '%{http_code}', '--upload-file', image.filename, '--header', 'If-None-Match: *',
    '--header', 'Content-Type: image/png', '--header', `x-amz-content-sha256: ${image.sha}`, `${bucket}/${image.key}`], {
    input: `user = "${accessKey}:${secretKey}"\n`, encoding: 'utf8', windowsHide: true,
    env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('QA_INFISICAL_'))),
  });
  if (result.error?.code === 'ENOENT') throw new Error('Install curl with AWS SigV4 support (7.75 or newer).');
  if (result.status !== 0 || !/^\d{3}$/.test(result.stdout)) throw new Error('R2 upload could not be confirmed. Check connectivity and curl AWS SigV4 support.');
  return Number(result.stdout);
}

export async function publishEvidence(plan, { loadCredentials = loadEvidenceCredentials, put = putImage, request = fetch } = {}) {
  const credentials = await loadCredentials();
  for (const image of plan.images) {
    const status = await put(image, credentials);
    // Cloudflare rejects overwrites atomically. An identical prior upload is safe to reuse.
    if (status !== 200 && status !== 412) throw new Error(`R2 upload failed for ${image.name} (HTTP ${status}).`);
    let matches = false;
    try {
      const response = await request(image.url, { redirect: 'error', signal: AbortSignal.timeout(15_000) });
      if (response.status === 200 && response.headers.get('content-type') === 'image/png' &&
        response.headers.get('content-length') === String(image.bytes.length)) {
        matches = Buffer.from(await response.arrayBuffer()).equals(image.bytes);
      } else {
        await response.body?.cancel();
      }
    } catch { /* Do not print remote bodies or SDK errors. */ }
    if (!matches) throw new Error(`Public PNG verification failed for ${image.name}. Existing objects were not overwritten.`);
  }
  return ['### Evidence', '', `Isolated browser QA on \`${plan.head}\`: **${plan.checks}/${plan.checks} checks passed**. Run \`${plan.run}\`.`, '',
    ...plan.images.flatMap(({ name, url }) => [`![${name.slice(0, -4).replaceAll('-', ' ')}](${url})`, ''])].join('\n');
}

if (isEntryModule(process.argv[1], import.meta.url)) {
  Promise.resolve().then(async () => {
    if (process.argv.slice(2).join(' ') === '--help') { console.log(usage); return; }
    const options = evidenceOptions(process.argv.slice(2));
    const plan = prepareEvidence(options);
    if (options.publish) console.log(await publishEvidence(plan));
    else for (const image of plan.images) console.log(`Would publish ${image.name} → ${image.url}\nSHA-256: ${image.sha}`);
  }).catch(error => { console.error(error.message); process.exitCode = 1; });
}
