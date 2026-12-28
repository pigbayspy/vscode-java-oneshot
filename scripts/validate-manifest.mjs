import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isImplicitActivationEvent } from './activation-events.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const errors = [];
const requireNative = process.argv.includes('--require-native');
const requireBuild = process.argv.includes('--require-build');

function assert(condition, message) {
  if (!condition) errors.push(message);
}

function duplicates(items) {
  const seen = new Set();
  const repeated = new Set();
  for (const item of items) {
    if (seen.has(item)) repeated.add(item);
    seen.add(item);
  }
  return [...repeated];
}

assert(manifest.main === './dist/extension.js', 'The extension must have one bootstrap entry.');
assert(manifest.engines.vscode === '^1.106.0', 'Unexpected VS Code engine baseline.');
assert(!manifest.extensionPack, 'extensionPack must not be present.');
assert(!manifest.extensionDependencies, 'extensionDependencies must not be present.');
assert(!manifest.contributes?.commands?.some((item) => item.command === 'java-oneshot.helloWorld'), 'Scaffold command remains.');
assert(manifest.activationEvents.length === new Set(manifest.activationEvents).size, 'Duplicate activation events.');
for (const event of manifest.activationEvents) {
  assert(
    !isImplicitActivationEvent(event, manifest.contributes),
    `Activation event is generated from contributions: ${event}`,
  );
}
for (const event of [
  'onCommand:_java.templateVariables',
  'onCommand:_java.metadataFilesGeneration',
  'onCommand:JavaDebug.SpecifyProgramArgs',
  'onCommand:JavaDebug.PickJavaProcess',
  'onCommand:_gradle.onWillImporterConnect',
  'onCommand:_java.project.open',
  'onWebviewPanel:java.overview',
  'onWebviewPanel:java.gettingStarted',
  'onWebviewPanel:java.extGuide',
  'onWebviewPanel:java.welcome',
  'onWebviewPanel:java.installJdk',
  'onWebviewPanel:java.projectSettings',
]) {
  assert(manifest.activationEvents.includes(event), `Required explicit activation event is missing: ${event}`);
}

const commands = manifest.contributes?.commands ?? [];
for (const id of duplicates(commands.map((item) => item.command))) {
  errors.push(`Duplicate command: ${id}`);
}
const properties = (manifest.contributes?.configuration ?? []).flatMap(
  (section) => Object.keys(section.properties ?? {}),
);
for (const id of duplicates(properties)) errors.push(`Duplicate configuration: ${id}`);
for (const item of duplicates(manifest.contributes?.javaExtensions ?? [])) {
  errors.push(`Duplicate JDT LS extension: ${item}`);
}
assert((manifest.contributes?.javaExtensions ?? []).length === 39, 'Expected 39 JDT LS plugin entries.');

const resources = [manifest.icon];
for (const item of manifest.contributes?.languages ?? []) resources.push(item.configuration);
for (const key of ['grammars', 'snippets']) {
  for (const item of manifest.contributes?.[key] ?? []) resources.push(item.path);
}
for (const item of manifest.contributes?.jsonValidation ?? []) {
  if (item.url && !/^https?:/.test(item.url)) resources.push(item.url);
}
for (const item of manifest.contributes?.commands ?? []) {
  if (typeof item.icon === 'string') resources.push(item.icon);
  else if (item.icon && typeof item.icon === 'object') resources.push(item.icon.light, item.icon.dark);
}
for (const item of Object.values(manifest.contributes?.icons ?? {})) {
  resources.push(item.default?.fontPath);
}
for (const key of ['views', 'viewsContainers']) {
  for (const group of Object.values(manifest.contributes?.[key] ?? {})) {
    for (const item of group) resources.push(item.icon);
  }
}
for (const walkthrough of manifest.contributes?.walkthroughs ?? []) {
  for (const step of walkthrough.steps ?? []) {
    for (const key of ['markdown', 'svg', 'image']) {
      const media = step.media?.[key];
      if (typeof media === 'string') resources.push(media);
      else if (media && typeof media === 'object') resources.push(...Object.values(media));
    }
  }
}
for (const key of ['chatSkills', 'chatInstructions']) {
  for (const item of manifest.contributes?.[key] ?? []) {
    for (const pathKey of ['path', 'file']) resources.push(item[pathKey]);
  }
}
for (const resource of resources.filter((value) => typeof value === 'string' && !value.startsWith('$('))) {
  assert(existsSync(path.join(root, resource)), `Missing contributed resource: ${resource}`);
}
if (requireBuild) {
  const outputs = [
    'dist/extension.js',
    'modules/language/dist/extension.js',
    'modules/debug/dist/extension.js',
    'modules/test/dist/extension.bundle.js',
    'modules/maven/dist/extension.js',
    'modules/gradle/dist/index.js',
    'modules/project/dist/extension.bundle.js',
    'modules/help/out/extension.js',
    'modules/spring/dist/extension.js',
    'modules/spring-initializr/dist/extension.js',
    'modules/spring-dashboard/dist/extension.js',
  ];
  for (const output of outputs) assert(existsSync(path.join(root, output)), `Missing frontend output: ${output}`);
}
if (requireNative) {
  for (const plugin of manifest.contributes?.javaExtensions ?? []) {
    assert(existsSync(path.join(root, plugin)), `Missing native plugin: ${plugin}`);
  }
  const requiredFiles = [
    'modules/language/server/config_win/config.ini',
    'modules/test/server/com.microsoft.java.test.runner-jar-with-dependencies.jar',
    'modules/test/server/jacocoagent.jar',
    'modules/gradle/lib/gradle-server.jar',
    'modules/gradle/lib/gradle-server.bat',
    'modules/gradle/server/plugins/init.gradle',
    'modules/spring-dashboard/lib/java-extension.jar',
    'native/artifacts.json',
  ];
  for (const file of requiredFiles) assert(existsSync(path.join(root, file)), `Missing native runtime file: ${file}`);
  const artifactManifestPath = path.join(root, 'native', 'artifacts.json');
  if (existsSync(artifactManifestPath)) {
    const artifactManifest = JSON.parse(readFileSync(artifactManifestPath, 'utf8'));
    for (const [file, expectedHash] of Object.entries(artifactManifest.artifacts ?? {})) {
      const absolutePath = path.join(root, file);
      assert(existsSync(absolutePath), `Missing checksummed native artifact: ${file}`);
      if (existsSync(absolutePath)) {
        const actualHash = createHash('sha256').update(readFileSync(absolutePath)).digest('hex');
        assert(actualHash === expectedHash, `Native artifact checksum mismatch: ${file}`);
      }
    }
  }
  const launcherDirectory = path.join(root, 'modules', 'language', 'server', 'plugins');
  assert(
    existsSync(launcherDirectory) && readdirSync(launcherDirectory).some((file) => /^org\.eclipse\.equinox\.launcher_.*\.jar$/.test(file)),
    'Missing JDT LS Equinox launcher.',
  );
  const springLsDirectory = path.join(root, 'modules', 'spring', 'language-server');
  const springLaunchers = existsSync(springLsDirectory)
    ? readdirSync(springLsDirectory).filter((file) => file.includes('language-server') && file.endsWith('.jar'))
    : [];
  assert(springLaunchers.length === 1, `Expected one Spring Boot LS launcher, found ${springLaunchers.length}.`);
  const springLibDirectory = path.join(springLsDirectory, 'lib');
  assert(
    existsSync(springLibDirectory) && readdirSync(springLibDirectory).some((file) => file.endsWith('.jar')),
    'Missing Spring Boot LS dependency directory.',
  );
}

function checkNls(value, location = 'package.json') {
  if (Array.isArray(value)) {
    value.forEach((item, index) => checkNls(item, `${location}[${index}]`));
  } else if (value && typeof value === 'object') {
    Object.entries(value).forEach(([key, item]) => checkNls(item, `${location}.${key}`));
  } else if (typeof value === 'string') {
    assert(!/%[A-Za-z][^%]*%/.test(value), `Unresolved NLS token at ${location}: ${value}`);
  }
}
checkNls(manifest.contributes ?? {});

if (errors.length) {
  console.error(errors.map((error) => `- ${error}`).join('\n'));
  process.exit(1);
}
console.log(`Manifest valid: ${commands.length} commands, ${properties.length} settings, ${manifest.contributes.javaExtensions.length} JDT LS plugins.`);
