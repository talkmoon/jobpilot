import path from 'node:path';
import { BossExtensionBridge } from './bossExtensionBridge.js';
import { BrowserManager } from './browserManager.js';
import { BOSS_EXTENSION_DIR } from './config.js';
import { JsonStore } from './store.js';
import { TaskRunner } from './taskRunner.js';
import { createWorkflow } from './workflow.js';

export function createRuntime({ dataDir, logger = console }) {
  const store = new JsonStore(path.join(dataDir, 'jobpilot.json'));
  const browserManager = new BrowserManager({ dataDir, store, logger });
  const runner = new TaskRunner({ store, logger });
  const bossExtensionBridge = new BossExtensionBridge({ logger, extensionDir: BOSS_EXTENSION_DIR });
  const workflow = createWorkflow({ store, browserManager, dataDir, logger, bossExtensionBridge });
  return { dataDir, store, browserManager, runner, workflow, bossExtensionBridge };
}
