import type ts from 'typescript';

export type Log = (message: string) => void;

export function createLog(info: ts.server.PluginCreateInfo): Log | undefined {
  const logger = info.project?.projectService?.logger;
  if (logger === undefined || typeof logger.loggingEnabled !== 'function' || !logger.loggingEnabled()) {
    return undefined;
  }
  return (message) => logger.info(`[ts-lazy-imports] ${message}`);
}

export function describeError(error: unknown): string {
  return error instanceof Error ? error.stack ?? error.message : String(error);
}
