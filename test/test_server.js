import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.join(__dirname, '..');

// Read config to get port and token
const config = JSON.parse(fs.readFileSync(path.join(projectRoot, 'config.json'), 'utf-8'));
const PORT = config.port || 3800;
const TOKEN = config.bearerToken;

console.log(`[Test] Starting verification against http://localhost:${PORT}...`);
console.log(`[Test] Using Token: ${TOKEN}`);

function makeRequest(path, method = 'GET', body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const reqHeaders = { ...headers };
    if (data) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(data);
    }

    const req = http.request({
      hostname: '127.0.0.1',
      port: PORT,
      path,
      method,
      headers: reqHeaders
    }, (res) => {
      let resBody = '';
      res.on('data', chunk => resBody += chunk);
      res.on('end', () => {
        let json = null;
        try {
          json = JSON.parse(resBody);
        } catch {
          // not json
        }
        resolve({ status: res.statusCode, headers: res.headers, body: resBody, json });
      });
    });

    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

async function runTests() {
  let passed = 0;
  let failed = 0;

  function assert(condition, message) {
    if (condition) {
      console.log(`  ✅ PASS: ${message}`);
      passed++;
    } else {
      console.error(`  ❌ FAIL: ${message}`);
      failed++;
    }
  }

  try {
    // 1. Test unauthorized access without token
    console.log('\n--- 1. Testing Bearer Auth Protection ---');
    const resNoAuth = await makeRequest('/mcp', 'POST', {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list'
    });
    assert(resNoAuth.status === 401, 'Request without token returns 401 Unauthorized');

    // 2. Test invalid token
    const resBadAuth = await makeRequest('/mcp', 'POST', {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list'
    }, { 'Authorization': 'Bearer wrong_token_12345' });
    assert(resBadAuth.status === 401, 'Request with invalid token returns 401 Unauthorized');

    // 3. Test valid token tools/list
    console.log('\n--- 2. Testing MCP tools/list ---');
    const resTools = await makeRequest('/mcp', 'POST', {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/list'
    }, { 'Authorization': `Bearer ${TOKEN}` });
    assert(resTools.status === 200, 'Valid token returns 200 OK');
    const tools = resTools.json?.result?.tools || [];
    assert(tools.length >= 10, `Returned ${tools.length} tools`);
    const toolNames = tools.map(t => t.name);
    console.log(`  Available tools: ${toolNames.join(', ')}`);

    // 4. Test tool execution: create_file
    console.log('\n--- 3. Testing MCP File Tools ---');
    const testFile = path.join(projectRoot, 'test_sample.txt');

    const resCreate = await makeRequest('/mcp', 'POST', {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'create_file',
        arguments: {
          path: testFile,
          content: 'Line 1: Alpha\nLine 2: Beta\nLine 3: Gamma\nLine 4: Delta\nLine 5: Epsilon',
          overwrite: true
        }
      }
    }, { 'Authorization': `Bearer ${TOKEN}` });
    assert(resCreate.json?.result?.content?.[0]?.text?.includes('успешно создан'), 'create_file created file');

    // 5. Test read_file_lines
    const resRead = await makeRequest('/mcp', 'POST', {
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'read_file_lines',
        arguments: {
          path: testFile,
          start_line: 2,
          end_line: 4
        }
      }
    }, { 'Authorization': `Bearer ${TOKEN}` });
    const readText = resRead.json?.result?.content?.[0]?.text || '';
    assert(readText.includes('Beta') && readText.includes('Gamma'), 'read_file_lines returned lines 2-4');

    // 6. Test insert_text_at_line
    const resInsert = await makeRequest('/mcp', 'POST', {
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: {
        name: 'insert_text_at_line',
        arguments: {
          path: testFile,
          start_line: 2,
          content: 'Line 1.5: Injected Line'
        }
      }
    }, { 'Authorization': `Bearer ${TOKEN}` });
    assert(resInsert.json?.result?.content?.[0]?.text?.includes('Успешно вставлено'), 'insert_text_at_line executed');

    // 7. Test replace_text
    const resReplace = await makeRequest('/mcp', 'POST', {
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: {
        name: 'replace_text',
        arguments: {
          path: testFile,
          target_content: 'Injected Line',
          replacement_content: 'Replaced Line'
        }
      }
    }, { 'Authorization': `Bearer ${TOKEN}` });
    assert(resReplace.json?.result?.content?.[0]?.text?.includes('Успешно заменено'), 'replace_text executed');

    // 8. Test delete_lines
    const resDelete = await makeRequest('/mcp', 'POST', {
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: {
        name: 'delete_lines',
        arguments: {
          path: testFile,
          start_line: 2,
          end_line: 2
        }
      }
    }, { 'Authorization': `Bearer ${TOKEN}` });
    assert(resDelete.json?.result?.content?.[0]?.text?.includes('Успешно удалено'), 'delete_lines executed');

    // 9. Test list_directory pagination with remaining indicator
    console.log('\n--- 4. Testing list_directory Pagination ---');
    const resList = await makeRequest('/mcp', 'POST', {
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: {
        name: 'list_directory',
        arguments: {
          path: projectRoot,
          limit: 3
        }
      }
    }, { 'Authorization': `Bearer ${TOKEN}` });
    const listText = resList.json?.result?.content?.[0]?.text || '';
    assert(listText.includes('Осталось:') || listText.includes('Показаны все'), 'list_directory outputs remaining count info');
    console.log(`  List output sample:\n${listText}`);

    // 10. Test execute_command
    console.log('\n--- 5. Testing execute_command (Windows CMD) ---');
    const resCmd = await makeRequest('/mcp', 'POST', {
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: {
        name: 'execute_command',
        arguments: {
          command: 'echo Remote MCP Hub Test OK'
        }
      }
    }, { 'Authorization': `Bearer ${TOKEN}` });
    const cmdText = resCmd.json?.result?.content?.[0]?.text || '';
    assert(cmdText.includes('Remote MCP Hub Test OK') && cmdText.includes('Exit Code: 0'), 'execute_command executed successfully');

    // Clean up test file
    await makeRequest('/mcp', 'POST', {
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: {
        name: 'delete_path',
        arguments: { path: testFile }
      }
    }, { 'Authorization': `Bearer ${TOKEN}` });

    console.log(`\n========================================`);
    console.log(`Summary: ${passed} PASSED, ${failed} FAILED`);
    console.log(`========================================\n`);

  } catch (err) {
    console.error('Test error:', err);
    process.exit(1);
  }
}

runTests();
