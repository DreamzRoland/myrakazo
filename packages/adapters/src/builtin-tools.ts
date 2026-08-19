import type { ConnectorTool } from "@rakazo/adapter-kit";

export const DELEGATION_TOOL_NAMES = new Set([
  "run_subagent",
  "spawn_bot",
  "archive_bot",
  "delete_bot",
  "todo_write",
  "create_skill",
  "reflect",
  "register_script",
  "update_instructions",
  "crew.ensure",
  "crew.list",
  "crew.hire",
  "crew.assign",
  "crew.follow_up",
  "crew.cancel",
  "crew.collect",
  "crew.ask_user",
  "crew.request",
  "assignment.current",
  "assignment.update",
  "assignment.complete",
  "assignment.fail",
  "assignment.block",
]);

export const builtinAgentTools: ConnectorTool[] = [
  {
    name: "computer_observe",
    description:
      "Last resort: capture the current screen of this bot's computer. Do not use this to search the web, write Markdown, or write or edit code — use web_search, fetch_url, and file tools instead. Observe before coordinate-based GUI actions and whenever another actor may have changed the desktop.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "computer_act",
    description:
      "Last resort: perform up to 24 ordered desktop actions on this bot's computer. Do not use mouse and keyboard to search, write Markdown, or write or edit code. Batch only predictable GUI actions; stop before an outcome you need to inspect. Action kinds: click, move, down, up, type, key, scroll, wait.",
    inputSchema: {
      type: "object",
      properties: {
        actions: {
          type: "array",
          items: {
            type: "object",
            properties: {
              kind: {
                type: "string",
                enum: ["click", "move", "down", "up", "type", "key", "scroll", "wait"],
              },
              x: { type: "number" },
              y: { type: "number" },
              button: { type: "string", enum: ["left", "right"] },
              double: { type: "boolean" },
              text: { type: "string" },
              key: { type: "string" },
              modifiers: { type: "array", items: { type: "string" } },
              direction: { type: "string", enum: ["up", "down"] },
              amount: { type: "number" },
              ms: { type: "number" },
            },
            required: ["kind"],
          },
        },
        observe: { type: "boolean" },
        settle_ms: { type: "number" },
      },
      required: ["actions"],
    },
  },
  {
    name: "list_files",
    description:
      "List files and directories in this bot's home. On a Team Computer, relative paths use the bot folder; use shared/... for shared work or bots/... to inspect the Team root.",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string" } },
    },
  },
  {
    name: "read_file",
    description:
      "Read a UTF-8 text file from this bot's home. On a Team Computer, relative paths use the bot folder and shared/... accesses shared work. Open visual or binary files with open_path instead.",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string" } },
      required: ["path"],
    },
  },
  {
    name: "write_file",
    description:
      "Write a UTF-8 file into this bot's home. On a Team Computer, relative paths use the bot folder; use shared/... only for work other bots should share.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string" },
        content: { type: "string" },
      },
      required: ["path", "content"],
    },
  },
  {
    name: "shell",
    description:
      "Run a command inside this bot's computer. cwd defaults to the bot's folder on a Team Computer and the workspace root on a Private Computer.",
    inputSchema: {
      type: "object",
      properties: {
        command: { type: "string" },
        cwd: { type: "string" },
      },
      required: ["command"],
    },
  },
  {
    name: "open_path",
    description:
      "Open a workspace file or an http(s) URL in its default graphical application on this bot's computer and return the resulting screen.",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string" } },
      required: ["path"],
    },
  },
  {
    name: "launch_app",
    description:
      "Launch an installed graphical application on this bot's computer, optionally with a URI, and return the resulting screen.",
    inputSchema: {
      type: "object",
      properties: {
        application: { type: "string" },
        uri: { type: "string" },
      },
      required: ["application"],
    },
  },
  {
    name: "request_takeover",
    description:
      "Ask the user to take over the computer screen for login or human judgment. Protected input stays off the thread.",
    inputSchema: {
      type: "object",
      properties: { reason: { type: "string" } },
      required: ["reason"],
    },
  },
  {
    name: "remember",
    description: "Store a durable fact in this bot's explicit memory.",
    inputSchema: {
      type: "object",
      properties: {
        content: { type: "string" },
        path: { type: "string" },
      },
      required: ["content"],
    },
  },
  {
    name: "run_subagent",
    description:
      "Run a short-lived helper inside this turn only. It is not a bot: no list entry, no thread, no computer of its own, and it disappears when this turn ends. Never call this because the user asked to create a bot — that is spawn_bot, and spawn_bot alone.",
    inputSchema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "Short label shown in the thread, e.g. scout or reviewer.",
        },
        task: { type: "string", description: "The work the helper should complete." },
        instructions: {
          type: "string",
          description: "Optional extra system instructions for the helper.",
        },
      },
      required: ["name", "task"],
    },
  },
  {
    name: "spawn_bot",
    description:
      "Create a full, regular bot — the same kind the user creates from the + button. It gets its own thread, computer, and memory, and appears as a peer in the bot list. Do not also call run_subagent. Creating the bot is the whole action. Only set prompt if the user asked that new bot to start work immediately.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        title: { type: "string" },
        instructions: { type: "string" },
        prompt: {
          type: "string",
          description: "Optional first task to run in the new bot's thread.",
        },
      },
      required: ["name"],
    },
  },
  {
    name: "archive_bot",
    description:
      "Archive a bot this bot created. Archiving stops its work and routines, hides it from the active list, and preserves its conversation, memory, and files for the user to restore or delete later. confirm_name must exactly match its name. This cannot archive you, bots the user created, or bots another bot created.",
    inputSchema: {
      type: "object",
      properties: {
        confirm_name: { type: "string", description: "Exact current name of the bot to archive." },
        bot_id: {
          type: "string",
          description:
            "Optional bot id. If omitted, the unique bot this bot created with confirm_name is archived.",
        },
      },
      required: ["confirm_name"],
    },
  },
  {
    name: "crew.ensure",
    description:
      "Create this bot's crew if missing and enroll yourself as lead. Use before hiring or assigning.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        process: { type: "string", enum: ["hierarchical", "sequential"] },
      },
    },
  },
  {
    name: "crew.list",
    description: "List crew members and assignment statuses.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "crew.hire",
    description:
      "Hire a worker bot into this crew (spawn + enroll). Defaults to a dedicated computer so workers can run in parallel.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        title: { type: "string" },
        instructions: { type: "string" },
        computerMode: { type: "string", enum: ["dedicated", "team"] },
      },
      required: ["name"],
    },
  },
  {
    name: "crew.assign",
    description:
      "Create an assignment for a worker (bot id, name, or title). Optional dependsOn / dependsOnTitles wait until those assignments are done.",
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string" },
        title: { type: "string" },
        brief: { type: "string" },
        acceptance: { type: "string" },
        artifacts: { type: "array", items: { type: "string" } },
        dependsOn: { type: "array", items: { type: "string" } },
        dependsOnTitles: { type: "array", items: { type: "string" } },
      },
      required: ["to", "title", "brief"],
    },
  },
  {
    name: "crew.follow_up",
    description: "Send a follow-up assignment to the same worker as an existing assignment.",
    inputSchema: {
      type: "object",
      properties: {
        assignmentId: { type: "string" },
        brief: { type: "string" },
      },
      required: ["assignmentId", "brief"],
    },
  },
  {
    name: "crew.cancel",
    description: "Cancel an assignment.",
    inputSchema: {
      type: "object",
      properties: { assignmentId: { type: "string" } },
      required: ["assignmentId"],
    },
  },
  {
    name: "crew.collect",
    description: "Return current assignment outputs. Does not wait; the runtime wakes you when work finishes.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "crew.ask_user",
    description: "Pause for the user to confirm something on the lead thread (human_feedback).",
    inputSchema: {
      type: "object",
      properties: {
        question: { type: "string" },
        assignmentId: { type: "string" },
      },
      required: ["question"],
    },
  },
  {
    name: "crew.request",
    description:
      "Worker-only: create a lead-visible child assignment for a teammate. Not a private message.",
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string" },
        title: { type: "string" },
        brief: { type: "string" },
      },
      required: ["to", "title", "brief"],
    },
  },
  {
    name: "assignment.current",
    description: "Worker-only: return the active assignment for this run.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "assignment.update",
    description: "Worker-only: publish progress on the current assignment.",
    inputSchema: {
      type: "object",
      properties: { progress: { type: "string" } },
      required: ["progress"],
    },
  },
  {
    name: "assignment.complete",
    description: "Worker-only: mark the current assignment done. artifacts must stay under shared/crew/.",
    inputSchema: {
      type: "object",
      properties: {
        resultSummary: { type: "string" },
        artifacts: { type: "array", items: { type: "string" } },
      },
      required: ["resultSummary"],
    },
  },
  {
    name: "assignment.fail",
    description: "Worker-only: fail the current assignment.",
    inputSchema: {
      type: "object",
      properties: { error: { type: "string" } },
      required: ["error"],
    },
  },
  {
    name: "assignment.block",
    description: "Worker-only: block the current assignment and wake the lead.",
    inputSchema: {
      type: "object",
      properties: { reason: { type: "string" } },
      required: ["reason"],
    },
  },
  {
    name: "list_skills",
    description:
      "List skills available to this bot: its own bot-scoped skills and deployment-wide global skills.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "create_skill",
    description:
      "Create or overwrite a skill this bot can use this turn. Default scope is bot (only this bot). Use scope=deployment only when the user explicitly asked for a global skill and they are the deployment owner. name must be a lowercase slug. After creating, the skill is on disk as skills/<name>/SKILL.md, list_skills sees it immediately, and it can be invoked with /name.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Lowercase slug, e.g. code-review" },
        description: {
          type: "string",
          description: "When the model should use this skill.",
        },
        content: { type: "string", description: "Full SKILL.md body (markdown)." },
        scope: { type: "string", enum: ["bot", "deployment"] },
      },
      required: ["name", "description", "content"],
    },
  },
  {
    name: "web_search",
    description:
      "Search the public web. Prefer this over computer_observe for research. Returns titles, URLs, and snippets.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        count: { type: "number" },
      },
      required: ["query"],
    },
  },
  {
    name: "fetch_url",
    description:
      "Fetch a public http(s) page as truncated plain text. Local, private, and metadata URLs are rejected.",
    inputSchema: {
      type: "object",
      properties: { url: { type: "string" } },
      required: ["url"],
    },
  },
  {
    name: "todo_write",
    description:
      "Create or update this run's todo list. Merge by id. Status is pending, done, or blocked. Subagents cannot call this.",
    inputSchema: {
      type: "object",
      properties: {
        items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              title: { type: "string" },
              status: { type: "string", enum: ["pending", "done", "blocked"] },
            },
            required: ["id", "title", "status"],
          },
        },
        note: { type: "string" },
      },
      required: ["items"],
    },
  },
  {
    name: "glob_files",
    description: "List files in this bot's home matching a glob. Cannot escape the workspace.",
    inputSchema: {
      type: "object",
      properties: {
        pattern: { type: "string" },
        path: { type: "string" },
      },
      required: ["pattern"],
    },
  },
  {
    name: "grep_files",
    description: "Search file contents in this bot's home. Max 50 hits. Cannot escape the workspace.",
    inputSchema: {
      type: "object",
      properties: {
        pattern: { type: "string" },
        glob: { type: "string" },
        path: { type: "string" },
      },
      required: ["pattern"],
    },
  },
  {
    name: "edit_file",
    description:
      "Replace exactly one occurrence of old_string with new_string in a UTF-8 file in this bot's home.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string" },
        old_string: { type: "string" },
        new_string: { type: "string" },
      },
      required: ["path", "old_string", "new_string"],
    },
  },
  {
    name: "run_script",
    description:
      "Run a .py, .js, or .sh file from this bot's home via the sandbox. Use this instead of computer_act for scripts.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string" },
        args: { type: "array", items: { type: "string" } },
      },
      required: ["path"],
    },
  },
  {
    name: "reflect",
    description:
      "Write LESSONS.md for this bot after finishing work. Optional skill object creates a bot-scoped skill in the same turn. Subagents cannot call this.",
    inputSchema: {
      type: "object",
      properties: {
        summary: { type: "string" },
        lessons: { type: "string" },
        skill: {
          type: "object",
          properties: {
            name: { type: "string" },
            description: { type: "string" },
            content: { type: "string" },
          },
        },
      },
      required: ["summary"],
    },
  },
  {
    name: "register_script",
    description:
      "Record a home-directory script in TOOLS.md so later turns can run_script it by name. Does not add a new model tool.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string" },
        name: { type: "string" },
        description: { type: "string" },
      },
      required: ["path", "name", "description"],
    },
  },
  {
    name: "update_instructions",
    description:
      "Propose a patch to this bot's instructions. Pauses for the user to confirm. Do not call this to change Rakazo source code.",
    inputSchema: {
      type: "object",
      properties: { patch: { type: "string" } },
      required: ["patch"],
    },
  },
];
