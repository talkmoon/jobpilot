import path from 'node:path';
import { createApp } from './app.js';
import { DEFAULT_DATA_DIR, DEFAULT_PORT, HOST } from './config.js';
import { createRuntime } from './runtime.js';

const dataDir = process.env.JOBPILOT_DATA_DIR
  ? path.resolve(process.env.JOBPILOT_DATA_DIR)
  : DEFAULT_DATA_DIR;
const runtime = createRuntime({ dataDir });
const app = createApp({ runtime });

const explicitPort = process.env.JOBPILOT_PORT;
const preferredPort = Number(explicitPort || DEFAULT_PORT);
const ports = explicitPort
  ? [preferredPort]
  : Array.from({ length: 11 }, (_, index) => preferredPort + index);

function listenOn(port) {
  return new Promise((resolve, reject) => {
    const server = app.listen(port, HOST);
    server.once('listening', () => resolve(server));
    server.once('error', reject);
  });
}

let server = null;
let lastError = null;
for (const port of ports) {
  if (!Number.isInteger(port) || port <= 0 || port > 65535) continue;
  try {
    server = await listenOn(port);
    break;
  } catch (error) {
    lastError = error;
    if (error.code !== 'EADDRINUSE') throw error;
  }
}

if (!server) {
  console.error(`无法启动 JobPilot：端口被占用或不可用（${lastError?.message || '未知错误'}）。`);
  console.error('可以设置环境变量 JOBPILOT_PORT 指定其他端口，例如 JOBPILOT_PORT=3211。');
  process.exit(1);
}

const address = server.address();
const url = `http://${HOST}:${address.port}`;
runtime.bossExtensionBridge.attach(server);
console.log('');
console.log('  JobPilot 求职助手已启动');
console.log(`  打开浏览器访问：${url}`);
console.log(`  数据保存在：${dataDir}`);
console.log('  操作都在本机完成；使用完毕后按 Ctrl+C 停止服务。');
console.log('');

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n收到 ${signal}，正在关闭浏览器并保存状态…`);
  runtime.bossExtensionBridge.close();
  await runtime.browserManager.closeAll().catch(() => {});
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 4000).unref();
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
