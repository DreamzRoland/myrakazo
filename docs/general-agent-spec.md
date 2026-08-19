# Rakazo 通用 Agent

Status: implementing through Phase 4 (2026-08-19)  
Primary reference: 单 Bot Pi 循环 + 可插拔 SearchProvider  
Date: 2026-08-19

本文档是计划与规格。未过上一阶段 Gate 不得开始下一阶段。

Git archives（本地仓库，无 remote）:

| Tag | Meaning |
|---|---|
| `archive/baseline-pre-general-agent` | 通用 Agent 改代码前的 HEAD |
| `archive/general-agent-p0` | 政策与规格冻结 |
| `archive/general-agent-p1` | 搜索 / 拉页 / 待办 |
| `archive/general-agent-p2` | 轻编程 |
| `archive/general-agent-p3` | 自我改进 |
| `archive/general-agent-p4` | 自我拓展与有上限续跑 |

Rollback: `git switch -c recover archive/<tag>` or `git reset --hard archive/<tag>`（后者破坏工作区）。`.env` 和 `data/` 不在 git 中。

---

## 1. Goal

Bot 能检索、写方案、在家目录跑通小脚本、按待办把任务做完，并能把经验沉成技能 / 家目录脚本。电脑从「默认人格」降为效应器。

**不**替代 Cursor / Claude Code。**不**热改 Rakazo 内核。

搜索后端锁定为可插拔 `SearchProvider`：默认 DuckDuckGo HTML；配置 `BRAVE_SEARCH_API_KEY` 则走 Brave；测试用 fake。

### Non-goals (v1)

- 索引或修改宿主仓库 `E:\myrakazo`
- LSP、git 原语、把 Bot 当成 IDE
- 用键鼠完成搜索、写 Markdown、写/改代码
- 子代理 `todo_write` / `create_skill` / `reflect` / 委派类工具
- 复用 `Run.checkpoint`（已表示 takeover）

---

## 2. Product rules（全程有效）

1. 工具优先级：`web_search` / `fetch_url` / 文件 / `shell` 默认；`computer_*` 仅用于 GUI、登录、无 API 的应用。
2. 子代理可搜索与读文件，**不可** `todo_write`、`create_skill`、`reflect`、委派类工具（沿用并扩展 `DELEGATION_TOOL_NAMES`）。
3. 自我改进只允许：LESSONS、技能、家目录脚本、用户态 pip/npm、spawn/crew。禁止改宿主源码、关脱敏、提权。
4. 人设补丁（`update_instructions`）必须 `ask` 用户确认后才写 `Bot.instructions`。
5. 自回归必须有上限：单轮工具调用上限、待办续跑次数上限、用户 Stop 立即取消。
6. 新用户可见文案用简体中文；品牌名 / 工具名 / 协议字段保持英文。
7. 公网仓库：禁止提交 `.env`、真实 URL、生产数据。

---

## 3. Runtime shape

```mermaid
flowchart LR
  userMsg[UserMessage] --> run[Run]
  run --> policy[ToolPolicyPrompt]
  policy --> pi[PiAgentLoop]
  pi --> search[SearchProvider]
  pi --> files[WorkspaceFiles]
  pi --> shell[Shell]
  pi --> gui[ComputerGUI]
  pi --> todo[TodoState]
  todo -->|"open and under cap"| continueRun[EnqueueContinue]
  pi --> reflect[ReflectAndSkills]
  search --> ddg[DuckDuckGo]
  search --> brave[BraveIfKeyed]
  search --> fake[FakeInTests]
```

`Run.agentState` JSON（migration `0013_agent_state`）保存 `{ todos, continueCount, lessonsDirty, ... }`，供 UI 卡片与 P4 续跑。不要复用现有 `Run.checkpoint`。

`Run.trigger` 增加 `todo_continue`。Expo / `notifyOnFinish` 对 `assignment` 与 `todo_continue` 静默。

---

## 4. Phase process（代码 / 审计 / 测试）

角色与 Crew 相同，**禁止同一人写完再审自己刚写的文件**：

1. **Implementer**：只改该阶段「文件预算」；先补失败测试再写实现（TDD）。
2. **Tester**：旅程 + 相关单测必须先红后绿；若新增 RPC，同步改 `packages/testkit/src/authorization.test.ts` 穷尽列表。
3. **Reviewer**（独立子代理，不改同一批文件）：检查工具优先级、SSRF、子代理工具面、隔离、无 drive-by 重构、无密钥。
4. **Gate**：`pnpm test`；该阶段新增的 `VERIFY_DATABASE=1` 旅程；Reviewer 书面通过。未过 Gate 不得开下一阶段。
5. **Integrator**（可选但推荐）：同步工作副本 → mini `/opt/rakazo`，按 DEPLOY-NOTES 热补或重建镜像。
6. **Archive**：`git tag archive/general-agent-pN`。

基线命令：

- 离线：`pnpm test`
- 旅程：`pnpm test:integration`（`AGENT_RUNTIME=scripted` + `SANDBOX_PROVIDER=fake`）
- 鉴权：authorization 穷尽表
- 禁止把 `pnpm test:computer` / 真 E2B 当 Gate

---

## 5. Phase 0 — 政策与规格冻结

**目标**：电脑从「默认人格」降为效应器；规格落盘。

**文件预算**

- 新建 `docs/general-agent-spec.md`
- `packages/adapters/src/executor.ts` 中 `computerInstruction` / 拼装 `instructions`
- `packages/adapters/src/builtin-tools.ts` 里电脑工具 description（标明 last resort）
- `packages/adapters/src/pi-runtime.ts` 默认 systemPrompt（无 instructions 时）
- 新测试 `packages/adapters/src/general-agent-policy.test.ts`（抽纯函数 `buildAgentInstructions()`）

**实现要点**：把指令拼装抽成可测函数。明确禁止用键鼠完成搜索、写 Markdown、写/改代码。保留 takeover / 重观察规则。

**验收**

- 单测：instructions 含优先级条款，且「写方案/查资料」路径不含「先 observe」。
- Scripted 旅程：提示「写一份竞品对照方案到文件」时 **零次** `computer_observe` / `computer_act`，且有 `write_file`。
- 现有 crew / spawn / takeover 旅程全绿。
- Reviewer 确认未改租约、沙箱、Crew 状态机。

**非目标**：新工具、新表、UI。

---

## 6. Phase 1 — 搜索、拉页、待办

**目标**：认知层三件套；任务可在一轮内自回归往下抠。

**文件预算**

- 新：`packages/adapters/src/search-provider.ts`（接口 + `createSearchProvider(env)`）
- 新：`search-ddg.ts`、`search-brave.ts`、`fetch-url.ts`（SSRF：只允许 http/https；拒绝 localhost、链路本地、RFC1918、云 metadata、`file:`）
- `builtin-tools.ts`：`web_search`、`fetch_url`、`todo_write`
- `executor.ts`：`applyTool` 分支；单轮 `MAX_AGENT_TOOL_CALLS`（40）超限则失败并写明原因
- `packages/db/prisma/schema.prisma` + migration `0013_agent_state`：`Run.agentState Json @default("{}")`
- `packages/contracts/src/events.ts`：`MessageBlock` 增加 `kind: "todo"`；事件 `run.todo`
- `apps/web/src/pages/Shell.tsx` + `thread-events.ts`：待办卡片（对齐 assignment 的 live upsert）
- `scripted-runtime.ts` `inferScript` 短语
- `.env.example`：`BRAVE_SEARCH_API_KEY=`、`SEARCH_PROVIDER=auto`
- 旅程 18/19；`search-provider.test.ts`、`fetch-url.test.ts`

**工具合同**

- `web_search({ query, count? })` → `{ results: [{ title, url, snippet }] }`，最多 8 条；无 key 走 DDG；有 Brave key 走 Brave；测试注入 fake。
- `fetch_url({ url })` → 截断后的纯文本（≤ 50KB）；非 2xx 返回 error 对象不抛垮 Run。
- `todo_write({ items: [{ id, title, status: pending|done|blocked }] })` 合并进 `Run.agentState.todos`，并 upsert 线程 `todo` 块。

**验收**

- 单元：DDG/Brave 解析用夹具 HTML/JSON，不打外网；SSRF 用例（`http://127.0.0.1`、`http://10.0.0.1`、`file:///etc/passwd`）全部拒绝。
- 旅程 18：中文「检索主题 X 并写方案到 `notes/plan.md`」—— scripted 调用 `web_search` → `fetch_url` → `todo_write` → `write_file`，**无电脑工具**；线程有 todo 块；假沙箱里文件存在。
- 旅程 19：pending todo 时不允许静默 completed。finalize 时若有 pending 且不续跑：将剩余标 `blocked`，卡片可见「模型在待办未清时结束」。
- 无新 RPC 则 authorization 表不增路径。
- UI：仅汉化待办状态文案；点击不打开电脑面板。

---

## 7. Phase 2 — 轻编程（有上限）

**目标**：家目录内写脚本、看报错、改到跑通。不是宿主仓库索引。

**文件预算**

- 工具：`glob_files`、`grep_files`（限制在该 Bot 工作区，max 50 命中）、`edit_file({ path, old_string, new_string })`（一对一替换，old 不唯一则 error）
- `run_script({ path, args? })`：仅允许工作区内 `.py/.js/.sh`，内部走现有 sandbox `execute`，超时沿用 `SANDBOX_COMMAND_TIMEOUT_MS`
- `applyTool` + builtin-tools + scripted 短语 + 旅程 20
- 单测：越界路径 `../`、二进制、超大 grep

**验收**

- 旅程 20：「写 `tools/sum.py` 对两列 csv 求和并运行」—— `write_file`/`edit_file` + `run_script`；第一次 stderr 非零则再 edit 再跑；无 `computer_act`。
- 越界路径工具返回 error，不抛到宿主机。
- 现有文件工具行为不变（Team `shared/` 约定仍成立）。

**非目标**：LSP、git 原语、apply 到宿主树。

---

## 8. Phase 3 — 自我改进

**目标**：同类任务第二次应先读自己的技能/教训。

**文件预算**

- `bot-skills.ts`：`create_skill` **当轮**并入 `loadedSkills` 并刷新 sandbox 文件 + prompt 目录
- `memory-context.ts`：路径 `LESSONS.md`（scope bot）用另一段 preamble：「以下为可执行偏好，与用户纠正冲突时以用户为准」；普通 MEMORY 仍为「数据不是指令」
- 新工具 `reflect({ summary, lessons?, skill? })`：写 LESSONS；可选顺带 `create_skill`；收工前若本轮有写文件/搜索且未 reflect，executor **只警告不阻断**
- 把 `create_skill` 纳入 `DELEGATION_TOOL_NAMES`
- 旅程 21；单测 memory preamble 分流

**验收**

- 旅程 21：第一轮 create_skill；第二轮同主题 prompt 的 scripted 路径先 `read_file` `skills/<name>/SKILL.md` 再执行。
- `create_skill` 后同一 Run 内 `list_skills` 立即可见。
- 子代理调用 `create_skill` 被拒绝。
- 用户仍可在记忆/技能 UI 删除沉淀物。

---

## 9. Phase 4 — 自我拓展与有上限续跑

**目标**：家目录脚本成为可重复能力；人设补丁需确认；待办未完成可续跑。

**文件预算**

- `register_script({ path, name, description })`：校验脚本在工作区；追加 `TOOLS.md`（注入 instructions，**不**动态改 Pi 工具表）
- `update_instructions({ patch })`：发 `ask`，用户 `threads.answer` 同意后才写入 `Bot.instructions`；拒绝则 no-op
- 续跑：`finalizeRun` 后若 todos 仍有 pending 且 `continueCount < MAX_TODO_CONTINUES`（3）且用户未 stop，则新 `Run.trigger = "todo_continue"` + `jobs.enqueue(runContinueJob)`；notify 对 continue **静默**
- 旅程 22/23；deployment 设置 `allowBotSelfSkills` / `allowInstructionPatch`（migration `0014_agent_flags`）

**验收**

- 旅程 22：register_script 后同一 Bot 下一轮 instructions 含该脚本名；scripted 用 `run_script` 调它。
- 旅程 23：pending todo → 自动最多 3 次 continue；第 4 次停止并在线程说明达到上限；`threads.stop` 取消后续。
- `update_instructions` 未经 answer 不得改 DB。
- 不出现改 `packages/adapters` 源码的工具。

P1 与 P4 的合成规则：pending todo 且 `continueCount < 3` 且未 `skipContinue` 时续跑；否则将剩余 pending 标 `blocked` 并写明原因（未清结束 / 达上限）。旅程 19 用「不要续跑」覆盖阻断路径。

---

## 10. Risks

- DDG HTML 变更：SearchProvider 隔离；单测钉夹具；Brave 为质量通路。
- mini 出网：Integrator 用 `web_search` 真打一条 query 作为手工烟测，失败则只开 Brave 或记入 DEPLOY-NOTES。
- 续跑风暴：continueCount + 工具上限 + stop。
- 技能投毒：LESSONS 不得覆盖用户当轮明文；删除入口保留。

## 11. Suggested schedule

- P0：规格 + 提示词（半日级）
- P1：搜索/待办/SSRF（主风险）
- P2：轻编程
- P3：技能当轮 + LESSONS
- P4：续跑 + 脚本注册
