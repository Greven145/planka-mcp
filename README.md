# PLANKA MCP Server

A Model Context Protocol (MCP) server for [PLANKA](https://planka.app) kanban boards, purpose-built for Claude and other AI agents.

## Features

- Full PLANKA 2.0 API support
- Type-safe with Zod validation
- Optimized for agent workflows (combined operations, sensible defaults)
- 17 tools covering projects, boards, cards, tasks, labels, comments, and lists

## Installation

```bash
npm install @gogogadgetbytes/planka-mcp
```

Or run directly:

```bash
npx @gogogadgetbytes/planka-mcp
```

## Configuration

### Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `PLANKA_BASE_URL` | Yes | Your PLANKA server URL |
| `PLANKA_AGENT_EMAIL` | Yes | Agent user email |
| `PLANKA_AGENT_PASSWORD` | Yes | Agent user password |

### Claude Desktop

Add to `~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "planka": {
      "command": "npx",
      "args": ["@gogogadgetbytes/planka-mcp"],
      "env": {
        "PLANKA_BASE_URL": "https://planka.example.com",
        "PLANKA_AGENT_EMAIL": "agent@example.com",
        "PLANKA_AGENT_PASSWORD": "your-password"
      }
    }
  }
}
```

### Claude Code

Add to `~/.claude.json`:

```json
{
  "mcpServers": {
    "planka": {
      "command": "npx",
      "args": ["@gogogadgetbytes/planka-mcp"],
      "env": {
        "PLANKA_BASE_URL": "https://planka.example.com",
        "PLANKA_AGENT_EMAIL": "agent@example.com",
        "PLANKA_AGENT_PASSWORD": "your-password"
      }
    }
  }
}
```

## Remote Access (Streamable HTTP)

Set `MCP_TRANSPORT=http` to serve MCP over Streamable HTTP at `/mcp` instead of stdio. The server is stateless and every request must carry a bearer token.

| Variable | Default | Description |
|----------|---------|-------------|
| `MCP_TRANSPORT` | `stdio` | `stdio` or `http` |
| `MCP_AUTH_TOKEN` | — | **Required** in http mode, 32+ chars (`openssl rand -hex 32`) |
| `MCP_ALLOWED_HOSTS` | `localhost,127.0.0.1` | Comma-separated `Host` header allowlist (DNS rebinding protection) |
| `MCP_HTTP_HOST` | `127.0.0.1` | Bind address |
| `MCP_HTTP_PORT` | `3000` | Listen port |

`GET /healthz` is unauthenticated for container health checks.

With Docker:

```bash
cp .env.example .env   # fill in values
docker compose up -d --build
```

The compose file publishes on `127.0.0.1:3002` by default. If your tunnel reaches it through a private CIDR route (e.g. a Cloudflare MCP portal with Gateway routing), set `MCP_BIND_IP` to the host's LAN address and add that address to `MCP_ALLOWED_HOSTS`; the bearer token guards it from other LAN clients. All callers act as the single PLANKA agent account.

## Available Tools

### Navigation

| Tool | Description |
|------|-------------|
| `planka_get_structure` | Get projects, boards, and lists hierarchy, with board and list positions |
| `planka_get_board` | Get a board with all cards, lists, and labels |

### Projects

| Tool | Description |
|------|-------------|
| `planka_manage_projects` | Create/rename/delete projects |

### Boards

| Tool | Description |
|------|-------------|
| `planka_manage_boards` | Create/update/delete boards |

### Cards

| Tool | Description |
|------|-------------|
| `planka_create_card` | Create a card (optionally with tasks and a position) |
| `planka_update_card` | Update card properties |
| `planka_move_card` | Move card to different list/position |
| `planka_get_card` | Get card details with tasks/comments |
| `planka_delete_card` | Delete a card |

### Tasks

| Tool | Description |
|------|-------------|
| `planka_create_tasks` | Add tasks (checklist items) to a card |
| `planka_update_task` | Update task name or completion |
| `planka_delete_task` | Delete a task |

### Labels

| Tool | Description |
|------|-------------|
| `planka_manage_labels` | Create/update/delete board labels |
| `planka_set_card_labels` | Add/remove labels from a card |

### Comments

| Tool | Description |
|------|-------------|
| `planka_add_comment` | Add a comment to a card |
| `planka_get_comments` | Get all comments on a card |

### Lists

| Tool | Description |
|------|-------------|
| `planka_manage_lists` | Create/update/delete lists |

### Project and board management

Creating projects requires the agent account to be a PLANKA admin or project owner. New projects are always created as shared.

`planka_manage_boards` create takes an optional `position` (lower = further left); if omitted, the board goes last (last board's position + 65536, or 65536 for the first). With `templateBoardId`, the template's lists and labels (not cards) are copied to the new board. If the copy fails partway, the board is kept and the error reports its ID and what was copied.

Every caller-supplied ID (in a path or a request body, including label ID arrays and move targets) is validated before any request is sent: only letters, digits, `_` and `-` are accepted. A bad ID returns an error result and never reaches Planka.

### Delete safety

- Deleting a project or board requires `confirm: true` (a boolean). Without it the call is refused and nothing is deleted.
- Deleting a project that still has boards also requires `force: true`. The refusal lists the boards by name and tells the caller to pass `force: true` as well.
- With `force`, each board is deleted in turn, then the project. If a delete fails partway, the error names the failing step, lists the boards already deleted (name and ID), and states that the project was not deleted or still exists.

## Usage Examples

### Get board structure

```
Use planka_get_structure to see all projects and boards
```

### Create a card with tasks

```
Use planka_create_card with:
- listId: "abc123"
- name: "Implement feature X"
- tasks: ["Research", "Design", "Implement", "Test"]
```

### Move card through workflow

```
Use planka_move_card to move card from "To Do" to "In Progress"
```

## PLANKA 2.0 Compatibility

This server is designed for PLANKA 2.0 and handles the API differences from 1.x:

- Card creation includes required `type` field
- Label endpoints use `/card-labels` path
- Optional fields handled gracefully

## Development

```bash
# Clone
git clone https://github.com/gogogadgetbytes/planka-mcp.git
cd planka-mcp

# Install
npm install

# Build
npm run build

# Test
npm test
```

## License

MIT

## Links

- [PLANKA](https://planka.app) - The kanban board
- [MCP SDK](https://github.com/modelcontextprotocol/sdk) - Model Context Protocol
- [Design Document](./DESIGN.md) - Technical design details
