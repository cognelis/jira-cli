import { constants } from 'node:fs';
import { lstat, mkdir, open, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { atomicWrite } from './config';
import { CliError } from './errors';
import manifest from '../package.json';

export function bundledMarkdown() {
  return readFile(new URL('../skills/jira-cli/SKILL.md', import.meta.url), 'utf8');
}

async function skillDirectories(root: string, create = false) {
  const levels = [root, join(root, 'skills'), join(root, 'skills', 'jira-cli')];
  for (const path of levels) {
    if (create) await mkdir(path, {recursive: path === root, mode: 0o700}).catch(error => {
      if (error.code !== 'EEXIST') throw error;
    });
    const stat = await lstat(path);
    if (!stat.isDirectory() || (stat.mode & 0o111) === 0) throw new CliError('SKILL_UNREADABLE', 'The Skill path must contain accessible directories without symbolic links.');
  }
}

async function compare(root: string, path: string, expected: Buffer) {
  try {
    await skillDirectories(root);
    const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
    try {
      const stat = await file.stat();
      if (!stat.isFile() || (stat.mode & 0o444) === 0) return {status: 'unreadable'};
      if (stat.size > 1024 * 1024) return {status: 'different'};
      const content = await file.readFile();
      const header = content.toString('utf8', 0, 2048).split('\n---\n', 1)[0];
      const version = /^version: (\d+\.\d+\.\d+)$/m.exec(header)?.[1];
      return {status: content.equals(expected) ? 'current' : 'different', version};
    } finally { await file.close(); }
  } catch (e) { return {status: (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unreadable'}; }
}

export async function manageSkills(install: boolean, target: string, env: NodeJS.ProcessEnv) {
  if (!['all', 'codex', 'claude'].includes(target)) throw new CliError('INVALID_ARGUMENT', '--target must be all, codex or claude.');
  const home = env.HOME || homedir();
  const roots = { codex: join(home, '.agents'), claude: env.CLAUDE_CONFIG_DIR || join(home, '.claude') };
  const markdown = await bundledMarkdown();
  const plans = [];
  for (const [agent, root] of Object.entries(roots)) {
    if (target !== 'all' && agent !== target) continue;
    const path = join(root, 'skills', 'jira-cli');
    const filePath = join(path, 'SKILL.md');
    const installed = await compare(root, filePath, Buffer.from(markdown));
    if (install && installed.status === 'unreadable') throw new CliError('SKILL_UNREADABLE', 'Cannot safely inspect the installed Jira Skill.');
    plans.push({agent, root, path, filePath, installed});
  }
  const results = [];
  for (const {agent, root, path, filePath, installed} of plans) {
    let status = installed.status;
    if (install) {
      if (status !== 'current') {
        await skillDirectories(root, true);
        await atomicWrite(filePath, markdown);
      }
      status = status === 'current' ? 'unchanged' : status === 'missing' ? 'installed' : 'updated';
    }
    results.push({ agent, target: agent, skill: 'jira-cli', status, path, filePath, bundledVersion: manifest.version,
      installedVersion: install ? manifest.version : installed.version ?? null,
      missingFiles: status === 'missing' ? ['SKILL.md'] : [], changedFiles: status === 'different' ? ['SKILL.md'] : [],
      unreadableFiles: status === 'unreadable' ? ['SKILL.md'] : [] });
  }
  return results;
}
