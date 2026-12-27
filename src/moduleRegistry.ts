import { readFileSync } from 'node:fs';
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
    registry.modules.set(definition.id, {
      id: definition.id,
      name: definition.name,
      extensionPath,
      extensionUri: vscode.Uri.file(extensionPath),
      extensionKind: context.extension.extensionKind,
      packageJSON: JSON.parse(readFileSync(path.join(extensionPath, 'package.json'), 'utf8')),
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
