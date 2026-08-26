import path from 'path';
import { fileURLToPath } from 'url';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

class DesktopCommanderBridge {
  constructor() {
    this.client = null;
    this.transport = null;
    this.tools = [];
    this.isConnected = false;
  }

  async init() {
    if (this.isConnected && this.client) {
      return;
    }

    const binPath = path.resolve(__dirname, '..', 'node_modules', '@wonderwhy-er', 'desktop-commander', 'dist', 'index.js');
    console.log(`[DesktopCommander] Launching bridge with binary: ${binPath}`);

    this.transport = new StdioClientTransport({
      command: 'node',
      args: [binPath]
    });

    this.client = new Client(
      {
        name: 'desktop-commander-web-bridge',
        version: '1.0.0'
      },
      {
        capabilities: {}
      }
    );

    await this.client.connect(this.transport);
    this.isConnected = true;

    const listResult = await this.client.listTools();
    this.tools = listResult.tools || [];
    console.log(`[DesktopCommander] Successfully connected! Loaded ${this.tools.length} native tools.`);

    this.transport.onclose = () => {
      console.warn('[DesktopCommander] Stdio transport closed. Will reconnect on next call.');
      this.isConnected = false;
      this.client = null;
    };
  }

  async getTools() {
    if (!this.isConnected || !this.client) {
      await this.init();
    }
    return this.tools;
  }

  async callTool(name, args = {}) {
    if (!this.isConnected || !this.client) {
      await this.init();
    }
    return await this.client.callTool({
      name,
      arguments: args
    });
  }

  async close() {
    if (this.client) {
      try {
        await this.client.close();
      } catch (e) {
        // ignore
      }
      this.client = null;
      this.isConnected = false;
    }
  }
}

export const dcBridge = new DesktopCommanderBridge();
