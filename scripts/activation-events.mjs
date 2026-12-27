function hasContribution(contributes, key, property, value) {
  return (contributes[key] ?? []).some((item) => item[property] === value);
}

/** Return true only when VS Code can derive this exact event from contributions. */
export function isImplicitActivationEvent(event, contributes = {}) {
  if (event.startsWith('onCommand:')) {
    return hasContribution(contributes, 'commands', 'command', event.slice('onCommand:'.length));
  }
  if (event.startsWith('onLanguage:')) {
    return hasContribution(contributes, 'languages', 'id', event.slice('onLanguage:'.length));
  }
  if (event === 'onDebugInitialConfigurations') {
    return (contributes.debuggers ?? []).length > 0;
  }
  if (event.startsWith('onDebugResolve:')) {
    return hasContribution(contributes, 'debuggers', 'type', event.slice('onDebugResolve:'.length));
  }
  if (event.startsWith('onLanguageModelTool:')) {
    return hasContribution(contributes, 'languageModelTools', 'name', event.slice('onLanguageModelTool:'.length));
  }
  if (event.startsWith('onWebviewPanel:')) {
    return hasContribution(contributes, 'webviewPanels', 'viewType', event.slice('onWebviewPanel:'.length));
  }
  if (event.startsWith('onWalkthrough:')) {
    return hasContribution(contributes, 'walkthroughs', 'id', event.slice('onWalkthrough:'.length));
  }
  return false;
}
