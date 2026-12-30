import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, parseEnv } from 'node:util';
import { connectQaInfisical, qaInfisicalScope, readQaBootstrap } from './infisical.mjs';
import { evidenceStatus, isEntryModule, ROOT, TARGET } from './core.mjs';

const bucket = 'https://3f05e415bd0b60e86ac3602d82e8fff3.r2.cloudflarestorage.com/melo-pr-evidence';
const publicHost = 'https://files.jstarstudios.com';
const maxMediaBytes = 10 * 1024 * 1024;
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const gif87aSignature = Buffer.from('GIF87a', 'ascii');
const gif89aSignature = Buffer.from('GIF89a', 'ascii');
export const COMMENT_MARKER = '<!-- melo-qa-evidence -->';
export const STATUS_CONTEXT = 'melo-qa';

const usage = `Usage: pnpm qa:evidence [--publish]
  [--run <qa-run-id>] [--pr <number>] [--head <full-pr-head-sha>]
  [--image <reviewed.png> ...] [--gif <reviewed.gif> ...] [--repo <owner/name>]
Defaults: the latest QA run, the current branch's PR and its head, and every PNG/GIF the run captured.
If the latest run predates your last commit, --publish reruns its command on the committed PR head first.
Review the captures first; name a subset with --image/--gif. A failed or blocked run may be reported without images.
Without --publish, this command only prints the upload plan. With it, it uploads, upserts one PR comment and sets the melo-qa check.`;

function isGifBuffer(bytes) {
  return bytes.length >= 6 && (bytes.subarray(0, 6).equals(gif87aSignature) || bytes.subarray(0, 6).equals(gif89aSignature));
}

export function evidenceOptions(args) {
  let values;
  try {
    ({ values } = parseArgs({ args, options: {
      run: { type: 'string' }, pr: { type: 'string' }, head: { type: 'string' },
      image: { type: 'string', multiple: true }, gif: { type: 'string', multiple: true },
      publish: { type: 'boolean' }, repo: { type: 'string' },
    } }));
  } catch { throw new Error(usage); }
  const { run, pr, head, image: names = [], gif: gifs = [], publish = false, repo } = values;
  if ((run !== undefined && !/^qa-[a-z0-9-]+$/.test(run)) || (pr !== undefined && !/^[1-9]\d*$/.test(pr)) ||
    (head !== undefined && !/^[a-f0-9]{40}$/.test(head)) ||
    new Set(names).size !== names.length || new Set(gifs).size !== gifs.length ||
    names.some(name => !/^[a-z0-9][a-z0-9-]*\.png$/.test(name)) ||
    gifs.some(name => !/^[a-z0-9][a-z0-9-]*\.gif$/.test(name)) ||
    (repo !== undefined && !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo))) {
    throw new Error(usage);
  }
  return { run, pr, head, names, gifs, publish, ...(repo ? { repo } : {}) };
}

export function resolveTarget({ run, pr, head }, { root = ROOT, exec = execFileSync } = {}) {
  if (!run) {
    try { run = JSON.parse(fs.readFileSync(path.join(root, '.qa', 'latest-run.json'), 'utf8')).id; }
    catch { throw new Error('No QA run found. Run a qa: command first, or pass --run.'); }
  }
  if (!pr || !head) {
    let pull;
    try { pull = JSON.parse(String(exec('gh', ['pr', 'view', ...(pr ? [pr] : []), '--json', 'number,headRefOid'], { cwd: root, encoding: 'utf8' }))); }
    catch { throw new Error('Could not find a PR for this branch. Push and open one, or pass --pr.'); }
    pr ??= String(pull.number);
    head ??= pull.headRefOid;
  }
  if (!/^qa-[a-z0-9-]+$/.test(run ?? '') || !/^[1-9]\d*$/.test(pr ?? '') || !/^[a-f0-9]{40}$/.test(head ?? '')) throw new Error(usage);
  return { run, pr, head };
}

// Evidence must show the PR's code. A run made before the last commit is rerun with its recorded command.
export function ensureCurrentRun({ run, pr, head }, {
  root = ROOT, exec = execFileSync,
  rerun = argv => spawnSync(process.execPath, [path.join(root, 'scripts', 'qa', 'cli.mjs'), ...argv], { cwd: root, stdio: 'inherit', windowsHide: true }),
} = {}) {
  const directory = path.join(root, '.qa', 'runs', run);
  let result;
  try { result = JSON.parse(fs.readFileSync(path.join(directory, 'result.json'), 'utf8')); }
  catch { throw new Error('Could not read the local QA result.'); }
  if (result.workspace?.checkoutRevision === head && result.workspace.sourceDirty === false) return { run, pr, head };
  const git = args => String(exec('git', args, { cwd: root, encoding: 'utf8' })).trim();
  if (git(['rev-parse', 'HEAD']) !== head || git(['status', '--porcelain=v1']) !== '') {
    throw new Error(`The latest QA run is older than PR #${pr}'s head. Commit and push everything, then run qa:evidence --publish again.`);
  }
  if (!Array.isArray(result.argv) || !result.argv.length) throw new Error('The latest QA run has no recorded command. Rerun your QA command, then publish.');
  console.log(`Rerunning qa:${result.argv[0]} on ${head} before publishing.`);
  rerun(result.argv);
  const latest = JSON.parse(fs.readFileSync(path.join(root, '.qa', 'latest-run.json'), 'utf8')).id;
  if (latest === run) throw new Error('The QA rerun did not produce a new run.');
  return { run: latest, pr, head };
}

export function prepareEvidence({ run, pr, head, names = [], gifs = [] }, root = ROOT) {
  const directory = path.join(root, '.qa', 'runs', run);
  for (const dir of [path.join(root, '.qa'), path.dirname(directory), directory]) {
    if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
      throw new Error('Use a local QA run directory. Symlinked directories are refused.');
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
    throw new Error('Evidence must come from a clean checkout of the PR head. Commit and push, then rerun QA.');
  }
  if (!Array.isArray(result.checks) || !result.checks.length || result.status !== evidenceStatus(result.checks)) {
    throw new Error('The QA result has no checks or its status disagrees with them.');
  }
  if (!names.length && !gifs.length) {
    names = result.screenshots ?? [];
    gifs = result.gifs ?? [];
  }
  if (result.status === 'passed' && !names.length && !gifs.length) {
    throw new Error('A passing run needs at least one PNG or GIF.');
  }

  const readMedia = (name, kind) => {
    const allowedList = kind === 'gif' ? result.gifs : result.screenshots;
    if (!Array.isArray(allowedList) || !allowedList.includes(name)) {
      throw new Error(`${name} is not listed in this QA run.`);
    }
    const filename = path.join(directory, name);
    const stat = fs.lstatSync(filename, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size > maxMediaBytes) throw new Error(`${name} must be a regular file in the run folder and at most 10 MiB.`);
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
  const unpassed = result.checks.filter(check => check.status !== 'passed').map(check => ({ name: String(check.name ?? 'Unnamed check'), status: check.status }));
  return { head, run, pr, status: result.status, scope: result.scope ?? '', checks: result.checks.length, unpassed, images, gifs: gifItems, media: [...gifItems, ...images] };
}

export async function loadEvidenceCredentials({ root = ROOT, env = process.env, client } = {}) {
  const bootstrapPath = path.join(root, '.env.qa.local');
  const local = fs.existsSync(bootstrapPath) ? parseEnv(fs.readFileSync(bootstrapPath, 'utf8')) : {};
  const bootstrap = readQaBootstrap({ env, local });
  if (!bootstrap) throw new Error('Set the QA Infisical identity. See docs/testing/AgentQa.md#setup.');
  let accessKey, secretKey;
  try {
    const secrets = await connectQaInfisical(bootstrap.credentials, client);
    const opts = { ...qaInfisicalScope, projectId: bootstrap.credentials.QA_INFISICAL_PROJECT_ID };
    const [access, secret] = await Promise.all(['R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY'].map(secretName => secrets.getSecret({ ...opts, secretName })));
    accessKey = access.secretValue?.trim();
    secretKey = secret.secretValue?.trim();
  } catch { throw new Error('Could not read the two Infisical secrets in dev /qa. Check the identity and folder permissions.'); }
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

export function statusSummary(plan) {
  const unpassed = plan.unpassed ?? [];
  if (plan.status === 'failed') return { state: 'failure', text: `${unpassed.filter(check => check.status === 'failed').length} of ${plan.checks} checks failed` };
  if (plan.status === 'blocked') return { state: 'error', text: `blocked: ${unpassed.length} of ${plan.checks} checks did not complete` };
  return { state: 'success', text: `${plan.checks}/${plan.checks} checks passed` };
}

export function renderEvidenceMarkdown(plan) {
  const { text } = statusSummary(plan);
  const lines = [
    COMMENT_MARKER,
    plan.status && plan.status !== 'passed' ? `### Evidence: QA ${plan.status.toUpperCase()}` : '### Evidence',
    '',
    `Isolated browser QA on \`${plan.head}\`: **${text}**. Run \`${plan.run}\`.`,
    '',
  ];
  if (plan.unpassed?.length) {
    for (const { name, status } of plan.unpassed) lines.push(`- **${status}** ${name.replace(/[\r\n]+/g, ' ')}`);
    lines.push('');
  }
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

export function setCommitStatus({ repoSlug, sha, state, description, targetUrl, root = ROOT, exec = execFileSync }) {
  const args = ['api', '-X', 'POST', `repos/${repoSlug}/statuses/${sha}`, '-f', `state=${state}`, '-f', `context=${STATUS_CONTEXT}`,
    '-f', `description=${description.slice(0, 140)}`];
  if (targetUrl) args.push('-f', `target_url=${targetUrl}`);
  exec('gh', args, { cwd: root, encoding: 'utf8' });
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
  const { state, text } = statusSummary(plan);
  setCommitStatus({ repoSlug, sha: plan.head, state, description: `Browser QA: ${text}`, targetUrl: result.url, root, exec });
  return { ...result, markdown };
}

export async function publishEvidence(plan, { loadCredentials = loadEvidenceCredentials, put = putMedia, request = fetch } = {}) {
  const items = plan.media ?? [...(plan.gifs ?? []), ...(plan.images ?? [])];
  if (!items.length) return renderEvidenceMarkdown(plan);
  const credentials = await loadCredentials();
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
    let target = resolveTarget(options);
    if (options.publish && !options.run) target = ensureCurrentRun(target);
    const plan = prepareEvidence({ ...options, ...target });
    if (options.publish) {
      const result = await publishAndComment(plan, { repo: options.repo });
      console.log(`PR #${plan.pr} evidence comment ${result.action} and ${STATUS_CONTEXT} check set: ${result.url}`);
    } else {
      console.log(`Would report ${statusSummary(plan).text} on ${plan.head}.`);
      for (const item of plan.media) console.log(`Would publish ${item.name} (${item.contentType}) → ${item.url}\nSHA-256: ${item.sha}`);
    }
  }).catch(error => { console.error(error.message); process.exitCode = 1; });
}
