import type {
  AdapterContext,
  AgentRunRequest,
  AgentRuntime,
  AgentRuntimeEvent,
} from "@rakazo/adapter-kit";
import { abortableDelay } from "@rakazo/core";

const running = new Map<string, AbortController>();

export class ScriptedAgentRuntime implements AgentRuntime {
  describe() {
    return {
      id: "scripted",
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities: { streaming: true, compaction: false, tools: true, scripted: true },
    };
  }

  async abort(runId: string): Promise<void> {
    running.get(runId)?.abort();
  }

  async *run(request: AgentRunRequest, context: AdapterContext): AsyncIterable<AgentRuntimeEvent> {
    const controller = new AbortController();
    running.set(request.runId, controller);
    const signal = context.signal ?? controller.signal;
    try {
      if (shouldHang(request.prompt)) {
        yield { type: "progress", text: "still working…" };
        while (!controller.signal.aborted && !signal.aborted) {
          await abortableDelay(50, controller.signal);
          if (controller.signal.aborted || signal.aborted) break;
          yield { type: "progress", text: "still working…" };
        }
        yield { type: "done", text: "stopped" };
        return;
      }
      const script = request.script ?? inferScript(request.prompt, request.resumeFromCheckpoint);
      for (const turn of script) {
        if (signal.aborted || controller.signal.aborted) {
          yield { type: "done", text: "stopped" };
          return;
        }
        if (turn.assistant) {
          yield { type: "progress", text: "working…" };
          yield { type: "text", text: turn.assistant };
        }
        for (const [callIndex, call] of (turn.toolCalls ?? []).entries()) {
          const executionId = `${request.runId}:${call.name}:${callIndex}`;
          if (call.name === "run_subagent") {
            const agentId = `${request.runId}:subagent`;
            const name = String(call.args.name ?? "helper");
            const task = String(call.args.task ?? request.prompt);
            yield {
              type: "subagent",
              agentId,
              name,
              task,
              status: "running",
              progress: "working…",
            };
            yield {
              type: "tool",
              name: call.name,
              args: call.args,
              executionId,
            };
            yield {
              type: "subagent",
              agentId,
              name,
              task,
              status: "completed",
              result: `done. i handled: ${task.slice(0, 180)}`,
            };
            continue;
          }
          yield {
            type: "tool",
            name: call.name,
            args: call.args,
            executionId,
          };
        }
        if (turn.ask) {
          yield { type: "ask", text: turn.ask.text, detail: turn.ask.detail };
          return;
        }
        if (turn.takeover) {
          yield { type: "takeover", reason: turn.takeover.reason };
          return;
        }
        if (turn.complete) {
          yield {
            type: "usage",
            inputTokens: 12,
            outputTokens: 40,
            provider: "scripted",
            model: "scripted",
          };
          yield { type: "done", text: turn.assistant };
          return;
        }
      }
      yield { type: "text", text: "done." };
      yield { type: "done", text: "done." };
    } finally {
      controller.abort();
      running.delete(request.runId);
    }
  }
}

export function inferScript(
  prompt: string,
  resumeFromCheckpoint?: string,
): NonNullable<AgentRunRequest["script"]> {
  const lower = prompt.toLowerCase();
  if (
    resumeFromCheckpoint === "takeover" ||
    lower.includes("completed sign-in") ||
    lower.includes("continue without requesting takeover")
  ) {
    return [
      {
        assistant:
          "signed in. the session stays in this computer — protected input never hit the thread.",
        complete: true,
      },
    ];
  }
  if (
    lower.includes("ask me") ||
    lower.includes("which city") ||
    lower.includes("need a decision")
  ) {
    return [
      {
        assistant: "i need a decision before i continue.",
        ask: { text: "Which city should I use?", detail: "Reply with one city name." },
      },
    ];
  }
  if (lower.includes("take over") || lower.includes("sign in") || lower.includes("login")) {
    return [
      { assistant: "i need you on the screen for a one-time sign-in. handing you the computer." },
      { takeover: { reason: "Sign in to continue. Protected input stays off the thread." } },
    ];
  }
  if (lower.includes("continue unfinished todos")) {
    return [{ assistant: "continuing remaining todos.", complete: true }];
  }
  if (prompt.includes("检索") && (prompt.includes("方案") || prompt.includes("plan.md"))) {
    return [
      {
        assistant: "检索并写方案。",
        toolCalls: [
          { name: "web_search", args: { query: "主题 X" } },
          { name: "fetch_url", args: { url: "https://example.com/result" } },
          {
            name: "todo_write",
            args: {
              items: [
                { id: "1", title: "检索", status: "done" },
                { id: "2", title: "写方案", status: "done" },
              ],
            },
          },
          {
            name: "write_file",
            args: { path: "notes/plan.md", content: "# 方案\n\n检索结果对照。\n" },
          },
        ],
        complete: true,
      },
    ];
  }
  if (prompt.includes("结束时留下待办") || prompt.includes("不要续跑")) {
    return [
      {
        assistant: "留下未完成待办。",
        toolCalls: [
          {
            name: "todo_write",
            args: {
              items: [
                { id: "1", title: "已做", status: "done" },
                { id: "2", title: "未做", status: "pending" },
              ],
            },
          },
        ],
        complete: true,
      },
    ];
  }
  if (prompt.includes("未完成待办请继续")) {
    return [
      {
        assistant: "先记下待办。",
        toolCalls: [
          {
            name: "todo_write",
            args: {
              items: [
                { id: "1", title: "第一步", status: "done" },
                { id: "2", title: "还没做完", status: "pending" },
              ],
            },
          },
        ],
        complete: true,
      },
    ];
  }
  if (prompt.includes("sum.py") || prompt.includes("两列 csv")) {
    return [
      {
        assistant: "写脚本并跑通。",
        toolCalls: [
          { name: "write_file", args: { path: "tools/data.csv", content: "1,2\n3,4\n" } },
          {
            name: "write_file",
            args: { path: "tools/sum.py", content: "# TODO_FAIL\nprint(10)\n" },
          },
          { name: "run_script", args: { path: "tools/sum.py" } },
          {
            name: "edit_file",
            args: { path: "tools/sum.py", old_string: "# TODO_FAIL\n", new_string: "" },
          },
          { name: "run_script", args: { path: "tools/sum.py" } },
        ],
        complete: true,
      },
    ];
  }
  if (prompt.includes("再用上次技能")) {
    return [
      {
        assistant: "先读技能再执行。",
        toolCalls: [
          { name: "read_file", args: { path: "skills/research/SKILL.md" } },
          { name: "web_search", args: { query: "主题 X" } },
        ],
        complete: true,
      },
    ];
  }
  if (prompt.includes("沉淀") && prompt.includes("技能")) {
    return [
      {
        assistant: "记下这次的做法。",
        toolCalls: [
          {
            name: "create_skill",
            args: {
              name: "research",
              description: "How to research a topic and write a plan",
              content: "Search, fetch one source, then write notes/plan.md.",
            },
          },
          { name: "list_skills", args: {} },
          {
            name: "reflect",
            args: { summary: "research then write a file", lessons: "search before writing." },
          },
        ],
        complete: true,
      },
    ];
  }
  if (prompt.includes("运行已注册脚本") || prompt.includes("再用已注册脚本")) {
    return [
      {
        assistant: "运行已注册脚本。",
        toolCalls: [{ name: "run_script", args: { path: "tools/echo.sh" } }],
        complete: true,
      },
    ];
  }
  if (prompt.includes("注册") && (prompt.includes("脚本") || lower.includes("register_script"))) {
    return [
      {
        assistant: "注册家目录脚本。",
        toolCalls: [
          {
            name: "write_file",
            args: { path: "tools/echo.sh", content: "#!/bin/bash\necho hello\n" },
          },
          {
            name: "register_script",
            args: {
              path: "tools/echo.sh",
              name: "echo-tool",
              description: "prints hello",
            },
          },
        ],
        complete: true,
      },
    ];
  }
  if (
    prompt.includes("人设") ||
    lower.includes("update_instructions") ||
    lower.includes("update my instructions")
  ) {
    return [
      {
        assistant: "需要你确认人设补丁。",
        toolCalls: [
          {
            name: "update_instructions",
            args: { patch: "Be concise and prefer files over the computer." },
          },
        ],
        ask: {
          text: "Apply this update to instructions?\n\nBe concise and prefer files over the computer.",
          detail: "Reply yes to apply.",
        },
      },
    ];
  }
  if (
    (prompt.includes("竞品对照方案") || (prompt.includes("写方案") && prompt.includes("文件"))) &&
    !prompt.includes("组建团队")
  ) {
    return [
      {
        assistant: "把方案写到文件。",
        toolCalls: [
          {
            name: "write_file",
            args: { path: "notes/plan.md", content: "# 竞品对照方案\n\ndraft\n" },
          },
        ],
        complete: true,
      },
    ];
  }
  if (
    lower.includes("collect crew assignment") ||
    lower.includes("collect crew") ||
    prompt.includes("Collect crew assignment updates")
  ) {
    return [
      {
        assistant: "collecting crew outputs.",
        toolCalls: [{ name: "crew.collect", args: {} }],
        complete: true,
      },
    ];
  }
  if (lower.includes("[crew-assignment]") || lower.includes("complete this assignment")) {
    return [
      {
        assistant: "finishing the assignment.",
        toolCalls: [
          {
            name: "assignment.complete",
            args: {
              resultSummary: "done.",
              artifacts: ["shared/crew/notes.md"],
            },
          },
        ],
        complete: true,
      },
    ];
  }
  if (lower.includes("request teammate") || lower.includes("请同事")) {
    return [
      {
        assistant: "requesting a teammate.",
        toolCalls: [
          {
            name: "crew.request",
            args: {
              to: "搜",
              title: "补定价",
              brief: "补第三家人民币价 [crew-assignment]",
            },
          },
        ],
        complete: true,
      },
    ];
  }
  if (lower.includes("ask the user to confirm") || lower.includes("请用户确认")) {
    return [
      {
        assistant: "need your confirmation.",
        toolCalls: [{ name: "crew.ask_user", args: { question: "Confirm the outline?" } }],
        ask: { text: "Confirm the outline?", detail: "Reply yes to continue." },
      },
    ];
  }
  if (
    lower.includes("组建团队") ||
    lower.includes("雇搜和析") ||
    lower.includes("hire scout and analyst") ||
    (lower.includes("form a crew") && lower.includes("assign"))
  ) {
    return [
      {
        assistant: "forming the crew and assigning work.",
        toolCalls: [
          { name: "crew.ensure", args: { name: "竞品对照" } },
          { name: "crew.hire", args: { name: "搜", title: "researcher" } },
          { name: "crew.hire", args: { name: "析", title: "analyst" } },
          {
            name: "crew.assign",
            args: {
              to: "搜",
              title: "搜集定价",
              brief: "Gather pricing. [crew-assignment]",
              artifacts: ["shared/crew/raw/pricing.md"],
            },
          },
          {
            name: "crew.assign",
            args: {
              to: "析",
              title: "对照分析",
              brief: "Write analysis. [crew-assignment]",
              artifacts: ["shared/crew/analysis.md"],
              dependsOnTitles: ["搜集定价"],
            },
          },
        ],
        complete: true,
      },
    ];
  }
  if (
    lower.includes("delete the bot named") ||
    lower.includes("delete the child bot") ||
    lower.includes("delete child")
  ) {
    const name = namedBot(prompt) ?? "Scout";
    return [
      {
        assistant: "archiving that bot.",
        toolCalls: [{ name: "archive_bot", args: { confirm_name: name } }],
        complete: true,
      },
    ];
  }
  if (
    lower.includes("spawn a bot") ||
    lower.includes("spawn a child") ||
    lower.includes("create a bot named") ||
    lower.includes("create a child bot")
  ) {
    const name = namedBot(prompt) ?? "Helper";
    return [
      {
        assistant: "creating a bot for that.",
        toolCalls: [
          {
            name: "spawn_bot",
            args: {
              name,
              title: `${name} specialist`,
              instructions: `You are ${name}.`,
              prompt: "Start on the assigned work.",
            },
          },
        ],
        complete: true,
      },
    ];
  }
  if (lower.includes("subagent") || lower.includes("delegate to a helper")) {
    return [
      {
        assistant: "spinning up a helper for that.",
        toolCalls: [{ name: "run_subagent", args: { name: "helper", task: prompt } }],
        complete: true,
      },
    ];
  }
  if (lower.includes("connector") || lower.includes("crm") || lower.includes("destination")) {
    return [
      {
        assistant: "writing the record through the connected destination.",
        toolCalls: [
          {
            name: "destination.write",
            args: { collection: "notes", title: "Rakazo result", body: prompt },
          },
        ],
        complete: true,
      },
    ];
  }
  if (
    lower.includes("write") &&
    (lower.includes("file") || lower.includes("home") || lower.includes("note"))
  ) {
    const said = /says?\s+(.+)$/i.exec(prompt)?.[1]?.replace(/[.]+$/, "") ?? prompt;
    const content = `${said.trim()}\n`;
    const filePath =
      /(?:called|named)\s+([A-Za-z0-9._/-]+)/i.exec(prompt)?.[1] ?? "notes/result.txt";
    return [
      { assistant: "writing that into my home now." },
      {
        toolCalls: [{ name: "write_file", args: { path: filePath, content } }],
        complete: true,
      },
    ];
  }
  if (lower.includes("remember")) {
    return [
      {
        assistant: "noted — i will keep that in memory.",
        memory: [{ scope: "bot", path: "MEMORY.md", content: `# Memory\n\n- ${prompt}\n` }],
        complete: true,
      },
    ];
  }
  return [
    {
      assistant: `on it. i will work this in the background and come back with a result.\n\n${summarize(prompt)}`,
    },
    {
      files: [{ path: "notes/last-task.md", content: `# Task\n\n${prompt}\n` }],
      complete: true,
    },
  ];
}

function shouldHang(prompt: string): boolean {
  const lower = prompt.toLowerCase();
  return (
    lower.includes("keep working") ||
    lower.includes("work until i stop") ||
    lower.includes("until i stop you") ||
    lower.includes("hang until stopped")
  );
}

function namedBot(prompt: string) {
  return /named\s+([A-Za-z0-9][A-Za-z0-9_-]{0,39})/i.exec(prompt)?.[1];
}

function summarize(prompt: string): string {
  return `done. i handled: ${prompt.slice(0, 180)}`;
}
