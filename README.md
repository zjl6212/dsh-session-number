# dsh-session-number(V2)

> 内部包名仍为 `@local/dsh-session-number`（保持不变以免破坏已装插件），此处为插件市场/管理器显示名称。

DeepSeek Harness（DSH）的**全局会话编号插件**。给每个会话按创建顺序分配一个稳定编号「会话NN：」，并让编号在 Web 界面、会话标题和系统提示词里全局可用；同一会话内多轮提问再追加二级编号「会话NN-K：」。

## 效果

- 每个会话按创建时间分配编号：`会话01：`、`会话02：`……`会话NN：`（两位补零）。
- **二级编号**：同一会话里每一轮用户提问按顺序追加 `-K`，显示为 `会话74-1：`、`会话74-2：`…… K 按会话内提问顺序从 1 开始；单轮提问仍显示 `会话NN：`。
- **内容摘要标题**：占位标题（「新会话」）在点开会话时自动用会话内容生成一句约 10 字中文摘要，标题变为「会话NN：摘要」（如「会话71：插件用途与更新管理」）。
- 会话首条用户消息前显示红色粗体编号标签（含二级编号）。
- 编号规则（含二级编号）常驻注入系统提示词——AI 在任意会话里说「会话NN」或「会话NN-K」就能对上号。
- 提供本地 HTTP 接口供查询：`/session-number/registry`、`/session-number/lookup?id=...`、`/session-number/lookup?text=...`、`/session-number/userids?id=...`、`/session-number/summarize?id=...`、`/session-number/titles`、`/session-number/debugevents?id=...`。

## 安装

放到 DSH profile 的 bundle 目录（或用 `plugin_manager` 的 `install_bundle` 安装本目录），然后：

```bash
dsh plugin add ./dsh-session-number
```

安装后**刷新 Web 页面**验证。服务端 `index.js` 改动需重载插件（`enabled` false→true）生效；`client.js` 是 client-plugin，随页面刷新/HMR 生效。

## 配置

`index.js` 顶部的 `REGISTRY` 常量指向编号表 JSON 文件：

```js
const REGISTRY = 'C:/Users/Administrator/.dsh-autostart/session_catalog.json'
```

`DEFAULT_ROUTE` 是摘要生成的默认模型路由（restored 会话无主请求路由时回退）：

```js
const DEFAULT_ROUTE = { provider: 'workbuddy', model: 'hy4flash-free' }
```

换机器时改成该机器的实际路径。编号表是一个数组，元素形如：

```json
{
  "no": 1,
  "id": "session-xxxxxxxx-...",
  "cwd": "C:/path/to/workspace",
  "createdAt": 1795051765672,
  "iso": "2026-11-19T01:29:25.672Z",
  "title": "安装DSH 插件市场",
  "turns": 1,
  "steps": 25
}
```

插件启动时读取该文件，按 `no` 排序；新会话自动分配 `max(no)+1` 并写回。

## 机制

- **编号分配**：`agent/created` / `session/created` 时 `getOrCreate(session)` 分配编号，不再 `rename` 标题（避免 pin 死标题、阻断原生摘要）。
- **摘要生成**：`ensureSummary()` 检测占位标题 → 用 `ctx.llm.stream` 对会话前 8 条用户消息生成约 10 字中文摘要 → `titles.rename(session, '会话NN：摘要')`。`userTexts()` 同时扫 `user/message` 与 `agent/inbox/spliced.inserted` 两条路径，覆盖历史回放旧会话。
- **二级编号**：每条真人提问的 `user/message` 事件带唯一 `source.rpcId`；后端 `/userids?id=` 返回会话内 rpcId 有序列表，前端按当前消息 rpcId 查索引得 K，渲染「会话NN-K：」。过滤 `source.kind==='runtime-context'` 的系统注入。
- **前端兜底**：纯浏览旧会话不发 `agent/created`，前端认领编号时对占位标题主动请求 `/summarize`，触发摘要重取。

## 文件说明

- `index.js` — Host 插件：编号分配、摘要生成、二级编号数据源、系统提示词注入、`/session-number` HTTP 接口。
- `client.js` — Web 客户端：在 `conversation.chat.user.before` 槽位注入红色编号标签（含二级编号）、占位标题兜底触发摘要。
- `cordis.patch.yml` — bundle patch，把插件插入 profile 插件栈。
- `package.json` — bundle 清单（`dsh.bundle.patch` 与 `dsh.client`）。
- `locale/` — 中英文元数据。
- `icon.svg`、`docs/DETAIL.md` — 图标与详情页。

## 已知限制

- 前端红色标签依赖 Web client bundle 加载；若刷新后不显示，需重建 Web 产物或重启 DSH Web。
- 摘要质量取决于会话内容信息量；消息极少的会话摘要会偏泛。
- 编号表是本机文件，不会跨机器自动同步。
- 二级编号依赖 `source.rpcId`；无 rpcId 的消息回退为单编号「会话NN：」。

## 许可

MIT
