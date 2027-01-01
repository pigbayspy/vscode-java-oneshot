import * as path from 'node:path';
import * as vscode from 'vscode';
import { BUILD_TIMESTAMP, BUILD_VERSION } from './buildInfo';
import { unwrapExtensionModule } from './moduleLoader';
import {
  clearServices,
  completeServiceActivation,
  failServiceActivation,
  prepareServices,
  ServiceDefinition,
} from './serviceRegistry';

interface ServiceModule {
  activate(context: vscode.ExtensionContext): unknown | Promise<unknown>;
  deactivate?(): unknown | Promise<unknown>;
}

const serviceDefinitions: ServiceDefinition[] = [
  { name: 'language', bundle: '../modules/language/dist/extension.js' },
  { name: 'project', bundle: '../modules/project/dist/extension.bundle.js' },
  { name: 'maven', bundle: '../modules/maven/dist/extension.js' },
  { name: 'gradle', bundle: '../modules/gradle/dist/index.js' },
  { name: 'debug', bundle: '../modules/debug/dist/extension.js' },
  { name: 'test', bundle: '../modules/test/dist/extension.bundle.js' },
  { name: 'help', bundle: '../modules/help/out/extension.js' },
  { name: 'spring', bundle: '../modules/spring/dist/extension.js' },
  { name: 'spring-initializr', bundle: '../modules/spring-initializr/dist/extension.js' },
  { name: 'spring-dashboard', bundle: '../modules/spring-dashboard/dist/extension.js' },
];

const activeServices = new Map<string, ServiceModule>();
let output: vscode.OutputChannel | undefined;

function createServiceContext(
  context: vscode.ExtensionContext,
  definition: ServiceDefinition,
): vscode.ExtensionContext {
  const extensionPath = path.join(context.extensionPath, 'modules', definition.name);
  const serviceContext = Object.create(context) as vscode.ExtensionContext;
  Object.defineProperties(serviceContext, {
    extensionPath: { value: extensionPath },
    extensionUri: { value: vscode.Uri.file(extensionPath) },
    asAbsolutePath: {
      value: (relativePath: string) => path.join(extensionPath, relativePath),
    },
  });
  return serviceContext;
}

async function activateService(
  context: vscode.ExtensionContext,
  definition: ServiceDefinition,
): Promise<string | undefined> {
  try {
    output?.appendLine(`[${definition.name}] activating`);
    // Keep independent dependency graphs in their own CommonJS bundles.
    const imported = await import(definition.bundle) as ServiceModule & { default?: ServiceModule };
    const service = unwrapExtensionModule(imported);
    const api = await service.activate(createServiceContext(context, definition));
    activeServices.set(definition.name, service);
    completeServiceActivation(definition.name, api);
    output?.appendLine(`[${definition.name}] activated`);
    return undefined;
  } catch (error) {
    const activationError = error instanceof Error ? error : new Error(String(error));
    failServiceActivation(definition.name, activationError);
    const message = activationError.stack ?? activationError.message;
    output?.appendLine(`[${definition.name}] activation failed: ${message}`);
    return `${definition.name}: ${message}`;
  }
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  output = vscode.window.createOutputChannel('Java OneShot');
  context.subscriptions.push(output);
  output.appendLine(`Java OneShot version: ${BUILD_VERSION}`);
  output.appendLine(`Java OneShot build time: ${BUILD_TIMESTAMP}`);
  output.appendLine(`Java OneShot extension path: ${context.extensionPath}`);
  prepareServices(context, serviceDefinitions);

  // Language is the shared foundation. Once it has settled, independent
  // services start concurrently and consumers await their ready promises.
  const [language, ...remainingServices] = serviceDefinitions;
  const languageFailure = await activateService(context, language);
  const remainingFailures = await Promise.all(
    remainingServices.map((definition) => activateService(context, definition)),
  );
  const failures = [languageFailure, ...remainingFailures]
    .filter((failure): failure is string => failure !== undefined);

  if (failures.length > 0) {
    void vscode.window.showErrorMessage(
      `Java OneShot activated with ${failures.length} service failure(s). See the Java OneShot output for details.`,
    );
  }
}

export async function deactivate(): Promise<void> {
  for (const definition of [...serviceDefinitions].reverse()) {
    const service = activeServices.get(definition.name);
    if (!service?.deactivate) {
      continue;
    }
    try {
      await service.deactivate();
    } catch (error) {
      output?.appendLine(`[${definition.name}] deactivation failed: ${String(error)}`);
    }
  }
  activeServices.clear();
  clearServices();
}
