import type { Extension } from 'vscode';

export function getInternalExtension<T = unknown>(id: string): Extension<T> | undefined;
export function getInternalExtensions(): readonly Extension<unknown>[];
export function isInternalExtension(id: string): boolean;
