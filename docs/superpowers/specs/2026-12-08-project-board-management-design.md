# Project and board management — design

Date: 2026-12-08. Status: approved.

## Intent

Claude should be able to stand up and maintain a whole Planka project and
board through MCP tools alone (e.g. a ranked technical backlog for the
household "central brain" work), with no setup in the Planka UI.

## Goals

- `planka_manage_projects`: `create`, `update` (rename), `delete`.
  Returns project ID and name. Projects are always created as type `shared`
  (single-user instance; the owner is an admin and sees shared projects).
- `planka_manage_boards`: `create`, `update` (rename, reorder), `delete`.
  Returns board ID, name, project ID, position.
  Optional `templateBoardId` on create copies the template's lists and
  labels (not cards).
- `planka_create_card` gains optional `position`, passed through with the
  same semantics as `planka_move_card` (lower = higher).
- Delete safety: project and board deletes refuse without `confirm: true`.
  A project that still has boards also needs `force: true`; the tool then
  deletes each board, then the project (Planka itself answers 422
  "Must not have boards" otherwise). The refusal names the boards.
- Errors say what was being done and to which ID, e.g.
  `Board not found or not accessible: 123 (deleting board)`. Applied to
  existing tools too so the style matches. Planka answers 404 for
  permission failures, hence "not found or not accessible".
- `planka_get_structure` shows positions for boards and lists.

## Non-goals

- Private projects, adding other users as managers or members.
- Copying cards from a template board.
- Changing the agent account's Planka role.

## Anti-goals

- A delete that removes boards or projects without the explicit params.
- A generic "call any endpoint" tool.

## Constraints

- Planka 2.0.0 API. `POST /api/projects` needs `type` and `name`;
  `POST /api/projects/:id/boards` needs `position` and `name`.
- The creator automatically becomes project manager and board member, so
  membership needs no code; a test asserts the create response lists it.

## Approaches

1. **One operations file and one `manage_*` tool per entity** (chosen):
   matches `manage_lists`/`manage_labels`, keeps safety rules in the tool.
2. Generic passthrough tool: less code, loses delete safety and clear errors.
3. Separate tool per action: more tools in context for no gain.

## Left to the builder

- Error-context mechanism in `client.ts`/`errors.ts`.
- Default board position when none is given (append to end).
- Unit tests with a mocked Planka client for every action and refusal.

## Verification

Unit tests, then rebuild the `planka-mcp:local` container and run the
acceptance check live with a throwaway project, deleted at the end. If the
agent account lacks the role to create projects, stop and report.
