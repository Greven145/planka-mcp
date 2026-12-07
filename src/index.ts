#!/usr/bin/env node
/**
 * PLANKA MCP Server
 *
 * A Model Context Protocol server for PLANKA kanban boards.
 * Provides tools for managing projects, boards, cards, tasks, labels, and comments.
 *
 * Transport is selected with MCP_TRANSPORT: "stdio" (default) or "http".
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.js";
import { loadHttpConfig, startHttpServer } from "./http.js";

/**
 * Main entry point.
 */
async function main() {
  const mode = process.env.MCP_TRANSPORT ?? "stdio";

  if (mode === "http") {
    const config = loadHttpConfig();
    const httpServer = await startHttpServer(config);
    console.error(`PLANKA MCP server listening on http://${config.host}:${config.port}/mcp`);

    const shutdown = () => httpServer.close(() => process.exit(0));
    process.on("SIGTERM", shutdown);
    process.on("SIGINT", shutdown);
    return;
  }

  if (mode !== "stdio") {
    throw new Error(`Unknown MCP_TRANSPORT: ${mode} (expected "stdio" or "http")`);
  }

  // Connect to stdio transport
  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);

  // Log startup (to stderr so it doesn't interfere with MCP protocol)
  console.error("PLANKA MCP server started");
}

// Run the server
main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
