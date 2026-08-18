# Rakazo Crew + Assignment

Status: implemented through Phase 5 (2026-08-18)  
Primary reference: CrewAI Crews + Flows  
Date: 2026-08-18

This document is the plan and spec. Do not start Phase 1 until the acceptance table in §8 is agreed.

Git archives (local repo `C:\\Users\\host\\rakazo`, no remote):

| Tag | Meaning |
|---|---|
| `archive/baseline-pre-crew` | Settings overlay tree before crew work |
| `archive/crew-p1` | Persistence + wakeLead |
| `archive/crew-p2` | Tools + scripted journey |
| `archive/crew-p3` | Deps, dedicated computer, UI |
| `archive/crew-p4` | Worker request + human gate |

Rollback: `git switch -c recover archive/<tag>` or `git reset --hard archive/<tag>` (destructive). `.env` and `data/` are not in git.

---

## 1. Goal

A user talks to one **lead bot**. The lead splits work into first-class **assignments**, hands them to **worker bots**, sees progress on its own thread, and collects results. Workers may cooperate only through declared artifact paths and lead-visible child assignments.

This is CrewAI’s Crew (roles + tasks + hierarchical/sequential process) plus Flow (durable state, listeners, human gate) mapped onto Rakazo’s existing Bot / Thread / Run / Graphile / Pi stack.

### Non-goals (v1)

- Unstructured worker-to-worker chat
- Replacing `run_subagent` or `spawn_bot`
- Reusing Prisma `Task` as a CrewAI Task (name collision — `Task` is already the parent row of every `Run`)
- Putting crew in `SettingsOverlay` (that surface is deployment-wide)
- AutoGen-style free group chat
- Binding to CrewAI’s Python runtime

---

## 2. CrewAI → Rakazo map

| CrewAI | Rakazo | Notes |
|---|---|---|
| Crew | `Crew` row, `leadBotId` | One lead. Members are existing bots. |
| Agent | `Bot` + `CrewMember` | Lasting peer: own thread, memory, computer. |
| Task | `Assignment` | **Never** Prisma `Task`. |
| `Process.sequential` | `dependsOn[]` + auto-unlock | Next assignment starts when deps are `done`. |
| `Process.hierarchical` | Lead tools `crew.assign` / `follow_up` | Manager LLM is the lead bot itself. |
| `TaskOutput` / `CrewOutput` | `resultSummary` + `artifacts[]` | Written on the assignment; copied onto the lead thread. |
| Flow state | `Crew.stateJson` + artifact files | Files live in `shared/crew/<crewId>/`. |
| `@listen` / routers | Status transitions + `wakeLead` | On `done`/`failed`/`blocked`, enqueue lead `Run`. |
| `@human_feedback` | Assignment `awaiting_user` + `ask` block on **lead** thread | User answers via existing `threads.answer`. |
| Memory | Existing bot `MEMORY.md` + crew artifact dir | No new memory engine. |
| `kickoff()` | User `threads.send` to the lead | No separate kickoff RPC in v1. |

Keep `run_subagent` for in-turn helpers (no list row). Keep `spawn_bot` to hire a worker; then `crew.add` (implicit on assign-to-new) enrolls them.

---

## 3. Product rules

1. Star topology by default: assignments enter and leave through the lead.
2. Worker-to-worker only via (a) declared artifacts under `shared/crew/<crewId>/` or (b) a child assignment the lead can see.
3. Thread remains 1:1 with Bot. There is no shared crew thread.
4. Team Computer stays one execution lease. Workers that need a desktop in parallel **must** use `computerMode: "dedicated"` (Phase 3 default for new workers hired for a crew).
5. Child `notifyOnFinish` must **not** spam the user for assignment-triggered runs. The lead is notified via its thread + a new lead run. User still gets the lead’s own `notifyOnFinish`.
6. Subagents (`run_subagent`) cannot call any `crew.*` or `spawn_bot` (already stripped via `DELEGATION_TOOL_NAMES`).
7. Workers cannot `spawn_bot` or `crew.assign` in v1 (no subcontracting).

---

## 4. Data model

New migration `0012_crew_assignment`. Do not alter meaning of `Bot.parentBotId` (spawn lineage / archive scope). Membership is `CrewMember`, not parent pointer.

```
Crew
  id, workspaceId, userId
  leadBotId          # unique in v1: one crew per lead
  name
  process            # "hierarchical" | "sequential"
  stateJson          # Flow-like bag (outline approved, counters)
  artifactRoot       # "shared/crew/<id>/"
  createdAt, updatedAt

CrewMember
  id, crewId, botId   # unique (crewId, botId)
  role                # "lead" | "worker"
  title               # "搜" / researcher
  hiredHow            # "spawned" | "enrolled"
  createdAt

Assignment
  id, crewId, workspaceId, userId
  fromBotId, toBotId
  parentAssignmentId?
  dependsOnJson       # string[] of assignment ids
  title, brief, acceptance
  artifactsJson       # relative paths under artifactRoot
  status              # see §5
  progress, resultSummary, error
  runId?              # last Rakazo Run started for this assignment
  leadMessageId?      # card on lead thread
  workerMessageId?    # card on worker thread
  createdAt, updatedAt, completedAt
```

Indexes: `(crewId, status)`, `(toBotId, status)`, `(runId)`.

Prisma `Task` / `Run` stay as they are. An assignment-triggered worker run uses:

- new `Run.trigger = "assignment"`
- `clientNonce = assignment:<assignmentId>:<attempt>`
- a normal Prisma `Task` row whose `prompt` is the rendered brief (implementation detail, not the product object)

---

## 5. Assignment state machine (Flow)

```
queued → running → done
                ↘ failed
                ↘ blocked          # waiting on deps, teammate, or lead
                ↘ awaiting_user    # human_feedback on lead thread
any non-terminal → cancelled
```

Listeners (server-side, not model-invented):

| Event | Action |
|---|---|
| assignment created, deps unsatisfied | stay `blocked` |
| all deps `done` | → `queued`, start worker run |
| worker run starts | → `running`, patch cards |
| worker `assignment.update` | patch `progress`, update lead live card |
| worker `assignment.complete` | → `done`, `wakeLead` |
| worker `assignment.fail` | → `failed`, `wakeLead` |
| worker `assignment.block` | → `blocked`, `wakeLead` |
| user answers lead `ask` for this id | → `queued` or `running`, optional `follow_up` text |
| lead `crew.cancel` | → `cancelled`, cancel worker run if active |
| worker run crashes / timeout | → `failed`, `wakeLead` |

`wakeLead`: append/update the assignment card on the **lead** thread; if the lead has no `running|queued|leased` run, create `Run.trigger = "assignment"` on the **lead** and `jobs.enqueue(runContinueJob)`. If the lead is already running, only update the card; the lead may `crew.collect` next turn or we enqueue after `finalizeRun` (must not drop the wake — persist `Crew.pendingWake = true`).

---

## 6. Tools

Add to `DELEGATION_TOOL_NAMES` so subagents never see them.

### Lead (`role = lead`)

| Tool | Args | Effect |
|---|---|---|
| `crew.ensure` | `name?`, `process?` | Create crew if missing; enroll self as lead. |
| `crew.list` | — | Members + assignments (status, titles, artifacts). |
| `crew.hire` | `name`, `title?`, `instructions?`, `computerMode?` | `spawnBot` + `CrewMember`. Default computer in Phase 3: `dedicated`. |
| `crew.assign` | `to` (botId or member title), `title`, `brief`, `acceptance`, `artifacts[]?`, `dependsOn[]?` | Insert assignment; start or block. |
| `crew.follow_up` | `assignmentId`, `brief` | New child assignment or append to same worker run if idle. |
| `crew.cancel` | `assignmentId` | Cancel. |
| `crew.collect` | `assignmentIds[]?` | Return current outputs; does not wait in-process. Waiting is `wakeLead`. |
| `crew.ask_user` | `assignmentId?`, `question` | `awaiting_user` + existing `ask` block on lead thread. |

### Worker (`role = worker`)

| Tool | Args | Effect |
|---|---|---|
| `assignment.current` | — | The active assignment for this run. |
| `assignment.update` | `progress` | Patch card. |
| `assignment.complete` | `resultSummary`, `artifacts[]?` | Validate paths under `artifactRoot`; `done`. |
| `assignment.fail` | `error` | `failed`. |
| `assignment.block` | `reason` | `blocked` (lead decides). |

Phase 4 only: `crew.request` (worker → teammate) creates a **child assignment** with `fromBotId = worker`, still visible to the lead. No `message_bot`.

Idempotency: `recordEffect` on `crew.assign` / `hire` / `complete` using `executionId`.

---

## 7. Contracts, events, UI

### Events (new)

- `assignment.updated` — payload `{ assignmentId, crewId, status, progress?, resultSummary? }`
- Message block `kind: "assignment"`:

```
{ kind: "assignment", assignmentId, crewId, title, toBotId, toName,
  status, progress?, resultSummary?, artifacts? }
```

Subscribe path: treat like `thread.subagent` — live upsert `id = assignment:${assignmentId}` on the **lead** thread; durable `thread.message.*` wins. Worker thread gets a static card at start + status patches.

Also `refreshBots` when `crew.hire` emits existing `bot.spawned`.

### User RPC (Phase 2)

```
crew.get          { botId }           → Crew + members + assignments
crew.listForBot   { botId }           → same if bot is lead or member
```

No user-level assign in v1 (lead does it). Authorization: same user + workspace; isolation tests required. Add every path to `packages/testkit/src/authorization.test.ts` exhaustive list.

### UI

- **Not** `SettingsOverlay`.
- Lead `BotSettings`: “团队” roster (members, role, open bot).
- Lead thread: assignment cards (clone `child_bot` / `subagent` chrome). Click opens worker bot.
- Optional right-rail `panel === "crew"` if the board does not fit settings.
- Sidebar stays flat in Phase 2; Phase 3 may group `parentBotId` or `CrewMember` under the lead.
- Mobile: reuse `assignment` block in `MessageBubble` (same as `child_bot`). No mobile roster in v1.

---

## 8. Phases, owners, acceptance

Work with four roles (human or subagent): **implementer**, **reviewer** (does not write the same files), **tester**, **integrator** (mini-ubuntu deploy).

### Phase 0 — Spec freeze (this document)

- [ ] Names locked: `Crew`, `CrewMember`, `Assignment`; never `Task`
- [ ] Trigger `"assignment"` added to `RunSchema` enum
- [ ] Reviewer signs §3 rules

**Gate:** this file merged / agreed. No code.

### Phase 1 — Persistence + wake (no new model tools yet)

**Code:** prisma `0012`, repos, `wakeLead`, `Run.trigger`, finalizeRun hook if `run.clientNonce` starts with `assignment:`.

**Tests:** unit: state machine transitions; enqueue lead run only when lead idle; `pendingWake` if lead busy; child assignment-run does not Expo the user.

**Gate:**

- Creating an assignment row + fake complete wakes the lead thread with an `assignment` card
- Existing spawn / user / routine journeys still pass
- `pnpm --filter @rakazo/db` migrate on empty and existing DB

### Phase 2 — Tools + scripted runtime + journey

**Code:** builtin-tools, executor handlers, pi-runtime allow-list, `scripted-runtime` phrases, system prompt for lead vs worker.

**Tests:** journey 14 in `journeys.test.ts`:

1. User → Chief: “组建团队做竞品对照，雇搜和析，分派两张单”
2. Scripted Chief: `crew.ensure`, `crew.hire` ×2, `crew.assign` ×2
3. Scripted workers complete with artifacts
4. Lead thread contains two `assignment` cards ending `done`
5. `crew.collect` output appears in Chief’s next turn
6. `bots.list` grew by 2; `run_subagent` journey still does not grow the list

**Gate:** journey 14 green with `VERIFY_DATABASE=1`. Authorization list includes any new RPC (none yet if tools-only). Reviewer: no worker can `crew.assign`.

### Phase 3 — Sequential deps, dedicated computer, UI board

**Code:** `dependsOn` unlock; hire default `dedicated`; Shell assignment cards + BotSettings roster; `crew.get` RPC.

**Tests:**

- Sequential: assign B depends on A; B stays `blocked` until A `done`, then auto-runs
- Team computer lease: dedicated workers do not `ComputerBusyError` behind the lead
- Web reducer test for `assignment.updated` (mirror `thread-events.test.ts`)
- Isolation: user B cannot `crew.get` user A’s crew

**Gate:** e2e or journey covers deps; UI shows cards without opening the worker; `configuredOnly` model picker unaffected.

### Phase 4 — Bounded worker request + human gate

**Code:** `crew.request`, `crew.ask_user` wired to existing ask/answer.

**Tests:** worker request creates child assignment visible on lead; user answer unblocks; no worker-to-worker thread messages in DB.

**Gate:** request/ask journeys green.

### Phase 5 — Polish (optional)

Sidebar grouping, mobile cards, cancel UX, assignment timeout, `DEPLOY-NOTES` on mini.

---

## 9. Implementation workflow (every phase)

1. **Implementer** works only in that phase’s file budget (see §10).
2. **Reviewer** (separate subagent, gpt-5.6-class if available) checks: name collisions, isolation, lease, notify spam, tool allow-list, no SettingsOverlay creep.
3. **Tester** adds/extends journeys + authorization + reducer tests **before** deploy.
4. **Integrator** copies to `/opt/rakazo`, hot-patches api/worker/web the same way as the settings overlay (tsx source + `vite build` in web container). Full image rebuild only if lockfile/Dockerfile changes.
5. Stop if any Phase N gate fails. Do not start N+1.

File budget (prevents drive-by refactors):

| Phase | Touch |
|---|---|
| 1 | `schema.prisma`, new `crew.ts` repo, `executor.ts` finalize/wake, `events.ts` contracts, `ids.ts` Run trigger |
| 2 | `builtin-tools.ts`, `executor.ts` applyTool, `pi-runtime.ts`, `scripted-runtime.ts`, `journeys.test.ts` |
| 3 | `Shell.tsx`, `thread-events.ts`, `router.ts` crew.get, `authorization.test.ts`, maybe `BotSettings` only |
| 4 | tools + ask wiring + journeys |
| 5 | Shell list grouping, mobile `thread.tsx`, `DEPLOY-NOTES.md` |

---

## 10. Risks

| Risk | Mitigation |
|---|---|
| Prisma `Task` confusion | Ban the name in product copy and tool names |
| Lead wake storms | Coalesce with `pendingWake`; one lead run per idle transition |
| Team computer serialization | Dedicated computers for hired workers (P3) |
| User notification spam | Suppress Expo on `trigger === "assignment"` worker runs |
| Model ignores tools | Scripted journey first; system prompt examples; UI still shows cards from server listeners |
| Nested spawn mess | Workers cannot hire in v1 |
| `/app/settings` style routing | Crew is not a route; stay on `/app/:leadId` |

---

## 11. Typical acceptance scenario (Phase 3 done)

User to 陈: Friday competitive report, outline first.

1. 陈 `crew.ensure` + `crew.ask_user` outline → user confirms.
2. 陈 hires 搜 / 析 / 写 (dedicated).
3. Two assigns to 搜 (no deps); 析 depends on both; 写 depends on 析 + user confirm (already done).
4. 搜 completes files under `shared/crew/<id>/raw/`.
5. 析 auto-starts, completes `analysis.md`.
6. 写 auto-starts, completes `report.md`.
7. Each transition updates cards on 陈’s thread; 陈 is woken at most once per idle gap.
8. User never gets three “Scout finished” pushes; one summary from 陈 if `notifyOnFinish`.
9. User can open 写 from the assignment card.

If step 4–7 work without the user opening worker chats, Phase 3 is accepted.
