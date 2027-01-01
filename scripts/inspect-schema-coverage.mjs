#!/usr/bin/env node
/**
 * Strictly read-only inspector for Convex schema coverage metadata.
 *
 * Prints live `schemaReferenceInventory(schema)` entries and `checkSchemaCoverage`
 * drift against `packages/convex/schemaCoverageRegistry.json` without writing any files.
 * Deliberate human/agent classification of ownership, references, and storage remains required.
 */

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, '..');
const convexDir = resolve(repoRoot, 'packages/convex');

export async function loadSchemaCoverageState() {
  const convexRequire = createRequire(resolve(convexDir, 'package.json'));
  const vitePkgPath = convexRequire.resolve('vite/package.json');
  const vitePkg = JSON.parse(readFileSync(vitePkgPath, 'utf8'));
  const esmRel = vitePkg.exports?.['.']?.import?.default ?? vitePkg.exports?.['.']?.import ?? './dist/node/index.js';
  const viteEntry = resolve(dirname(vitePkgPath), esmRel);
  const { createServer } = await import(pathToFileURL(viteEntry).href);

  const server = await createServer({
    root: convexDir,
    configFile: false,
    server: { middlewareMode: true, watch: null },
    appType: 'custom',
    logLevel: 'silent',
    optimizeDeps: { noDiscovery: true },
  });

  try {
    const [
      { default: schema },
      { checkSchemaCoverage, schemaReferenceInventory },
      { TENANT_SCHOOL_TABLES },
      { TENANT_STORAGE_TABLES },
      { DEMO_SCHOOL_TABLES },
    ] = await Promise.all([
      server.ssrLoadModule(resolve(convexDir, 'schema.ts')),
      server.ssrLoadModule(resolve(convexDir, 'schemaCoverage.ts')),
      server.ssrLoadModule(resolve(convexDir, 'functions/academic/tenantPurgeManifest.ts')),
      server.ssrLoadModule(resolve(convexDir, 'functions/academic/tenantPurgeAction.ts')),
      server.ssrLoadModule(resolve(convexDir, 'functions/academic/seed.ts')),
    ]);

    const registryPath = resolve(convexDir, 'schemaCoverageRegistry.json');
    const registry = JSON.parse(readFileSync(registryPath, 'utf8'));
    const inventory = schemaReferenceInventory(schema);
    const errors = checkSchemaCoverage(
      inventory,
      registry,
      TENANT_SCHOOL_TABLES,
      DEMO_SCHOOL_TABLES,
      TENANT_STORAGE_TABLES,
    );

    return { inventory, registry, errors };
  } finally {
    await server.close();
  }
}

export function buildInspectionReport(state, options = {}) {
  const { inventory, registry, errors } = state;
  const { tables = [], driftOnly = false } = options;

  const errorsByTable = new Map();
  for (const err of errors) {
    const colon = err.indexOf(':');
    const tableName = colon > 0 ? err.slice(0, colon) : '_global';
    const list = errorsByTable.get(tableName) ?? [];
    list.push(err);
    errorsByTable.set(tableName, list);
  }

  if (tables.length > 0) {
    const unknown = tables.filter((name) => !(name in inventory));
    if (unknown.length > 0) {
      throw new Error(`Unknown schema table(s): ${unknown.join(', ')}`);
    }
    const result = {};
    for (const name of tables) {
      const live = inventory[name];
      const storagePaths = live.references
        .filter((ref) => ref.target === '_storage')
        .map((ref) => ref.path);
      result[name] = {
        live,
        storagePaths,
        registered: registry[name] ?? null,
        errors: errorsByTable.get(name) ?? [],
      };
    }
    return { mode: 'tables', readOnly: true, tables: result };
  }

  const driftedTables = [...errorsByTable.keys()].sort();
  if (driftOnly) {
    const drift = {};
    for (const name of driftedTables) {
      const live = inventory[name] ?? null;
      drift[name] = {
        errors: errorsByTable.get(name) ?? [],
        live,
        storagePaths: live
          ? live.references.filter((ref) => ref.target === '_storage').map((ref) => ref.path)
          : [],
      };
    }
    return {
      mode: 'drift',
      readOnly: true,
      totalTables: Object.keys(inventory).length,
      driftCount: driftedTables.length,
      drift,
    };
  }

  return {
    mode: 'summary',
    readOnly: true,
    totalTables: Object.keys(inventory).length,
    registeredTables: Object.keys(registry).length,
    driftCount: driftedTables.length,
    driftedTables,
    errors,
  };
}

function parseArgs(argv) {
  let driftOnly = false;
  let help = false;
  const tables = [];
  for (const arg of argv) {
    if (arg === '--drift') {
      driftOnly = true;
    } else if (arg === '-h' || arg === '--help') {
      help = true;
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      tables.push(arg);
    }
  }
  return { driftOnly, help, tables };
}

async function main(argv) {
  const { driftOnly, help, tables } = parseArgs(argv);
  if (help) {
    console.log(
      'Usage: node scripts/inspect-schema-coverage.mjs [--drift | <tableName> ...]\n' +
      'Strictly read-only. Prints live schemaReferenceInventory shapes, references, and drift.',
    );
    return 0;
  }
  const state = await loadSchemaCoverageState();
  const report = buildInspectionReport(state, { tables, driftOnly });
  console.log(JSON.stringify(report, null, 2));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      console.error(`inspect-schema-coverage: ${error.message}`);
      process.exitCode = 1;
    });
}
