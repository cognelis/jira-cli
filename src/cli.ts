import { skillTargets } from './skill-targets';
import { parseArgs } from 'node:util';
import { bundledMarkdown, manageSkills } from './skills';
import { resolve } from 'node:path';
import { checkOutputPath } from './output-path';
import { CliError, clean, items, object } from './errors';
import { atomicWrite, setCredentialStore, completionLanguage, updateProfile, checkName, configPath, connection, inferFlavor, profile, readConfig, updateConfig, stringFlag, type Flags } from './config';
import { integer } from './errors';
import { JiraClient, RequestPreview, searchFields, type ListOptions } from './client';
import { commandGlobals, formats, suggestions, completionScripts } from './completion';
import { humanOutput, issueCsv, issueMarkdown } from './render';
import { parseStore, storedIn } from './credentials';
import { confirmPlaintext, guidedInit, initProfile, readTokenStdin } from './init';
import manifest from '../package.json';

const globals = ['output', 'config', 'profile', 'base-url', 'flavor', 'auth', 'username', 'token-file', 'timeout', 'retries', 'format', 'out'];
const pagination = ['limit', 'cursor', 'all', 'max-pages'];
const commands: Record<string, { args: number; options: string[]; usage: string }> = {
  'skills targets': { args: 0, options: [], usage: 'skills targets  (list Skill targets and roots)' },
  'skills install': { args: 0, options: ['target', 'dir', 'dry-run'], usage: 'skills install [--target NAME | --dir ROOT] [--dry-run]  (default: all; see skills targets)' },
  'skills status': { args: 0, options: ['target', 'dir', 'check'], usage: 'skills status [--target NAME | --dir ROOT] [--check]  (exit 1 unless all current)' },
  'auth login': { args: 0, options: ['token-stdin', 'no-verify'], usage: 'auth login [--profile NAME] [--token-stdin] [--no-verify]  (verify and save a login for a saved profile)' },
  'auth check': { args: 0, options: [], usage: 'auth check  (verify the active Jira identity)' },
  'auth logout': { args: 0, options: [], usage: 'auth logout [--profile NAME]  (remove the saved credential binding)' },
  'config path': { args: 0, options: [], usage: 'config path  (show the local config path)' },
  'profile update': { args: 1, options: ['description', 'site-url', 'base-url', 'flavor', 'auth', 'username', 'token-file'], usage: 'profile update NAME [--site-url URL] [--base-url URL] [--flavor FLAVOR] [--auth MODE] [--username USER] [--token-file PATH] [--description TEXT]' },
  'profile remove': { args: 1, options: [], usage: 'profile remove NAME  (remove the saved profile and its managed credential)' },
  'skills show': { args: 0, options: [], usage: 'skills show  (alias: skill show; print the bundled Agent Skill as Markdown, offline)' },
  'completion': { args: 1, options: [], usage: 'completion <zsh|bash|fish|powershell|elvish>  (print shell completion script)' },
  'init': { args: 0, options: ['profile'], usage: 'init [NAME]  (enter a Jira URL, verify login and save to the selected credential store)' },
  'issue get': { args: 1, options: ['fields', 'expand'], usage: 'issue get <KEY|ID|URL> [--fields summary,description] [--expand names] [--format markdown]' },
  'issue transitions': { args: 1, options: [], usage: 'issue transitions <KEY|ID|URL>  (list available transitions)' },
  'search': { args: 1, options: [...pagination, 'fields'], usage: 'search <JQL> [--fields summary,status] [--format csv] [--all] [--limit 50] [--cursor CURSOR] [--max-pages 100]' },
  'comment list': { args: 1, options: pagination, usage: 'comment list <KEY|ID|URL> [--all] [--cursor CURSOR]' },
  'attachment list': { args: 1, options: [], usage: 'attachment list <KEY|ID|URL>  (metadata; no file download)' },
  'project list': { args: 0, options: pagination, usage: 'project list [--all]' },
  'project get': { args: 1, options: [], usage: 'project get <KEY|ID>' },
  'field list': { args: 0, options: [], usage: 'field list  (discover customfield_NNN identifiers)' },
  'whoami': { args: 0, options: [], usage: 'whoami' },
  'doctor': { args: 0, options: ['no-update-check'], usage: 'doctor [--no-update-check]  (verify serverInfo and authenticated identity)' },
  'auth status': { args: 0, options: [], usage: 'auth status  (local configuration only; does not authenticate)' },
  'profile list': { args: 0, options: [], usage: 'profile [list]  (list saved profiles and mark the default)' },
  'profile show': { args: 1, options: ['profile'], usage: 'profile show [NAME]  (show one saved profile)' },
  'profile add': { args: 1, options: ['description', 'base-url', 'site-url', 'flavor', 'auth', 'username', 'token-file', 'activate'], usage: 'profile add <NAME> --base-url URL [--description TEXT] [--activate]' },
  'profile use': { args: 1, options: [], usage: 'profile use <NAME>  (set the default profile)' },
  'config set': { args: 1, options: ['migrate', 'description', 'site-url', 'activate', 'overwrite'], usage: 'config set credential-store keychain|file [--migrate]  OR  config set language en|zh  OR  config set default-profile NAME  OR  config set <NAME> --base-url URL --flavor datacenter|cloud [--auth bearer|basic|none] [--username USER] [--token-file PATH] [--site-url URL] [--activate] [--overwrite]' },
  'config use': { args: 1, options: [], usage: 'config use <NAME>' },
  'config show': { args: 0, options: [], usage: 'config show' },
  'version': { args: 0, options: [], usage: 'version' },
};
const booleans = ['check', 'migrate', 'json', 'token-stdin', 'no-verify', 'no-update-check', 'dry-run', 'raw', 'help', 'version', 'all', 'activate', 'overwrite'];
const strings = [...new Set(['config-file', 'timeout-seconds', 'out-file', ...globals, ...Object.values(commands).flatMap(c => c.options)])].filter(k => !booleans.includes(k));

export function help(): string {
  return `jira-cli ${manifest.version} — read-only Jira Data Center / Cloud CLI\n\n${Object.values(commands).map(c => `  jira-cli ${c.usage}`).join('\n')}\n\nGlobal options (before or after commands):\n  --profile NAME, --config-file FILE (or --config FILE), --base-url URL, --flavor datacenter|cloud\n  --auth bearer|basic|none, --username USER, --token-file FILE\n  --timeout-seconds SECONDS (30), --timeout SECONDS, --retries 0..3 (2)\n  --output auto|table|text|json|raw, --json, --raw (JSON data only)\n  --format text|json|ndjson|markdown|csv (terminal: text; pipes/files: json), --out-file FILE (silent atomic export), --out FILE (with receipt), both require regular files, --dry-run (preview Skill installation or the first data request), --help (-h), --version (-V or -v)\n\nCredentials: managed macOS Keychain or private file, JIRA_TOKEN or an external mode-0600 token file.\nNo token argument, browser credential extraction or Jira write commands.\nJSON is lossless. Markdown is only supported by issue get. NDJSON is only for lists. CSV is only for search.\n--limit is the page size; --all follows pages up to --max-pages (100).\nSee README.md and docs/api-research.md for setup, endpoints and limitations.\n`;
}

interface IO { isTTY?: boolean; prompt?: (label: string, hidden?: boolean) => string; out(text: string): void; err(text: string): void }
const defaultIO: IO = { isTTY: process.stdout.isTTY, out: text => { process.stdout.write(text); }, err: text => { process.stderr.write(text); } };

function parse(argv: string[]) {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, strict: true, tokens: true, options: {
      V: { type: 'boolean', short: 'V' },
      ...Object.fromEntries(strings.map(k => [k, { type: 'string' as const }])),
      ...Object.fromEntries(booleans.map(k => [k, { type: 'boolean' as const, ...(k === 'help' ? { short: 'h' } : k === 'version' ? { short: 'v' } : {}) }])),
    } });
  } catch { throw new CliError('INVALID_ARGUMENT', 'Unknown option or missing option value.', 2, 'Run jira-cli --help. Tokens must be supplied through JIRA_TOKEN or --token-file.'); }
  const seen = new Set<string>();
  for (const token of parsed.tokens ?? []) {
    if (token.kind !== 'option') continue;
    const aliases: Record<string, string> = { V: 'version', 'config-file': 'config', 'out-file': 'out', 'timeout-seconds': 'timeout' };
    const key = aliases[token.name] ?? token.name;
    if (seen.has(key)) throw new CliError('INVALID_ARGUMENT', `Option --${token.name} was provided more than once.`);
    seen.add(key);
  }
  const flags = parsed.values as Flags;
  if (flags['config-file'] !== undefined) { flags.config = flags['config-file']; delete flags['config-file']; }
  if (flags['timeout-seconds'] !== undefined) { flags.timeout = flags['timeout-seconds']; delete flags['timeout-seconds']; }
  for (const [key, value] of Object.entries(flags)) {
    if (typeof value === 'string' && !value.trim() && key !== 'description') throw new CliError('INVALID_ARGUMENT', `--${key} requires a nonempty value.`);
  }
  if (flags.V) { flags.version = true; delete flags.V; }
  const positionals = parsed.positionals;
  if (positionals[0] === 'help') { positionals.shift(); flags.help = true; }
  if (positionals[0] === 'skill') positionals[0] = 'skills';
  if (flags.help || (!positionals.length && !flags.version)) return { command: 'help', args: positionals, flags };
  if (flags.version) {
    if (positionals.length) throw new CliError('INVALID_ARGUMENT', '--version does not take a command.');
    positionals.push('version');
  }
  const joined = positionals.slice(0, 2).join(' ');
  const command = joined === 'profile' ? 'profile list' : Object.hasOwn(commands, joined) ? joined : positionals[0];
  const definition = commands[command];
  if (!Object.hasOwn(commands, command)) throw new CliError('UNKNOWN_COMMAND', 'Unknown command.', 2, 'Run jira-cli --help.');
  const args = positionals.slice(command.includes(' ') ? 2 : 1);
  const optionalName = (command === 'profile show' && !args.length) || (command === 'init' && args.length === 1);
  const globalSetting = command === 'config set' && ['credential-store', 'language', 'default-profile'].includes(args[0]) && args.length === 2;
  if ((!optionalName && !globalSetting && args.length !== definition.args) || args.some(arg => !arg.trim())) throw new CliError('INVALID_ARGUMENT', `Usage: jira-cli ${definition.usage}`);
  if (command === 'init' && args.length && flags.profile && flags.profile !== args[0]) throw new CliError('INVALID_ARGUMENT', 'Conflicting profile names.');
  if (flags.migrate && !(globalSetting && args[0] === 'credential-store')) throw new CliError('INVALID_ARGUMENT', '--migrate applies only to credential-store.');
  if (globalSetting && Object.keys(flags).some(key => !['config','format','output','json','raw','out','out-file','migrate'].includes(key))) throw new CliError('INVALID_ARGUMENT', 'A connection option is not supported by this setting.');
  const globalOptions = commandGlobals(command, globals);
  const allowed = new Set([...globalOptions, ...definition.options, 'help', 'version', 'config', 'out-file', 'output', 'json', 'raw']);
  for (const key of Object.keys(flags)) if (!allowed.has(key)) throw new CliError('INVALID_ARGUMENT', `--${key} is not supported by ${command}.`);
  if (flags.output !== undefined) {
    if (flags.format !== undefined || !['auto', 'json', 'table', 'raw', 'text'].includes(String(flags.output))) throw new CliError('INVALID_ARGUMENT', 'Use either --format or --output auto|json|table|text|raw.');
    if (flags.output === 'raw') flags.raw = true;
    else if (flags.output !== 'auto') flags.format = flags.output === 'table' ? 'text' : flags.output;
  }
  if (flags.format === 'csv' && (flags.raw || flags.json)) throw new CliError('INVALID_ARGUMENT', 'Use --format csv without --json or --raw.');
  if (flags.json) flags.format = 'json';
  return { command, args, flags };
}

async function doctor(flags: Flags, env: NodeJS.ProcessEnv) {
  const checks = [{name: 'version', status: 'pass', message: `jira-cli ${manifest.version}`}];
  const details: Record<string, unknown> = {cliVersion: manifest.version};
  let stage = 'configuration';
  try {
    const config = await connection(flags, env);
    Object.assign(details, {baseUrl: config.baseUrl, flavor: config.flavor, profile: config.profile ?? null});
    checks.push({name: stage, status: 'pass', message: 'Jira connection configured.'});
    const client = new JiraClient(config);
    stage = 'serverInfo';
    const server = object(await client.request('/serverInfo'));
    Object.assign(details, {serverVersion: server.version ?? null, deploymentType: server.deploymentType ?? null});
    checks.push({name: stage, status: 'pass', message: 'Jira server information available.'});
    stage = 'identity';
    Object.assign(details, await client.identity());
    checks.push({name: stage, status: 'pass', message: 'Jira identity verified.'});
    return {code: 0, data: {...details, authenticated: true, healthy: true, checks}};
  } catch (error) {
    if (!(error instanceof CliError) || error.exitCode === 2 || flags['out-file'] || flags.out) throw error;
    checks.push({name: stage, status: 'fail', message: error.message});
    return {code: error.exitCode, data: {...details, authenticated: false, healthy: false, checks,
      error: {code: error.code, message: error.message, status: error.status, reason: error.reason, hint: error.hint}}};
  }
}

// Select the error renderer even when the parser rejects the arguments.
function textErrors(argv: string[], tty: boolean) {
  if (argv.includes('--raw') || argv.includes('--json')) return false;
  const i = argv.findIndex(word => /^--(?:format|output)(?:=|$)/.test(word));
  if (i < 0) return tty;
  const mode = argv[i].includes('=') ? argv[i].split('=')[1] : argv[i + 1];
  return mode === 'text' || mode === 'table' || (mode === 'auto' && tty);
}

export async function run(argv: string[], env = process.env, io: IO = defaultIO): Promise<number> {
  let humanErrors = textErrors(argv, Boolean(io.isTTY));
  let commandId: string | undefined;
  try {
    if (argv[0] === '__complete') {
      const describe = argv[1] === '--menu' ? 'menu' : argv[1] === '--describe';
      for (const word of await suggestions(argv.slice(describe ? 2 : 1), env, commands, globals, strings, describe)) io.out(word + '\n');
      return 0;
    }
    const { command, args, flags } = parse(argv);
    commandId = command.replaceAll(' ', '.');
    const file = stringFlag(flags, 'out-file');
    const destination = file ?? stringFlag(flags, 'out');
    if (destination) checkOutputPath(destination, configPath(flags, env));
    const emit = async (text: string) => {
      if (file) await atomicWrite(resolve(file), text);
      else io.out(text);
    };
    if (flags.version) { await emit(manifest.version + '\n'); return 0; }
    if (command === 'help') {
      if (!args.length) await emit(help());
      else {
        const topic = args.join(' ');
        const entries = Object.entries(commands).filter(([name]) => name === topic || name.startsWith(topic + ' '));
        if (!entries.length) throw new CliError('UNKNOWN_COMMAND', 'Unknown help topic.');
        await emit(entries.map(([, c]) => '  jira-cli ' + c.usage).join('\n') + '\n');
      }
      return 0;
    }
    if (command === 'skills show') {
      await emit(await bundledMarkdown());
      return 0;
    }
    if (command === 'completion') {
      if (!Object.hasOwn(completionScripts, args[0])) throw new CliError('INVALID_ARGUMENT', 'Usage: jira-cli completion <zsh|bash|fish|powershell|elvish>');
      await emit(completionScripts[args[0]]);
      return 0;
    }
    const format = flags.raw ? 'json' : stringFlag(flags, 'format') ?? (io.isTTY && !flags.out && !file ? 'text' : 'json');
    humanErrors = format === 'text';
    if (!formats(command).includes(format)) throw new CliError('INVALID_ARGUMENT', `Formats for ${command}: ${formats(command).join(', ')}.`);
    if (flags['dry-run'] && ['markdown', 'ndjson', 'csv'].includes(format)) throw new CliError('INVALID_ARGUMENT', 'Request previews support JSON or text.');
    const columns = format === 'csv' ? (stringFlag(flags, 'fields') ?? searchFields).split(',').map(s => s.trim()) : [];
    if (columns.some(s => !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(s)) || new Set(columns).size !== columns.length) {
      throw new CliError('INVALID_ARGUMENT', 'CSV needs a comma-separated list of distinct field IDs, such as summary,status,customfield_12345.');
    }

    const list: ListOptions = {
      limit: integer(stringFlag(flags, 'limit') ?? '50', 'limit', 1, 100),
      maxPages: integer(stringFlag(flags, 'max-pages') ?? '100', 'max-pages', 1, 1000),
      cursor: stringFlag(flags, 'cursor'), all: flags.all === true,
    };
    let exitCode = 0;
    let data: unknown;
    const notices: string[] = [];
    if (command === 'version') data = { version: manifest.version };
    else if (command === 'doctor') {
      const result = await doctor(flags, env);
      data = result.data;
      exitCode = result.code;
    } else if (command === 'init') {
      const {warnings, ...result} = await guidedInit({ ...flags, profile: args[0] ?? flags.profile }, env, io.prompt);
      data = result;
      notices.push(...warnings);
    } else if (command === 'skills targets') {
      data = skillTargets(env);
    } else if (command === 'skills install' || command === 'skills status') {
      const results = await manageSkills(command === 'skills install' && !flags['dry-run'], stringFlag(flags, 'target'), env, stringFlag(flags, 'dir'), destination);
      data = results;
      if (flags.check && results.some(row => row.status !== 'current')) exitCode = 1;
      if (flags['dry-run']) commandId = 'skills.plan';
    } else if (command === 'auth login') {
      const config = await readConfig(configPath(flags, env));
      const name = stringFlag(flags, 'profile') ?? env.JIRA_PROFILE ?? config.current;
      if (!name || !Object.hasOwn(config.profiles, name)) throw new CliError('UNKNOWN_PROFILE', 'Select a saved profile or run jira-cli init.', 3);
      const saved = config.profiles[name];
      const token = flags['token-stdin'] ? await readTokenStdin() : undefined;
      const login = token === undefined ? undefined : () => ({username: saved.username ?? '', token});
      data = await initProfile(flags, env, () => ({ name, site: saved.baseUrl }), login, true);
    } else if (command === 'auth logout' || command.startsWith('config ') || command.startsWith('profile ')) {
      const path = configPath(flags, env);
      if (command === 'config path') data = { path };
      else if (command === 'config show') {
        const config = await readConfig(path);
        data = { path, language: config.language, credentialStore: config.credentialStore, current: config.current ?? null, profiles: Object.entries(config.profiles).map(([name, value]) => {
          const { keychainId, managedFileId, ...settings } = value;
          return { name, ...settings, credentialStore: storedIn(value) ?? null, credentialSource: settings.auth === 'none' ? 'none' : env.JIRA_TOKEN ? 'environment' : settings.tokenFile ? 'file' : storedIn(value) ?? 'none' };
        }) };
      }
      else if (command === 'config set' && args[0] === 'credential-store' && args.length === 2) {
        data = await setCredentialStore(path, parseStore(args[1]), flags.migrate === true, confirmPlaintext);
      } else if (command === 'config set' && args[0] === 'language' && args.length === 2) {
        const language = completionLanguage(args[1]);
        await updateConfig(path, config => { config.language = language; });
        data = { key: 'language', value: language };
      } else if (command === 'config set' && args[0] === 'default-profile' && args.length === 2) {
        const name = args[1];
        await updateConfig(path, config => {
          if (!Object.hasOwn(config.profiles, name)) throw new CliError('UNKNOWN_PROFILE', 'Selected Jira profile does not exist.', 3);
          config.current = name;
        });
        data = { key: 'default-profile', value: name };
      }
      else if (command === 'profile list' || command === 'profile show') {
        const {current, profiles} = await readConfig(path);
        if (command === 'profile list') {
          data = { current: current ?? null, profiles: Object.entries(profiles).map(([name, p]) => ({ name, baseUrl: p.baseUrl, auth: p.auth, ...(p.description ? {description: p.description} : {}) })) };
        } else {
          const name = args[0] ?? stringFlag(flags, 'profile') ?? env.JIRA_PROFILE ?? current;
          if (!name || !Object.hasOwn(profiles, name)) throw new CliError('UNKNOWN_PROFILE', 'No matching saved profile.', 3, 'Run jira-cli profile list.');
          const {baseUrl, flavor, auth, username, siteUrl, description} = profiles[name];
          data = { name, profile: name, current: current ?? null, credentialStore: storedIn(profiles[name]) ?? null, baseUrl, flavor, auth,
            ...(description ? {description} : {}), ...(siteUrl ? { siteUrl } : {}), ...(username ? { username } : {}) };
        }
      }
      else {
        let name = args[0];
        const config = await updateConfig(path, config => {
          if (command === 'config set' || command === 'profile add') {
            checkName(name, Object.hasOwn(config.profiles, name));
            if (Object.hasOwn(config.profiles, name) && !flags.overwrite) throw new CliError('PROFILE_EXISTS', 'Profile already exists; use config set --overwrite to replace it.');
            const configuredBase = stringFlag(flags, 'base-url');
            if (!configuredBase) throw new CliError('INVALID_ARGUMENT', `${command} requires --base-url URL.`);
            const flavor = stringFlag(flags, 'flavor') ?? inferFlavor(configuredBase);
            config.profiles[name] = profile({
              baseUrl: configuredBase, flavor, ...(flags.description ? {description: flags.description} : {}),
              auth: stringFlag(flags, 'auth') ?? (flavor === 'cloud' ? 'basic' : 'bearer'),
              ...(stringFlag(flags, 'username') ? { username: stringFlag(flags, 'username') } : {}),
              ...(stringFlag(flags, 'token-file') ? { tokenFile: resolve(stringFlag(flags, 'token-file')!) } : {}),
              ...(stringFlag(flags, 'site-url') ? { siteUrl: stringFlag(flags, 'site-url') } : {}),
            });
            if (flags.activate) config.current = name;
          } else {
            if (command === 'auth logout') name = stringFlag(flags, 'profile') ?? env.JIRA_PROFILE ?? config.current ?? '';
            if (!Object.hasOwn(config.profiles, name)) throw new CliError('UNKNOWN_PROFILE', 'Selected Jira profile does not exist.', 3);
            const saved = config.profiles[name];
            if (command === 'profile remove') {
              delete config.profiles[name];
              if (config.current === name) delete config.current;
            } else if (command === 'auth logout') {
              config.profiles[name] = { ...saved };
              delete config.profiles[name].tokenFile;
              delete config.profiles[name].keychainId;
              delete config.profiles[name].managedFileId;
            } else if (command === 'profile update') {
              const next = updateProfile(saved, flags);
              config.profiles[name] = next;
            } else config.current = name;
          }
        });
        data = { name, path, current: config.current ?? null, profile: name, ...(command === 'profile remove' ? {removed: true} : {}) };
      }
    } else {
      const preview = flags['dry-run'] === true;
      const config = await connection(flags, env, command !== 'auth status' && !preview);
      const client = new JiraClient(config, undefined, preview);
      try {
        if (command === 'auth status') {
          data = { profile: config.profile ?? null, baseUrl: config.baseUrl, flavor: config.flavor, auth: config.auth, username: config.username ?? null,
            credentialSource: config.auth === 'none' ? 'none' : env.JIRA_TOKEN ? 'environment' : config.tokenFile ? 'file' : storedIn(config) ?? 'none', verified: false };
        } else if (command === 'auth check') data = { ...await client.identity(), authenticated: true };
        else if (command === 'whoami') data = await client.request('/myself');
        else if (command === 'issue get') {
          data = await client.issue(args[0], stringFlag(flags, 'fields'), stringFlag(flags, 'expand'));
          const f = object(object(data).fields);
          if (f.comment) {
            const c = object(f.comment);
            if (typeof c.total === 'number' && Array.isArray(c.comments) && c.total > c.comments.length) notices.push('Embedded comments are incomplete; use comment list --all.');
          }
          if (stringFlag(flags, 'expand')?.split(',').includes('changelog')) notices.push('Expanded changelog can be truncated by Jira; this CLI does not claim complete change history.');
        } else if (command === 'issue transitions') data = { items: items(object(await client.request(`/issue/${client.issueKey(args[0])}/transitions`)).transitions), hasMore: false, nextCursor: null };
        else if (command === 'search') data = await client.search(args[0], list, format === 'csv' ? columns.join(',') : stringFlag(flags, 'fields'));
        else if (command === 'comment list') data = await client.comments(args[0], list);
        else if (command === 'project list') data = await client.projects(list);
        else if (command === 'project get') {
          if (!/^[A-Za-z0-9_]+$/.test(args[0])) throw new CliError('INVALID_ARGUMENT', 'Project key or numeric ID is required.');
          data = await client.request(`/project/${args[0]}`);
        } else if (command === 'field list') data = { items: items(await client.request('/field')), hasMore: false, nextCursor: null };
        else if (command === 'attachment list') data = { items: items(object((await client.issue(args[0], 'attachment')).fields).attachment), hasMore: false, nextCursor: null };
      } catch (error) {
        if (!(error instanceof RequestPreview)) throw error;
        data = error.plan;
      }
    }
    let text: string;
    if (format === 'text' && flags['dry-run'] && command !== 'skills install') text = JSON.stringify(data, null, 2) + '\n';
    else if (format === 'text') text = humanOutput(command, data, io.isTTY && !flags.out && !file ? env : undefined);
    else if (format === 'markdown') text = issueMarkdown(object(data));
    else if (format === 'ndjson' || format === 'csv') {
      const page = object(data);
      const rows = items(command === 'profile list' ? page.profiles : page.items);
      text = format === 'csv' ? issueCsv(rows, columns) : rows.map(row => JSON.stringify(row) + '\n').join('');
      if (page.hasMore) io.err(JSON.stringify({ _notice: { pagination: { hasMore: true, nextCursor: page.nextCursor } } }) + '\n');
    } else text = JSON.stringify(flags.raw ? data : { schemaVersion: '1', command: commandId, data, meta: notices.length ? { warnings: notices } : {} }, null, 2) + '\n';
    for (const notice of notices) if (format !== 'json' || flags.raw) io.err((format === 'text' ? notice : JSON.stringify({ _notice: { message: notice } })) + '\n');
    const output = stringFlag(flags, 'out');
    if (output) {
      const path = resolve(output);
      await atomicWrite(path, text);
      if (io.isTTY && (!flags.format || format === 'text')) io.out(`已写入 ${clean(path)}（${Buffer.byteLength(text)} 字节）\n`);
      else io.out(JSON.stringify({ schemaVersion: 1, ok: true, command, data: { outputPath: path, bytes: Buffer.byteLength(text) } }) + '\n');
    } else await emit(text);
    return exitCode;
  } catch (error) {
    const e = error instanceof CliError ? error : new CliError('LOCAL_ERROR', 'Local operation failed.', 2, 'Check input, file permissions and destination directory.');
    if (humanErrors) io.err(`${e.code}  ${clean(e.message)}\n${e.hint ? clean(e.hint) + '\n' : ''}`);
    else io.err(JSON.stringify({ schemaVersion: '1', ...(commandId ? {command: commandId} : {}), error: { code: e.code, message: e.message, ...(e.hint ? { hint: e.hint } : {}), ...(e.status ? { status: e.status } : {}), ...(e.reason ? { reason: e.reason } : {}) } }) + '\n');
    return e.exitCode;
  }
}
