import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  WIN_BUSY_FS_CODES,
  renameWithWinRetry,
  retryBusyFs,
  type RetryBusyFsOptions,
} from '../shared/fs-retry.ts';

export { WIN_BUSY_FS_CODES, renameWithWinRetry, retryBusyFs, type RetryBusyFsOptions };

type StorageFsOps = {
  readFile?: typeof readFile;
  writeFile?: typeof writeFile;
  rename?: typeof rename;
  mkdir?: typeof mkdir;
  rm?: typeof rm;
};

export type SettingsStorageOptions = RetryBusyFsOptions & {
  fsOps?: StorageFsOps;
};

export async function readSettings<T>(
  file: string,
  fallback: T,
  options: SettingsStorageOptions = {},
): Promise<T> {
  const readFileFn = options.fsOps?.readFile ?? readFile;
  try {
    return await retryBusyFs(
      async () => JSON.parse(await readFileFn(file, 'utf8')) as T,
      { ...options, retrySyntaxError: options.retrySyntaxError ?? true },
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') return fallback;
    throw Object.assign(new Error('Settings could not be read', { cause: error }), {
      code: 'LOCAL_SETTINGS_UNREADABLE',
      errorSource: 'local' as const,
    });
  }
}

export async function writeSettings(
  file: string,
  value: unknown,
  options: SettingsStorageOptions = {},
): Promise<void> {
  const mkdirFn = options.fsOps?.mkdir ?? mkdir;
  const writeFileFn = options.fsOps?.writeFile ?? writeFile;
  const rmFn = options.fsOps?.rm ?? rm;
  await mkdirFn(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    await writeFileFn(temp, JSON.stringify(value, null, 2), { mode: 0o600 });
    await renameWithWinRetry(temp, file, { ...options, renameFn: options.fsOps?.rename });
  } finally {
    await rmFn(temp, { force: true }).catch(() => {});
  }
}
