# Project and Board Management Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let an agent create, rename, reorder and safely delete Planka projects and boards through MCP tools, place cards at a rank on create, and read ordering back.

**Architecture:** Follow the existing split: `src/operations/<entity>.ts` talks to Planka through `plankaClient`, `src/tools/<entity>.ts` holds one `planka_manage_*` tool with an `action` switch, `src/tools/index.ts` registers it. Error context is added by one wrapper in `src/errors.ts` that operations call.

**Tech Stack:** TypeScript (ESM, `.js` import suffixes), zod 4, vitest, MCP SDK 1.32.2, Planka 2.0.0 REST API.

**Spec:** `docs/superpowers/specs/2026-12-08-project-board-management-design.md`

## Global Constraints

- Projects are always created with `type: "shared"`.
- Tool names: `planka_manage_projects`, `planka_manage_boards`.
- Deletes of projects and boards refuse unless `confirm === true` (strict boolean; the string `"true"` refuses).
- Project delete with boards refuses unless `force === true` as well; refusal text names the boards.
- Error text shape: `<Resource> not found or not accessible: <id> (<action>)`, e.g. `Board not found or not accessible: 123 (deleting board)`.
- Tool results use `toText(stripNulls({...}))` and `{ content: [{type:"text", text:"Error: ..."}], isError: true }`, as in `src/tools/lists.ts`.
- Positions are Planka's raw numbers, passed through; lower = higher. Default when omitted on board create: last existing board position + 65536 (65536 for the first).
- Tests mock the client: `vi.mock("../client.js", () => ({ plankaClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() } }))`. No test talks to a real Planka.
- No new dependencies. Commits are conventional commits ending with the `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` trailer.

## Review Focus

1. `confirm: "true"` (string) or `confirm: 1` on delete → refuses, nothing deleted. (Tasks 2, 3)
2. `force` delete where a board delete fails midway → stops, project not deleted, error lists which boards were already deleted. (Task 2)
3. `templateBoardId` that does not exist → error before the new board is created, so no empty orphan board. (Task 3)
4. `update` with neither `name` nor `position` → error "nothing to update", no PATCH sent. (Tasks 2, 3)
5. Empty or whitespace-only `name`, name over 128 chars, negative `position` → validation error naming the field, no request sent. (Tasks 2, 3, 4)

---

### Task 1: Error context

**Files:**
- Modify: `src/errors.ts`
- Create: `src/errors.test.ts`
- Modify: `src/operations/cards.ts`, `lists.ts`, `labels.ts`, `tasks.ts`, `comments.ts`, `boards.ts` (wrap each client call)

**Interfaces:**
- Produces: `withContext<T>(action: string, resource: string, id: string, fn: () => Promise<T>): Promise<T>` exported from `src/errors.ts`.

- [ ] **Step 1: Write failing tests in `src/errors.test.ts`**

```ts
it("rewrites 404 with resource, id and action", async () => {
  await expect(
    withContext("deleting board", "Board", "123", async () => {
      throw createPlankaError(404, { message: "Board not found" }, "DELETE /api/boards/123");
    })
  ).rejects.toMatchObject({
    name: "PlankaNotFoundError",
    message: "Board not found or not accessible: 123 (deleting board)",
  });
});
it("rewrites 403 the same way, keeping PlankaPermissionError", ...);   // message: "Permission denied for Board 123 (deleting board)"
it("appends context to other PlankaErrors, keeping class, code, status", ...); // 422 "Must not have boards" -> "Must not have boards (deleting project 9)"
it("passes non-Planka errors through untouched", ...);
it("returns the value when fn succeeds", ...);
```

- [ ] **Step 2: Run `npx vitest run src/errors.test.ts`** — expect FAIL, `withContext` not exported.
- [ ] **Step 3: Implement `withContext` in `src/errors.ts`.** `PlankaNotFoundError` gains an optional third constructor arg `action?: string`; when given, message is the Global Constraints shape. For the "other" case construct a new error of the same class so `message` changes but `code`/`status`/`details` do not. Strip the old `(METHOD /path)` suffix from the base message before appending.
- [ ] **Step 4: Run the test** — expect PASS.
- [ ] **Step 5: Wrap every `plankaClient` call in the six operations files** with `withContext`, using gerund actions (`"creating card"`, `"moving card"`, `"reading board"`, …), the resource kind whose ID is in the URL, and that ID. Create calls use the parent (`withContext("creating card", "List", listId, …)`).
- [ ] **Step 6: Run `npx vitest run && npm run lint`** — expect all pass, no type errors.
- [ ] **Step 7: Commit** `feat(errors): name resource, id and action in error messages`

### Task 2: Project operations and `planka_manage_projects`

**Files:**
- Modify: `src/schemas/requests.ts`, `src/operations/projects.ts`, `src/tools/index.ts`
- Create: `src/tools/projects.ts`, `src/tools/projects.test.ts`

**Interfaces:**
- Consumes: `withContext` (Task 1); `getProjects()` (existing).
- Produces, in `src/operations/projects.ts`:
  - `createProject(input: { name: string }): Promise<{ project: Project; agentIsManager: boolean }>` — `POST /api/projects` body `{ type: "shared", name }`; `agentIsManager` is `included.projectManagers.length > 0`.
  - `updateProject(projectId: string, input: { name: string }): Promise<Project>` — `PATCH /api/projects/:id`.
  - `deleteProject(projectId: string): Promise<void>` — `DELETE /api/projects/:id`.
  - `getProjectBoards(projectId: string): Promise<Board[]>` — from `getProjects()`, sorted by position; throws `PlankaNotFoundError("Project", id, "reading project")` if the project is not in the list.
- Produces, in `src/schemas/requests.ts`: `ProjectNameSchema = z.string().trim().min(1, "name must not be empty").max(128, "name must be at most 128 characters")`, reused by Task 3 for board names.
- Produces: `projectTools` array exported from `src/tools/projects.ts`, added to `allTools`.

Tool input: `action` (`create|update|delete`, required), `projectId`, `name`, `confirm` (boolean), `force` (boolean).

Results: create/update → `{ success: true, project: { id, name }, agentIsManager }` (`agentIsManager` on create only). Delete → `{ success: true, message: "Project <id> deleted", boardsDeleted: [{id,name}] }`.

- [ ] **Step 1: Write failing tests in `src/tools/projects.test.ts`** (mock client per Global Constraints; one `it` each):
  - create posts `{ type: "shared", name: "Home Tech" }` to `/api/projects` and returns id, name, `agentIsManager: true`.
  - create without `name`, with `"   "`, with 129 chars → `isError`, text names `name`, `post` not called.
  - update without `projectId` → error; without `name` → `Error: nothing to update (name is required for update)`, `patch` not called.
  - update patches `/api/projects/7` with `{ name }`.
  - delete without `confirm`, with `confirm: "true"`, with `confirm: 1` → `isError`, text contains `confirm: true`, `delete` not called.
  - delete with `confirm: true` on a project with boards `Backlog`, `Ideas` and no `force` → `isError`, text contains both board names and `force: true`, `delete` not called.
  - delete with `confirm: true, force: true` → `delete` called for `/api/boards/<a>`, `/api/boards/<b>`, then `/api/projects/7`, in that order; result lists `boardsDeleted`.
  - force delete where the second board delete rejects → `isError`, text names the first board as already deleted, `/api/projects/7` never deleted.
  - delete with `confirm: true` on an empty project → only `/api/projects/7` deleted.
  - 404 from Planka on update → text `Error: Project not found or not accessible: 7 (renaming project)`.
- [ ] **Step 2: Run `npx vitest run src/tools/projects.test.ts`** — expect FAIL, module not found.
- [ ] **Step 3: Implement the operations and schema** per Interfaces.
- [ ] **Step 4: Implement `manageProjectsTool`** in `src/tools/projects.ts`, modelled on `manageListsTool`. Board deletes inside force-delete call `plankaClient.delete` via `withContext("deleting board", "Board", id, …)` directly (Task 3 has not landed yet; Task 3 replaces this with `deleteBoard`). Description must state the confirm/force rule.
- [ ] **Step 5: Register `projectTools` in `src/tools/index.ts`** (array and re-export).
- [ ] **Step 6: Run `npx vitest run && npm run lint`** — expect PASS.
- [ ] **Step 7: Commit** `feat(projects): add planka_manage_projects tool`

### Task 3: Board operations and `planka_manage_boards`

**Files:**
- Modify: `src/operations/boards.ts`, `src/tools/index.ts`, `src/tools/projects.ts`
- Create: `src/tools/boards.ts`, `src/tools/boards.test.ts`

**Interfaces:**
- Consumes: `withContext`, `ProjectNameSchema`, `getProjectBoards`, `getBoard` (existing), `createList` and `createLabel` (existing).
- Produces, in `src/operations/boards.ts`:
  - `createBoard(input: { projectId: string; name: string; position?: number }): Promise<{ board: Board; agentIsMember: boolean }>` — `POST /api/projects/:projectId/boards` body `{ name, position }`; default position per Global Constraints via `getProjectBoards`.
  - `updateBoard(boardId: string, input: { name?: string; position?: number }): Promise<Board>` — `PATCH /api/boards/:id`.
  - `deleteBoard(boardId: string): Promise<void>` — `DELETE /api/boards/:id`.
  - `copyBoardLayout(templateBoardId: string, targetBoardId: string): Promise<{ lists: number; labels: number }>` — copies lists with non-null names (name, position) and all labels (name, color, position).
- Produces: `boardTools` exported from `src/tools/boards.ts`, added to `allTools`.

Tool input: `action` (required), `projectId` (create), `boardId` (update/delete), `name`, `position` (number ≥ 0), `templateBoardId` (create), `confirm` (boolean).

Results: `{ success: true, board: { id, name, projectId, position }, agentIsMember, copied: { lists, labels } }` (`agentIsMember` on create; `copied` only when a template was given). Delete → `{ success: true, message: "Board <id> deleted" }`.

- [ ] **Step 1: Write failing tests in `src/tools/boards.test.ts`:**
  - create posts `{ name: "Backlog", position: 65536 }` to `/api/projects/7/boards` when the project has no boards; `position: 131072 + 65536` when the last board is at 131072; explicit `position: 100` is sent as given.
  - create without `projectId` / without `name` / blank name / `position: -1` → `isError`, field named, `post` not called.
  - create with `templateBoardId: "T"` → `get /api/boards/T` happens before `post /api/projects/7/boards`; then one list post per named template list (archive/trash lists with `name: null` skipped) and one label post per label; result `copied: { lists: 2, labels: 3 }`.
  - create with a `templateBoardId` whose GET 404s → `Error: Board not found or not accessible: T (reading template board)`, board `post` never called.
  - update with only `boardId` → `Error: nothing to update (give name and/or position)`, `patch` not called.
  - update patches only the fields given.
  - delete without `confirm` / `confirm: "true"` → refuses, `delete` not called; with `confirm: true` → `delete /api/boards/5`.
  - 404 on delete → `Error: Board not found or not accessible: 5 (deleting board)`.
- [ ] **Step 2: Run `npx vitest run src/tools/boards.test.ts`** — expect FAIL.
- [ ] **Step 3: Implement the four operations.** The template is read (and validated) before the board is created.
- [ ] **Step 4: Implement `manageBoardsTool`** and register `boardTools`.
- [ ] **Step 5: Switch `manageProjectsTool`'s force-delete to call `deleteBoard`.**
- [ ] **Step 6: Run `npx vitest run && npm run lint`** — expect PASS (Task 2's tests unchanged and green).
- [ ] **Step 7: Commit** `feat(boards): add planka_manage_boards tool with template copy`

### Task 4: `position` on `planka_create_card`, positions in `planka_get_structure`

**Files:**
- Modify: `src/tools/cards.ts` (create tool only), `src/tools/navigation.ts` (structure tool only), `src/schemas/requests.ts`
- Create: `src/tools/cards.test.ts`, `src/tools/navigation.test.ts`

**Interfaces:**
- Consumes: `createCard` (already accepts `position`), `getStructure`.

- [ ] **Step 1: Write failing tests:**
  - `cards.test.ts`: `position: 100` → POST body to `/api/lists/L/cards` has `position: 100`; omitted → `65536`; `position: -5` → `isError` naming `position`, no POST. Result card includes `position`.
  - `navigation.test.ts`: with boards at 65536 and 131072 and lists at 65536/131072, output is exactly

    ```
    project Home Tech [1]
      board Backlog [10] pos=65536
        lists: To Do [100] pos=65536, Done [101] pos=131072
      board Ideas [11] pos=131072
    ```
- [ ] **Step 2: Run both test files** — expect FAIL.
- [ ] **Step 3: Add `position` to the create-card tool schema** (description: "Position within the list; lower = higher. Same scale as planka_move_card. Default: 65536"), pass it to `createCard`, add `.min(0)` to `CreateCardSchema.position`, and return `position` in the result.
- [ ] **Step 4: Add `pos=` to board and list lines** in `getStructureTool`; update its description to mention positions.
- [ ] **Step 5: Run `npx vitest run && npm run lint`** — expect PASS.
- [ ] **Step 6: Commit** `feat(tools): add card position on create and positions in structure`

### Task 5: Docs, deploy, live acceptance

**Files:**
- Modify: `README.md` (tool count 13 → 15, tool table, delete-safety note), `server.json` if it lists tools, `DESIGN.md` tool list if present.

- [ ] **Step 1: Update docs**, run `npm run build` — expect exit 0. Commit `docs: document project and board management tools`.
- [ ] **Step 2: Rebuild and restart the container:** `docker compose up -d --build`, then confirm `docker ps` shows `planka-mcp` healthy. On build or health failure: stop and report, do not retry.
- [ ] **Step 3: Run the acceptance check live through the MCP tools** with a throwaway project named `zz-mcp-acceptance`:
  create project → create board "Backlog" → create lists → create labels → cards at positions 100, 50, 75 read back in order 50, 75, 100 → re-rank with `move_card` → rename board and project → delete board without `confirm` (refused) → delete project with `confirm` but no `force` (refused, names board) → delete with both → `get_structure` no longer shows it.
  If project create fails for lack of role, stop and report; do not change the agent's role.
- [ ] **Step 4: Report results** with the actual tool output for each acceptance line.
