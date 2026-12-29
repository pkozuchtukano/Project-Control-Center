import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { mergeWordBody } from './noteWordPackage.ts';

const MAX_DOCX_BYTES = 30 * 1024 * 1024;
const fingerprint = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

// A renderer can save only a document explicitly chosen in the native dialog.
export class NoteWordFiles {
  private sessions = new Map<string, { owner: number; filePath: string; fingerprint: string; saving: boolean }>();

  async open(owner: number, selectedPath: string) {
    if (path.extname(selectedPath).toLowerCase() !== '.docx') throw new Error('Wybierz dokument .docx.');
    const filePath = await fs.realpath(selectedPath);
    const stat = await fs.stat(filePath);
    if (!stat.isFile() || stat.size > MAX_DOCX_BYTES) throw new Error('Nieobsługiwany rozmiar pliku Word (maks. 30 MB).');
    const bytes = await fs.readFile(filePath);
    const id = randomUUID();
    const hash = fingerprint(bytes);
    this.sessions.set(id, { owner, filePath, fingerprint: hash, saving: false });
    return { id, filePath, fingerprint: hash, bytes: new Uint8Array(bytes) };
  }

  canSave(owner: number, id: string, hash: string) {
    const session = this.sessions.get(id);
    return !!session && session.owner === owner && session.fingerprint === hash;
  }

  close(owner: number, id: string) {
    const session = this.sessions.get(id);
    if (session?.owner === owner && !session.saving) this.sessions.delete(id);
  }

  async save(owner: number, id: string, hash: string, bytes: Uint8Array) {
    const session = this.sessions.get(id);
    if (!session || session.owner !== owner || session.fingerprint !== hash) throw new Error('Otwórz ponownie oryginalny plik Word.');
    if (session.saving) throw new Error('Trwa zapis dokumentu.');
    if (!(bytes instanceof Uint8Array) || bytes.byteLength < 4 || bytes.byteLength > MAX_DOCX_BYTES || bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error('Nieprawidłowy dokument DOCX.');
    session.saving = true;
    const original = session.filePath;
    const temp = path.join(path.dirname(original), `.${randomUUID()}.docx.tmp`);
    let backupPath: string | undefined;
    try {
      const current = await fs.readFile(original);
      if (fingerprint(current) !== hash) throw new Error('Plik został zmieniony poza PCC. Nie nadpisano dokumentu.');
      const merged = await mergeWordBody(current, bytes);
      if (merged.byteLength > MAX_DOCX_BYTES) throw new Error('Dokument wynikowy przekracza 30 MB.');
      const mode = (await fs.stat(original)).mode;
      // Never overwrite the source until the full replacement and backup are written.
      await fs.writeFile(temp, merged, { flag: 'wx', mode });
      const tempHandle = await fs.open(temp, 'r+');
      try { await tempHandle.sync(); } finally { await tempHandle.close(); }
      backupPath = path.join(path.dirname(original), `${path.basename(original, path.extname(original))}.pcc-${Date.now()}-${randomUUID().slice(0, 8)}.bak.docx`);
      await fs.writeFile(backupPath, current, { flag: 'wx' });
      if (fingerprint(await fs.readFile(original)) !== hash) throw new Error('Plik zmienił się podczas zapisu. Nie nadpisano dokumentu.');
      await fs.rename(temp, original);
      session.fingerprint = fingerprint(merged);
      return { fingerprint: session.fingerprint, backupPath };
    } finally {
      session.saving = false;
      await fs.unlink(temp).catch(() => undefined);
    }
  }
}
