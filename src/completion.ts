import { configPath, readConfig } from './config';

export const zshCompletion = `#compdef jira-cli
_jira-cli() {
  local -a candidates
  case "\${words[CURRENT-1]}" in
    --config|--out|--token-file) _files; return ;;
  esac
  if compset -P '--(config|out|token-file)='; then _files; return; fi
  candidates=("\${(@f)$(command jira-cli __complete --describe "\${words[@]:1:$((CURRENT - 2))}" "$PREFIX")}")
  [[ -n "$candidates[1]" ]] && _describe 'jira-cli' candidates
}
if [[ "$funcstack[1]" == _jira-cli ]]; then
  _jira-cli "$@"
else
  compdef _jira-cli jira-cli
fi
`;

const enums: Record<string, string[]> = { auth: ['basic', 'bearer', 'none'], flavor: ['cloud', 'datacenter'] };
const lists = ['search', 'comment list', 'attachment list', 'project list', 'field list', 'issue transitions', 'profile list'];
const descriptions: Record<string, string> = {
  skills: '查看 Agent Skill', 'skills show': '输出内置 Skill 的 Markdown',
  issue: '查看任务', 'issue get': '查看任务详情', 'issue transitions': '列出可用的状态流转',
  comment: '查看评论', 'comment list': '列出任务评论', attachment: '查看附件', 'attachment list': '列出附件元数据',
  project: '查看项目', 'project list': '列出项目', 'project get': '查看项目详情',
  field: '查看字段', 'field list': '列出 Jira 字段', search: '用 JQL 搜索任务',
  config: '管理本地配置', 'config set': '保存连接配置', 'config use': '切换当前 profile', 'config show': '查看本地配置',
  profile: '管理 Jira profile', 'profile list': '列出已保存的 profile', 'profile show': '查看单个 profile',
  'profile add': '添加 profile', 'profile use': '切换默认 profile',
  auth: '检查凭据配置', 'auth status': '查看凭据来源', init: '验证 Jira 登录并保存命名 profile',
  doctor: '检查连接和登录状态', whoami: '查看当前 Jira 用户', version: '显示版本', completion: '生成补全脚本',
  '--profile': '选择已保存的 profile', '--config': '指定配置文件', '--base-url': '指定 Jira API 地址',
  '--flavor': '选择 Jira 部署类型', '--auth': '选择认证方式', '--username': '指定 Jira 用户名',
  '--token-file': '指定凭据文件', '--timeout': '设置请求超时秒数', '--retries': '设置重试次数',
  '--format': '选择输出格式', '--out': '写入指定文件', '--fields': '选择返回的字段', '--expand': '展开附加信息',
  '--all': '读取所有分页', '--limit': '设置每页条数', '--cursor': '从游标继续读取', '--max-pages': '设置最多读取页数',
  '--site-url': '指定 Jira 网页地址', '--activate': '设为当前 profile', '--overwrite': '替换已有配置',
  '--help': '显示帮助', '--version': '显示版本',
};
export function formats(command: string): string[] {
  return ['json', 'text', ...(command === 'issue get' ? ['markdown'] : []), ...(lists.includes(command) ? ['ndjson'] : [])];
}

export function commandGlobals(command: string, globals: string[]): string[] {
  if (command.startsWith('profile ')) return ['config', 'format', 'out'];
  if (command === 'init') return ['config', 'format'];
  return command === 'completion' || command === 'skills show' ? [] : globals;
}

export async function suggestions(words: string[], env: NodeJS.ProcessEnv, commands: Record<string, { args: number; options: string[] }>, globals: string[], strings: string[], describe = false) {
  const partial = words.at(-1) ?? '';
  const positional = [];
  const used = new Set<string>();
  const flags: Record<string, string> = {};
  let pending = '';
  for (const word of words.slice(0, -1)) {
    if (pending) { flags[pending] = word; pending = ''; continue; }
    if (!word.startsWith('-')) { positional.push(word); continue; }
    const [option, ...value] = word.replace(/^--/, '').split('=');
    used.add(option);
    if (value.length) flags[option] = value.join('=');
    else if (strings.includes(option)) pending = option;
  }
  const keys = Object.keys(commands);
  const command = Object.hasOwn(commands, positional.slice(0, 2).join(' ')) ? positional.slice(0, 2).join(' ') : positional[0] ?? '';
  const equal = !pending && /^(--([\w-]+)=)/.exec(partial);
  const profileArg = ['profile use', 'profile show', 'config use'].includes(command) && positional.length === 2 && !partial.startsWith('-');
  const option = pending || (equal && equal[2]) || (profileArg ? 'profile' : '');
  const definition = Object.hasOwn(commands, command) ? commands[command] : undefined;
  const argsComplete = definition && positional.length >= command.split(' ').length + definition.args;
  let choices: string[];
  if (option) {
    if (option === 'profile') {
      try { choices = Object.keys((await readConfig(configPath(flags, env))).profiles); } catch { choices = []; }
    } else choices = option === 'format' ? formats(command) : Object.hasOwn(enums, option) ? enums[option] : [];
    if (equal) choices = choices.map(value => equal[1] + value);
  } else if (partial.startsWith('-') || (!partial && argsComplete)) {
    const options = commandGlobals(command, globals);
    const local = definition?.options ?? [];
    choices = [...options, ...local, 'help', ...(!positional.length ? ['version'] : [])].filter(x => !used.has(x)).map(x => '--' + x);
  } else if (!positional.length) choices = keys.map(k => k.split(' ')[0]);
  else if (command === 'completion' && positional.length === 1) choices = ['zsh'];
  else if (positional.length === 1) choices = keys.filter(k => k.startsWith(command + ' ')).map(k => k.split(' ')[1]);
  else choices = [];
  return [...new Set(choices)].filter(value => value.startsWith(partial)).map(value => {
    const key = !positional.length || value.startsWith('-') ? value : command + ' ' + value;
    return describe && !option && Object.hasOwn(descriptions, key) ? value + ':' + descriptions[key] : value;
  });
}
