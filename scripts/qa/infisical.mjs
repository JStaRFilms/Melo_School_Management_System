import fs from 'node:fs';
import path from 'node:path';
import { assertTarget, machineQaProfilePath, parseEnv } from './core.mjs';

const bootstrapKeys = ['QA_INFISICAL_CLIENT_ID', 'QA_INFISICAL_CLIENT_SECRET', 'QA_INFISICAL_PROJECT_ID'];
export const qaInfisicalScope = { environment: 'dev', secretPath: '/qa', includeImports: false, expandSecretReferences: false };

export function qaBootstrapPath(env, homedir) {
  return path.join(path.dirname(machineQaProfilePath(env, homedir)), 'qa-infisical.env');
}

export function readQaBootstrap({ env, homedir, local = {} }) {
  const readIfPresent = filename => fs.existsSync(filename) ? parseEnv(fs.readFileSync(filename, 'utf8')) : {};
  const from = values => Object.fromEntries(bootstrapKeys.filter(key => values[key]?.trim()).map(key => [key, values[key]]));
  const credentials = { ...from(readIfPresent(qaBootstrapPath(env, homedir))), ...from(local), ...from(env) };
  if (bootstrapKeys.every(key => credentials[key])) return { credentials };

  const cache = readIfPresent(machineQaProfilePath(env, homedir));
  const cachedCredentials = from(cache);
  const combined = { ...cachedCredentials, ...credentials };
  if (!bootstrapKeys.every(key => combined[key])) return null;
  assertTarget(cache, 'Cached QA profile', true);
  return { credentials: combined, fromCache: true };
}

export async function connectQaInfisical(credentials, client) {
  if (!client) {
    const { InfisicalSDK } = await import('@infisical/sdk');
    client = new InfisicalSDK({ siteUrl: 'https://app.infisical.com' });
  }
  await client.auth().universalAuth.login({
    clientId: credentials.QA_INFISICAL_CLIENT_ID,
    clientSecret: credentials.QA_INFISICAL_CLIENT_SECRET,
  });
  return client.secrets();
}
