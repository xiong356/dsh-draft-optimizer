# ✦ Draft Optimizer（DSH 插件）

[![Release](https://img.shields.io/github/v/release/xiong356/dsh-draft-optimizer)](https://github.com/xiong356/dsh-draft-optimizer/releases) [![npm](https://img.shields.io/npm/v/dsh-draft-optimizer)](https://www.npmjs.com/package/dsh-draft-optimizer) [![npm downloads](https://img.shields.io/npm/dm/dsh-draft-optimizer)](https://www.npmjs.com/package/dsh-draft-optimizer) [![CI](https://img.shields.io/github/actions/workflow/status/xiong356/dsh-draft-optimizer/ci.yml?branch=main&label=CI)](https://github.com/xiong356/dsh-draft-optimizer/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue)](./LICENSE)

> 非官方插件，与 DeepSeek 无附属关系。
> 在 DSH（DeepSeek Harness）输入框下方加一个 ☆ 小按钮：点一次用**当前默认模型**优化草稿并**原地替换**，再点一次恢复原文；每次重新优化都会生成新版本。绝不自动发送。
> 新建对话窗口（还没发第一条消息时）同样可用：按钮显示在「选择工作区 / 智能体」那一行的右侧。

## ✨ 功能

- 输入框下方 ☆/★ 两态小按钮，新建对话窗口（hero 屏）同样显示
- **优化 / 还原切换**：第一次点击优化并原地替换；再点同一按钮恢复优化前原文；恢复后再点会重新调用模型生成新版本（不复用上一次结果）
- 两态图标与草稿状态同步：空心 ☆ = 原始草稿，主题色实心 ★ = 已优化；手动修改优化稿会立即退回空心星，并提示可再次点击优化
- 只替换、不发送：优化完成后由你检查并手动发送
- 状态只保存在客户端内存并按会话隔离，不写 localStorage/后端；刷新或切换会话后重置
- 保持原意、话题方向与语言不变（中文草稿输出中文，英文草稿输出英文）
- 优化结果末尾自动附加「执行前澄清」条款：先确认清楚再执行，不擅自开工
- 默认不新增身份/角色设定，也不留需要你填写的 `<尖括号占位符>`
- 忙碌 spinner、空草稿禁用、成功 ✓、失败保留原稿并提示、草稿冲突不覆盖
- 优化指令直接嵌入消息本体，不依赖 `system` 字段是否被转发
- 中英文案自适应（`navigator.language`）、浅色/深色主题自适应（`--dsw-alias-*` token）

## 📦 安装

已发布到 [npm](https://www.npmjs.com/package/dsh-draft-optimizer)（预构建安装，无需 `allowBuilds` 构建授权）：

```
dsh plugin --profile desktop add dsh-draft-optimizer
```

也可以直接从 GitHub 源码安装：

```
dsh plugin --profile desktop add github:xiong356/dsh-draft-optimizer
```

安装后**重启 DSH** 即可生效（宿主代码在启动时加载）。也可以在 DSH 侧边栏 **Plugins → Add plugin** 里填入包名或仓库地址安装。

本地开发用 junction 链接（改源码立即生效，仅需重启宿主）：

```
dsh plugin --profile desktop add dsh-draft-optimizer@link:D:/path/to/dsh-draft-optimizer
```

> 源码树内需要一个可解析的 `zod`（Node 按 JS 文件的真实路径解析依赖）：
> 本地开发请在插件目录执行 `pnpm install`，或在 profile 依赖中声明 zod（与 `dsh-cost-meter` 相同的模式）。

## 🖱️ 使用

1. 在输入框输入内容（不要发送）；
2. 点击输入框下方的空心星 ☆；
3. 草稿被原地替换为优化后的提示词，按钮变为主题色实心星 ★；
4. 再点同一按钮恢复优化前的原文，按钮变回空心星 ☆；
5. 想再优化一版时，再点一次即可——每次都会重新调用模型，不复用上一次结果。

默认无需配置。优化调用消耗你当前配置的默认模型额度。

### 可选项

在 profile 的 `cordis.patch.yml` 里覆盖插件条目（改完重启 DSH）：

```yaml
- id: draft-optimizer
  name: 'dsh-draft-optimizer'
  config:
    clarify: true          # 末尾是否附加「执行前澄清」条款
    placeholders: minimal  # minimal：必要处最多 1 个占位符；never：完全禁止
    identity: false        # 是否允许为执行方补充身份/角色设定
```

## 🔧 工作机制

- **两态状态机**（`lib/client.js`）：客户端在内存中按 `sessionId` 保存 `{ original, optimized }`；当前是否“已优化”由 `草稿 === optimized` 实时推导，不额外存 phase。草稿一旦被手动改动，记录立即丢弃、图标退回空心星并提示可再次点击；点击时：有记录且草稿未变 → `setDraft(original)` 还原，否则 → 调模型生成新版本。写入草稿后的短暂窗口内会忽略未同步的点击，避免快速连点造成错位。
- **客户端**（`lib/client.js`）：注册两个相位互斥的插槽条目（id `draft-optimizer`，order 90）——`conversation.composer.dock`（active 对话、输入框下方）与 `conversation.hero.options`（新建对话的“新建会话”行右侧，因为 hero 变体不渲染 composer.dock）；点击时读取草稿 → 经 Typert RPC 调用宿主 → 成功后 `inputActions.setDraft()` 原地替换。
- **宿主**（`lib/index.js`）：`draftOptimizer` 服务，读取 `agentDefaultModel.currentSelection()`，经 `llm.stream()` 流式生成；Typert 清单在 `lib/typert.host.js`。
- 优化请求仅含一条 system + 一条 user（指令 + 三引号包裹的草稿），**不携带会话历史**。
- **低思考档自适应**：首次调用时用 `llm.resolveCallConfig` 探测模型是否支持 `off` / `minimal` 推理档（不做 provider I/O），支持则采用并缓存，把首字延迟从 2.8–55s 压到 1.4–5s；不支持则按默认行为调用。
- **引用保护**：草稿里的 `@"path"` 引用会被原样保留，若模型仍丢了 `@`，`repairRefs` 按草稿兜底还原。

## 🔒 隐私与限制

- 草稿文本会发送至**你自己配置的 LLM 提供商**（这是功能本质）。
- **不参考**对话历史 / 附件 / 变量占位符；指代不明（如“按刚才的方案”）会被改写成任务提示词，并由末尾的「执行前澄清」条款要求执行方先向你提问。
- 无遥测、无任何网络回传，仅本地 RPC。
- 两态记录仅在当前页面内存中、按会话隔离：刷新页面或切换会话后记录重置，按钮回到初始空心星（不会把旧草稿误认为“已优化”）。
- 当前版本刻意不整合上下文，避免模型把历史当成任务背景去“回答”而非“优化”。

## 🧑‍💻 开发

- `node --check lib/*.js` 语法检查
- `npm test` / `node tests/manifest.test.mjs` 运行清单与纯函数测试
- 修改宿主侧逻辑后必须**重启 DSH** 才生效；客户端逻辑修改在支持 HMR 的页面刷新后生效

## 🤝 贡献

欢迎提交 Issue 与 PR，请阅读 [CONTRIBUTING.md](./CONTRIBUTING.md)。

## 🔐 安全

安全与隐私说明见 [SECURITY.md](./SECURITY.md)。

## 📄 许可

[MIT](./LICENSE)