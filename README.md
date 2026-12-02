# @local/dsh-session-number

DeepSeek Harness（DSH）的**全局会话编号插件**。给每个会话按创建顺序分配一个稳定编号「会话NN：」，并让编号在 Web 界面、会话标题和系统提示词里全局可用。

## 效果

- 每个会话按创建时间分配编号：`会话01：`、`会话02：`……`会话NN：`（两位补零）。
- 新会话标题自动加上「会话NN：」前缀。
- 会话首条用户消息前显示红色粗体编号标签。
- 编号规则常驻注入系统提示词——AI 在任意会话里说「会话NN」就能对上号。
- 提供本地 HTTP 接口供查询：`/session-number/registry`、`/session-number/lookup?id=...`、`/session-number/lookup?text=...`。

## 安装

放到 DSH profile 的 bundle 目录（或用 `plugin_manager` 的 `install_bundle` 安装本目录），然后：

```bash
dsh plugin add ./dsh-session-number
```

安装后**刷新 Web 页面**，并用**新会话**验证（已打开的旧会话保持启动时的插件版本）。

## 配置

`index.js` 顶部的 `REGISTRY` 常量指向编号表 JSON 文件：

```js
const REGISTRY = 'C:/Users/Administrator/.dsh-autostart/session_catalog.json'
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

## 文件说明

- `index.js` — Host 插件：编号分配、标题前缀、系统提示词注入、`/session-number` HTTP 接口。
- `client.js` — Web 客户端：在 `conversation.chat.user.before` 槽位注入红色编号标签。
- `cordis.patch.yml` — bundle patch，把插件插入 profile 插件栈。
- `package.json` — bundle 清单（`dsh.bundle.patch` 与 `dsh.client`）。
- `locale/` — 中英文元数据。
- `icon.svg`、`docs/DETAIL.md` — 图标与详情页。

## 已知限制

- 已打开的旧会话不会立刻带上编号，需新开会话。
- 前端红色标签依赖 Web client bundle 加载；若刷新后不显示，需重建 Web 产物或重启 DSH Web。
- 编号表是本机文件，不会跨机器自动同步。

## 许可

MIT
