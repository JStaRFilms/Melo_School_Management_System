// @vitest-environment node
import {expect, test} from "vitest";
import {probeResolvedTlsEndpoints} from "./providerNode";

const evidence = (fingerprint: string, expires: number) => ({
  leafFingerprintSha256: fingerprint.repeat(64), leafNotAfter: expires,
  deploymentProbeMatched: true as const,
});

test("a bad second address denies the whole result and waits for in-flight peers", async () => {
  const ips = Array.from({length: 9}, (_, i) => `8.8.8.${i + 1}`);
  const pending: Array<{resolve: (value: ReturnType<typeof evidence>) => void; reject: (error: Error) => void}> = [];
  const seen: string[] = [];
  let finished = false;
  const result = probeResolvedTlsEndpoints(ips, ip => {
    seen.push(ip);
    return new Promise((resolve, reject) => pending.push({resolve, reject}));
  });
  void result.then(() => {finished = true;}, () => {finished = true;});
  expect(seen).toEqual(ips.slice(0, 4));
  pending[1].reject(Error("Wrong deployment marker"));
  pending[0].resolve(evidence("a", 300));
  pending[2].resolve(evidence("c", 300));
  await Promise.resolve();
  expect(finished).toBe(false);
  pending[3].resolve(evidence("d", 300));
  await expect(result).rejects.toThrow("Wrong deployment marker");
  expect(seen).toEqual(ips.slice(0, 4)); // no next batch after failure
});
