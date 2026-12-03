import { spawn } from 'node:child_process';
import path from 'node:path';
import { env } from '../config/env';
import { dependencyFailed } from '../utils/errors';

export interface SandboxResult {
  status: 'passed' | 'failed' | 'error' | 'timeout';
  exitCode: number | null;
  output: string;
  durationMs: number;
  command: string;
}

const COMMANDS: Record<string, { image: () => string; cmd: string[] }> = {
  jest: { image: () => env.SANDBOX_IMAGE_NODE, cmd: ['sh', '-c', 'npx --no-install jest --ci "$TEST_FILE" 2>&1'] },
  vitest: { image: () => env.SANDBOX_IMAGE_NODE, cmd: ['sh', '-c', 'npx --no-install vitest run "$TEST_FILE" 2>&1'] },
  mocha: { image: () => env.SANDBOX_IMAGE_NODE, cmd: ['sh', '-c', 'npx --no-install mocha "$TEST_FILE" 2>&1'] },
  pytest: { image: () => env.SANDBOX_IMAGE_PYTHON, cmd: ['sh', '-c', 'python -m pytest -q "$TEST_FILE" 2>&1'] },
};

export const sandboxAvailable = () => env.SANDBOX_DRIVER === 'docker';

/**
 * Runs a test file of an isolated patch workspace inside a locked-down Docker container:
 * no network, read-only root filesystem, dropped capabilities, non-root user, CPU/memory/pid limits, timeout.
 * Repository code is NEVER executed on the host. If the docker driver is not configured, this refuses.
 * Note: dependencies must already be present in the workspace (no network to install them).
 */
export async function runInSandbox(workspace: string, framework: string, testFile: string, timeoutMs = 120_000): Promise<SandboxResult> {
  if (!sandboxAvailable()) {
    throw dependencyFailed('SANDBOX_UNAVAILABLE', 'Sandboxed execution is not configured (SANDBOX_DRIVER=docker). Tests were not run.');
  }
  const spec = COMMANDS[framework];
  if (!spec) throw dependencyFailed('SANDBOX_UNSUPPORTED', `Running ${framework} tests is not supported`);
  if (!/^[\w./-]+$/.test(testFile) || testFile.includes('..')) throw dependencyFailed('SANDBOX_INVALID', 'Invalid test file path');
  const args = [
    'run', '--rm', '--network', 'none', '--read-only', '--tmpfs', '/tmp:rw,size=64m', '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges', '--pids-limit', '256', '--memory', '1g', '--cpus', '1', '--user', '1000:1000',
    '-v', `${path.resolve(workspace)}:/workspace:ro`, '-w', '/workspace', '-e', `TEST_FILE=${testFile}`, '-e', 'CI=true',
    spec.image(), ...spec.cmd,
  ];
  const start = Date.now();
  return new Promise((resolve) => {
    const proc = spawn('docker', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    const onData = (d: Buffer) => {
      if (output.length < 200_000) output += d.toString();
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    const timer = setTimeout(() => proc.kill('SIGKILL'), timeoutMs);
    proc.on('error', (e) => {
      clearTimeout(timer);
      resolve({ status: 'error', exitCode: null, output: `Failed to start sandbox: ${e.message}`, durationMs: Date.now() - start, command: framework });
    });
    proc.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({
        status: signal === 'SIGKILL' ? 'timeout' : code === 0 ? 'passed' : 'failed',
        exitCode: code,
        output,
        durationMs: Date.now() - start,
        command: `${framework} ${testFile}`,
      });
    });
  });
}
