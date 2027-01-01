export function unwrapExtensionModule<T extends { activate?: unknown }>(imported: T & { default?: T }): T {
  if (typeof imported.activate === 'function') {
    return imported;
  }
  return imported.default ?? imported;
}
