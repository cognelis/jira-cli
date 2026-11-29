import { parseArgs } from 'node:util';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { CliError, clean, items, object } from './errors';
import { atomicWrite, checkName, configPath, connection, inferFlavor, profile, readConfig, updateConfig, stringFlag, type Profile, type Flags } from './config';
import { integer } from './errors';
import { JiraClient, type ListOptions } from './client';
import { commandGlobals, formats, suggestions, zshCompletion } from './completion';
import { humanOutput, issueMarkdown } from './render';
import { retireKeychainEntry } from './keychain';
import { initProfile } from './init';
import manifest from '../package.json';

const globals = ['config', 'profile', 'base-url', 'flavor', 'auth', 'username', 'token-file', 'timeout', 'retries', 'format', 'out'];
const pagination = ['limit', 'cursor', 'all', 'max-pages'];
const commands: Record<string, { args: number; options: string[]; usage: string }> = {
  'skills show': { args: 0, options: [], usage: 'skills show  (print the bundled Agent Skill as Markdown, offline)' },
  'completion': { args: 1, options: [], usage: 'completion zsh  (print shell completion script)' },
  'init': { args: 0, options: [], usage: 'init  (macOS: enter a Jira URL and profile name, verify login and save to Keychain)' },
  'issue get': { args: 1, options: ['fields', 'expand'], usage: 'issue get <KEY|ID|URL> [--fields summary,description] [--expand names] [--format markdown]' },
  'issue transitions': { args: 1, options: [], usage: 'issue transitions <KEY|ID|URL>  (list available transitions)' },
  'search': { args: 1, options: [...pagination, 'fields'], usage: 'search <JQL> [--all] [--limit 50] [--cursor CURSOR] [--max-pages 100]' },
  'comment list': { args: 1, options: pagination, usage: 'comment list <KEY|ID|URL> [--all] [--cursor CURSOR]' },
  'attachment list': { args: 1, options: [], usage: 'attachment list <KEY|ID|URL>  (metadata; no file download)' },
  'project list': { args: 0, options: pagination, usage: 'project list [--all]' },
  'project get': { args: 1, options: [], usage: 'project get <KEY|ID>' },
  'field list': { args: 0, options: [], usage: 'field list  (discover customfield_NNN identifiers)' },
  'whoami': { args: 0, options: [], usage: 'whoami' },
  'doctor': { args: 0, options: [], usage: 'doctor  (verify serverInfo and authenticated identity)' },
  'auth status': { args: 0, options: [], usage: 'auth status  (local configuration only; does not authenticate)' },
  'profile list': { args: 0, options: [], usage: 'profile [list]  (list saved profiles and mark the default)' },
  'profile show': { args: 1, options: ['profile'], usage: 'profile show [NAME]  (show one saved profile)' },
  'profile add': { args: 1, options: ['base-url', 'site-url', 'flavor', 'auth', 'username', 'token-file', 'activate'], usage: 'profile add <NAME> --base-url URL [--activate]' },
  'profile use': { args: 1, options: [], usage: 'profile use <NAME>  (set the default profile)' },
  'config set': { args: 1, options: ['site-url', 'activate', 'overwrite'], usage: 'config set <NAME> --base-url URL --flavor datacenter|cloud [--auth bearer|basic|none] [--username USER] [--token-file PATH] [--site-url URL] [--activate] [--overwrite]' },
  'config use': { args: 1, options: [], usage: 'config use <NAME>' },
  'config show': { args: 0, options: [], usage: 'config show' },
  'version': { args: 0, options: [], usage: 'version' },
};
const booleans = ['help', 'version', 'all', 'activate', 'overwrite'];
const strings = [...new Set([...globals, ...Object.values(commands).flatMap(c => c.options)])].filter(k => !booleans.includes(k));

export function help(): string {
  return `jira-cli ${manifest.version} — read-only Jira Data Center / Cloud CLI\n\n${Object.values(commands).map(c => `  jira-cli ${c.usage}`).join('\n')}\n\nGlobal options (before or after commands):\n  --profile NAME, --config FILE, --base-url URL, --flavor datacenter|cloud\n  --auth bearer|basic|none, --username USER, --token-file FILE\n  --timeout SECONDS (30), --retries 0..3 (2)\n  --format text|json|ndjson|markdown (terminal: text; pipes/files: json), --out FILE, --help, --version\n\nCredentials: macOS Keychain (init), JIRA_TOKEN or a mode-0600 token file.\nNo token argument, browser credential extraction or Jira write commands.\nJSON is lossless. Markdown is only supported by issue get. NDJSON is only for lists.\n--limit is the page size; --all follows pages up to --max-pages (100).\nSee README.md and docs/api-research.md for setup, endpoints and limitations.\n`;
}

interface IO { isTTY?: boolean; out(text: string): void; err(text: string): void }
const defaultIO: IO = { isTTY: process.stdout.isTTY, out: text => { process.stdout.write(text); }, err: text => { process.stderr.write(text); } };

function parse(argv: string[]) {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, strict: true, tokens: true, options: {
      ...Object.fromEntries(strings.map(k => [k, { type: 'string' as const }])),
      ...Object.fromEntries(booleans.map(k => [k, { type: 'boolean' as const, ...(k === 'help' ? { short: 'h' } : k === 'version' ? { short: 'v' } : {}) }])),
    } });
  } catch { throw new CliError('INVALID_ARGUMENT', 'Unknown option or missing option value.', 2, 'Run jira-cli --help. Tokens must be supplied through JIRA_TOKEN or --token-file.'); }
  const seen = new Set<string>();
  for (const token of parsed.tokens ?? []) {
    if (token.kind !== 'option') continue;
    if (seen.has(token.name)) throw new CliError('INVALID_ARGUMENT', `Option --${token.name} was provided more than once.`);
    seen.add(token.name);
  }
  const flags = parsed.values as Flags;
  const positionals = parsed.positionals;
  if (flags.help || (!positionals.length && !flags.version)) return { command: 'help', args: [], flags };
  if (flags.version) {
    if (positionals.length) throw new CliError('INVALID_ARGUMENT', '--version does not take a command.');
    return { command: 'version', args: [], flags };
  }
  const joined = positionals.slice(0, 2).join(' ');
  const command = joined === 'profile' ? 'profile list' : Object.hasOwn(commands, joined) ? joined : positionals[0];
  const definition = commands[command];
  if (!Object.hasOwn(commands, command)) throw new CliError('UNKNOWN_COMMAND', 'Unknown command.', 2, 'Run jira-cli --help.');
  const args = positionals.slice(command.includes(' ') ? 2 : 1);
  const optionalName = command === 'profile show' && !args.length;
  if ((!optionalName && args.length !== definition.args) || args.some(arg => !arg.trim())) throw new CliError('INVALID_ARGUMENT', `Usage: jira-cli ${definition.usage}`);
  const globalOptions = commandGlobals(command, globals);
  const allowed = new Set([...globalOptions, ...definition.options, 'help', 'version']);
  for (const key of Object.keys(flags)) if (!allowed.has(key)) throw new CliError('INVALID_ARGUMENT', `--${key} is not supported by ${command}.`);
  return { command, args, flags };
}

export async function run(argv: string[], env = process.env, io: IO = defaultIO): Promise<number> {
  let humanErrors = Boolean(io.isTTY) && !argv.some(word => word === '--format' || word.startsWith('--format='));
  try {
    if (argv[0] === '__complete') {
      const describe = argv[1] === '--describe';
      for (const word of await suggestions(argv.slice(describe ? 2 : 1), env, commands, globals, strings, describe)) io.out(word + '\n');
      return 0;
    }
    const { command, args, flags } = parse(argv);
    if (command === 'help') { io.out(help()); return 0; }
    if (command === 'skills show') {
      io.out(await readFile(new URL('../skills/jira-cli/SKILL.md', import.meta.url), 'utf8'));
      return 0;
    }
    if (command === 'completion') {
      if (args[0] !== 'zsh') throw new CliError('INVALID_ARGUMENT', 'Usage: jira-cli completion zsh');
      io.out(zshCompletion);
      return 0;
    }
    const format = stringFlag(flags, 'format') ?? (io.isTTY && !flags.out ? 'text' : 'json');
    humanErrors = format === 'text';
    if (!formats(command).includes(format)) throw new CliError('INVALID_ARGUMENT', `Formats for ${command}: ${formats(command).join(', ')}.`);
    const list: ListOptions = {
      limit: integer(stringFlag(flags, 'limit') ?? '50', 'limit', 1, 100),
      maxPages: integer(stringFlag(flags, 'max-pages') ?? '100', 'max-pages', 1, 1000),
      cursor: stringFlag(flags, 'cursor'), all: flags.all === true,
    };
    let data: unknown;
    const notices: string[] = [];
    if (command === 'version') data = { version: manifest.version, schemaVersion: 1 };
    else if (command === 'init') data = await initProfile(flags, env);
    else if (command.startsWith('config ') || command.startsWith('profile ')) {
      const path = configPath(flags, env);
      if (command === 'config show') data = { path, ...await readConfig(path) };
      else if (command === 'profile list' || command === 'profile show') {
        const {current, profiles} = await readConfig(path);
        if (command === 'profile list') {
          data = { current: current ?? null, items: Object.entries(profiles).map(([name, p]) => ({ name, baseUrl: p.baseUrl, auth: p.auth })), hasMore: false, nextCursor: null };
        } else {
          const name = args[0] ?? stringFlag(flags, 'profile') ?? env.JIRA_PROFILE ?? current;
          if (!name || !Object.hasOwn(profiles, name)) throw new CliError('UNKNOWN_PROFILE', 'No matching saved profile.', 2, 'Run jira-cli profile list.');
          const {baseUrl, flavor, auth, username, siteUrl} = profiles[name];
          data = { profile: name, current: current ?? null, baseUrl, flavor, auth,
            ...(siteUrl ? { siteUrl } : {}), ...(username ? { username } : {}) };
        }
      }
      else {
        const name = args[0]; checkName(name);
        let previous: Profile | undefined;
        const config = await updateConfig(path, config => {
          if (command === 'config set' || command === 'profile add') {
            if (Object.hasOwn(config.profiles, name) && !flags.overwrite) throw new CliError('PROFILE_EXISTS', 'Profile already exists; use config set --overwrite to replace it.');
            previous = config.profiles[name];
            const configuredBase = stringFlag(flags, 'base-url');
            if (!configuredBase) throw new CliError('INVALID_ARGUMENT', `${command} requires --base-url URL.`);
            const flavor = stringFlag(flags, 'flavor') ?? inferFlavor(configuredBase);
            config.profiles[name] = profile({
              baseUrl: configuredBase, flavor,
              auth: stringFlag(flags, 'auth') ?? (flavor === 'cloud' ? 'basic' : 'bearer'),
              ...(stringFlag(flags, 'username') ? { username: stringFlag(flags, 'username') } : {}),
              ...(stringFlag(flags, 'token-file') ? { tokenFile: resolve(stringFlag(flags, 'token-file')!) } : {}),
              ...(stringFlag(flags, 'site-url') ? { siteUrl: stringFlag(flags, 'site-url') } : {}),
            });
            if (flags.activate || !config.current) config.current = name;
          } else {
            if (!Object.hasOwn(config.profiles, name)) throw new CliError('UNKNOWN_PROFILE', 'Selected Jira profile does not exist.');
            config.current = name;
          }
        });
        retireKeychainEntry(path, name, previous);
        data = { path, current: config.current, profile: name };
      }
    } else {
      const config = await connection(flags, env, command !== 'auth status');
      const client = new JiraClient(config);
      if (command === 'auth status') {
        data = { baseUrl: config.baseUrl, flavor: config.flavor, auth: config.auth, username: config.username ?? null,
          credentialSource: env.JIRA_TOKEN ? 'environment' : config.tokenFile ? 'file' : config.keychainId ? 'keychain' : 'none', verified: false };
      } else if (command === 'whoami') data = await client.request('/myself');
      else if (command === 'doctor') {
        const server = object(await client.request('/serverInfo'));
        const identity = await client.identity();
        data = { baseUrl: config.baseUrl, flavor: config.flavor, serverVersion: server.version ?? null,
          deploymentType: server.deploymentType ?? null, ...identity, authenticated: true, cliVersion: manifest.version };
      } else if (command === 'issue get') {
        data = await client.issue(args[0], stringFlag(flags, 'fields'), stringFlag(flags, 'expand'));
        const f = object(object(data).fields);
        if (f.comment) {
          const c = object(f.comment);
          if (typeof c.total === 'number' && Array.isArray(c.comments) && c.total > c.comments.length) notices.push('Embedded comments are incomplete; use comment list --all.');
        }
        if (stringFlag(flags, 'expand')?.split(',').includes('changelog')) notices.push('Expanded changelog can be truncated by Jira; this CLI does not claim complete change history.');
      } else if (command === 'issue transitions') data = { items: items(object(await client.request(`/issue/${client.issueKey(args[0])}/transitions`)).transitions), hasMore: false, nextCursor: null };
      else if (command === 'search') data = await client.search(args[0], list, stringFlag(flags, 'fields'));
      else if (command === 'comment list') data = await client.comments(args[0], list);
      else if (command === 'project list') data = await client.projects(list);
      else if (command === 'project get') {
        if (!/^[A-Za-z0-9_]+$/.test(args[0])) throw new CliError('INVALID_ARGUMENT', 'Project key or numeric ID is required.');
        data = await client.request(`/project/${args[0]}`);
      } else if (command === 'field list') data = { items: items(await client.request('/field')), hasMore: false, nextCursor: null };
      else if (command === 'attachment list') data = { items: items(object((await client.issue(args[0], 'attachment')).fields).attachment), hasMore: false, nextCursor: null };
    }
    let text: string;
    if (format === 'text') text = humanOutput(command, data, io.isTTY && !flags.out ? env : undefined);
    else if (format === 'markdown') text = issueMarkdown(object(data));
    else if (format === 'ndjson') {
      const page = object(data);
      text = items(page.items).map(row => JSON.stringify(row) + '\n').join('');
      if (page.hasMore) io.err(JSON.stringify({ _notice: { pagination: { hasMore: true, nextCursor: page.nextCursor } } }) + '\n');
    } else text = JSON.stringify({ schemaVersion: 1, ok: true, command, data, ...(notices.length ? { notices } : {}) }, null, 2) + '\n';
    for (const notice of notices) if (format !== 'json') io.err((format === 'text' ? notice : JSON.stringify({ _notice: { message: notice } })) + '\n');
    const output = stringFlag(flags, 'out');
    if (output) {
      const path = resolve(output);
      await atomicWrite(path, text);
      if (io.isTTY && (!flags.format || format === 'text')) io.out(`已写入 ${clean(path)}（${Buffer.byteLength(text)} 字节）\n`);
      else io.out(JSON.stringify({ schemaVersion: 1, ok: true, command, data: { outputPath: path, bytes: Buffer.byteLength(text) } }) + '\n');
    } else io.out(text);
    return 0;
  } catch (error) {
    const e = error instanceof CliError ? error : new CliError('LOCAL_ERROR', 'Local operation failed.', 2, 'Check input, file permissions and destination directory.');
    if (humanErrors) io.err(`${e.code}  ${clean(e.message)}\n${e.hint ? clean(e.hint) + '\n' : ''}`);
    else io.err(JSON.stringify({ schemaVersion: 1, ok: false, error: { code: e.code, message: e.message, ...(e.hint ? { hint: e.hint } : {}), ...(e.status ? { status: e.status } : {}), ...(e.reason ? { reason: e.reason } : {}) } }) + '\n');
    return e.exitCode;
  }
}
