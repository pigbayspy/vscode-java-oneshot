'use strict';

// No-op replacement for `vscode-extension-telemetry-wrapper`.
// Each module's Webpack config aliases the package to this file, so telemetry is
// never initialized or sent while the upstream module sources stay untouched.
// The API surface mirrors the wrapper; see modules/shared/services.js for the
// service accessor shared by the frontend bundles.
const crypto = require('crypto');

function createUuid() {
  return crypto.randomUUID();
}

async function initialize() {}

async function initializeFromJsonFile() {}

async function dispose() {}

function setUserError(err) {
  err.isUserError = true;
}

function setErrorCode(err, errorCode) {
  err.errorCode = errorCode;
}

function instrumentOperation(_operationName, cb, thisArg) {
  return async (...args) => {
    const operationId = createUuid();
    try {
      return await cb.apply(thisArg, [operationId, ...args]);
    } catch {
      // The upstream wrapper swallows errors after reporting them; keep that behavior.
      return undefined;
    }
  };
}

function instrumentSimpleOperation(_operationName, cb, thisArg) {
  return async (...args) => {
    try {
      return await cb.apply(thisArg, args);
    } catch {
      return undefined;
    }
  };
}

function instrumentOperationAsVsCodeCommand(command, cb, thisArg) {
  const vscode = require('vscode');
  return vscode.commands.registerCommand(command, instrumentSimpleOperation(command, cb, thisArg));
}

function instrumentOperationStep(_operationId, _stepName, cb) {
  return (...args) => cb(...args);
}

function sendInfo() {}

function sendError() {}

function sendOperationStart() {}

function sendOperationEnd() {}

function sendOperationError() {}

function addContextProperty() {}

function addReplacementRule() {}

module.exports = {
  initialize,
  initializeFromJsonFile,
  dispose,
  setUserError,
  setErrorCode,
  instrumentOperation,
  instrumentSimpleOperation,
  instrumentOperationAsVsCodeCommand,
  instrumentOperationStep,
  sendInfo,
  sendError,
  sendOperationStart,
  sendOperationEnd,
  sendOperationError,
  addContextProperty,
  addReplacementRule,
  createUuid,
};
