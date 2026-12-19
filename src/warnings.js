import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_WARNINGS_FILE = fileURLToPath(
  new URL('../data/runtime/warnings.json', import.meta.url),
);

/**
 * Small JSON-backed warning store. Writes are serialized so two quick warnings
 * cannot overwrite each other. The runtime data folder is gitignored.
 */
export class WarningStore {
  constructor({ filePath = DEFAULT_WARNINGS_FILE, idGenerator } = {}) {
    this.filePath = filePath;
    this.idGenerator = idGenerator ?? (() => randomUUID().slice(0, 8));
    this.warnings = [];
    this.loaded = false;
    this.loading = null;
    this.queue = Promise.resolve();
  }

  async load() {
    if (this.loaded) return;
    if (this.loading) return this.loading;

    this.loading = (async () => {
      try {
        const raw = await readFile(this.filePath, 'utf8');
        const data = JSON.parse(raw);
        if (!Array.isArray(data.warnings)) {
          throw new Error('The file does not contain a "warnings" list.');
        }
        this.warnings = data.warnings;
      } catch (error) {
        if (error.code === 'ENOENT') {
          this.warnings = [];
        } else {
          throw new Error(`Could not read warning data at ${this.filePath}: ${error.message}`);
        }
      }
      this.loaded = true;
    })().finally(() => {
      this.loading = null;
    });

    return this.loading;
  }

  async save() {
    await mkdir(dirname(this.filePath), { recursive: true });
    const temporaryPath = `${this.filePath}.${process.pid}.${randomUUID().slice(0, 6)}.tmp`;
    const body = JSON.stringify({ version: 1, warnings: this.warnings }, null, 2);
    await writeFile(temporaryPath, body, 'utf8');
    await rename(temporaryPath, this.filePath);
  }

  enqueue(task) {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => {});
    return run;
  }

  async addWarning({ guildId, userId, moderatorId, reason, source = 'manual' }) {
    return this.enqueue(async () => {
      await this.load();

      let id = this.idGenerator();
      let attempts = 0;
      while (this.warnings.some((warning) => warning.id === id) && attempts < 20) {
        id = this.idGenerator();
        attempts += 1;
      }
      if (this.warnings.some((warning) => warning.id === id)) {
        throw new Error('Could not create a unique warning ID.');
      }

      const warning = {
        id,
        guildId,
        userId,
        moderatorId,
        reason,
        source,
        createdAt: new Date().toISOString(),
      };

      this.warnings.push(warning);
      try {
        await this.save();
      } catch (error) {
        this.warnings.pop();
        throw error;
      }
      return warning;
    });
  }

  async getWarnings(guildId, userId) {
    await this.queue;
    await this.load();
    return this.warnings
      .filter((warning) => warning.guildId === guildId && warning.userId === userId)
      .slice()
      .reverse()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async removeWarning(guildId, userId, warningId) {
    return this.enqueue(async () => {
      await this.load();
      const index = this.warnings.findIndex(
        (warning) =>
          warning.guildId === guildId &&
          warning.userId === userId &&
          warning.id === warningId,
      );
      if (index === -1) return null;

      const [removed] = this.warnings.splice(index, 1);
      try {
        await this.save();
      } catch (error) {
        this.warnings.splice(index, 0, removed);
        throw error;
      }
      return removed;
    });
  }
}

export const warningStore = new WarningStore();
