# jira-cli

[English](README.md) · **简体中文**

面向人和 Coding Agent 的 Jira 只读命令行工具。TypeScript 开发，Bun 构建，
Node.js 22+ 运行，零运行时依赖。优先满足“读取 Jira 需求/缺陷并供研发使用”的场景。

支持 Jira Server / Data Center REST v2 和 Cloud REST v3。交互终端默认显示可读文本；输出接入管道或文件时默认使用 JSON，保留原始 Jira 字段和 Cloud ADF。

## 快速开始

使用 Node.js 22 或更高版本。

```sh
npm install -g @cognelis/jira-cli
jira-cli --version
```

连接前可以先[生成离线请求计划](#离线预览与文件导出)，无需配置 profile 或凭据。

在 macOS 终端运行 `init` 后，可直接用已激活的 profile 读取自己有权限的任务。其他平台按下文配置环境变量或专属凭据文件。

```sh
jira-cli init
jira-cli doctor
jira-cli issue get DEMO-101
```

将 `DEMO-101` 换成自己的任务号。

### 脚本速查

| 命令 | 脚本读取的结果 |
| --- | --- |
| `jira-cli --version` | 仅包版本号。 |
| `jira-cli version --json` | 包版本号在 `.data.version`。 |
| `jira-cli profile list --json`、`jira-cli config show --json` | 空配置的 `.data.current` 为 `null`，`.data.profiles` 为 `[]`。 |
| `jira-cli skills status --json` | 逐项读取 `.data[].status`。检查成功返回 0，其中仍可有 `missing` 项。 |

## Agent Skill

运行 `jira-cli skills show` 可离线读取随包提供的 Agent Skill；如需安装，可将其标准输出保存到所用 Agent 的 `skills/jira-cli/SKILL.md`。

## 安装与开发

开发、CI 和 npm 打包使用 Node.js 26（见 `.node-version`）。安装后的 CLI 支持 Node.js 22 及以上版本。

```sh
bun install --frozen-lockfile
bun run check
bun run build
npm run test:package
# 仅在环境不允许监听 loopback 时：使用注入传输检查安装包，不能替代真实 HTTP 验证
npm run test:package -- --mock-transport
# 本地使用，无需全局安装
node bin/jira-cli.mjs --help
# 可选：安装当前目录构建的 CLI
npm install -g .
```

构建工具只需要开发时安装，生成的 npm 包运行时不依赖 Bun。首次发布 `@cognelis/jira-cli` 和后续标签自动发布的步骤见 [发布指南](https://github.com/cognelis/jira-cli/blob/main/CONTRIBUTING.md#github-和-npm-发布)。

### zsh 自动补全

在启用 zsh 补全的终端中，运行以下命令可立即启用 Tab 补全：

```zsh
source <(jira-cli completion zsh)
```

若 `~/.zsh/completions` 已在 `fpath` 中，可将脚本保存到该目录，供新终端自动加载：
`jira-cli completion zsh > ~/.zsh/completions/_jira-cli`。支持命令、子命令、选项、输出格式及
`--profile` 名称。输入 `jira-cli issue ` 后按 Tab 可看到 `get`、`transitions` 和各自的中文说明。
输入 `jira-cli comment list DEMO-101 --` 后按 Tab 可查看分页等选项的用途。
补全只读取本地命令定义和按需读取的 profile 名称，不访问 Jira 或钥匙串。

**补全文件已安装，但按 Tab 没反应时**，先在当前 zsh 中运行一次：

```zsh
autoload -Uz compinit && compinit
```

然后输入 `jira-cli ver` 并按 Tab，应补全为 `jira-cli version`。如果启动配置使用
`compinit -C`，它会沿用已有缓存，可能漏掉新安装的补全文件。一次刷新验证通过后，
保留原有的 `~/.zshrc` 即可。若仍未生效，再运行 `print -rl -- $fpath` 检查补全目录，
并用 `bindkey '^I'` 查看 Tab 的绑定。

## 配置 Jira

### macOS 首次配置

在交互式终端运行 `jira-cli init`。依次输入 Jira 基地址（例如 `https://jira.example.com`）、
自选的 profile 名称（例如 `work`）、用户名（Cloud 使用邮箱）和 API Token。输入 token 时隐藏回显。
CLI 通过输入站点的 `/myself` 验证 Basic 认证，通过后将 token 保存到 macOS 钥匙串，并激活该 profile。

```sh
jira-cli --profile work doctor
```

已有 profile 在升级后可以直接使用。要更新 token，重新运行 `init` 并输入原站点和名称；
要连接另一站点，请使用不同的名称。重新初始化同站点的文件凭据 profile 后，原 token 文件仍由用户管理。
钥匙串条目与配置路径、profile、站点和账号绑定。其他操作系统可使用环境变量或受限文件。

输入 `jira-cli profile`（等同于 `profile list`）可列出本地连接，`*` 表示默认项。
`jira-cli profile show` 显示选中的连接，`profile show NAME` 可查看指定连接。
`jira-cli profile add NAME --base-url URL` 添加连接，`jira-cli profile use NAME` 切换默认项。
原有 `config set/use/show` 使用同一份配置。默认位置为
`~/.config/jira-cli/config.json`，可用 `--config FILE` 或 `JIRA_CONFIG` 指定。
密码管理器可以向进程注入 `JIRA_TOKEN`。已有专属凭据文件时也可指定
`--token-file /absolute/path`，文件须归自己所有、权限为 0600，且不能是符号链接。
配置文件只保存连接参数以及钥匙串引用或凭据文件路径。`auth status` 显示本地凭据来源，`doctor` 通过 `/myself` 的账号标识验证身份。
HTTP 401 的错误提示包含本次请求的认证模式。
支持原生 PAT 的其他 Jira Server / Data Center 实例可使用 `--auth bearer`。
[Atlassian PAT 版本说明](https://confluence.atlassian.com/enterprise/using-personal-access-tokens-1026032365.html)

### 连接诊断

即使检查失败，`jira-cli doctor --json` 也会在 stdout 输出 `.data.healthy` 和 `.data.checks`。若指定 `--out-file report.json`，检查失败时保留旧文件，stdout 为空，错误写入 stderr。两种用法都应检查退出码。

## Cloud

Cloud 使用账号邮箱和 API token：

`config set` 与环境变量连接使用相同的识别规则：`*.atlassian.net` 和
`api.atlassian.com` 默认选择 Cloud / Basic，其余地址默认 Data Center / Bearer。
自定义域名用 `--flavor` 显式指定。旧配置保持原样；如旧版误选了类型，请检查后
用 `config set NAME ... --flavor cloud --overwrite` 更正该配置。

```sh
jira-cli config set cloud --base-url https://example.atlassian.net \
  --flavor cloud --auth basic --username me@example.com
# CI 已注入 JIRA_TOKEN 时可跳过登录。
jira-cli --profile cloud auth login
jira-cli --profile cloud whoami
```

带 scopes 的 Cloud API token 按 Atlassian 文档使用 gateway URL，并配置网页地址用于
校验 `/browse/KEY` 链接。`CLOUD_ID` 是你的真实 Cloud ID：

```sh
jira-cli config set cloud-scoped \
  --base-url https://api.atlassian.com/ex/jira/CLOUD_ID \
  --site-url https://example.atlassian.net \
  --flavor cloud --auth basic --username me@example.com
# CI 已注入 JIRA_TOKEN 时可跳过登录。
jira-cli --profile cloud-scoped auth login
jira-cli --profile cloud-scoped whoami
```

OAuth 交互登录、自动发现 Cloud ID 和写操作不在本版范围内。

## 命令

| 命令 | 用途 |
| --- | --- |
| `issue get KEY\|ID\|URL` | 任务详情、描述、附件元信息、关联任务和子任务等 |
| `search 'JQL'` | JQL 查询；DC `/search`，Cloud `/search/jql` |
| `comment list KEY --all` | 读取独立评论接口的所有可见分页 |
| `attachment list KEY` | 附件元数据，不下载二进制文件 |
| `issue transitions KEY` | 列出允许的状态迁移，不执行迁移 |
| `project list` / `project get KEY` | 读取项目 |
| `field list` | 发现 `customfield_NNN` 字段 ID |
| `whoami` / `doctor` | 验证账号与连接 |
| `init` | 在 macOS 验证 Jira 登录并保存、激活自选名称的钥匙串 profile |
| `config set/use/show` | 管理本地命名配置 |
| `profile [list]` / `profile show [NAME]` / `profile add` / `profile use` | 列出、查看、添加和切换本地连接 |
| `auth status` | 查看凭据来源，不显示 secret，不发请求 |

```sh
jira-cli search 'project = DEMO AND assignee = currentUser() ORDER BY updated DESC'
jira-cli search 'project = DEMO ORDER BY key ASC' --all --limit 50
jira-cli comment list DEMO-101 --all
jira-cli issue get DEMO-101 --fields summary,description,customfield_10001
jira-cli issue get DEMO-101 --fields '*all' --expand names
jira-cli issue get DEMO-101 --format markdown --out task.md
```

`issue get` 的默认字段包括 summary、description、status、assignee、reporter、priority、
issuetype、project、created、updated、labels、components、attachment、issuelinks、subtasks、
duedate、comment。自定义字段按需选择或使用 `--fields '*all'`。
默认详情里的评论可能被截断，CLI 会提示使用 `comment list --all`。
`--expand changelog` 也可能不完整，本版不承诺完整变更历史。

## 分页与输出约定

Cloud ADF 状态标签会在文本和 Markdown 中保留可见文字；读取颜色等结构化属性请使用 JSON。

交互终端默认显示任务阅读视图、列表摘要或连接信息。`--format text` 可显式选择文本；
`--format json` 可在终端查看完整响应。管道、重定向及 `--out` 默认保持 JSON。
任务详情和评论列表以相同的格式显示评论 ID、作者、带时区的时间和正文。文本视图会展开 Jira 的
`[标题|网址]` 链接；导出 Markdown 仍可使用 `issue get <KEY> --format markdown`。
彩色终端用暖色标记任务编号和评论起点，加粗标题和作者。可用
`NO_COLOR=1 jira-cli issue get DEMO-101` 查看单色排版。文本导出不含 ANSI 样式码。
搜索结果沿用任务标题样式，在下一行列出返回的状态、负责人和优先级。
`jira-cli doctor` 分组显示服务端连接信息与登录验证结果。

单次列表默认读一页，`--limit` 是每页请求条数（1–100），不是总条数上限。
`--all` 持续读取，默认最多 100 页，可设置 `--max-pages 1..1000`。
达到上限时若仍有下一页，命令退出 5（`PAGE_LIMIT`），不输出部分列表，并保留已有的导出文件。
多页数据暂存在内存，较大查询应逐页消费。查询期间 Jira 内容变化可能造成分页漂移；
CLI 不提供快照一致性，也不会按 key 去重掩盖变化。

```json
{
  "schemaVersion": 1,
  "ok": true,
  "command": "search",
  "data": { "items": [], "hasMore": false, "nextCursor": null }
}
```

`hasMore=true` 时，将完整 `nextCursor` 作为 `--cursor` 传回，保持相同命令、服务器、
JQL 和字段选择。游标与这些参数绑定；不要传 Jira 原始的 offset/token。
Data Center 项目列表接口本身不分页，返回全部可见项目，分页大小对此接口不适用。

`--format ndjson` 仅用于列表；stdout 每行一条记录，分页提示在 stderr 的
`_notice.pagination`。它仍会在整个本次操作成功后输出，并非边取边流式输出。
`--format markdown` 仅用于 `issue get`；ADF 格式、图片和复杂节点可能丢失，JSON 保留原始字段。
`--out` 原子替换目标文件，成功后 stdout 返回保存信息；API 失败不覆盖已有文件。

文本模式在 stderr 显示错误码和处理提示；JSON 模式的失败只在 stderr 输出 `{schemaVersion:1,ok:false,error:{code,message,hint?,status?,reason?}}`。
退出码：0 成功，2 表示未知选项等用法错误或本地文件操作错误，3 表示缺少 profile、已保存的配置无效、认证或权限错误，4 网络错误，5 服务端/协议/分页错误。
网络失败保留 `code=NETWORK_ERROR` 和退出码 4，另用 `reason` 区分 `dns`、`timeout`、
`tls`、`connection` 或无法分类的 `network`。只依据已知异常代码分类，不输出原始异常内容。

## 环境变量与安全边界

| 变量 | 含义 |
| --- | --- |
| `JIRA_CONFIG` | 配置文件，默认 `~/.config/jira-cli/config.json` |
| `JIRA_PROFILE` | 命名配置，CLI `--profile` 优先 |
| `JIRA_BASE_URL` | 基地址，可含 `/jira` 或 Cloud gateway 路径 |
| `JIRA_FLAVOR` | `datacenter` / `cloud` |
| `JIRA_AUTH` | `bearer` / `basic` / `none`（显式匿名） |
| `JIRA_USERNAME` | Basic 用户名，Cloud 是邮箱 |
| `JIRA_TOKEN` | 当前进程凭据，优先于 token 文件 |
| `JIRA_TOKEN_FILE` | token 文件绝对路径 |
| `JIRA_TIMEOUT` | 每次请求超时秒数，默认 30 |

连接设置优先级：命令参数 > 环境变量 > 命名配置 > 默认值。
当前 profile 的基地址不能被改成另一个地址，需建立新 profile，防止凭据被误发。
非 Atlassian 域名默认按 Data Center，Cloud 自定义域名应显式指定 flavor。
拒绝非 loopback HTTP、带凭据的 URL、跨站 issue URL，拒绝跟随所有 HTTP 重定向。
错误信息移除当前 token 和 Basic 编码；请求日志不打印 Authorization。

429/502/503/504 最多重试 2 次，可用 `--retries 0..3` 调整。仅自动等待不超过 10 秒的
Retry-After，长等待返回错误供调用方处理。单响应上限 10 MiB，可减少字段/分页大小。
采用 Node 原生 fetch；企业 CA 可通过 `NODE_EXTRA_CA_CERTS` 提供。环境代理是否生效
取决于 Node 版本及启动配置，本版不自行读取浏览器代理或保证代理路由。

## 设计与验证

- [API 调研及选型](docs/api-research.md)
- [贡献与发布约定](CONTRIBUTING.md)
- [变更记录](CHANGELOG.md)
- [首轮迭代验证](docs/iteration-1.md)

已在真实 Jira 完成六项只读检查。回环 HTTP 和模拟 fetch 的安装测试也分别通过。[本轮实测记录](docs/iteration-2.md)

### 在可连通 Jira 的环境实测

以下命令使用示例站点、profile 和任务号。请替换为自己的连接和可见任务，在源码仓库构建后运行：

```sh
npm run test:live -- --issue https://jira.example.com/browse/DEMO-101 --profile work
```

上面的命令运行六项基础检查。要复测逐页读取和非空附件样本，使用同一个 profile 加上 `--extended`：

```sh
npm run test:live -- --profile work --issue DEMO-101 --extended
```

扩展模式先运行六项基础检查，再执行以下两项。输出 JSON 的 `commentCount` 和 `attachmentCount` 仍指主任务。

- `commentPagination` 适用于有 2–5 条可见评论的主任务。每页取 1 条，跟随游标直到末页，核对评论 ID 的唯一性，并与基础列表及 `--all --limit 1` 的顺序逐条对照。摘要包含每页条数和不同评论数。
- `attachmentSample` 优先在同项目查找另一条带附件的任务，必要时扩大到该账号可见的任务。每次搜索最多取 5 个候选，跳过重复、已不可读或附件为空的任务。检查附件 ID、文件名、MIME 类型、字节数和 HTTP(S) 内容链接，仅记录样本任务 key、附件数和已验证字段名。找不到合适样本时返回失败。

基础检查包括 doctor、任务读取、精确 key 搜索、评论列表、附件信息和 Markdown。
实测报告在交互终端显示逐项结果、耗时和集合计数。管道默认输出 JSON；可给实测命令传入 `--format json` 或 `--format text`。报告不包含任务正文或凭据。
精确搜索必须只返回详情对应的任务 key。命令失败或内容校验失败时，会标记具体步骤并以非零状态退出；不因模拟测试通过而跳过真实验证。
为了限制真实服务调用，每请求超时 10 秒、不自动重试，评论最多读取 5 页；超过页数限制
会明确失败，可另用 `comment list --all --max-pages N` 按需检查该任务。

## 离线预览与文件导出

离线生成请求计划。

```sh
jira-cli --dry-run search 'project = DEMO' --limit 20 --out-file plan.json
```

配置连接后，执行实际查询并保存结果。

```sh
jira-cli search 'project = DEMO' --limit 20 --out-file result.json
```

Tab 补全配置见[zsh 自动补全](#zsh-自动补全)。
