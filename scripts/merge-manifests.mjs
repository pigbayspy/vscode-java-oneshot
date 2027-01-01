import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isImplicitActivationEvent } from './activation-events.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifestPath = path.join(root, 'package.json');
const currentManifestText = readFileSync(manifestPath, 'utf8');
const currentManifest = JSON.parse(currentManifestText);
const moduleNames = [
  'language', 'debug', 'test', 'maven', 'gradle', 'project', 'help',
  'spring', 'spring-initializr', 'spring-dashboard', 'spring-help',
];
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const stable = (value) => JSON.stringify(value);

function localize(value, nls, moduleName) {
  if (Array.isArray(value)) {
    return value.map((item) => localize(item, nls, moduleName));
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, localize(item, nls, moduleName)]),
    );
  }
  if (typeof value !== 'string') {
    return value;
  }
  const hasEncodedUri = /%[0-9A-Fa-f]{2}/.test(value);
  return value.replace(/%([^%\s]+)%/g, (match, key) => {
    if (key in nls) return nls[key];
    // Percent-encoded command arguments (for example %5B and %22) are not NLS tokens.
    if (hasEncodedUri) return match;
    throw new Error(`Missing NLS key ${key} in ${moduleName}: ${match}`);
  });
}

function asset(moduleName, value) {
  if (typeof value !== 'string' || /^(https?:|command:|\$\(|#)/.test(value)) {
    return value;
  }
  return `modules/${moduleName}/${value.replace(/^\.\//, '')}`.replaceAll('\\', '/');
}

function rewriteResources(moduleName, key, contribution) {
  const items = structuredClone(contribution);
  if (key === 'languages') {
    for (const item of items) {
      if (item.configuration) item.configuration = asset(moduleName, item.configuration);
    }
  } else if (key === 'grammars' || key === 'snippets') {
    for (const item of items) {
      if (item.path) item.path = asset(moduleName, item.path);
    }
  } else if (key === 'jsonValidation') {
    for (const item of items) {
      if (item.url && !/^https?:/.test(item.url)) item.url = asset(moduleName, item.url);
    }
  } else if (key === 'commands') {
    for (const item of items) {
      if (typeof item.icon === 'string' && !item.icon.startsWith('$(')) {
        item.icon = asset(moduleName, item.icon);
      } else if (item.icon && typeof item.icon === 'object') {
        if (item.icon.light) item.icon.light = asset(moduleName, item.icon.light);
        if (item.icon.dark) item.icon.dark = asset(moduleName, item.icon.dark);
      }
    }
  } else if (key === 'icons') {
    for (const item of Object.values(items)) {
      if (item.default?.fontPath) item.default.fontPath = asset(moduleName, item.default.fontPath);
    }
  } else if (key === 'views') {
    for (const group of Object.values(items)) {
      for (const item of group) {
        if (item.icon) item.icon = asset(moduleName, item.icon);
      }
    }
  } else if (key === 'viewsContainers') {
    for (const group of Object.values(items)) {
      for (const item of group) {
        if (item.icon) item.icon = asset(moduleName, item.icon);
      }
    }
  } else if (key === 'walkthroughs') {
    for (const walkthrough of items) {
      for (const step of walkthrough.steps ?? []) {
        for (const mediaKey of ['markdown', 'svg', 'image']) {
          const media = step.media?.[mediaKey];
          if (typeof media === 'string') {
            step.media[mediaKey] = asset(moduleName, media);
          } else if (media && typeof media === 'object') {
            for (const variant of Object.keys(media)) {
              media[variant] = asset(moduleName, media[variant]);
            }
          }
        }
      }
    }
  } else if (key === 'chatSkills' || key === 'chatInstructions') {
    for (const item of items) {
      for (const pathKey of ['path', 'file', 'content']) {
        if (typeof item[pathKey] === 'string' && item[pathKey].startsWith('.')) {
          item[pathKey] = asset(moduleName, item[pathKey]);
        }
      }
    }
  }
  return items;
}

function deduplicate(items) {
  const seen = new Set();
  return items.filter((item) => {
    const key = stable(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const manifests = moduleNames.map((name) => ({
  name,
  manifest: readJson(path.join(root, 'modules', name, 'package.json')),
  nls: existsSync(path.join(root, 'modules', name, 'package.nls.json'))
    ? readJson(path.join(root, 'modules', name, 'package.nls.json'))
    : {},
}));

const merged = {
  name: 'java-oneshot',
  displayName: 'Java OneShot',
  description: 'All-in-one Java and Spring Boot language, debugging, testing, Maven and Gradle support for VS Code.',
  version: '0.0.2',
  publisher: 'local',
  private: true,
  icon: 'modules/help/logo.png',
  engines: {
    vscode: '^1.106.0',
    node: '20 || >=22',
  },
  categories: deduplicate(manifests.flatMap(({ manifest }) => manifest.categories ?? []))
    .filter((category) => category !== 'Extension Packs'),
  keywords: deduplicate(manifests.flatMap(({ manifest }) => manifest.keywords ?? [])),
  capabilities: {
    virtualWorkspaces: false,
    untrustedWorkspaces: {
      supported: 'limited',
      restrictedConfigurations: deduplicate(manifests.flatMap(
        ({ manifest }) => manifest.capabilities?.untrustedWorkspaces?.restrictedConfigurations ?? [],
      )),
    },
  },
  workspaceTrust: {
    request: 'onDemand',
    description: 'Java OneShot may require workspace trust to build, run and debug Java code.',
  },
  activationEvents: deduplicate(manifests.flatMap(({ manifest }) => manifest.activationEvents ?? [])),
  main: './dist/extension.js',
  contributes: {},
  scripts: {
    'vscode:prepublish': 'npm run compile',
    compile: 'npm run compile:bootstrap && npm run compile:modules',
    'compile:bootstrap': 'node scripts/generate-build-info.mjs && tsc -p ./',
    'compile:modules': 'node scripts/build-modules.mjs',
    'build:native': 'node scripts/build-native.mjs',
    'check:manifest': 'node scripts/merge-manifests.mjs --check',
    'validate:native': 'node scripts/validate-manifest.mjs --require-native',
    watch: 'tsc -watch -p ./',
    lint: 'eslint src scripts',
    'lint:fix': 'eslint src scripts --fix',
    'test:internal': 'npm run compile:bootstrap && node scripts/test-internal-api.mjs',
    'validate:manifest': 'node scripts/validate-manifest.mjs',
    'validate:build': 'node scripts/validate-manifest.mjs --require-build',
    'package:vsix': 'node modules/gradle/node_modules/@vscode/vsce/vsce package --no-dependencies',
  },
  devDependencies: {
    '@eslint/js': '^10.0.1',
    '@types/node': '^22.10.2',
    '@types/vscode': '^1.106.0',
    eslint: '^10.17.0',
    typescript: '^5.7.2',
    'typescript-eslint': '^8.77.0',
  },
};

const collectedJavaExtensions = currentManifest.contributes?.javaExtensions;
if (!Array.isArray(collectedJavaExtensions)) {
  throw new Error('Missing collected contributes.javaExtensions. Run node scripts/build-native.mjs --only= first.');
}

const propertyOwners = new Map();
for (const { name, manifest, nls } of manifests) {
  for (const [key, rawContribution] of Object.entries(manifest.contributes ?? {})) {
    // Native collection owns this list: upstream paths are build-time hints only.
    if (key === 'javaExtensions') {
      // Retain the established key position to avoid noisy whole-list diffs.
      merged.contributes.javaExtensions ??= structuredClone(collectedJavaExtensions);
      continue;
    }
    const localized = localize(rawContribution, nls, name);
    const contribution = rewriteResources(name, key, localized);
    if (key === 'configuration') {
      const sections = Array.isArray(contribution) ? contribution : [contribution];
      for (const section of sections) {
        for (const property of Object.keys(section.properties ?? {})) {
          const owner = propertyOwners.get(property);
          if (owner && owner !== name) {
            throw new Error(`Duplicate configuration ${property}: ${owner}, ${name}`);
          }
          propertyOwners.set(property, name);
        }
      }
      merged.contributes.configuration ??= [];
      merged.contributes.configuration.push(...sections);
    } else if (Array.isArray(contribution)) {
      merged.contributes[key] ??= [];
      merged.contributes[key].push(...contribution);
    } else if (contribution && typeof contribution === 'object') {
      merged.contributes[key] ??= {};
      for (const [nestedKey, nestedValue] of Object.entries(contribution)) {
        if (Array.isArray(nestedValue)) {
          merged.contributes[key][nestedKey] ??= [];
          merged.contributes[key][nestedKey].push(...nestedValue);
        } else if (nestedValue && typeof nestedValue === 'object') {
          merged.contributes[key][nestedKey] = {
            ...merged.contributes[key][nestedKey],
            ...nestedValue,
          };
        } else if (!(nestedKey in merged.contributes[key])) {
          merged.contributes[key][nestedKey] = nestedValue;
        }
      }
    }
  }
}

merged.contributes.javaExtensions ??= structuredClone(collectedJavaExtensions);

for (const [key, value] of Object.entries(merged.contributes)) {
  if (Array.isArray(value)) {
    merged.contributes[key] = deduplicate(value);
  } else if (value && typeof value === 'object') {
    for (const [nestedKey, nestedValue] of Object.entries(value)) {
      if (Array.isArray(nestedValue)) value[nestedKey] = deduplicate(nestedValue);
    }
  }
}

merged.activationEvents = merged.activationEvents.filter(
  (event) => !isImplicitActivationEvent(event, merged.contributes),
);

delete merged.extensionPack;
delete merged.extensionDependencies;

const newline = currentManifestText.includes('\r\n') ? '\r\n' : '\n';
const output = `${JSON.stringify(merged, null, 2).replaceAll('\n', newline)}${newline}`;
if (process.argv.includes('--check')) {
  if (currentManifestText !== output) {
    console.error('package.json is out of sync with module manifests. Run node scripts/merge-manifests.mjs.');
    process.exitCode = 1;
  } else {
    console.log('Merged manifest is up to date.');
  }
} else {
  if (currentManifestText !== output) writeFileSync(manifestPath, output);
  console.log(`Merged ${moduleNames.length} manifests, ${propertyOwners.size} configuration properties and ${merged.contributes.javaExtensions.length} JDT LS extensions.`);
}
