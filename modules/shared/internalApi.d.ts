import type { Extension } from 'vscode';

export function getInternalExtension<T = any>(id: string): Extension<T> | undefined;
export function getInternalExtensions(): readonly Extension<unknown>[];
export function isInternalExtension(id: string): boolean;
