import { skillTargetLabel, skillTargetNames } from './skill-targets';
import { configPath, readConfig } from './config';

export const zshCompletion = `#compdef jira-cli
zstyle ':completion:*:*:jira-cli:*' list-grouped no
zstyle ':completion:*:*:jira-cli:*' verbose yes
zstyle ':completion:*:*:jira-cli:*' file-list all

_jira-cli() {
  local -a subcommands options literals display_values expl
  local line value description group output

  case "\${words[CURRENT-1]}" in
    --dir) _files -/; return ;;
    --config|--config-file|--out|--out-file|--token-file) _files; return ;;
  esac
  if compset -P '--(config|config-file|out|out-file|token-file)='; then _files; return; fi
  output="$(command "\${words[1]}" __complete --menu "\${words[@]:1:$((CURRENT - 2))}" "$PREFIX" 2>/dev/null)" || return 1

  for line in \${(f)output}; do
    [[ "$line" == ':'* ]] && continue
    value="\${line%%$'\\t'*}"
    line="\${line#*$'\\t'}"
    description="\${line%%$'\\t'*}"
    group="\${line##*$'\\t'}"
    # _describe takes "value:description"; a literal colon must be escaped.
    description="\${description//:/\\\\:}"
    case "$group" in
      command) subcommands+=("\${value}:\${description}") ;;
      option)  options+=("\${value}:\${description}") ;;
      *)       literals+=("$value"); display_values+=("\${value}\${description:+  -- \${description}}") ;;
    esac
  done

  local ret=1
  (( \${#subcommands} )) && { _describe -t commands 'command' subcommands -l && ret=0 }
  (( \${#literals} ))    && { _wanted values expl 'value' compadd -l -d display_values -a literals && ret=0 }
  (( \${#options} ))     && { _describe -t options 'option' options -l && ret=0 }
  return ret
}

if [[ "$funcstack[1]" == _jira-cli ]]; then
  _jira-cli "$@"
else
  compdef _jira-cli jira-cli
fi
`;

export const completionScripts: Record<string, string> = {
  zsh: zshCompletion,
  powershell: `# Load in PowerShell 7.3+.
Register-ArgumentCompleter -Native -CommandName 'jira-cli' -ScriptBlock {
    param($wordToComplete, $commandAst, $cursorPosition)
    $prior = @(foreach ($element in $commandAst.CommandElements | Select-Object -Skip 1) {
        if ($element.Extent.EndOffset -ge $cursorPosition) { break }
        if ($element -is [System.Management.Automation.Language.StringConstantExpressionAst]) { $element.Value }
        else { $element.Extent.Text }
    })
    & jira-cli __complete @prior $wordToComplete | ForEach-Object {
        $candidate = $_
        if ($candidate -and $candidate.StartsWith($wordToComplete, [StringComparison]::OrdinalIgnoreCase)) {
            [System.Management.Automation.CompletionResult]::new($candidate, $candidate, 'ParameterValue', $candidate)
        }
    }
}
`,
  elvish: `set edit:completion:arg-completer[jira-cli] = {|@words|
    var prior = $words[1..]
    jira-cli __complete $@prior
}
`,
  bash: `_jira_cli_complete() {
  local candidate
  COMPREPLY=()
  while IFS= read -r candidate; do
    COMPREPLY+=("$candidate")
  done < <(jira-cli __complete "\${COMP_WORDS[@]:1:COMP_CWORD-1}" "\${COMP_WORDS[COMP_CWORD]}")
}
complete -o bashdefault -F _jira_cli_complete jira-cli
`,
  fish: `function __jira_cli_complete
    set -l words (commandline -opc)
    set -e words[1]
    command jira-cli __complete $words (commandline -ct | string collect --allow-empty)
end
complete -c jira-cli -f -a '(__jira_cli_complete)'
`,
};

const enums: Record<string, string[]> = { output: ['auto', 'table', 'json', 'text', 'raw'], target: skillTargetNames, auth: ['basic', 'bearer', 'none'], flavor: ['cloud', 'datacenter'] };
const lists = ['search', 'comment list', 'attachment list', 'project list', 'field list', 'issue transitions', 'profile list'];
const labels: Record<string, [string, string]> = {
  'skills status': ["Check installed Skill files", "检查已安装的 Skill 文件"],
  'skills install': ["Install or update Skills", "安装或更新 Skill"],
  "skills targets": ["List Skill targets and directories", "列出 Skill 目标和目录"],
  "--dir": ["Choose a skills root directory", "指定 Skill 根目录"],
  '--target': ["Select an agent", "选择 Agent"],
  'config path': ["Show the configuration file path", "显示配置文件路径"],
  'profile update': ["Update a profile", "更新 profile"],
  'profile remove': ["Remove a profile", "删除 profile"],
  'auth check': ["Verify credentials", "验证凭据"],
  'auth login': ["Save credentials", "保存凭据"],
  'auth logout': ["Remove saved credentials", "移除已保存的凭据"],
  '--output': ["Select the output format", "选择输出格式"],
  'help': ["Show command help", "显示命令帮助"],
  'skill': ["Manage agent Skills", "管理 Agent Skill"],
  'skills': ["Manage agent Skills", "管理 Agent Skill"],
  'skills show': ["Show the bundled Skill", "显示随包 Skill"],
  issue: ["Inspect issues", '查看任务'],
  'issue get': ["Show issue details", '查看任务详情'],
  'issue transitions': ["List available transitions", '列出可用的状态流转'],
  comment: ["Inspect comments", '查看评论'],
  'comment list': ["List issue comments", '列出任务评论'],
  attachment: ["Inspect attachments", '查看附件'],
  'attachment list': ["List attachment metadata", '列出附件元数据'],
  project: ["Inspect projects", '查看项目'],
  'project list': ["List projects", '列出项目'],
  'project get': ["Show project details", '查看项目详情'],
  field: ["Inspect fields", '查看字段'],
  'field list': ["List Jira fields", '列出 Jira 字段'],
  search: ["Search issues using JQL", '用 JQL 搜索任务'],
  'config': ["Manage configuration", "管理配置"],
  'config set': ["Change a configuration setting", "修改配置项"],
  'config use': ["Select the current profile", "选择当前 profile"],
  'config show': ["Show configuration", "显示配置"],
  'profile': ["Manage profiles", "管理 profile"],
  'profile list': ["List saved profiles", "列出已保存的 profile"],
  'profile show': ["Show profile details", "显示 profile 详情"],
  'profile add': ["Add a profile", "添加 profile"],
  'profile use': ["Select the current profile", "选择当前 profile"],
  'auth': ["Manage credentials", "管理凭据"],
  'auth status': ["Show the credential source", "显示凭据来源"],
  'init': ["Set up a connection", "交互配置连接"],
  'doctor': ["Check connection health", "检查连接状态"],
  whoami: ["Show the current Jira user", '查看当前 Jira 用户'],
  'version': ["Show the CLI version", "显示 CLI 版本"],
  'completion': ["Generate shell completions", "生成 Shell 补全脚本"],
  '--dry-run': ["Preview without executing", "预览而不执行"],
  "--check": ["Exit 1 unless all Skills match", "Skill 有差异时返回 1"],
  '--out-file': ["Save output to a regular file", "保存输出到普通文件"],
  '--raw': ["Print only the JSON payload", "只输出 JSON 数据"],
  '--profile': ["Select a profile", "选择 profile"],
  '--config-file': ["Select the configuration file", "选择配置文件"],
  '--config': ["Select the config file", '指定配置文件'],
  '--base-url': ["Set the Jira API URL", '指定 Jira API 地址'],
  '--flavor': ["Select the Jira deployment type", '选择 Jira 部署类型'],
  '--auth': ["Select the authentication method", '选择认证方式'],
  '--username': ["Set the Jira username", '指定 Jira 用户名'],
  '--token-file': ["Select the credentials file", '指定凭据文件'],
  '--timeout-seconds': ["Set the timeout in seconds", "设置超时秒数"],
  '--json': ["Print JSON", "输出 JSON"],
  '--description': ["Describe the profile", '设置 profile 说明'],
  '--token-stdin': ['Read the Jira token from stdin', '从标准输入读取 Jira token'],
  '--no-verify': ["Skip connection verification", "跳过连接验证"],
  '--no-update-check': ["Skip the update check", "跳过更新检查"],
  '--timeout': ["Set the request timeout in seconds", '设置请求超时秒数'],
  '--retries': ["Set retry attempts", '设置重试次数'],
  '--format': ["Select the output format", '选择输出格式'],
  '--out': ["Write to a file", '写入指定文件'],
  '--fields': ["Choose fields to return", '选择返回的字段'],
  '--expand': ["Expand additional information", '展开附加信息'],
  '--all': ["Read all pages", '读取所有分页'],
  '--limit': ["Set the page size", '设置每页条数'],
  '--cursor': ["Resume from a cursor", '从游标继续读取'],
  '--max-pages': ["Limit the number of pages", '设置最多读取页数'],
  '--site-url': ["Set the Jira website URL", '指定 Jira 网页地址'],
  '--activate': ["Activate this profile", '设为当前 profile'],
  '--overwrite': ["Replace existing settings", '替换已有配置'],
  '--help': ["Show command help", "显示命令帮助"],
  '--version': ["Show the CLI version", "显示 CLI 版本"],
  '--migrate': ["Migrate stored credentials", "迁移已保存的凭据"],
  'config.set language': ["Completion language", "补全语言"],
  'config.set default-profile': ["Default profile", "默认 profile"],
  'config.set credential-store': ["Credential store", "凭据存储"],
  'language en': ["English", "英文"],
  'language zh': ["Chinese", "中文"],
  'credential-store keychain': ["System keychain", "系统钥匙串"],
  'credential-store security': ["macOS keychain via security", "通过 security 访问 macOS 钥匙串"],
  'credential-store file': ["Private local file", "本地私有文件"],
  'output auto': ["Choose automatically", "自动选择"],
  'output json': ["JSON envelope", "JSON 封装"],
  'output raw': ["JSON payload", "JSON 数据"],
  'output table': ["Table", "表格"],
  'output text': ["Text", "文本"],
};
export function formats(command: string): string[] {
  return ['json', 'text', ...(command === 'search' ? ['csv'] : []), ...(command === 'issue get' ? ['markdown'] : []), ...(lists.includes(command) ? ['ndjson'] : [])];
}

export function commandGlobals(command: string, globals: string[]): string[] {
  if (/^(?:issue |comment |project |field |attachment |search$|whoami$)/.test(command)) return [...globals, 'dry-run'];
  if (command === 'auth login' || command === 'auth logout') return ['config', 'profile', 'format', 'out'];
  if (command.startsWith('skills ') && command !== 'skills show') return ['format', 'out'];
  if (command.startsWith('profile ')) return ['config', 'format', 'out'];
  if (command === 'init') return ['config', 'format'];
  return command === 'completion' || command === 'skills show' ? [] : globals;
}

export async function suggestions(words: string[], env: NodeJS.ProcessEnv, commands: Record<string, { args: number; options: string[] }>, globals: string[], strings: string[], describe: boolean | 'menu' = false) {
  const partial = words.at(-1) ?? '';
  const positional: string[] = [];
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
  if (positional[0] === 'help') positional.shift();
  if (positional[0] === 'skill') positional[0] = 'skills';
  const keys = Object.keys(commands);
  const command = Object.hasOwn(commands, positional.slice(0, 2).join(' ')) ? positional.slice(0, 2).join(' ') : positional[0] ?? '';
  const equal = !pending && /^(--([\w-]+)=)/.exec(partial);
  const profileArg = ['profile use', 'profile show', 'profile update', 'profile remove', 'config use'].includes(command) && positional.length === 2 && !partial.startsWith('-');
  const option = pending || (equal && equal[2]) || (profileArg ? 'profile' : '');
  const defaultProfile = command === 'config set' && positional[2] === 'default-profile' && positional.length === 3;
  const definition = Object.hasOwn(commands, command) ? commands[command] : undefined;
  const argsComplete = definition && positional.length >= command.split(' ').length + definition.args;
  let choices: string[];
  if (option || (defaultProfile && !partial.startsWith('-'))) {
    if (option === 'profile' || defaultProfile) {
      try { choices = Object.keys((await readConfig(configPath(flags, env))).profiles); } catch { choices = []; }
    } else choices = option === 'format' ? formats(command) : Object.hasOwn(enums, option) ? enums[option] : [];
    if (equal) choices = choices.map(value => equal[1] + value);
  } else if (command === 'config set' && !partial.startsWith('-') && positional.length === 2) choices = ['language', 'default-profile', 'credential-store'];
  else if (command === 'config set' && !partial.startsWith('-') && positional[2] === 'language' && positional.length === 3) choices = ['en', 'zh'];
  else if (command === 'config set' && !partial.startsWith('-') && positional[2] === 'credential-store' && positional.length === 3) choices = ['keychain', ...(process.platform === 'darwin' ? ['security'] : []), 'file'];
  else if (partial.startsWith('-') || (!partial && argsComplete)) {
    const options = commandGlobals(command, globals);
    const local = definition?.options ?? [];
    choices = [...options, 'config-file', 'out-file', 'json', 'raw', 'output', ...(options.includes('timeout') ? ['timeout-seconds'] : []), ...local, 'help', ...(!positional.length ? ['version'] : [])].filter(x => !used.has(x)).map(x => '--' + x);
  } else if (!positional.length) choices = [...keys.map(k => k.split(' ')[0]), 'skill', 'help'];
  else if (command === 'completion' && positional.length === 1) choices = Object.keys(completionScripts);
  else if (positional.length === 1) choices = keys.filter(k => k.startsWith(command + ' ')).map(k => k.split(' ')[1]);
  else choices = [];
  const chinese = describe && (await readConfig(configPath(flags, env)).catch(() => undefined))?.language === 'zh';
  return [...new Set(choices)].filter(value => value.startsWith(partial)).map(value => {
    const token = equal ? value.slice(equal[1].length) : value;
    const keyValue = command === 'config set' && !option && positional.length <= 3 && !value.startsWith('-');
    const valueContext = option || (keyValue ? positional[2] ?? 'config.set' : '');
    const isValue = Boolean(valueContext || command === 'completion');
    const context = valueContext || (positional.length && !value.startsWith('-') ? command : '');
    const key = context ? context + ' ' + token : token;
    const description = (context === 'target' ? skillTargetLabel(token) : labels[key])?.[chinese ? 1 : 0] ?? '';
    if (describe === 'menu') {
      return [value, description, isValue ? 'value' : value.startsWith('-') ? 'option' : 'command'].join('\t');
    }
    return describe && !option && description ? value + ':' + description : value;
  });
}
