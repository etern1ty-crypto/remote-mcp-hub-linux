import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CONFIG_PATH = path.join(__dirname, '..', 'config.json');

const DEFAULT_CONFIG = {
  port: 3800,
  bearerToken: '',
  allowedRoots: [], // Empty array means full system access (all files/dirs)
  allowCommandExecution: true,
  defaultCommandTimeoutMs: 60000,
  maxFileSizeReadMb: 10,
  tunnelAutoStart: true,
  corsOrigins: '*'
};

export function generateSecureToken() {
  return 'mcp_' + crypto.randomBytes(24).toString('hex');
}

export function loadConfig() {
  let config = { ...DEFAULT_CONFIG };
  if (fs.existsSync(CONFIG_PATH)) {
    try {
      const data = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
      config = { ...config, ...data };
    } catch (err) {
      console.error('[Config] Error reading config.json, resetting to defaults:', err);
    }
  }

  if (!config.bearerToken || config.bearerToken.trim().length === 0 || config.bearerToken === 'YOUR_SECURE_BEARER_TOKEN') {
    config.bearerToken = generateSecureToken();
    saveConfig(config);
    console.log(`[Config] Generated initial Bearer Token: ${config.bearerToken}`);
  }

  return config;
}

export function saveConfig(newConfig) {
  try {
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(newConfig, null, 2), 'utf-8');
    return true;
  } catch (err) {
    console.error('[Config] Error saving config.json:', err);
    return false;
  }
}

export function resolveSafePath(targetPath, config = null) {
  if (!targetPath) {
    throw new Error('Path argument is required');
  }

  // Normalize path for Windows / Unix
  const resolved = path.resolve(targetPath);

  // If allowedRoots is specified and not empty, check sandbox
  const allowed = (config && config.allowedRoots && config.allowedRoots.length > 0)
    ? config.allowedRoots
    : null;

  if (allowed && allowed.length > 0) {
    const isAllowed = allowed.some(root => {
      const normRoot = path.resolve(root);
      return resolved.toLowerCase().startsWith(normRoot.toLowerCase());
    });
    if (!isAllowed) {
      throw new Error(`Access denied: Path "${resolved}" is outside allowed directories (${allowed.join(', ')})`);
    }
  }

  return resolved;
}
