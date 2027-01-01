export interface LanguageServiceApi {
  readonly javaRequirement: {
    readonly tooling_jre: string | undefined;
  };
  serverMode: string;
  readonly onDidServerModeChange: (
    listener: (mode: string) => unknown,
  ) => { dispose(): unknown };
}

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
export function getRequiredServiceApi<T = any>(name: ServiceName): T;
