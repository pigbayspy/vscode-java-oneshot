export type ServiceName =
  | 'language'
  | 'project'
  | 'maven'
  | 'gradle'
  | 'debug'
  | 'test'
  | 'help'
  | 'spring'
  | 'spring-initializr'
  | 'spring-dashboard';

export interface ServiceHandle<T = any> {
  readonly name: ServiceName;
  readonly rootPath: string;
  readonly manifest: any;
  readonly ready: Promise<T>;
  readonly active: boolean;
  readonly api: T | undefined;
}

export function getService<T = any>(name: ServiceName): ServiceHandle<T>;
