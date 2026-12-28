import { existsSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';

export interface ModuleDefinition {
  id: string;
  name: string;
  bundle: string;
}

interface ModuleRecord {
  id: string;
  name: string;
  extensionPath: string;
  extensionUri: vscode.Uri;
  extensionKind: vscode.ExtensionKind;
  packageJSON: unknown;
  api?: unknown;
  active: boolean;
  activation: Promise<unknown>;
  resolve: (api: unknown) => void;
  reject: (error: Error) => void;
}

interface RegistryState {
  modules: Map<string, ModuleRecord>;
}

const registryKey = Symbol.for('java-oneshot.module-registry.v1');

function getRegistry(): RegistryState {
  const host = globalThis as typeof globalThis & { [registryKey]?: RegistryState };
  if (!host[registryKey]) {
    host[registryKey] = { modules: new Map() };
  }
  return host[registryKey];
}

export function prepareModules(
  context: vscode.ExtensionContext,
  definitions: readonly ModuleDefinition[],
): void {
  const registry = getRegistry();
  registry.modules.clear();
  const rootManifest = JSON.parse(readFileSync(path.join(context.extensionPath, 'package.json'), 'utf8')) as {
    contributes?: { javaExtensions?: string[] };
  };
  const collectedPlugins = rootManifest.contributes?.javaExtensions ?? [];

  for (const definition of definitions) {
    let resolve!: (api: unknown) => void;
    let reject!: (error: Error) => void;
    const activation = new Promise<unknown>((resolvePromise, rejectPromise) => {
      resolve = resolvePromise;
      reject = rejectPromise;
    });
    // A failed optional module must not produce an unhandled rejection when nobody
    // requested its API. Consumers still receive the original rejecting promise.
    void activation.catch(() => undefined);

    const extensionPath = path.join(context.extensionPath, 'modules', definition.name);
    const moduleManifest = JSON.parse(readFileSync(path.join(extensionPath, 'package.json'), 'utf8')) as {
      contributes?: { javaExtensions?: string[]; [key: string]: unknown };
      [key: string]: unknown;
    };
    const modulePluginPrefix = `modules/${definition.name}/server/`;
    const modulePlugins = collectedPlugins
      .filter((plugin) => plugin.startsWith(modulePluginPrefix))
      .map((plugin) => `./server/${path.basename(plugin)}`);
    const declaredPlugins = moduleManifest.contributes?.javaExtensions;
    if (moduleManifest.contributes && Array.isArray(declaredPlugins) && declaredPlugins.length > 0) {
      const missingPlugins = modulePlugins.filter(
        (plugin) => !existsSync(path.join(extensionPath, 'server', path.basename(plugin))),
      );
      if (modulePlugins.length === 0 || missingPlugins.length > 0) {
        const detail = missingPlugins.length > 0 ? `: ${missingPlugins.join(', ')}` : '';
        throw new Error(
          `Native JDT LS plugins for ${definition.name} are missing${detail}. Run npm run build:native before activation.`,
        );
      }
      // Native collection normalizes upstream build paths and resolved versions.
      // Internal consumers must see those packaged paths, not stale source paths.
      moduleManifest.contributes.javaExtensions = modulePlugins;
    }
    registry.modules.set(definition.id, {
      id: definition.id,
      name: definition.name,
      extensionPath,
      extensionUri: vscode.Uri.file(extensionPath),
      extensionKind: context.extension.extensionKind,
      packageJSON: moduleManifest,
      active: false,
      activation,
      resolve,
      reject,
    });
  }
}

export function completeModuleActivation(id: string, api: unknown): void {
  const record = getRegistry().modules.get(id);
  if (!record) {
    throw new Error(`Unknown Java OneShot module: ${id}`);
  }
  record.api = api;
  record.active = true;
  record.resolve(api);
}

export function failModuleActivation(id: string, error: Error): void {
  const record = getRegistry().modules.get(id);
  if (record) {
    record.active = false;
    record.reject(error);
  }
}

export function clearModules(): void {
  getRegistry().modules.clear();
}
