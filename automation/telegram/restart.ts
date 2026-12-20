import { execFile } from 'node:child_process';
import { lstat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { parse } from 'node:path';
import { promisify } from 'node:util';

const RESTART_EXECUTABLE = `${homedir()}/.local/libexec/waagd-restart-scheduler`;
export const RESTART_TIMEOUT_MS = 60_000;
const MAX_OUTPUT_BYTES = 4_096;
const runExecFile = promisify(execFile);

export interface FixedRestartRunner {
  (executable: string): Promise<{ code: number }>;
}

async function validateTrustedExecutable(executable: string): Promise<void> {
  const trustedOwners = new Set([0, typeof process.getuid === 'function' ? process.getuid() : -1]);
  const root = parse(executable).root;
  let current = root;
  for (const part of executable.slice(root.length).split('/').filter(Boolean)) {
    current = current === root ? `${current}${part}` : `${current}/${part}`;
    const info = await lstat(current);
    if (info.isSymbolicLink() || !trustedOwners.has(info.uid) || (info.mode & 0o022) !== 0)
      throw new Error('Restart executable path is not trusted.');
    if (current === executable && (!info.isFile() || (info.mode & 0o111) === 0))
      throw new Error('Restart executable is not a regular executable file.');
  }
}

async function runTrustedExecutable(
  executable: string,
  limits: { timeoutMs?: number; maxOutputBytes?: number } = {},
): Promise<{ code: number }> {
  await validateTrustedExecutable(executable);
  try {
    await runExecFile(executable, [], {
      cwd: homedir(),
      env: { HOME: homedir(), PATH: '/usr/bin:/bin' },
      timeout: limits.timeoutMs ?? RESTART_TIMEOUT_MS,
      maxBuffer: limits.maxOutputBytes ?? MAX_OUTPUT_BYTES,
      encoding: 'utf8',
      windowsHide: true,
    });
    return { code: 0 };
  } catch (error: unknown) {
    if (typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'number')
      return { code: error.code };
    throw new Error('Restart operation failed or outcome is unknown.', { cause: error });
  }
}

/** Trusted operator/root/service-UID components may not mutate paths during invocation. */
export function createFixedRestartOperation(
  enabled: boolean,
  runner: FixedRestartRunner = runTrustedExecutable,
): () => Promise<void> | undefined {
  if (!enabled) return undefined;
  return async () => {
    const result = await runner(RESTART_EXECUTABLE);
    if (result.code !== 0) throw new Error('Restart operation returned nonzero.');
  };
}

/** Test seam only: caller supplies a harmless fixture path, never production config. */
export function createFixtureExecutableRunner(
  executable: string,
  limits: { timeoutMs?: number; maxOutputBytes?: number } = {},
): FixedRestartRunner {
  return async () => runTrustedExecutable(executable, limits);
}
