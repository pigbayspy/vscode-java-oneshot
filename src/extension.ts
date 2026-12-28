import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { unwrapExtensionModule } from './moduleLoader';
import {
  clearModules,
  completeModuleActivation,
  failModuleActivation,
  ModuleDefinition,
  prepareModules,
} from './moduleRegistry';

interface ExtensionModule {
  activate(context: vscode.ExtensionContext): unknown | Promise<unknown>;
  deactivate?(): unknown | Promise<unknown>;
}

const moduleDefinitions: ModuleDefinition[] = [
  { id: 'redhat.java', name: 'language', bundle: '../modules/language/dist/extension.js' },
  { id: 'vscjava.vscode-java-dependency', name: 'project', bundle: '../modules/project/dist/extension.bundle.js' },
  { id: 'vscjava.vscode-maven', name: 'maven', bundle: '../modules/maven/dist/extension.js' },
  { id: 'vscjava.vscode-gradle', name: 'gradle', bundle: '../modules/gradle/dist/index.js' },
  { id: 'vscjava.vscode-java-debug', name: 'debug', bundle: '../modules/debug/dist/extension.js' },
  { id: 'vscjava.vscode-java-test', name: 'test', bundle: '../modules/test/dist/extension.bundle.js' },
  { id: 'vscjava.vscode-java-pack', name: 'help', bundle: '../modules/help/out/extension.js' },
  { id: 'vmware.vscode-spring-boot', name: 'spring', bundle: '../modules/spring/dist/extension.js' },
  { id: 'vscjava.vscode-spring-initializr', name: 'spring-initializr', bundle: '../modules/spring-initializr/dist/extension.js' },
  { id: 'vscjava.vscode-spring-boot-dashboard', name: 'spring-dashboard', bundle: '../modules/spring-dashboard/dist/extension.js' },
];

const activeModules = new Map<string, ExtensionModule>();
const moduleApis = new Map<string, unknown>();
let output: vscode.OutputChannel | undefined;

function createModuleContext(
  context: vscode.ExtensionContext,
  definition: ModuleDefinition,
): vscode.ExtensionContext {
  const extensionPath = path.join(context.extensionPath, 'modules', definition.name);
  const extension = Object.create(context.extension) as vscode.Extension<unknown>;
  Object.defineProperties(extension, {
    extensionPath: { value: extensionPath },
    extensionUri: { value: vscode.Uri.file(extensionPath) },
    packageJSON: {
      value: JSON.parse(readFileSync(path.join(extensionPath, 'package.json'), 'utf8')),
    },
  });
  const moduleContext = Object.create(context) as vscode.ExtensionContext;
  Object.defineProperties(moduleContext, {
    extensionPath: { value: extensionPath },
    extensionUri: { value: vscode.Uri.file(extensionPath) },
    extension: { value: extension },
    asAbsolutePath: {
      value: (relativePath: string) => path.join(extensionPath, relativePath),
    },
  });
  return moduleContext;
}

async function activateModule(
  context: vscode.ExtensionContext,
  definition: ModuleDefinition,
): Promise<string | undefined> {
  try {
    output?.appendLine(`[${definition.name}] activating`);
    // Each module retains its own dependency graph and Webpack CommonJS bundle.
    const imported = await import(definition.bundle) as ExtensionModule & { default?: ExtensionModule };
    const module = unwrapExtensionModule(imported);
    const api = await module.activate(createModuleContext(context, definition));
    activeModules.set(definition.name, module);
    moduleApis.set(definition.name, api);
    completeModuleActivation(definition.id, api);
    output?.appendLine(`[${definition.name}] activated`);
    return undefined;
  } catch (error) {
    const activationError = error instanceof Error ? error : new Error(String(error));
    failModuleActivation(definition.id, activationError);
    const message = activationError.stack ?? activationError.message;
    output?.appendLine(`[${definition.name}] activation failed: ${message}`);
    return `${definition.name}: ${message}`;
  }
}

export async function activate(context: vscode.ExtensionContext): Promise<unknown> {
  output = vscode.window.createOutputChannel('Java OneShot');
  context.subscriptions.push(output);
  prepareModules(context, moduleDefinitions);

  // Other modules obtain language APIs through the registry's activation Promise.
  // Once language has settled, independent modules can start without head-of-line blocking.
  const [language, ...remainingModules] = moduleDefinitions;
  const languageFailure = await activateModule(context, language);
  const remainingFailures = await Promise.all(
    remainingModules.map((definition) => activateModule(context, definition)),
  );
  const failures = [languageFailure, ...remainingFailures]
    .filter((failure): failure is string => failure !== undefined);

  if (failures.length > 0) {
    void vscode.window.showErrorMessage(
      `Java OneShot activated with ${failures.length} module failure(s). See the Java OneShot output for details.`,
    );
  }
  return { getModuleApi: <T>(name: string) => moduleApis.get(name) as T | undefined };
}

export async function deactivate(): Promise<void> {
  for (const definition of [...moduleDefinitions].reverse()) {
    const module = activeModules.get(definition.name);
    if (!module?.deactivate) {
      continue;
    }
    try {
      await module.deactivate();
    } catch (error) {
      output?.appendLine(`[${definition.name}] deactivation failed: ${String(error)}`);
    }
  }
  activeModules.clear();
  moduleApis.clear();
  clearModules();
}
