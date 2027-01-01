import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

export function prohibitedFile(path) {
  const name = path.split('/').at(-1);
  return (/^\.env(?:\.|$)/.test(name) && !name.endsWith('.example')) || /\.(?:key|pem|p12|pfx)$/i.test(name);
}

function restrictedImports(path, source) {
  const found = new Map();
  const convex = path.startsWith('packages/convex/');
  if (!convex && !path.startsWith('apps/')) return found;
  const ast = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  function record(node) {
    if (!node || !ts.isStringLiteralLike(node)) return;
    const name = node.text;
    if (/^(?:posthog-js|posthog-node|@posthog\/nextjs-config)(?:\/|$)/.test(name) ||
        (convex && /^@school\/ui(?:\/|$)/.test(name))) {
      found.set(name, (found.get(name) ?? 0) + 1);
    }
  }
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) record(node.moduleSpecifier);
    if (ts.isExternalModuleReference(node)) record(node.expression);
    if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) record(node.arguments[0]);
    ts.forEachChild(node, visit);
  }
  visit(ast);
  return found;
}

export function newRestrictedImports(path, previous, current) {
  const old = restrictedImports(path, previous);
  return [...restrictedImports(path, current)].filter(([name, count]) => count > (old.get(name) ?? 0)).map(([name]) => name);
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
}

function main(baseRef, headRef = 'HEAD') {
  if (!baseRef) throw new Error('Usage: node scripts/check-v2-guard.mjs <base-ref> [head-ref]');
  const commit = ref => git('rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`).trim();
  const head = commit(headRef);
  const base = git('merge-base', commit(baseRef), head).trim();
  const changes = git('diff', '--name-status', '--no-renames', '--diff-filter=AM', '-z', base, head, '--').split('\0');
  const violations = [];
  for (let i = 0; i + 1 < changes.length; i += 2) {
    const [status, path] = [changes[i], changes[i + 1]];
    if (prohibitedFile(path)) {
      violations.push(`Sensitive filename: ${JSON.stringify(path)}`);
    } else if (/^(?:apps|packages\/convex)\/.*\.(?:[cm]?[jt]sx?)$/.test(path)) {
      const previous = status === 'M' ? git('show', `${base}:${path}`) : '';
      for (const specifier of newRestrictedImports(path, previous, git('show', `${head}:${path}`))) {
        violations.push(`Restricted direct import ${specifier}: ${JSON.stringify(path)}`);
      }
    }
  }
  for (const violation of violations) console.error(violation);
  if (violations.length) return 1;
  console.log('Filename and module-boundary checks passed. Schema and review gates are separate.');
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main(process.argv[2], process.argv[3]);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
