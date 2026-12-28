export function unwrapExtensionModule<T>(imported: T & { default?: T }): T {
  return imported.default ?? imported;
}
