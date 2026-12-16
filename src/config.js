import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
export const BOSS_EXTENSION_DIR = path.join(ROOT_DIR, 'extension', 'boss');
export const DEFAULT_DATA_DIR = path.join(ROOT_DIR, 'data');
export const HOST = process.env.JOBPILOT_HOST || '127.0.0.1';
export const DEFAULT_PORT = 3210;
