import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';

export interface ServiceDefinition {
  name: string;
  bundle: string;
}

interface ServiceRecord {
  name: string;
  rootPath: string;
  manifest: unknown;
  api?: unknown;
  active: boolean;
  activation: Promise<unknown>;
  resolve: (api: unknown) => void;
  reject: (error: Error) => void;
}

interface RegistryState {
  services: Map<string, ServiceRecord>;
}

const registryKey = Symbol.for('java-oneshot.service-registry.v1');

function getRegistry(): RegistryState {
  const host = globalThis as typeof globalThis & { [registryKey]?: RegistryState };
  if (!host[registryKey]) {
    host[registryKey] = { services: new Map() };
  }
  return host[registryKey];
}

export function prepareServices(
  context: vscode.ExtensionContext,
  definitions: readonly ServiceDefinition[],
): void {
  const registry = getRegistry();
  registry.services.clear();

  for (const definition of definitions) {
    let resolve!: (api: unknown) => void;
    let reject!: (error: Error) => void;
    const activation = new Promise<unknown>((resolvePromise, rejectPromise) => {
      resolve = resolvePromise;
      reject = rejectPromise;
    });
    // Consumers receive the original rejection; this handler only prevents an
    // unhandled rejection when a failed optional service has no consumers.
    void activation.catch(() => undefined);

    const rootPath = path.join(context.extensionPath, 'modules', definition.name);
    const manifest = JSON.parse(readFileSync(path.join(rootPath, 'package.json'), 'utf8'));
    registry.services.set(definition.name, {
      name: definition.name,
      rootPath,
      manifest,
      active: false,
      activation,
      resolve,
      reject,
    });
  }
}

export function completeServiceActivation(name: string, api: unknown): void {
  const record = getRegistry().services.get(name);
  if (!record) {
    throw new Error(`Unknown Java OneShot service: ${name}`);
  }
  record.api = api;
  record.active = true;
  record.resolve(api);
}

export function failServiceActivation(name: string, error: Error): void {
  const record = getRegistry().services.get(name);
  if (record) {
    record.active = false;
    record.reject(error);
  }
}

export function clearServices(): void {
  getRegistry().services.clear();
}
