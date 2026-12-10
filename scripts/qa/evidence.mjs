import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, parseEnv } from 'node:util';
import { InfisicalSDK } from '@infisical/sdk';
import { isEntryModule, ROOT, TARGET } from './core.mjs';

const bucket = 'https://3f05e415bd0b60e86ac3602d82e8fff3.r2.cloudflarestorage.com/melo-pr-evidence';
const publicHost = 'https://files.jstarstudios.com';
const infisicalPath = '/qa';
const maxMediaBytes = 10 * 1024 * 1024;
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const gif87aSignature = Buffer.from('GIF87a', 'ascii');
const gif89aSignature = Buffer.from('GIF89a', 'ascii');
export const COMMENT_MARKER = '<!-- melo-qa-evidence -->';

const usage = `Usage: pnpm qa:evidence --run <qa-run-id> --pr <number> --head <full-pr-head-sha>
  [--image <reviewed.png> ...] [--gif <reviewed.gif> ...] [--publish-reviewed] [--comment] [--repo <owner/name>]
Review and stage only synthetic PNGs/GIFs in .qa/runs/<qa-run-id>/approved/.
Without --publish-reviewed, this command only prints the local upload plan.
With --publish-reviewed --comment, it also upserts an idempotent GitHub PR comment via gh.`;

function isGifBuffer(bytes) {
  return bytes.length >= 6 && (bytes.subarray(0, 6).equals(gif87aSignature) || bytes.subarray(0, 6).equals(gif89aSignature));
}

export function evidenceOptions(args) {
  let values;
  try {
    ({ values } = parseArgs({ args, options: {
      run: { type: 'string' }, pr: { type: 'string' }, head: { type: 'string' },
      image: { type: 'string', multiple: true }, gif: { type: 'string', multiple: true },
      'publish-reviewed': { type: 'boolean' }, comment: { type: 'boolean' }, repo: { type: 'string' },
    } }));
  } catch { throw new Error(usage); }
  const { run, pr, head, image: names = [], gif: gifs = [], 'publish-reviewed': publish = false, comment = false, repo } = values;
  if (!/^qa-[a-z0-9-]+$/.test(run ?? '') || !/^[1-9]\d*$/.test(pr ?? '') || !/^[a-f0-9]{40}$/.test(head ?? '') ||
    (names.length + gifs.length) === 0 ||
    new Set(names).size !== names.length || new Set(gifs).size !== gifs.length ||
    names.some(name => !/^[a-z0-9][a-z0-9-]*\.png$/.test(name)) ||
    gifs.some(name => !/^[a-z0-9][a-z0-9-]*\.gif$/.test(name)) ||
    (comment && !publish) ||
    (repo !== undefined && !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo))) {
    throw new Error(usage);
  }
  return { run, pr, head, names, gifs, publish, comment, ...(repo ? { repo } : {}) };
}

export function prepareEvidence({ run, pr, head, names = [], gifs = [] }, root = ROOT) {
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

  const readMedia = (name, kind) => {
    const allowedList = kind === 'gif' ? result.gifs : result.screenshots;
    if (!Array.isArray(allowedList) || !allowedList.includes(name)) {
      throw new Error(`${name} is not listed in this QA run.`);
    }
    const filename = path.join(directory, 'approved', name);
    const stat = fs.lstatSync(filename, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size > maxMediaBytes) throw new Error(`${name} must be a regular file in approved/ and at most 10 MiB.`);
    const bytes = fs.readFileSync(filename);
    const validMagic = kind === 'gif' ? isGifBuffer(bytes) : bytes.subarray(0, 8).equals(pngSignature);
    if (bytes.length > maxMediaBytes || !validMagic) {
      throw new Error(`${name} must be a ${kind.toUpperCase()} no larger than 10 MiB.`);
    }
    const key = `melo/pr-${pr}/${head}/${run}/${name}`;
    return {
      name,
      kind,
      contentType: kind === 'gif' ? 'image/gif' : 'image/png',
      filename,
      key,
      url: `${publicHost}/${key}`,
      bytes,
      sha: createHash('sha256').update(bytes).digest('hex'),
    };
  };

  const images = names.map(name => readMedia(name, 'png'));
  const gifItems = gifs.map(name => readMedia(name, 'gif'));
  return { head, run, pr, scope: result.scope ?? '', checks: result.checks.length, images, gifs: gifItems, media: [...gifItems, ...images] };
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

function putMedia(item, { accessKey, secretKey }) {
  // Use the tested curl SigV4 path. Credentials go through stdin, not argv or the environment.
  const result = spawnSync('curl', ['--disable', '--config', '-', '--silent', '--proto', '=https',
    '--aws-sigv4', 'aws:amz:auto:s3', '--max-time', '30', '--output', process.platform === 'win32' ? 'NUL' : '/dev/null',
    '--write-out', '%{http_code}', '--upload-file', item.filename, '--header', 'If-None-Match: *',
    '--header', `Content-Type: ${item.contentType}`, '--header', `x-amz-content-sha256: ${item.sha}`, `${bucket}/${item.key}`], {
    input: `user = "${accessKey}:${secretKey}"\n`, encoding: 'utf8', windowsHide: true,
    env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('QA_INFISICAL_'))),
  });
  if (result.error?.code === 'ENOENT') throw new Error('Install curl with AWS SigV4 support (7.75 or newer).');
  if (result.status !== 0 || !/^\d{3}$/.test(result.stdout)) throw new Error('R2 upload could not be confirmed. Check connectivity and curl AWS SigV4 support.');
  return Number(result.stdout);
}

export function renderEvidenceMarkdown(plan) {
  const lines = [
    COMMENT_MARKER,
    '### Evidence',
    '',
    `Isolated browser QA on \`${plan.head}\`: **${plan.checks}/${plan.checks} checks passed**. Run \`${plan.run}\`.`,
    '',
  ];
  if (plan.gifs?.length) {
    lines.push('#### Flow recordings (GIFs)', '');
    for (const { name, url } of plan.gifs) {
      const label = name.replace(/\.gif$/, '').replaceAll('-', ' ');
      lines.push(`**${label}**`, '', `![${label}](${url})`, '');
    }
  }
  if (plan.images?.length) {
    const collapsible = plan.images.length > 3;
    if (collapsible) {
      lines.push('<details>', `<summary><strong>Screenshots</strong> (${plan.images.length})</summary>`, '');
    }
    for (const { name, url } of plan.images) {
      const label = name.replace(/\.png$/, '').replaceAll('-', ' ');
      lines.push(`![${label}](${url})`, '');
    }
    if (collapsible) lines.push('</details>', '');
  }
  return lines.join('\n');
}

export function resolveRepoSlug({ root = ROOT, exec = execFileSync } = {}) {
  const url = String(exec('git', ['remote', 'get-url', 'origin'], { cwd: root, encoding: 'utf8' })).trim();
  const match = url.match(/github\.com[:/]([^/]+\/[^/.]+?)(?:\.git)?$/i);
  if (!match) throw new Error('Could not parse GitHub owner/repo from git origin remote. Pass --repo <owner/name>.');
  return match[1];
}

export function verifyPullRequestTarget({ repoSlug, pr, head, root = ROOT, exec = execFileSync }) {
  let pull;
  try {
    pull = JSON.parse(String(exec('gh', ['api', `repos/${repoSlug}/pulls/${pr}`], { cwd: root, encoding: 'utf8' })));
  } catch {
    throw new Error(`Could not verify pull request #${pr} in ${repoSlug}. Confirm it is an open/existing PR (not an issue) before uploading.`);
  }
  if (Number(pull?.number) !== Number(pr) || pull?.head?.sha !== head) {
    throw new Error(`Pull request #${pr} head (${pull?.head?.sha ?? 'unknown'}) does not match --head ${head}. No files were uploaded.`);
  }
  return pull;
}

export function upsertPrComment({ repoSlug, pr, body, root = ROOT, exec = execFileSync }) {
  const existingJson = String(exec('gh', ['api', `repos/${repoSlug}/issues/${pr}/comments`, '--paginate', '--slurp'], { cwd: root, encoding: 'utf8' }));
  const parsed = JSON.parse(existingJson || '[]');
  const comments = Array.isArray(parsed) ? parsed.flat() : [];
  const existing = comments.find(comment => typeof comment?.body === 'string' && comment.body.includes(COMMENT_MARKER));
  if (existing?.id) {
    const updated = String(exec('gh', ['api', '-X', 'PATCH', `repos/${repoSlug}/issues/comments/${existing.id}`, '-f', `body=${body}`], { cwd: root, encoding: 'utf8' }));
    return { action: 'updated', url: JSON.parse(updated).html_url };
  }
  const created = String(exec('gh', ['api', '-X', 'POST', `repos/${repoSlug}/issues/${pr}/comments`, '-f', `body=${body}`], { cwd: root, encoding: 'utf8' }));
  return { action: 'created', url: JSON.parse(created).html_url };
}

export async function publishAndComment(plan, {
  repo,
  root = ROOT,
  exec = execFileSync,
  publish = publishEvidence,
  publishDeps,
} = {}) {
  const repoSlug = repo ?? resolveRepoSlug({ root, exec });
  verifyPullRequestTarget({ repoSlug, pr: plan.pr, head: plan.head, root, exec });
  const markdown = await publish(plan, publishDeps);
  const result = upsertPrComment({ repoSlug, pr: plan.pr, body: markdown, root, exec });
  return { ...result, markdown };
}

export async function publishEvidence(plan, { loadCredentials = loadEvidenceCredentials, put = putMedia, request = fetch } = {}) {
  const credentials = await loadCredentials();
  const items = plan.media ?? [...(plan.gifs ?? []), ...(plan.images ?? [])];
  for (const item of items) {
    const status = await put(item, credentials);
    // Cloudflare rejects overwrites atomically. An identical prior upload is safe to reuse.
    if (status !== 200 && status !== 412) throw new Error(`R2 upload failed for ${item.name} (HTTP ${status}).`);
    let matches = false;
    try {
      const response = await request(item.url, { redirect: 'error', signal: AbortSignal.timeout(15_000) });
      const expectedType = item.contentType ?? (item.name.endsWith('.gif') ? 'image/gif' : 'image/png');
      if (response.status === 200 && response.headers.get('content-type') === expectedType &&
        response.headers.get('content-length') === String(item.bytes.length)) {
        matches = Buffer.from(await response.arrayBuffer()).equals(item.bytes);
      } else {
        await response.body?.cancel();
      }
    } catch { /* Do not print remote bodies or SDK errors. */ }
    if (!matches) throw new Error(`Public ${item.kind?.toUpperCase() ?? 'PNG'} verification failed for ${item.name}. Existing objects were not overwritten.`);
  }
  return renderEvidenceMarkdown(plan);
}

if (isEntryModule(process.argv[1], import.meta.url)) {
  Promise.resolve().then(async () => {
    if (process.argv.slice(2).join(' ') === '--help') { console.log(usage); return; }
    const options = evidenceOptions(process.argv.slice(2));
    const plan = prepareEvidence(options);
    if (options.publish) {
      if (options.comment) {
        const result = await publishAndComment(plan, { repo: options.repo });
        console.log(`PR #${options.pr} evidence comment ${result.action}: ${result.url}`);
      } else {
        console.log(await publishEvidence(plan));
      }
    } else {
      for (const item of plan.media) console.log(`Would publish ${item.name} (${item.contentType}) → ${item.url}\nSHA-256: ${item.sha}`);
    }
  }).catch(error => { console.error(error.message); process.exitCode = 1; });
}
