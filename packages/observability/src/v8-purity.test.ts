import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { expect, it } from "vitest";

it.each(["core.ts", "convex.ts"])("%s has a V8-only transitive import graph", (entry) => {
  const seen = new Set<string>();
  const root = dirname(fileURLToPath(import.meta.url));
  const forbiddenGlobals = new Set(["window", "document", "navigator", "localStorage", "sessionStorage", "Buffer", "require"]);

  function check(file: string) {
    if (seen.has(file)) return;
    seen.add(file);
    const contents = readFileSync(file, "utf8");
    const imports = ts.preProcessFile(contents, true, true);
    for (const dependency of imports.importedFiles) {
      expect(dependency.fileName).toMatch(/^\.\/[a-z-]+$/);
      check(resolve(root, `${dependency.fileName}.ts`));
    }
    const source = ts.createSourceFile(file, contents, ts.ScriptTarget.ESNext, true);
    function walk(node: ts.Node) {
      if (ts.isIdentifier(node)) {
        expect(forbiddenGlobals.has(node.text), `${file}: ${node.text}`).toBe(false);
      }
      if (ts.isCallExpression(node)) expect(node.expression.kind).not.toBe(ts.SyntaxKind.ImportKeyword);
      ts.forEachChild(node, walk);
    }
    walk(source);
  }

  check(resolve(root, entry));
});
