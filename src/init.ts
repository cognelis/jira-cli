import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { JiraClient } from './client';
import { baseUrl, checkName, configPath, inferFlavor, profile, readConfig, updateConfig, type Config, type Flags, type Profile } from './config';
import { CliError } from './errors';
import { accountFor, keychain, retireKeychainEntry } from './keychain';

function prompt(label: string, hidden = false): string {
  if (process.platform !== 'darwin') throw new CliError('KEYCHAIN_UNAVAILABLE', 'jira-cli init requires macOS Keychain.', 3,
    'On this platform, use config set with JIRA_TOKEN or a restricted token file.');
  if (!process.stdin.isTTY || !process.stderr.isTTY) throw new CliError('TTY_REQUIRED', 'Run jira-cli init in an interactive terminal.');
  // Bash read -s handles terminal echo and cancellation. Only its private stdout pipe carries the answers.
  const script = `IFS= read ${hidden ? '-rs' : '-r'} -p "$1" answer || exit 1; printf '%s' "$answer"`;
  const result = spawnSync('/bin/bash', ['--noprofile', '--norc', '-c', script, 'jira-cli', label],
    { env: {}, encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'] });
  if (hidden) process.stderr.write('\n');
  if (result.status !== 0) throw new CliError('INIT_CANCELLED', 'Jira setup was cancelled.');
  return result.stdout;
}

function checkSite(config: Config, name: string, site: string) {
  if (config.profiles[name] && config.profiles[name].baseUrl !== site) {
    throw new CliError('PROFILE_MISMATCH', 'This profile already belongs to another Jira site.', 2, 'Choose a different profile name.');
  }
}

export async function initProfile(flags: Flags, env: NodeJS.ProcessEnv,
  askTarget = () => ({ site: prompt('Jira 地址： '), name: prompt('Profile 名称： ') }),
  askLogin = () => ({ username: prompt('Jira 用户名（Cloud 使用邮箱）： ').trim(), token: prompt('Jira API Token： ', true) })) {
  const path = configPath(flags, env);
  const target = askTarget();
  const site = baseUrl(target.site.trim());
  const name = target.name.trim();
  checkName(name);
  const config = await readConfig(path);
  checkSite(config, name, site);
  const saved = config.profiles[name];
  const { username, token } = askLogin();
  if (!username || !token?.trim() || /[\r\n\0]/.test(token)) throw new CliError('AUTH_REQUIRED', 'Enter a Jira username and API token.', 3);
  const next = profile({ baseUrl: site, flavor: saved?.flavor ?? inferFlavor(site), ...(saved?.siteUrl ? {siteUrl: saved.siteUrl} : {}),
    auth: 'basic', username, keychainId: randomUUID() });
  await new JiraClient({ ...next, token, timeout: 10000, retries: 0 }).identity();

  const account = accountFor(path, name, next);
  let previous: Profile | undefined;
  keychain.write(account, token);
  try {
    if (keychain.read(account) !== token) throw new CliError('KEYCHAIN_ERROR', 'Could not verify the saved Keychain entry.', 3);
    await updateConfig(path, config => {
      checkSite(config, name, site);
      previous = config.profiles[name];
      config.profiles[name] = next;
      config.current = name;
    });
  } catch (error) {
    keychain.remove(account);
    throw error;
  }
  retireKeychainEntry(path, name, previous);
  return { profile: name, baseUrl: site, credentialSource: 'keychain', verified: true };
}
