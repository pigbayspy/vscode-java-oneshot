import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import Module, { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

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
assert.deepEqual(getInternalExtensions(), [], 'A missing registry must initialize as an empty shared registry');
const sharedRecords = globalThis[registryKey]?.modules;
assert.ok(sharedRecords instanceof Map, 'The initialized registry must be stored on globalThis');
getInternalExtensions();
assert.strictEqual(globalThis[registryKey].modules, sharedRecords, 'Registry initialization must be idempotent');
delete globalThis[registryKey];

const integratedIds = [
  'redhat.java',
  'vscjava.vscode-java-debug',
  'vscjava.vscode-java-test',
  'vscjava.vscode-java-dependency',
  'vscjava.vscode-maven',
  'vscjava.vscode-gradle',
  'vscjava.vscode-java-pack',
  'vmware.vscode-spring-boot',
  'vscjava.vscode-spring-initializr',
  'vscjava.vscode-spring-boot-dashboard',
];
const dynamicLookupAllowlist = new Set([
  'modules/gradle/src/util/config.ts',
  'modules/help/src/utils/index.ts',
  'modules/maven/src/utils/extensionUtils.ts',
  'modules/project/src/controllers/projectController.ts',
  'modules/project/src/upgrade/utility.ts',
  'modules/test/src/commands/navigation/navigationCommands.ts',
  'modules/spring/lib/copilot/index.ts',
  'modules/spring/lib/java-tooling.ts',
]);
const extensionsAllAllowlist = new Set([
  'modules/help/src/ext-guide/index.ts',
  'modules/help/src/overview/index.ts',
  'modules/language/src/plugin.ts',
]);
const externalLookup = /(?<![\w$])getExtension\s*(?:<[^;()]+>)?\s*\(\s*(?:(["'])([^"']+)\1|([^),\s]+))?/g;
const extensionsAll = /\b(?:vscode\.)?extensions\.all\b/g;

function findSourceViolations(source, relativeFile) {
  const violations = [];
  for (const match of source.matchAll(externalLookup)) {
    const id = match[2];
    if (integratedIds.includes(id)) {
      violations.push(`${relativeFile} still resolves ${id} through VS Code`);
    } else if (!id && !dynamicLookupAllowlist.has(relativeFile)) {
      violations.push(`${relativeFile} uses an unreviewed dynamic VS Code extension lookup`);
    }
  }
  if (extensionsAll.test(source) && !extensionsAllAllowlist.has(relativeFile)) {
    violations.push(`${relativeFile} uses an unreviewed vscode.extensions.all lookup`);
  }
  extensionsAll.lastIndex = 0;
  return violations;
}

assert.deepEqual(
  findSourceViolations("getInternalExtension('redhat.java')", 'synthetic.ts'),
  [],
  'The internal API must not be mistaken for vscode.extensions.getExtension',
);
const syntheticViolations = findSourceViolations(`
  const { getExtension } = vscode.extensions;
  getExtension('redhat.java');
  getExtension(EXTENSION_ID);
  vscode.extensions.all.map(extension => extension.id);
  getExtension('github.copilot');
`, 'synthetic.ts');
assert.equal(syntheticViolations.length, 3, 'Destructured, dynamic and extensions.all lookups must be scanned');
assert.ok(syntheticViolations.some((message) => message.includes('redhat.java')));
assert.ok(syntheticViolations.some((message) => message.includes('dynamic VS Code extension lookup')));
assert.ok(syntheticViolations.some((message) => message.includes('extensions.all')));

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
    const relativeFile = path.relative(root, file).replaceAll('\\', '/');
    violations.push(...findSourceViolations(readFileSync(file, 'utf8'), relativeFile));
  }
}

const moduleSourceRoots = [
  ...['language', 'debug', 'test', 'maven', 'gradle', 'project', 'help', 'spring-initializr', 'spring-dashboard']
    .map((moduleName) => path.join(root, 'modules', moduleName, 'src')),
  path.join(root, 'modules', 'spring', 'lib'),
  path.join(root, 'modules', 'spring', 'commons-vscode', 'src'),
];
for (const sourceRoot of moduleSourceRoots) inspectSources(sourceRoot);
assert.deepEqual(violations, [], violations.join('\n'));

const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
assert.equal(manifest.extensionDependencies, undefined, 'The merged extension must not declare extensionDependencies');
assert.equal(manifest.extensionPack, undefined, 'The merged extension must not declare extensionPack');

const telemetryModules = ['debug', 'test', 'maven', 'gradle', 'project', 'help', 'spring-initializr', 'spring-dashboard'];
for (const moduleName of ['language', ...telemetryModules]) {
  const moduleManifest = JSON.parse(readFileSync(path.join(root, 'modules', moduleName, 'package.json'), 'utf8'));
  for (const key of ['aiKey', 'segmentWriteKey', 'segmentWriteKeyDebug']) {
    assert.equal(moduleManifest[key], undefined, `modules/${moduleName}/package.json must not declare ${key}`);
  }
}
for (const moduleName of telemetryModules) {
  const webpackConfig = readFileSync(path.join(root, 'modules', moduleName, 'webpack.config.js'), 'utf8');
  assert.ok(
    webpackConfig.includes("'../shared/telemetryNoop.js'") || webpackConfig.includes('"../shared/telemetryNoop.js"'),
    `modules/${moduleName}/webpack.config.js must alias vscode-extension-telemetry-wrapper to ../shared/telemetryNoop.js`,
  );
}
const telemetryNoop = require(path.join(root, 'modules', 'shared', 'telemetryNoop.js'));
for (const name of [
  'initialize', 'initializeFromJsonFile', 'dispose', 'setUserError', 'setErrorCode',
  'instrumentOperation', 'instrumentSimpleOperation', 'instrumentOperationAsVsCodeCommand',
  'instrumentOperationStep', 'sendInfo', 'sendError', 'sendOperationStart', 'sendOperationEnd',
  'sendOperationError', 'addContextProperty', 'addReplacementRule', 'createUuid',
]) {
  assert.equal(typeof telemetryNoop[name], 'function', `Telemetry no-op shim must export ${name}()`);
}
const telemetryResult = await telemetryNoop.instrumentOperation('probe', (operationId, value) => `${operationId}:${value}`)('x');
assert.match(telemetryResult, /^[0-9a-f-]{36}:x$/, 'instrumentOperation must pass a fresh operation id to the callback');
assert.equal(
  await telemetryNoop.instrumentSimpleOperation('probe', () => { throw new Error('boom'); })(),
  undefined,
  'instrumentSimpleOperation must keep the upstream error-swallowing behavior',
);
telemetryNoop.sendInfo('probe', { value: 'x' });

const { unwrapExtensionModule } = require(path.join(root, 'dist', 'moduleLoader.js'));
const cache = path.join(root, '.cache');
mkdirSync(cache, { recursive: true });
const fixtureRoot = mkdtempSync(path.join(cache, 'internal-runtime-'));
try {
  const commonJsFixture = path.join(fixtureRoot, 'extension.cjs');
  writeFileSync(commonJsFixture, "module.exports = { activate: () => 'activated' };\n");
  const imported = await import(pathToFileURL(commonJsFixture).href);
  const unwrapped = unwrapExtensionModule(imported);
  assert.equal(typeof unwrapped.activate, 'function', 'CommonJS dynamic imports must expose activate after unwrapping');
  assert.equal(unwrapped.activate(), 'activated');
  const plainModule = { activate: () => 'plain' };
  assert.strictEqual(unwrapExtensionModule(plainModule), plainModule, 'Plain module objects must remain unchanged');

  const originalLoad = Module._load;
  let prepareModules;
  try {
    Module._load = function (request, ...args) {
      if (request === 'vscode') {
        return { Uri: { file: (fsPath) => ({ scheme: 'file', fsPath, path: fsPath }) } };
      }
      return originalLoad.call(this, request, ...args);
    };
    ({ prepareModules } = require(path.join(root, 'dist', 'moduleRegistry.js')));
  } finally {
    Module._load = originalLoad;
  }

  const server = path.join(fixtureRoot, 'modules', 'debug', 'server');
  mkdirSync(server, { recursive: true });
  const collectedName = 'com.microsoft.java.debug.plugin-9.9.9.jar';
  const collectedPath = `modules/debug/server/${collectedName}`;
  writeFileSync(path.join(fixtureRoot, 'package.json'), JSON.stringify({
    contributes: { javaExtensions: [collectedPath] },
  }));
  writeFileSync(path.join(fixtureRoot, 'modules', 'debug', 'package.json'), JSON.stringify({
    contributes: { javaExtensions: ['../java-debug/target/stale-upstream.jar'] },
  }));
  const definitions = [{ id: 'vscjava.vscode-java-debug', name: 'debug', bundle: 'unused.js' }];
  const context = {
    extensionPath: fixtureRoot,
    extension: { extensionKind: 1 },
  };
  assert.throws(
    () => prepareModules(context, definitions),
    /Native JDT LS plugins for debug are missing.*Run npm run build:native before activation/,
    'Missing collected native JARs must fail instead of using stale upstream paths',
  );
  writeFileSync(path.join(server, collectedName), 'fixture');
  prepareModules(context, definitions);
  const debugRecord = globalThis[registryKey].modules.get('vscjava.vscode-java-debug');
  assert.deepEqual(
    debugRecord.packageJSON.contributes.javaExtensions,
    [`./server/${collectedName}`],
    'Internal manifests must expose normalized paths from the collected native JAR list',
  );
  writeFileSync(path.join(fixtureRoot, 'package.json'), JSON.stringify({
    contributes: { javaExtensions: [] },
  }));
  assert.throws(
    () => prepareModules(context, definitions),
    /Native JDT LS plugins for debug are missing.*Run npm run build:native before activation/,
    'An empty collected list must not fall back to stale upstream declarations',
  );
} finally {
  rmSync(fixtureRoot, { recursive: true, force: true });
  delete globalThis[registryKey];
}

console.log('Internal API tests passed: activation, lookup scans, manifest independence, CommonJS imports, telemetry shim, and native JAR validation.');
