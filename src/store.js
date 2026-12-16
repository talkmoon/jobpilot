import fs from 'node:fs';
import path from 'node:path';
import { defaultData, normalizeData } from './defaults.js';

export class JsonStore {
  constructor(filePath) {
    this.filePath = filePath;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    this.data = this.#load();
  }

  #load() {
    if (!fs.existsSync(this.filePath)) {
      const created = defaultData();
      this.#write(created);
      return created;
    }
    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      const normalized = normalizeData(raw);
      this.#write(normalized);
      return normalized;
    } catch (error) {
      const backupPath = `${this.filePath}.broken-${Date.now()}`;
      try {
        fs.copyFileSync(this.filePath, backupPath);
      } catch {
        // 备份失败时仍然继续使用全新数据，避免服务无法启动。
      }
      console.warn(`数据文件无法解析，已备份到 ${backupPath} 并重新初始化：${error.message}`);
      const created = defaultData();
      this.#write(created);
      return created;
    }
  }

  #write(data) {
    const temporaryPath = `${this.filePath}.tmp`;
    fs.writeFileSync(temporaryPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    fs.renameSync(temporaryPath, this.filePath);
  }

  save() {
    this.#write(this.data);
  }

  update(mutator) {
    const result = mutator(this.data);
    this.save();
    return result;
  }
}
