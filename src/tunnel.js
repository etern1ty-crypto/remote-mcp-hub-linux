import { spawn, execFile } from 'child_process';
import EventEmitter from 'events';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { pipeline } from 'stream/promises';
import { Readable } from 'stream';

function getCloudflaredDownloadUrl() {
  const platform = os.platform();
  const arch = os.arch();

  if (platform === 'win32') {
    return arch === 'ia32'
      ? 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-386.exe'
      : 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe';
  } else if (platform === 'darwin') {
    return arch === 'arm64'
      ? 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-arm64'
      : 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-amd64';
  } else if (platform === 'linux') {
    return arch === 'arm64'
      ? 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-arm64'
      : 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64';
  }
  throw new Error(`Unsupported OS/Architecture: ${platform} ${arch}`);
}

class CloudflareTunnelManager extends EventEmitter {
  constructor() {
    super();
    this.process = null;
    this.url = null;
    this.status = 'stopped'; // 'stopped' | 'starting' | 'running' | 'error'
    this.lastError = null;
    this.logs = [];
    this.binaryPath = null;
  }

  addLog(msg) {
    const time = new Date().toLocaleTimeString();
    const entry = `[${time}] ${msg}`;
    this.logs.push(entry);
    if (this.logs.length > 200) {
      this.logs.shift();
    }
    this.emit('log', entry);
  }

  getStatus() {
    return {
      status: this.status,
      url: this.url,
      lastError: this.lastError,
      logs: this.logs.slice(-50)
    };
  }

  async resolveBinary() {
    const isWindows = os.platform() === 'win32';
    const binName = isWindows ? 'cloudflared.exe' : 'cloudflared';
    const localBinPath = path.resolve('bin', binName);

    // 1. Check local bin folder
    if (fs.existsSync(localBinPath)) {
      this.binaryPath = localBinPath;
      return localBinPath;
    }

    // 2. Check if global cloudflared in PATH
    const hasGlobal = await new Promise((resolve) => {
      execFile('cloudflared', ['--version'], (err) => {
        resolve(!err);
      });
    });

    if (hasGlobal) {
      this.binaryPath = 'cloudflared';
      return 'cloudflared';
    }

    // 3. Download cloudflared automatically
    this.addLog(`[Cloudflare] cloudflared not found. Downloading official binary (one-time setup)...`);
    const downloadUrl = getCloudflaredDownloadUrl();

    fs.mkdirSync(path.dirname(localBinPath), { recursive: true });
    const res = await fetch(downloadUrl, { redirect: 'follow' });
    if (!res.ok) {
      throw new Error(`Failed to download cloudflared: HTTP ${res.status} ${res.statusText}`);
    }

    const fileStream = fs.createWriteStream(localBinPath);
    await pipeline(Readable.fromWeb(res.body), fileStream);

    if (!isWindows) {
      try {
        fs.chmodSync(localBinPath, 0o755);
      } catch (e) {
        // ignore
      }
    }

    this.addLog(`[Cloudflare] cloudflared downloaded successfully to ${localBinPath}`);
    this.binaryPath = localBinPath;
    return localBinPath;
  }

  async start(port = 3800) {
    if (this.process && this.status === 'running') {
      return Promise.resolve(this.getStatus());
    }

    this.status = 'starting';
    this.url = null;
    this.lastError = null;
    this.addLog(`Starting Cloudflare quick tunnel on port ${port}...`);
    this.emit('status', this.getStatus());

    let binaryPath;
    try {
      binaryPath = await this.resolveBinary();
    } catch (err) {
      this.status = 'error';
      this.lastError = err.message;
      this.addLog(`[Cloudflare Error] ${err.message}`);
      this.emit('status', this.getStatus());
      throw err;
    }

    return new Promise((resolve, reject) => {
      let resolved = false;

      try {
        const args = ['tunnel', '--url', `http://127.0.0.1:${port}`, '--protocol', 'http2'];
        this.addLog(`[Cloudflare] Running: ${binaryPath} ${args.join(' ')}`);

        this.process = spawn(binaryPath, args, {
          windowsHide: true,
          shell: false
        });
      } catch (err) {
        this.status = 'error';
        this.lastError = err.message;
        this.addLog(`Failed to spawn cloudflared: ${err.message}`);
        this.emit('status', this.getStatus());
        return reject(err);
      }

      const timeout = setTimeout(() => {
        if (!resolved && this.status === 'starting') {
          this.status = 'error';
          this.lastError = 'Timeout waiting for Cloudflare Tunnel URL (45s)';
          this.addLog(this.lastError);
          this.emit('status', this.getStatus());
          this.stop();
          reject(new Error(this.lastError));
        }
      }, 45000);

      const handleData = (chunk) => {
        const text = chunk.toString();
        const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
        for (const line of lines) {
          this.addLog(line);
        }

        // Match public tunnel domain, explicitly excluding api.trycloudflare.com
        const match = text.match(/https:\/\/(?!api\b)[a-zA-Z0-9-]+\.trycloudflare\.com/i);
        if (match && !this.url) {
          this.url = match[0].trim();
          this.status = 'running';
          this.addLog(`✅ Cloudflare Tunnel URL established: ${this.url}`);
          clearTimeout(timeout);
          resolved = true;
          this.emit('status', this.getStatus());
          resolve(this.getStatus());
        }
      };

      if (this.process.stdout) this.process.stdout.on('data', handleData);
      if (this.process.stderr) this.process.stderr.on('data', handleData);

      this.process.on('error', (err) => {
        clearTimeout(timeout);
        this.status = 'error';
        this.lastError = err.message;
        this.addLog(`Cloudflare process error: ${err.message}`);
        this.emit('status', this.getStatus());
        if (!resolved) {
          resolved = true;
          reject(err);
        }
      });

      this.process.on('close', (code) => {
        clearTimeout(timeout);
        this.status = 'stopped';
        this.url = null;
        this.addLog(`Cloudflare tunnel closed (exit code ${code})`);
        this.process = null;
        this.emit('status', this.getStatus());
      });
    });
  }

  stop() {
    if (!this.process) {
      this.status = 'stopped';
      this.url = null;
      this.emit('status', this.getStatus());
      return Promise.resolve(this.getStatus());
    }

    return new Promise((resolve) => {
      this.addLog('Stopping Cloudflare tunnel...');
      try {
        if (process.platform === 'win32' && this.process.pid) {
          spawn('taskkill', ['/pid', String(this.process.pid), '/f', '/t']);
        } else {
          this.process.kill();
        }
      } catch (err) {
        this.addLog(`Error stopping tunnel: ${err.message}`);
      }

      this.process = null;
      this.status = 'stopped';
      this.url = null;
      this.emit('status', this.getStatus());
      resolve(this.getStatus());
    });
  }
}

export const tunnelManager = new CloudflareTunnelManager();
