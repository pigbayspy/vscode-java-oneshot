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
const { getService, getRequiredServiceApi } = require(path.join(root, 'modules', 'shared', 'services.js'));

const registryKey = Symbol.for('java-oneshot.service-registry.v1');
const records = new Map();
globalThis[registryKey] = { services: records };

let resolveLanguage;
const languageApi = { serverMode: 'Hybrid', serverReady: async () => true };
const languageRecord = {
  name: 'language',
  rootPath: '/extensions/java-oneshot/modules/language',
  manifest: { version: '1.60.0' },
  active: false,
  api: undefined,
  activation: new Promise((resolve) => {
    resolveLanguage = resolve;
  }),
};
records.set('language', languageRecord);
records.set('test', {
  name: 'test',
  rootPath: '/extensions/java-oneshot/modules/test',
  manifest: { version: '0.47.0' },
  active: true,
  api: { registerTestProfile: () => undefined },
  activation: Promise.resolve({ registerTestProfile: () => undefined }),
});

const language = getService('language');
assert.strictEqual(language, getService('language'), 'Service identity must be stable');
assert.equal(language.name, 'language');
assert.equal(language.rootPath, '/extensions/java-oneshot/modules/language');
assert.equal(language.manifest.version, '1.60.0');
assert.equal(language.active, false);
assert.equal(language.api, undefined);
assert.throws(() => getRequiredServiceApi('language'), /Java OneShot service is not active or did not export an API: language/);
assert.throws(() => getService('github.copilot'), /Java OneShot service is not registered: github.copilot/);

let activated = false;
const activation = language.ready.then((api) => {
  activated = true;
  return api;
});
await Promise.resolve();
assert.equal(activated, false, 'Consumers must wait for service startup');
languageRecord.api = languageApi;
languageRecord.active = true;
resolveLanguage(languageApi);
assert.strictEqual(await activation, languageApi);
assert.strictEqual(getRequiredServiceApi('language'), languageApi);
assert.equal(language.active, true);
assert.strictEqual(language.api, languageApi);
assert.equal(getService('test').active, true);
assert.equal(typeof getService('test').api.registerTestProfile, 'function');

delete globalThis[registryKey];
assert.throws(() => getService('language'), /Java OneShot service is not registered/);
const sharedRecords = globalThis[registryKey]?.services;
assert.ok(sharedRecords instanceof Map, 'A missing registry must initialize a shared service map');
assert.throws(() => getService('language'), /Java OneShot service is not registered/);
assert.strictEqual(globalThis[registryKey].services, sharedRecords, 'Registry initialization must be idempotent');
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
  'modules/help/src/utils/index.ts',
  'modules/maven/src/utils/extensionUtils.ts',
  'modules/project/src/controllers/projectController.ts',
  'modules/project/src/upgrade/utility.ts',
  'modules/test/src/commands/navigation/navigationCommands.ts',
  'modules/spring/lib/copilot/index.ts',
]);
const extensionsAllAllowlist = new Set([
  'modules/help/src/ext-guide/index.ts',
  'modules/help/src/overview/index.ts',
  'modules/language/src/plugin.ts',
]);
const externalLookup = /(?<![\w$])getExtension\s*(?:<[^;()]+>)?\s*\(\s*(?:(["'])([^"']+)\1|([^),\s]+))?/g;
const extensionsAll = /\b(?:vscode\.)?extensions\.all\b/g;
const removedCompatibility = /getInternalExtension|getInternalExtensions|isInternalExtension|shared\/internalApi|java-oneshot\.module-registry/g;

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
  if (removedCompatibility.test(source)) {
    violations.push(`${relativeFile} still uses the removed extension compatibility API`);
  }
  removedCompatibility.lastIndex = 0;
  return violations;
}

assert.deepEqual(
  findSourceViolations("getService('language')", 'synthetic.ts'),
  [],
  'The service accessor must not be mistaken for a VS Code extension lookup',
);
assert.equal(
  findSourceViolations("getInternalExtension('redhat.java')", 'synthetic.ts').length,
  1,
  'The removed compatibility API must be rejected',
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
  path.join(root, 'src'),
];
for (const sourceRoot of moduleSourceRoots) inspectSources(sourceRoot);
assert.deepEqual(violations, [], violations.join('\n'));

const extensionEntry = readFileSync(path.join(root, 'src', 'extension.ts'), 'utf8');
assert.ok(
  !extensionEntry.includes('Object.create(context.extension)'),
  'Services must share the real Java OneShot extension identity instead of synthetic Extension objects',
);

const springLaunchUtil = readFileSync(
  path.join(root, 'modules', 'spring', 'commons-vscode', 'src', 'launch-util.ts'),
  'utf8',
);
for (const settingRead of [
  "javaConfig.get<string>('jdt.ls.java.home')",
  "'configuration.runtimes'",
  "javaConfig.get<string>('home')",
]) {
  assert.ok(springLaunchUtil.includes(settingRead), `Spring JVM discovery must read ${settingRead}`);
}
assert.ok(
  !springLaunchUtil.includes("Couldn't locate java in $JAVA_HOME or $PATH"),
  'Missing JVMs must throw instead of showing a module-local popup and returning an empty client',
);
assert.ok(
  !springLaunchUtil.includes('window.showErrorMessage("Error trying to find JVM:'),
  'JVM discovery errors must be reported once by the root extension',
);
assert.ok(
  springLaunchUtil.includes("throw new Error(\"Couldn't locate a Java runtime"),
  'Missing JVMs must abort Spring activation before a client is constructed',
);
const javaHomeResolution = springLaunchUtil.slice(
  springLaunchUtil.indexOf('const javaHome ='),
  springLaunchUtil.indexOf('let jvm: JVM;'),
);
assert.ok(
  javaHomeResolution.indexOf('getSpringUserDefinedJavaHome') < javaHomeResolution.indexOf('getJdtUserDefinedJavaHome')
    && javaHomeResolution.indexOf('getJdtUserDefinedJavaHome') < javaHomeResolution.indexOf('findJdtEmbeddedJRE'),
  'Explicit user Java settings must take precedence over the embedded runtime',
);

const outputChannelNames = new Map([
  ['modules/language/src/extension.ts', 'Java OneShot: Language'],
  ['modules/language/src/standardLanguageClient.ts', 'Java OneShot: Language'],
  ['modules/language/src/syntaxLanguageClient.ts', 'Java OneShot: Language (Syntax Server)'],
  ['modules/maven/src/mavenOutputChannel.ts', 'Java OneShot: Maven'],
  ['modules/maven/src/explorer/model/MavenProject.ts', 'Java OneShot: Maven'],
  ['modules/gradle/src/Extension.ts', 'Java OneShot: Gradle'],
  ['modules/gradle/src/bs/BuildServerController.ts', 'Java OneShot: Gradle Build Server (Build)'],
  ['modules/gradle/src/server/GradleServer.ts', 'Java OneShot: Gradle'],
  ['modules/spring/lib/copilot/index.ts', 'Java OneShot: Spring AI'],
  ['modules/spring/commons-vscode/src/launch-util.ts', 'Java OneShot: Spring Language Server'],
  ['modules/test/src/provider/testSourceProvider.ts', 'Java OneShot: Test Source'],
  ['modules/help/src/daemon/clientLog/logWatcher.ts', 'The Java OneShot: Language server crashed and will restart.'],
]);
for (const [relativeFile, channelName] of outputChannelNames) {
  const source = readFileSync(path.join(root, ...relativeFile.split('/')), 'utf8');
  assert.ok(source.includes(channelName), `${relativeFile} must use ${channelName}`);
}
const gradleBuildServerSource = readFileSync(
  path.join(root, 'modules', 'gradle', 'src', 'bs', 'BuildServerController.ts'),
  'utf8',
);
assert.ok(
  gradleBuildServerSource.includes('Java OneShot: Gradle Build Server (Log)'),
  'Gradle build server log output must use the unified display name',
);

const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
assert.equal(manifest.extensionDependencies, undefined, 'The merged extension must not declare extensionDependencies');
assert.equal(manifest.extensionPack, undefined, 'The merged extension must not declare extensionPack');

const telemetryModules = ['debug', 'test', 'maven', 'gradle', 'project', 'help', 'spring-initializr', 'spring-dashboard'];
for (const moduleName of ['language', 'spring', ...telemetryModules]) {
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
const fixtureRoot = mkdtempSync(path.join(cache, 'service-runtime-'));
try {
  const commonJsFixture = path.join(fixtureRoot, 'extension.cjs');
  writeFileSync(commonJsFixture, "module.exports = { activate: () => 'activated' };\n");
  const imported = await import(pathToFileURL(commonJsFixture).href);
  const unwrapped = unwrapExtensionModule(imported);
  assert.equal(typeof unwrapped.activate, 'function', 'CommonJS dynamic imports must expose activate after unwrapping');
  assert.equal(unwrapped.activate(), 'activated');
  const plainModule = { activate: () => 'plain' };
  assert.strictEqual(unwrapExtensionModule(plainModule), plainModule, 'Plain module objects must remain unchanged');
  const mixedModule = {
    activate: () => 'named',
    deactivate: () => 'named-deactivated',
    default: {
      activate: () => 'default',
      deactivate: () => 'default-deactivated',
    },
  };
  const unwrappedMixed = unwrapExtensionModule(mixedModule);
  assert.strictEqual(unwrappedMixed, mixedModule, 'Named activate exports must take precedence over default');
  assert.equal(unwrappedMixed.activate(), 'named');
  assert.equal(unwrappedMixed.deactivate(), 'named-deactivated', 'Named module lifecycle methods must be preserved');

  const originalLoad = Module._load;
  let prepareServices;
  let completeServiceActivation;
  let failServiceActivation;
  let clearServices;
  try {
    Module._load = function (request, ...args) {
      if (request === 'vscode') {
        return { Uri: { file: (fsPath) => ({ scheme: 'file', fsPath, path: fsPath }) } };
      }
      return originalLoad.call(this, request, ...args);
    };
    ({
      prepareServices,
      completeServiceActivation,
      failServiceActivation,
      clearServices,
    } = require(path.join(root, 'dist', 'serviceRegistry.js')));
  } finally {
    Module._load = originalLoad;
  }

  for (const [name, version] of [['language', '1.60.0'], ['test', '0.47.0']]) {
    const moduleRoot = path.join(fixtureRoot, 'modules', name);
    mkdirSync(moduleRoot, { recursive: true });
    writeFileSync(path.join(moduleRoot, 'package.json'), JSON.stringify({ version }));
  }
  const definitions = [
    { name: 'language', bundle: 'unused.js' },
    { name: 'test', bundle: 'unused.js' },
  ];
  prepareServices({ extensionPath: fixtureRoot }, definitions);

  const languageService = getService('language');
  const testService = getService('test');
  assert.equal(languageService.rootPath, path.join(fixtureRoot, 'modules', 'language'));
  assert.equal(languageService.manifest.version, '1.60.0');
  assert.equal(testService.manifest.version, '0.47.0');
  assert.equal(languageService.active, false);
  assert.equal(testService.active, false);

  completeServiceActivation('language', languageApi);
  assert.strictEqual(await languageService.ready, languageApi);
  assert.strictEqual(languageService.api, languageApi);
  assert.equal(languageService.active, true);

  const testFailure = new Error('test activation failed');
  failServiceActivation('test', testFailure);
  await assert.rejects(testService.ready, /test activation failed/);
  assert.equal(testService.active, false);
  assert.equal(languageService.active, true, 'One service failure must not reset other services');

  clearServices();
  assert.throws(() => getService('language'), /Java OneShot service is not registered/);
} finally {
  rmSync(fixtureRoot, { recursive: true, force: true });
  delete globalThis[registryKey];
}

console.log('Internal service tests passed: lifecycle, lookup scans, manifest independence, shared identity, CommonJS imports, and telemetry shim.');
