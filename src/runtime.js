import path from 'node:path';
import { BrowserManager } from './browserManager.js';
import { JsonStore } from './store.js';
import { TaskRunner } from './taskRunner.js';
import { createWorkflow } from './workflow.js';

export function createRuntime({ dataDir, logger = console }) {
  const store = new JsonStore(path.join(dataDir, 'jobpilot.json'));
  const browserManager = new BrowserManager({ dataDir, store, logger });
  const runner = new TaskRunner({ store, logger });
  const workflow = createWorkflow({ store, browserManager, dataDir, logger });
  return { dataDir, store, browserManager, runner, workflow };
}
