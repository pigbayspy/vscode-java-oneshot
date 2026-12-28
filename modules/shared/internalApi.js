'use strict';

// Webpack includes this small adapter in each module bundle. The registry itself
// lives on globalThis, so every bundle sees the same activation state and APIs.
const registryKey = Symbol.for('java-oneshot.module-registry.v1');

function getRegistry() {
  if (!globalThis[registryKey]) {
    globalThis[registryKey] = { modules: new Map() };
  }
  return globalThis[registryKey];
}

function asExtension(record) {
  if (!record.extension) {
    record.extension = {
      id: record.id,
      extensionPath: record.extensionPath,
      extensionUri: record.extensionUri,
      extensionKind: record.extensionKind,
      packageJSON: record.packageJSON,
      get isActive() {
        return record.active;
      },
      get exports() {
        return record.api;
      },
      activate: () => record.activation,
    };
  }
  return record.extension;
}

function getInternalExtension(id) {
  const record = getRegistry().modules.get(id);
  return record ? asExtension(record) : undefined;
}

function getInternalExtensions() {
  return Array.from(getRegistry().modules.values(), asExtension);
}

function isInternalExtension(id) {
  return getRegistry().modules.has(id);
}

module.exports = {
  getInternalExtension,
  getInternalExtensions,
  isInternalExtension,
};
