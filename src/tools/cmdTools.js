import { exec } from 'child_process';
import { resolveSafePath } from '../config.js';

/**
 * Execute command line in Windows CMD / PowerShell
 */
export async function executeCommand({ command, cwd = null, timeout_ms = null, shell = 'cmd.exe', config = null }) {
  if (config && config.allowCommandExecution === false) {
    throw new Error('Command execution is disabled in server settings.');
  }

  if (!command || typeof command !== 'string' || command.trim().length === 0) {
    throw new Error('Command argument cannot be empty.');
  }

  const workingDir = cwd ? resolveSafePath(cwd, config) : process.cwd();
  const timeout = timeout_ms ? parseInt(timeout_ms, 10) : ((config && config.defaultCommandTimeoutMs) || 60000);

  const startTime = Date.now();

  // Prefix with chcp 65001 to ensure UTF-8 Cyrillic encoding in Windows cmd
  const isWindows = process.platform === 'win32';
  let formattedCmd = command;
  if (isWindows && (!shell || shell.toLowerCase().includes('cmd'))) {
    formattedCmd = `chcp 65001 >nul && ${command}`;
  }

  return new Promise((resolve) => {
    const proc = exec(formattedCmd, {
      cwd: workingDir,
      timeout: timeout,
      shell: shell || (isWindows ? 'cmd.exe' : '/bin/bash'),
      maxBuffer: 20 * 1024 * 1024, // 20MB buffer
      encoding: 'utf-8',
      windowsHide: true
    }, (error, stdout, stderr) => {
      const durationMs = Date.now() - startTime;
      const exitCode = error ? (error.code ?? 1) : 0;
      const timedOut = error && error.killed && error.signal === 'SIGTERM';

      let formattedOutput = `[Command: "${command}"]\n[Working Dir: "${workingDir}"]\n[Exit Code: ${exitCode} | Duration: ${durationMs}ms]\n\n`;

      if (stdout && stdout.trim().length > 0) {
        formattedOutput += `=== STDOUT ===\n${stdout.trim()}\n\n`;
      }
      if (stderr && stderr.trim().length > 0) {
        formattedOutput += `=== STDERR ===\n${stderr.trim()}\n\n`;
      }
      if (timedOut) {
        formattedOutput += `=== ERROR ===\nCommand timed out after ${timeout}ms\n`;
      }

      resolve({
        success: exitCode === 0 && !timedOut,
        command,
        cwd: workingDir,
        exitCode,
        durationMs,
        timedOut: !!timedOut,
        stdout: stdout ? stdout.trim() : '',
        stderr: stderr ? stderr.trim() : '',
        formattedText: formattedOutput
      });
    });
  });
}
