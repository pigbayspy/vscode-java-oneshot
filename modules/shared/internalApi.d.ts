export interface InternalExtension<T = any> {
  readonly id: string;
  readonly extensionUri: any;
  readonly extensionPath: string;
  readonly extensionKind: any;
  readonly extensionMode: any;
  readonly packageJSON: any;
  readonly isActive: boolean;
  readonly exports: T;
  activate(): Thenable<T>;
}

export function getInternalExtension<T = any>(id: string): InternalExtension<T> | undefined;
export function getInternalExtensions(): readonly InternalExtension<unknown>[];
export function isInternalExtension(id: string): boolean;
