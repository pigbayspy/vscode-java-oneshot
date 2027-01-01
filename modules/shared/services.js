'use strict';

// Each frontend bundle includes this accessor. The root extension owns the
// registry on globalThis, so all bundles share the same activation state.
const registryKey = Symbol.for('java-oneshot.service-registry.v1');

function getRegistry() {
  if (!globalThis[registryKey]) {
    globalThis[registryKey] = { services: new Map() };
  }
  return globalThis[registryKey];
}

function getService(name) {
  const record = getRegistry().services.get(name);
  if (!record) {
    throw new Error(`Java OneShot service is not registered: ${name}`);
  }
  if (!record.service) {
    record.service = {
      name: record.name,
      rootPath: record.rootPath,
      manifest: record.manifest,
      ready: record.activation,
      get active() {
        return record.active;
      },
      get api() {
        return record.api;
      },
    };
  }
  return record.service;
}

function getRequiredServiceApi(name) {
  const service = getService(name);
  if (!service.active || !service.api) {
    throw new Error(`Java OneShot service is not active or did not export an API: ${name}`);
  }
  return service.api;
}

module.exports = { getService, getRequiredServiceApi };
