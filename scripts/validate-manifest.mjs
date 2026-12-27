import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const errors = [];
const requireNative = process.argv.includes('--require-native');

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
assert((manifest.contributes?.javaExtensions ?? []).length === 34, 'Expected 34 JDT LS plugin entries.');

const resources = [manifest.icon];
for (const item of manifest.contributes?.languages ?? []) resources.push(item.configuration);
for (const key of ['grammars', 'snippets']) {
  for (const item of manifest.contributes?.[key] ?? []) resources.push(item.path);
}
for (const item of manifest.contributes?.jsonValidation ?? []) {
  if (item.url && !/^https?:/.test(item.url)) resources.push(item.url);
}
for (const item of manifest.contributes?.commands ?? []) {
  if (item.icon && typeof item.icon === 'object') resources.push(item.icon.light, item.icon.dark);
}
for (const group of Object.values(manifest.contributes?.viewsContainers ?? {})) {
  for (const item of group) resources.push(item.icon);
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
if (requireNative) {
  for (const plugin of manifest.contributes?.javaExtensions ?? []) {
    assert(existsSync(path.join(root, plugin)), `Missing native plugin: ${plugin}`);
  }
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
