import { lstatSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import type { ServerConfig } from './config.js';

export function validInstanceId(id:string){
  return /^[a-z][a-z0-9_-]{0,31}$/.test(id)&&!/^(con|aux|nul|prn|com[0-9]|lpt[0-9])$/.test(id);
}

export function acquireInstance(config: ServerConfig) {
  const { instanceId: id, instanceRoot: root } = config;
  if (id === undefined && root === undefined) return;
  if (!id || !validInstanceId(id)) {
    throw Error('Use a non-reserved lowercase instance ID (1–32 letters, digits, _ or -, starting with a letter)');
  }
  if (!root || !isAbsolute(root)) throw Error('Named instances require an absolute --instance-root');
  if (config.profilesFolder !== undefined) throw Error('Named instances manage their own profiles directory');
  const folder = join(root, id);
  mkdirSync(folder, {recursive: true, mode: 0o700});
  if (!lstatSync(folder).isDirectory()) throw Error('Instance directory must not be a link');
  const lock = join(folder, 'running.lock');
  const owner = String(process.pid);
  try {
    writeFileSync(lock, owner, {flag: 'wx', mode: 0o600});
  } catch {
    throw Error('Instance unavailable. Check permissions or whether the instance is already running.');
  }
  let closed = false;
  const release = () => {
    if (closed) return;
    closed = true;
    try {
      if (readFileSync(lock, 'utf8') === owner) unlinkSync(lock);
    } catch { /* A missing or externally replaced lock is not ours to repair. */ }
  };
  try {
    if (config.auth === 'microsoft') {
      const profiles = join(folder, 'profiles');
      mkdirSync(profiles, {recursive:true, mode:0o700});
      if (!lstatSync(profiles).isDirectory()) throw Error('Instance profiles must not be a link');
      config.profilesFolder = profiles;
    }
    const file = join(folder, 'templates.json');
    const stat = lstatSync(file, {throwIfNoEntry:false});
    let templates: unknown = [];
    if (stat) {
      if (!stat.isFile() || stat.size > 65536) throw Error('Expected a regular templates.json file up to 64 KiB');
      try {
        templates = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
      } catch {
        throw Error('Invalid templates.json: expected UTF-8 JSON');
      }
    }
    return {id, templates, release};
  } catch (err) {
    release();
    throw err;
  }
}
