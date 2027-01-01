import { spawnSync } from 'node:child_process';
import { JiraClient } from './client';
import { baseUrl, completionLanguage, checkName, configPath, inferFlavor, profile, readConfig, updateConfig, type Config, type Flags } from './config';
import { CliError } from './errors';
import { skillTargetNames } from './skill-targets';
import { manageSkills } from './skills';

function prompt(label: string, hidden = false): string {
  if (!process.stdin.isTTY || !process.stderr.isTTY) throw new CliError('TTY_REQUIRED', 'Run jira-cli init in an interactive terminal.');
  // read -n bypasses the terminal line limit. Drain a rejected paste before returning to the shell.
  const script = hidden ? `
    IFS= read -rs -n 65537 -p "$1" answer || exit 1
    if (( \${#answer} == 65537 )); then
      while IFS= read -rs -n 65537 rest && (( \${#rest} == 65537 )); do :; done
      exit 2
    fi
    printf '%s' "$answer"` : `IFS= read -r -p "$1" answer || exit 1; printf '%s' "$answer"`;
  const result = spawnSync('/bin/bash', ['--noprofile', '--norc', '-c', script, 'jira-cli', label],
    { env: {}, encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'] });
  if (hidden) process.stderr.write('\n');
  if (hidden && result.status === 2) throw new CliError('INVALID_CREDENTIAL', 'Token exceeds 64 KiB.', 3);
  if (result.status !== 0) throw new CliError('INIT_CANCELLED', 'Jira setup was cancelled.');
  if (!hidden) return result.stdout;
  // Noncanonical input leaves line editing to the caller.
  const chars: string[] = [];
  for (const char of result.stdout) {
    if (char === '\b' || char === '\x7f') chars.pop();
    else if (char === '\x15') chars.length = 0;
    else if (char === '\x04') throw new CliError('INIT_CANCELLED', 'Jira setup was cancelled.');
    else chars.push(char);
  }
  return chars.join('');
}

export function confirmPlaintext() {
  if (!process.stdin.isTTY || !process.stderr.isTTY || !process.stdout.isTTY) throw new CliError('CONFIRMATION_REQUIRED', 'Choosing plaintext credential storage requires confirmation in an interactive terminal.', 3);
  if (!/^y(?:es)?$/i.test(prompt('Store Jira tokens in owner-only plaintext files? [y/N] ').trim())) throw new CliError('INIT_CANCELLED', 'Credential-store change cancelled.');
}

function checkSite(config: Config, name: string, site: string) {
  if (config.profiles[name] && config.profiles[name].baseUrl !== site) {
    throw new CliError('PROFILE_MISMATCH', 'This profile already belongs to another Jira site.', 2, 'Choose a different profile name.');
  }
}

export async function initProfile(flags: Flags, env: NodeJS.ProcessEnv,
  askTarget: () => {site: string; name: string} = () => ({ site: prompt('Jira 地址： '), name: prompt('Profile 名称： ') }),
  askLogin = (auth: string) => ({ username: auth === 'bearer' ? '' : prompt('Jira 用户名（Cloud 使用邮箱）： ').trim(), token: prompt('Jira API Token： ', true) }),
  existingOnly = false, askLanguage = (current: string) => prompt(`Completion language / 补全语言 (en/zh) [${current}]： `)) {
  const path = configPath(flags, env);
  const target = askTarget();
  const site = baseUrl(target.site.trim());
  const name = target.name.trim();
  const config = await readConfig(path);
  checkName(name, Object.hasOwn(config.profiles, name));
  checkSite(config, name, site);
  const saved = config.profiles[name];
  if (existingOnly && (!saved || saved.auth === 'none')) throw new CliError('AUTH_REQUIRED', 'Select a saved profile using basic or bearer authentication.', 3);
  const auth = saved?.auth === 'bearer' ? 'bearer' : 'basic';
  const { username, token } = askLogin(auth);
  if ((auth === 'basic' && !username) || !token?.trim() || /[\r\n\0]/.test(token)) throw new CliError('AUTH_REQUIRED', 'Enter a Jira username and API token.', 3);
  if (Buffer.byteLength(token) > 65536) throw new CliError('INVALID_CREDENTIAL', 'Token exceeds 64 KiB.', 3);
  const language = existingOnly ? undefined : completionLanguage(askLanguage(config.language ?? 'en').trim() || config.language || 'en');
  const next = profile({ baseUrl: site, flavor: saved?.flavor ?? inferFlavor(site), ...(saved?.siteUrl ? {siteUrl: saved.siteUrl} : {}),
    ...(saved?.description ? {description: saved.description} : {}), auth, ...(username ? { username } : {}) });
  const verified = !flags['no-verify'];
  if (verified) await new JiraClient({ ...next, token, timeout: 10000, retries: 0 }).identity();

  const updated = await updateConfig(path, async (latest, stage) => {
    checkSite(latest, name, site);
    if (JSON.stringify(latest.profiles[name]) !== JSON.stringify(saved) || latest.credentialStore !== config.credentialStore)
      throw new CliError('PROFILE_MISMATCH', 'Profile or credential store changed during login. Retry using the current settings.');
    latest.profiles[name] = await stage(name, next, latest.credentialStore ?? 'keychain', token);
    if (language) latest.language = language;
    if (!existingOnly) latest.current = name;
  });
  return { profile: name, baseUrl: site, credentialSource: updated.credentialStore, verified };
}

/** The interactive flow keeps all draft credentials in memory until identity verification succeeds. */
export async function guidedInit(flags: Flags, env: NodeJS.ProcessEnv, ask = prompt) {
  const config = await readConfig(configPath(flags, env));
  let name = typeof flags.profile === 'string' ? flags.profile : '';
  if (!name) {
    const names = Object.keys(config.profiles);
    name = ask(`Profile 名称${names.length ? ' (' + names.join(', ') + ')' : ''} [${config.current ?? 'default'}]： `).trim() || config.current || 'default';
  }
  const saved = config.profiles[name];
  checkName(name, Boolean(saved));
  const language = completionLanguage(ask(`Completion language / 补全语言 (en/zh) [${config.language ?? 'en'}]： `).trim() || config.language || 'en');
  let selection = '';
  while (!['skip', ...skillTargetNames].includes(selection)) {
    selection = ask('安装 Skill (agents 共享/codex/claude/all/skip，其他见 skills targets) [all]： ').trim().toLowerCase() || 'all';
  }
  let target = '';
  let credentials: {username: string; token: string} | undefined;
  let result;
  while (!result) {
    try {
      if (!target) target = ask(`Jira 地址${saved ? ' [' + saved.baseUrl + ']' : ''}： `).trim() || saved?.baseUrl || '';
      result = await initProfile(flags, env, () => ({name, site: target}), auth => {
        credentials ??= {
          username: auth === 'bearer' ? '' : ask(`Jira 用户名（Cloud 使用邮箱）${saved?.username ? ' [' + saved.username + ']' : ''}： `).trim() || saved?.username || '',
          token: ask('Jira API Token： ', true),
        };
        return credentials;
      }, false, () => language);
    } catch (error) {
      if (!(error instanceof CliError) || !['INVALID_URL', 'INSECURE_URL', 'PROFILE_MISMATCH', 'AUTH_REQUIRED', 'UNAUTHORIZED', 'FORBIDDEN', 'NETWORK_ERROR', 'HTTP_ERROR', 'RATE_LIMITED', 'NOT_FOUND', 'AUTH_REDIRECT', 'INVALID_RESPONSE'].includes(error.code)) throw error;
      const action = ask(`${error.message}  retry / edit / cancel [edit]： `).trim().toLowerCase() || 'edit';
      if (action === 'retry') continue;
      if (action !== 'edit') throw new CliError('INIT_CANCELLED', 'Jira setup was cancelled.');
      target = ''; credentials = undefined;
    }
  }
  const warnings: string[] = [];
  let skills: Awaited<ReturnType<typeof manageSkills>> = [];
  if (selection !== 'skip') {
    try { skills = await manageSkills(true, selection, env); }
    catch { warnings.push(`Profile saved. Retry Skill installation with jira-cli skills install --target ${selection}`); }
  }
  return { ...result, language, skills, warnings };
}

export async function readTokenStdin(input: AsyncIterable<Buffer | string> = process.stdin) {
  if (input === process.stdin && process.stdin.isTTY) throw new CliError('INVALID_ARGUMENT', 'Pipe one Jira token into --token-stdin.');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of input) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > 65538) throw new CliError('INVALID_CREDENTIAL', 'Token exceeds 64 KiB.', 3);
    chunks.push(bytes);
  }
  const token = Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '');
  if (Buffer.byteLength(token) > 65536) throw new CliError('INVALID_CREDENTIAL', 'Token exceeds 64 KiB.', 3);
  if (!token.trim() || /[\r\n\0]/.test(token)) throw new CliError('INVALID_CREDENTIAL', 'Supply one nonempty token on stdin.', 3);
  return token;
}
