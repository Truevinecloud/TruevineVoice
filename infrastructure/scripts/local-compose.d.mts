export const REPOSITORY_ROOT: string;

export interface LocalComposeConfig {
  readonly bindHost: string;
  readonly postgresPort: string;
  readonly redisPort: string;
}

export function projectNameForPath(repositoryRoot?: string): string;
export function localBindHostFromEnv(environment?: NodeJS.ProcessEnv, envFile?: string): string;
export function localComposeConfig(
  environment?: NodeJS.ProcessEnv,
  envFile?: string,
): LocalComposeConfig;
export function composeArguments(
  args: readonly string[],
  projectName?: string,
  composeFile?: string,
): string[];
export function composeFileContents(config: LocalComposeConfig): string;
export function runCompose(
  args: readonly string[],
  options?: {
    readonly environment?: NodeJS.ProcessEnv;
    readonly envFile?: string;
    readonly projectName?: string;
  },
): Promise<number>;
