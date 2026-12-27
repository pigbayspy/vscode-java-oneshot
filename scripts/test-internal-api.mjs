import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const {
  getInternalExtension,
  getInternalExtensions,
  isInternalExtension,
} = require(path.join(root, 'modules', 'shared', 'internalApi.js'));

const registryKey = Symbol.for('java-oneshot.module-registry.v1');
const records = new Map();
globalThis[registryKey] = { modules: records };

let resolveLanguage;
const languageRecord = {
  id: 'redhat.java',
  name: 'language',
  extensionPath: '/extensions/java-oneshot/modules/language',
  extensionUri: { scheme: 'file', path: '/extensions/java-oneshot/modules/language' },
  extensionKind: 1,
  packageJSON: { version: '1.60.0' },
  active: false,
  api: undefined,
  activation: new Promise((resolve) => {
    resolveLanguage = resolve;
  }),
};
records.set(languageRecord.id, languageRecord);
records.set('vscjava.vscode-java-test', {
  id: 'vscjava.vscode-java-test',
  name: 'test',
  extensionPath: '/extensions/java-oneshot/modules/test',
  extensionUri: { scheme: 'file', path: '/extensions/java-oneshot/modules/test' },
  extensionKind: 1,
  packageJSON: { version: '0.47.0' },
  active: true,
  api: { registerTestProfile: () => undefined },
  activation: Promise.resolve({ registerTestProfile: () => undefined }),
});

const language = getInternalExtension('redhat.java');
assert.ok(language, 'The internal language module must be discoverable before activation completes');
assert.strictEqual(language, getInternalExtension('redhat.java'), 'Extension identity must be stable');
assert.equal(language.id, 'redhat.java');
assert.equal(language.packageJSON.version, '1.60.0');
assert.equal(language.isActive, false);
assert.equal(getInternalExtensions().length, 2);
assert.equal(isInternalExtension('redhat.java'), true);
assert.equal(isInternalExtension('github.copilot'), false);
assert.equal(getInternalExtension('github.copilot'), undefined);

let activated = false;
const activation = language.activate().then((api) => {
  activated = true;
  return api;
});
await Promise.resolve();
assert.equal(activated, false, 'Activation must wait for module startup');
const languageApi = { serverMode: 'Hybrid', serverReady: async () => true };
languageRecord.api = languageApi;
languageRecord.active = true;
resolveLanguage(languageApi);
assert.strictEqual(await activation, languageApi);
assert.equal(language.isActive, true);
assert.strictEqual(language.exports, languageApi);
assert.equal(getInternalExtension('vscjava.vscode-java-test').isActive, true);
delete globalThis[registryKey];

const integratedIds = [
  'redhat.java',
  'vscjava.vscode-java-debug',
  'vscjava.vscode-java-test',
  'vscjava.vscode-java-dependency',
  'vscjava.vscode-maven',
  'vscjava.vscode-gradle',
  'vscjava.vscode-java-pack',
];
const externalLookup = /(?:vscode\.)?extensions\.getExtension\s*(?:<[^>]+>)?\s*\(\s*["']([^"']+)["']/g;
const violations = [];

function inspectSources(directory) {
  for (const entry of readdirSync(directory)) {
    if (entry === 'node_modules' || entry === 'test' || entry === 'tests') continue;
    const file = path.join(directory, entry);
    if (statSync(file).isDirectory()) {
      inspectSources(file);
      continue;
    }
    if (!/\.[jt]sx?$/.test(entry) || entry.endsWith('.d.ts')) continue;
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(externalLookup)) {
      if (integratedIds.includes(match[1])) {
        violations.push(`${path.relative(root, file)} still resolves ${match[1]} through VS Code`);
      }
    }
  }
}

for (const moduleName of ['language', 'debug', 'test', 'maven', 'gradle', 'project', 'help']) {
  inspectSources(path.join(root, 'modules', moduleName, 'src'));
}
assert.deepEqual(violations, [], violations.join('\n'));

const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
assert.equal(manifest.extensionDependencies, undefined, 'The merged extension must not declare extensionDependencies');
assert.equal(manifest.extensionPack, undefined, 'The merged extension must not declare extensionPack');
console.log('Internal API tests passed: activation, identity, legacy lookup scan, and manifest independence.');
