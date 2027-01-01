// Run with node --test scripts/sites-request-cache.test.cjs. No env files or live
// services are loaded. Use Next's RSC React, not standalone React 18 or a cache mock.
const assert = require("node:assert/strict");
const { AsyncLocalStorage } = require("node:async_hooks");
const { readFileSync } = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const { PassThrough } = require("node:stream");
const { after, test } = require("node:test");
const ts = require("typescript");
const sites = path.resolve(__dirname, "../apps/sites");
const fromSites = Module.createRequire(path.join(sites, "package.json"));
const request = new AsyncLocalStorage();
const calls = [];
let published = true;
let revision = "revision-1";
let fail = false;

const env = {
  CONVEX_URL: "https://convex.example.edu",
  CONVEX_SITE_URL: "https://convex-site.example.edu",
  SITES_GATEWAY_SECRET: "x".repeat(32),
  SITES_PRODUCTION_CUSTOM_HOSTS: "school.example.edu,other.example.edu,alias.example.edu",
  SITES_ENABLE_LEGACY_DEMOS: "disabled",
};
const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
Object.assign(process.env, env);

function site(host) {
  return {
    version: "1", schoolSlug: "synthetic-school",
    rendererKey: "school-core-synthetic-v1", rendererSchemaVersion: "1",
    revisionId: revision, publishedAt: 1700000000000,
    canonicalOrigin: `https://${host === "alias.example.edu" ? "school.example.edu" : host}`,
    activeHostname: host, redirectToCanonical: host === "alias.example.edu",
    routeIds: ["home", "about", "contact"],
    fields: [
      { fieldId: "school_name", value: { kind: "text", value: `School ${revision}` } },
      { fieldId: "intro", value: { kind: "text", value: "A fictional school." } },
    ],
    routeSeo: [],
    applicationLink: { version: "1", schoolSlug: "synthetic-school", href: "https://apply.example.edu/s/synthetic-school", availability: "open", intakeSlug: null, opensAt: null, closesAt: null },
    portal: { availability: "unavailable" },
  };
}

// Match App Router's React aliases in this isolated test process. Transpile the
// actual route/gateway and their local dependencies without changing source files.
const originalLoad = Module._load;
const extensions = { ...Module._extensions };
const clientManifest = Object.create(null);
Module._load = function (id, parent, isMain) {
  if (id === "react" || id === "next/dist/compiled/react") return fromSites("next/dist/compiled/react/react.react-server");
  if (id === "react/jsx-runtime") return fromSites("next/dist/compiled/react/jsx-runtime.react-server");
  if (id === "react-dom") return fromSites("next/dist/compiled/react-dom");
  if (id === "server-only") return {};
  if (id === "next/navigation") return fromSites("next/dist/client/components/navigation.react-server");
  if (id === "next/headers") return { headers: async () => new Headers(request.getStore().headers) };
  if (id === "convex/browser") return {
    ConvexHttpClient: class {
      async action(_reference, args) {
        calls.push({ hostname: args.hostname, path: args.path });
        await new Promise(resolve => setImmediate(resolve));
        if (fail) throw new Error("Private upstream failure");
        return published ? { status: "available", site: site(args.hostname) } : { status: "unavailable" };
      }
    },
  };
  return originalLoad.call(this, id, parent, isMain);
};
for (const ext of [".ts", ".tsx"]) Module._extensions[ext] = (module, filename) => {
  const output = ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    fileName: filename,
  });
  if (/^[\s]*["']use client["']/.test(readFileSync(filename, "utf8"))) {
    const { registerClientReference } = fromSites("next/dist/compiled/react-server-dom-webpack/server.node");
    // The test serializes Flight but does not load client bundles.
    clientManifest[filename] = { id: filename, chunks: [] };
    for (const [, name] of output.outputText.matchAll(/exports\.(\w+)\s*=/g)) {
      module.exports[name] = registerClientReference(() => { throw new Error("Client-only component"); }, filename, name);
    }
    return;
  }
  module._compile(output.outputText, filename);
};
Module._extensions[".css"] = () => {};

const React = fromSites("react");
const { renderToPipeableStream } = fromSites("next/dist/compiled/react-server-dom-webpack/server.node");
const { default: Page, generateMetadata } = require(path.join(sites, "app/[[...slug]]/page.tsx"));
const { resolvePath } = require(path.join(sites, "app/[[...slug]]/resolve.ts"));
const { proxy, SITES_SEARCH_HEADER } = require(path.join(sites, "proxy.ts"));
const { GET: apply } = require(path.join(sites, "app/apply/route.ts"));
const { NextRequest } = fromSites("next/server");

async function render(host, pathnames = ["/"], extra = [], forwarded = {}) {
  const errors = [];
  const metadata = [];
  async function Metadata({ pathname }) {
    const value = await generateMetadata({ params: Promise.resolve({ slug: pathname.split("/").filter(Boolean) }) });
    metadata.push(value);
    return React.createElement("meta", { name: "test-title", content: String(value.title ?? "denied") });
  }
  const children = pathnames.flatMap(pathname => [
    React.createElement(Metadata, { key: `meta-${pathname}`, pathname }),
    React.createElement(Page, { key: `page-${pathname}`, params: Promise.resolve({ slug: pathname.split("/").filter(Boolean) }) }),
  ]);
  return request.run({ headers: { host, ...forwarded } }, async () => {
    const output = new PassThrough();
    const chunks = [];
    output.on("data", chunk => chunks.push(chunk));
    const done = new Promise((resolve, reject) => { output.on("end", resolve); output.on("error", reject); });
    const stream = renderToPipeableStream(React.createElement(React.Fragment, null, ...children, ...extra), clientManifest, {
      onError(error) { errors.push(error); return error.digest; },
    });
    stream.pipe(output);
    await done;
    return { body: Buffer.concat(chunks).toString(), metadata, errors };
  });
}

after(() => {
  Module._load = originalLoad;
  for (const ext of [".ts", ".tsx", ".css"]) {
    if (extensions[ext]) Module._extensions[ext] = extensions[ext];
    else delete Module._extensions[ext];
  }
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test("metadata and Page share one action, and new requests see publication and revocation", async () => {
  const first = await render("school.example.edu");
  assert.equal(calls.length, 1);
  assert.deepEqual(first.errors, []);
  assert.match(first.body, /School revision-1/);
  assert.match(JSON.stringify(first.metadata), /School revision-1/);

  revision = "revision-2";
  const second = await render("school.example.edu");
  assert.equal(calls.length, 2);
  assert.deepEqual(second.errors, []);
  assert.match(second.body, /School revision-2/);
  assert.match(JSON.stringify(second.metadata), /School revision-2/);
  assert.doesNotMatch(second.body, /School revision-1/);

  published = false; // Same public unavailable projection as consent/publication revocation.
  const revoked = await render("school.example.edu");
  assert.equal(calls.length, 3);
  assert.equal(revoked.errors.length, 1);
  assert.match(revoked.errors[0].digest, /404/);
  assert.equal(revoked.metadata[0].robots.index, false);
  assert.doesNotMatch(revoked.body, /School revision/);

  published = true;
  const restored = await render("school.example.edu");
  assert.equal(calls.length, 4);
  assert.deepEqual(restored.errors, []);
});

test("host normalization and separate Headers share a key, but hosts and paths stay isolated", async () => {
  calls.length = 0;
  async function Lookups() {
    const results = await Promise.all([
      resolvePath(new Headers({ host: "SCHOOL.EXAMPLE.EDU." }), "/"),
      resolvePath(new Headers({ host: "school.example.edu" }), "/"),
      resolvePath(new Headers({ host: "other.example.edu" }), "/"),
    ]);
    assert.ok(results.every(result => result.status === "available"));
    assert.equal(results[0], results[1]);
    assert.notEqual(results[0], results[2]);
    return null;
  }
  const result = await render("school.example.edu", ["/", "/about"], [React.createElement(Lookups, { key: "lookups" })]);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(calls.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))), [
    { hostname: "other.example.edu", path: "/" },
    { hostname: "school.example.edu", path: "/" },
    { hostname: "school.example.edu", path: "/about" },
  ]);
  calls.length = 0;
  await Promise.all([render("school.example.edu"), render("school.example.edu")]);
  assert.equal(calls.length, 2, "concurrent RSC requests must not share a cache");
});

test("invalid ingress/path and missing config fail closed without upstream actions", async () => {
  calls.length = 0;
  for (const headers of [new Headers(), new Headers({ "x-forwarded-host": "school.example.edu" }), new Headers({ host: "preview.vercel.app", "x-forwarded-host": "school.example.edu" }), new Headers({ host: "school.example.edu:443" })]) {
    assert.equal((await resolvePath(headers, "/")).status, "unavailable");
  }
  for (const pathname of ["//evil.example.edu", "/%2e%2e/contact", "/../contact", "/about?x=1"]) {
    assert.equal((await resolvePath(new Headers({ host: "school.example.edu" }), pathname)).status, "unavailable");
  }
  delete process.env.SITES_GATEWAY_SECRET;
  const denied = await render("school.example.edu");
  process.env.SITES_GATEWAY_SECRET = env.SITES_GATEWAY_SECRET;
  assert.equal(denied.metadata[0].robots.index, false);
  assert.match(denied.errors[0].digest, /404/);
  assert.equal(calls.length, 0);
});

test("unknown routes and upstream errors keep metadata denied and Page unavailable", async () => {
  calls.length = 0;
  const missing = await render("school.example.edu", ["/unknown"]);
  assert.equal(calls.length, 1);
  assert.equal(missing.metadata[0].robots.index, false);
  assert.match(missing.errors[0].digest, /404/);
  fail = true;
  const failed = await render("school.example.edu");
  fail = false;
  assert.equal(calls.length, 2);
  assert.equal(failed.metadata[0].robots.index, false);
  assert.match(failed.errors[0].digest, /404/);
  assert.doesNotMatch(failed.body, /Private upstream failure|xxxxxxxx/);
});

test("the proxy validates queries, and redirects use fresh publication state", async () => {
  calls.length = 0;
  const aliasHost = "alias.example.edu";
  const alias = proxy(new NextRequest(`https://${aliasHost}/about?lang=yo`, { headers: { host: aliasHost } }));
  const search = alias.headers.get(`x-middleware-request-${SITES_SEARCH_HEADER}`);
  assert.equal(search, "?lang=yo");
  assert.equal(calls.length, 0, "the proxy does not look up the publication");
  const rendered = await render(aliasHost, ["/about"], [], { [SITES_SEARCH_HEADER]: search });
  assert.equal(rendered.errors.length, 1);
  assert.match(rendered.errors[0].digest, /^NEXT_REDIRECT;replace;https:\/\/school\.example\.edu\/about\?lang=yo;308;$/);
  assert.equal(calls.length, 1, "metadata and the alias page share a lookup");

  const applyRequest = () => new NextRequest("https://school.example.edu/apply", { headers: { host: "school.example.edu" } });
  const intake = await apply(applyRequest());
  assert.equal(intake.status, 307);
  assert.equal(intake.headers.get("location"), "https://apply.example.edu/s/synthetic-school");
  assert.match(intake.headers.get("cache-control"), /no-store/);
  const unsafe = proxy(new NextRequest(`https://${aliasHost}/?x=%5c`, { headers: { host: aliasHost } }));
  assert.equal(unsafe.status, 400);
  assert.equal(calls.length, 2);

  published = false;
  try {
    const revoked = await render(aliasHost, ["/about"]);
    assert.equal(revoked.errors.length, 1);
    assert.match(revoked.errors[0].digest, /404/);
    const deniedIntake = await apply(applyRequest());
    assert.equal(deniedIntake.status, 404);
    assert.equal(deniedIntake.headers.get("location"), null);
    assert.match(deniedIntake.headers.get("cache-control"), /no-store/);
    assert.equal(calls.length, 4, "both routes must see the revocation on the next request");
  } finally {
    published = true;
  }
});
