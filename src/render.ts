import { clean, items, object } from './errors';

// ADF is preserved in JSON. Markdown is intentionally a readable, lossy view.
export function adfText(value: unknown, depth = 0): string {
  if (depth > 60) return '[nested content omitted]';
  if (typeof value === 'string') return clean(value);
  if (!value || typeof value !== 'object' || Array.isArray(value)) return '';
  const n = value as Record<string, unknown>;
  const attrs = n.attrs && typeof n.attrs === 'object' ? n.attrs as Record<string, unknown> : {};
  if (n.type === 'text') return clean(String(n.text ?? ''));
  if (n.type === 'status' && typeof attrs.text === 'string' && attrs.text.trim()) return clean(attrs.text);
  if (n.type === 'hardBreak') return '\n';
  if (n.type === 'mention') return clean(String(attrs.text ?? attrs.id ?? '@mention'));
  if (n.type === 'emoji') return clean(String(attrs.text ?? attrs.shortName ?? ''));
  if (n.type === 'inlineCard') return clean(String(attrs.url ?? '[link]'));
  if (n.type === 'media' || n.type === 'mediaInline') return '[attachment: see attachment list]';
  const content = Array.isArray(n.content) ? n.content.map(c => adfText(c, depth + 1)).join('') : '';
  if (n.type === 'heading') return `${'#'.repeat(Math.min(6, Math.max(1, Number(attrs.level) || 2)))} ${content}\n\n`;
  if (n.type === 'paragraph') return `${content}\n\n`;
  if (n.type === 'listItem') return `- ${content.trim()}\n`;
  if (n.type === 'codeBlock') return `\n\`\`\`\n${content}\n\`\`\`\n\n`;
  if (n.type === 'rule') return '\n---\n';
  if (n.type === 'tableCell' || n.type === 'tableHeader') return `${content.trim()} | `;
  if (n.type === 'tableRow') return `${content}\n`;
  if (!content && !['doc', 'paragraph'].includes(String(n.type))) return `[${clean(String(n.type ?? 'unsupported content'))}]`;
  return content;
}

function name(value: unknown): string {
  if (!value || typeof value !== 'object') return '—';
  const v = value as Record<string, unknown>;
  return clean(String(v.displayName ?? v.name ?? v.key ?? '—'));
}

// CSV is a readable projection. JSON and NDJSON keep the complete field objects.
function csvValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'object') return String(value);
  if (Array.isArray(value)) return value.map(csvValue).join(', ');
  const field = object(value);
  if (field.type === 'doc') return adfText(field).trim();
  const child = field.child;
  if (typeof field.value === 'string' && child && typeof child === 'object' &&
      'value' in child && typeof child.value === 'string' && child.value) {
    return `${field.value} / ${child.value}`;
  }
  for (const key of ['displayName', 'name', 'value', 'key']) {
    if (typeof field[key] === 'string') return field[key];
  }
  return JSON.stringify(value);
}

function csvCell(value: unknown): string {
  const text = clean(csvValue(value).replace(/\r\n?/g, '\n'));
  // Quoting alone does not keep spreadsheet applications from evaluating a formula.
  const prefix = typeof value !== 'number' && /^(?:[\t\n]|\s*[=+@-])/.test(text) ? "'" : '';
  return '"' + prefix + text.replace(/"/g, '""') + '"';
}

export function issueCsv(rows: unknown[], fields: string[]): string {
  const columns = ['key', ...fields.filter(name => name !== 'key')];
  const lines = [columns.map(csvCell).join(',')];
  for (const row of rows) {
    const issue = object(row);
    const values = object(issue.fields ?? {});
    lines.push(columns.map(name => {
      const source = name === 'key' || name === 'id' ? issue : values;
      return csvCell(Object.hasOwn(source, name) ? source[name] : null);
    }).join(','));
  }
  return lines.join('\r\n') + '\r\n';
}

export function issueMarkdown(issue: Record<string, unknown>): string {
  const f = object(issue.fields);
  const lines = [
    `# ${clean(String(issue.key ?? issue.id))}: ${clean(String(f.summary ?? ''))}`,
    '', `- 状态：${name(f.status)}`, `- 负责人：${name(f.assignee)}`,
    `- 优先级：${name(f.priority)}`, `- 更新时间：${clean(String(f.updated ?? '—'))}`,
    '', '## 描述', '', adfText(f.description).trim() || '（没有描述，或未请求 description 字段）',
  ];
  if (f.comment && typeof f.comment === 'object') {
    const comments = f.comment as Record<string, unknown>;
    const rows = Array.isArray(comments.comments) ? comments.comments : [];
    lines.push('', '## 评论预览', '', `已返回 ${rows.length} 条；完整分页请使用 comment list --all。`);
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      const c = row as Record<string, unknown>;
      lines.push('', `### ${name(c.author)} · ${clean(String(c.created ?? ''))}`, '', adfText(c.body).trim());
    }
  }
  lines.push('', '> Markdown 是有损阅读视图。自定义字段、附件、富文本和完整响应请使用 JSON。', '');
  return lines.join('\n');
}

function display(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? '是' : '否';
  return clean(String(value));
}

function timestamp(value: unknown): string {
  return display(value).replace(/^(\d{4}-\d\d-\d\d)T(\d\d:\d\d:\d\d)(?:\.\d+)?(Z|[+-]\d\d:?\d\d)$/, (_, date, time, zone: string) =>
    `${date} ${time} ${zone.replace(/^([+-]\d\d)(\d\d)$/, '$1:$2')}`);
}

function bodyText(value: unknown): string {
  const text = adfText(value).trim();
  if (typeof value !== 'string') return text;
  return text.replace(/\[(?:([^\[\]|\n]+)\|)?(https?:\/\/[^\s\[\]|]+)\]/g,
    (_, label, url) => label ? `${label}（${url}）` : url);
}

function indent(text: string): string {
  return text.replace(/^(?=.)/gm, '  ');
}

function listHeading(label: string, count: number, total: unknown): string {
  const partial = typeof total === 'number' && total !== count;
  return `${label}（${count}${partial ? ' / ' + total : ''} 条）`;
}

export function humanOutput(command: string, data: unknown, terminal?: NodeJS.ProcessEnv): string {
  const color = terminal && !terminal.NO_COLOR && terminal.TERM !== 'dumb';
  const accent = /256color|direct/i.test(terminal?.TERM ?? '') || terminal?.COLORTERM ? '38;5;174' : '33';
  const style = (code: string, text: string) => color ? `\x1b[${code}m${text}\x1b[0m` : text;
  const issueHeading = (key: string, summary: unknown) => style(accent, '◆ ' + key) + '  ' + style('1', display(summary));
  const detail = (label: string, value: string) => '  ' + style('2', label) + value;
  const assignee = (value: unknown) => value === null ? '未分配' : name(value);
  function commentText(value: unknown): string {
    const row = object(value);
    return [
      style(accent, '●') + ' ' + style('1', name(row.author)),
      '  ' + style('2', `${timestamp(row.created)} · #${display(row.id)}`),
      indent(bodyText(row.body)),
    ].join('\n');
  }
  if (command === 'skills targets' && Array.isArray(data)) return data.map(row => [row.target, row.path].map(display).join('  ')).join('\n') + '\n';
  if ((command === 'skills status' || command === 'skills install') && Array.isArray(data)) {
    return data.map(row => [row.target, row.status, row.path].map(display).join('  ')).join('\n') + '\n';
  }
  const d = object(data);
  if (command === 'issue get') {
    const f = object(d.fields);
    const key = display(d.key ?? d.id);
    const lines = [issueHeading(key, f.summary)];
    if ('status' in f) lines.push(detail('状态      ', name(f.status)));
    if ('assignee' in f) lines.push(detail('负责人    ', assignee(f.assignee)));
    if ('priority' in f) lines.push(detail('优先级    ', name(f.priority)));
    if ('updated' in f) lines.push(detail('更新时间  ', timestamp(f.updated)));
    if ('description' in f) lines.push('', style('1', '描述'), indent(bodyText(f.description) || style('2', '（无描述）')));
    if (f.comment && typeof f.comment === 'object') {
      const comments = object(f.comment);
      if (Array.isArray(comments.comments)) {
        const count = comments.comments.length;
        const total = comments.total;
        const preview = total !== count;
        lines.push('', style('1', listHeading(preview ? '评论预览' : '评论', count, total)));
        if (preview) lines.push(indent(`jira-cli comment list ${key} --all`));
        for (const row of comments.comments) lines.push('', commentText(row));
      }
    }
    return lines.join('\n').trimEnd() + '\n';
  }
  if (command === 'version') return `jira-cli ${display(d.version)}\n`;
  if (command === 'doctor') {
    if (d.healthy === false) return ['Jira 连接诊断', ...items(d.checks).map(check => {
      const {name, status, message} = object(check);
      return `${display(status)}  ${display(name)}  ${display(message)}`;
    })].join('\n') + '\n';
    return [
      style(accent, '◆') + ' ' + style('1', 'Jira 连接诊断'),
      detail('站点      ', display(d.baseUrl)),
      detail('部署类型  ', display(d.deploymentType)),
      detail('接口类型  ', display(d.flavor)),
      detail('服务版本  ', display(d.serverVersion)),
      detail('CLI 版本  ', display(d.cliVersion)),
      '', style(accent, '●') + ' ' + style('1', d.authenticated === true ? '身份已验证' : '身份未验证'),
      detail('用户名    ', display(d.username)),
      detail('显示名称  ', display(d.displayName)), '',
    ].join('\n');
  }
  if (command === 'profile list' && Array.isArray(d.profiles)) {
    const count = d.profiles.length;
    const lines = [style('1', `已保存的 profile（${count} 个）`)];
    for (const item of d.profiles) {
      const p = object(item);
      const marker = p.name === d.current ? '* ' : '  ';
      lines.push(style(accent, marker + display(p.name)) + '  ' + display(p.baseUrl) + '  ' + display(p.auth));
    }
    return lines.join('\n') + '\n';
  }
  if (Array.isArray(d.items)) {
    const count = d.items.length;
    const title = command === 'comment list' ? '评论' : command === 'search' ? '搜索结果' : '';
    const lines = [title ? style('1', listHeading(title, count, d.total)) :
      `共返回 ${count} 条${typeof d.total === 'number' ? `（共 ${d.total} 条）` : ''}`];
    for (const item of d.items) {
      const row = object(item);
      if (command === 'search') {
        const fields = object(row.fields ?? {});
        lines.push('', issueHeading(display(row.key ?? row.id), fields.summary));
        const meta = [];
        if ('status' in fields) meta.push('状态 ' + name(fields.status));
        if ('assignee' in fields) meta.push('负责人 ' + assignee(fields.assignee));
        if ('priority' in fields) meta.push('优先级 ' + name(fields.priority));
        if (meta.length) lines.push(indent(style('2', meta.join(' · '))));
      } else if (command === 'comment list') {
        lines.push('', commentText(row));
      } else if (command === 'attachment list') {
        lines.push(`${display(row.filename)}  ${display(row.mimeType)}  ${display(row.size)} 字节  (ID ${display(row.id)})`);
      } else lines.push(`${display(row.key ?? row.id)}  ${display(row.name)}`);
    }
    if (d.hasMore) lines.push('', `下一页：--cursor ${display(d.nextCursor)}`);
    return lines.join('\n') + '\n';
  }
  if (command === 'config show') {
    const lines = [`配置文件：${display(d.path)}`, `当前 profile：${display(d.current)}`, `补全语言：${display(d.language)}`, `默认凭据存储：${display(d.credentialStore)}`];
    for (const value of items(d.profiles)) {
      const p = object(value);
      lines.push(`${display(p.name)}  ${display(p.baseUrl)}  ${display(p.auth)}`);
    }
    return lines.join('\n') + '\n';
  }
  const labels: Record<string, string> = {
    baseUrl: 'Jira 地址', flavor: '接口类型', serverVersion: '服务端版本', deploymentType: '部署类型',
    username: '用户名', name: '名称', displayName: '显示名称', accountId: '账号 ID',
    authenticated: '登录已验证', cliVersion: 'CLI 版本', auth: '认证方式', credentialSource: '凭据来源',
    verified: '本次已验证身份', profile: 'profile', current: '当前 profile', path: '配置文件',
    credentialStore: '凭据存储', migrated: '已迁移', language: '补全语言', value: '值', key: '标识', id: 'ID', description: '描述', siteUrl: '网页地址',
  };
  return Object.entries(labels).filter(([key]) => Object.hasOwn(d, key))
    .map(([key, label]) => `${label}：${display(d[key])}`).join('\n') + '\n';
}
