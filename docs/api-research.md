# Jira REST API 调研与技术选型

目标用例是读取 Jira 任务作为研发上下文，文档命令使用示例数据。真实只读验证结果见[第二轮实测](iteration-2.md)。

## 与现有 CLI 项目的选择

| 已检查的项目 | 技术栈 | 本项目取舍 |
| --- | --- | --- |
| signoz-cli、mongodb-cli | Rust、clap、reqwest、tokio | 有原生分发和类型化客户端基础；此次主要工作是 JSON HTTP 调用与格式整理 |
| bitbucket-cli、jenkins-cli | Go、Cobra，部分使用 agent-cli-kit | 与 Atlassian CLI 风格接近；当前 shell 没有可用 Go 编译器 |
| langfuse-cli | TypeScript、Bun 构建/测试、Node 运行、零运行时依赖 | 采用这一方式，便于维护 JSON/ADF 并复用现有团队 TS 经验 |

本项目没有复制其他项目的业务实现，也没有依赖它们的源码路径。npm 包只包含构建产物、
启动脚本和说明文件；开发依赖锁定。CLI parser 使用 Node 内置 parseArgs，网络使用 fetch。

## 接口与兼容性

`profile` 命令组复用 `config` 的本地配置。列出或查看连接只读配置文件，无需 Jira 请求或凭据。

| 能力 | Server / Data Center | Cloud |
| --- | --- | --- |
| 任务详情 | `GET /rest/api/2/issue/{key}` | `GET /rest/api/3/issue/{key}` |
| JQL 搜索 | `POST /rest/api/2/search` | `POST /rest/api/3/search/jql` |
| 搜索翻页 | `startAt` / `maxResults` / `total` | `nextPageToken`，可返回 `isLast` |
| 评论 | `GET .../issue/{key}/comment`，offset 分页 | 同名 v3 接口，仍是 offset 分页 |
| 项目列表 | `GET /rest/api/2/project`，数组 | `GET /rest/api/3/project/search`，values 分页 |
| 任务描述 | 通常为 Jira wiki 字符串 | v3 可使用 ADF JSON |
| 字段发现 | `GET /rest/api/2/field` | `GET /rest/api/3/field` |
| 身份/服务 | `/myself`、`/serverInfo` | v3 对应资源 |

Cloud 旧 `/search` 已被移除/弃用，不做“先调用旧接口再猜测”的回退。
Cloud 搜索具有最终一致性，不能把查询结果当作刚发生更新的强一致快照。
服务端可限制页大小，因此 offset 按实际返回条数推进，不能按客户端请求 limit 跳跃。
所有分页结果返回统一游标；游标包含版本和服务器/命令/查询指纹，不能跨查询复用。

## 认证与域名

Data Center / Server 8.14+ 支持 PAT，按 Bearer 发送，实际可用性取决于管理员配置。
兼容显式 Basic 模式；Cloud 使用邮箱和 API token。带 scopes 的 Cloud token 使用
`https://api.atlassian.com/ex/jira/{cloudId}`，另配 siteUrl 校验用户粘贴的任务链接。
本版不实现 OAuth 流程，不从 Confluence 配置或浏览器中提取/迁移凭据。

任务可见性取决于调用账号的项目浏览、issue security 及评论可见范围。404 不等于
任务一定不存在。HTML 登录页、SSO redirect、401/403 分别作为清晰的错误返回。

## 首版边界

覆盖任务读取、查询、评论、关联/子任务字段、附件元信息、项目、字段和连接诊断。
不包含 Jira 写入、附件下载、Agile board/sprint、完整历史分页或 OAuth。
首版使用环境注入或 0600 文件。后续版本增加 macOS `init`，按部署类型验证 `/myself` 后将 token 存入系统钥匙串，与用户指定的 profile 绑定。
后续写操作应先实现离线预览和明确的变更确认，再单独增加权限及回归用例。

## 一手参考

1. [Jira Server 8.20.10 REST API](https://docs.atlassian.com/software/jira/docs/api/REST/8.20.10/)：路径、issue、search、project、comment、fields。
2. [Cloud issue search](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-search/)：enhanced search 与 token 分页。
3. [Cloud comments](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-comments/)：offset 分页与可见性。
4. [Data Center PAT](https://confluence.atlassian.com/enterprise/using-personal-access-tokens-1026032365.html)：最低版本和 Bearer 认证。
5. [Cloud API token 管理](https://support.atlassian.com/atlassian-account/docs/manage-api-tokens-for-your-atlassian-account/)：邮箱/token 与 scoped token gateway。
6. [Cloud REST v3](https://developer.atlassian.com/cloud/jira/platform/rest/v3/)：ADF 的使用范围。

模拟服务能验证客户端契约，不能证明某个实际部署提供相同版本、认证或定制字段。

`skills targets`, `skills status`, and `skills install` resolve local directories only. `--dir ROOT` selects one custom root and conflicts with `--target`. `skills install --dry-run` returns `skills.plan` without writing a Skill. These operations never need a Jira REST endpoint. `skills status --check` keeps the full offline report and exits 1 for missing, different or unreadable files. Both `--out` and `--out-file` reject paths that overlap the selected managed files before installation.

`skills show` reads the packaged Agent Skill locally and returns Markdown on stdout. It does not resolve a Jira connection or call a REST endpoint.

`auth check` verifies identity with the existing read-only `/myself` request. `auth status`, `config path` and Skill management run locally.

## Local CLI protocol

Version 0.11 uses a string `schemaVersion` of `"1"`, dotted command names, `data` and `meta` in JSON output. Warnings are in `meta.warnings`. Failures use stderr and the process exit code. Profile list and configuration views return a named array in `data.profiles` and a nullable `data.current`. Generic `--out-file` silently writes the rendered payload. Jira's `--out` retains its path and byte-count receipt. Both create parent directories and replace the file atomically. Offline request planning can use an explicit flavor even with an unreadable implicit configuration. A named profile must still resolve. Jira Cloud and Data Center keep their selected REST paths, authentication and pagination.

Version 0.12 adds `config set credential-store keychain|file [--migrate]`. Existing Keychain identifiers remain usable. Managed file identifiers are bound to the config path, profile, site, authentication mode and username. Changing the default never reads credentials. Migration reads only managed sources, stages and verifies new credentials before the atomic config switch, and retries pending retirement during later writes. `auth status` is offline; `auth check` is the online identity check. `skills status` reports unreadable managed paths separately from local changes and missing files.

Version 0.16 adds `config set credential-store security [--migrate]` on macOS. Both Keychain names use the same account identifier. Switching names with `--migrate` updates only the stored selection and reports zero copies. Without that flag, existing profile bindings keep their saved selection. External credentials remain independent.

Use `--out-file` or `--out` with a regular file outside managed credential storage. Both reject the active configuration and its lock. Contradictory final-page metadata fails with `INVALID_PAGINATION` before export. JSON and NDJSON preserve large integer tokens. Use a precision-aware parser when consuming them.
