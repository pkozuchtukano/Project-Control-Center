import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs/promises';
import type { MeetingNoteWordDraft } from '../src/types.ts';

// Word working copies are local to the Electron profile, not the shared project database.
export class NoteWordDrafts {
  private root: string;
  private queue = new Map<string, Promise<void>>();
  constructor(root: string) { this.root = root; }
  private file(projectId: string) {
    if (typeof projectId !== 'string' || !projectId || projectId.length > 500) throw new Error('Nieprawidłowy identyfikator projektu.');
    return path.join(this.root, `${createHash('sha256').update(projectId).digest('hex')}.json`);
  }
  async load(projectId: string): Promise<MeetingNoteWordDraft | undefined> {
    const file = this.file(projectId);
    await this.queue.get(file)?.catch(() => undefined);
    try { const draft = JSON.parse(await fs.readFile(file, 'utf8')) as MeetingNoteWordDraft; this.validate(draft); return draft; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
  }
  private validate(draft: MeetingNoteWordDraft) {
    if (!draft || typeof draft.id !== 'string' || typeof draft.filePath !== 'string' || !/^[a-f0-9]{64}$/.test(draft.fingerprint) || typeof draft.content !== 'string' || typeof draft.savedContent !== 'string') throw new Error('Nieprawidłowy szkic Word.');
  }
  save(projectId: string, draft?: MeetingNoteWordDraft): Promise<void> {
    const file = this.file(projectId);
    const previous = this.queue.get(file) || Promise.resolve();
    const next = previous.catch(() => undefined).then(async () => {
      if (!draft) { await fs.unlink(file).catch(error => { if (error.code !== 'ENOENT') throw error; }); return; }
      this.validate(draft);
      const json = JSON.stringify(draft);
      if (Buffer.byteLength(json) > 100 * 1024 * 1024) throw new Error('Szkic Word przekracza limit rozmiaru.');
      await fs.mkdir(this.root, { recursive: true });
      const temp = path.join(this.root, `${randomUUID()}.tmp`);
      try { await fs.writeFile(temp, json, { flag: 'wx' }); await fs.rename(temp, file); }
      finally { await fs.unlink(temp).catch(() => undefined); }
    });
    this.queue.set(file, next);
    void next.finally(() => { if (this.queue.get(file) === next) this.queue.delete(file); }).catch(() => undefined);
    return next;
  }
}
