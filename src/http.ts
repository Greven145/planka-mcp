/**
 * Streamable HTTP transport for remote access (e.g. behind a Cloudflare tunnel).
 *
 * Runs stateless: each POST gets a fresh server + transport, so no session
 * state lives in this process. Every MCP request must carry a static bearer
 * token, and the Host header must be on an allowlist (DNS rebinding protection).
 */
import { createServer as createHttpServer, IncomingMessage, Server as HttpServer, ServerResponse } from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createServer } from "./server.js";

const MIN_TOKEN_LENGTH = 32;
const MAX_BODY_BYTES = 1024 * 1024;
const MCP_PATH = "/mcp";
const HEALTH_PATH = "/healthz";

export interface HttpConfig {
  host: string;
  port: number;
  authToken: string;
  allowedHosts: string[];
}

/**
 * Reads HTTP transport configuration from the environment.
 * Throws if the auth token is missing or too short to be safe.
 */
export function loadHttpConfig(env: NodeJS.ProcessEnv = process.env): HttpConfig {
  const authToken = env.MCP_AUTH_TOKEN ?? "";
  if (authToken.length < MIN_TOKEN_LENGTH) {
    throw new Error(
      `MCP_AUTH_TOKEN must be set to at least ${MIN_TOKEN_LENGTH} characters (try: openssl rand -hex 32)`
    );
  }

  const port = Number(env.MCP_HTTP_PORT ?? "3000");
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid MCP_HTTP_PORT: ${env.MCP_HTTP_PORT}`);
  }

  const allowedHosts = (env.MCP_ALLOWED_HOSTS ?? "localhost,127.0.0.1")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);

  return {
    host: env.MCP_HTTP_HOST ?? "127.0.0.1",
    port,
    authToken,
    allowedHosts,
  };
}

/**
 * Constant-time bearer token check. Hashing first keeps lengths equal so
 * timingSafeEqual never throws and token length isn't leaked.
 */
export function isAuthorized(header: string | undefined, token: string): boolean {
  const match = /^Bearer (.+)$/.exec(header ?? "");
  if (!match) return false;
  const given = createHash("sha256").update(match[1]).digest();
  const expected = createHash("sha256").update(token).digest();
  return timingSafeEqual(given, expected);
}

/**
 * Checks the Host header (port stripped) against the allowlist.
 */
export function isAllowedHost(hostHeader: string | undefined, allowedHosts: string[]): boolean {
  if (!hostHeader) return false;
  const host = hostHeader.toLowerCase().replace(/:\d+$/, "");
  return allowedHosts.includes(host);
}

function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { "Content-Type": "application/json", ...headers });
  res.end(JSON.stringify(body));
}

function jsonRpcError(res: ServerResponse, status: number, message: string, headers: Record<string, string> = {}): void {
  sendJson(res, status, { jsonrpc: "2.0", error: { code: -32000, message }, id: null }, headers);
}

class BodyTooLargeError extends Error {}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new BodyTooLargeError();
    chunks.push(chunk as Buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function handleMcpPost(req: IncomingMessage, res: ServerResponse): Promise<void> {
  let body: unknown;
  try {
    body = await readJsonBody(req);
  } catch (error) {
    if (error instanceof BodyTooLargeError) {
      jsonRpcError(res, 413, "Request body too large");
    } else {
      sendJson(res, 400, { jsonrpc: "2.0", error: { code: -32700, message: "Parse error" }, id: null });
    }
    return;
  }

  const server = createServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, body);
}

/**
 * Builds (but does not start) the HTTP server.
 */
export function createMcpHttpServer(config: HttpConfig): HttpServer {
  return createHttpServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0];

    if (path === HEALTH_PATH && req.method === "GET") {
      sendJson(res, 200, { status: "ok" });
      return;
    }

    if (!isAllowedHost(req.headers.host, config.allowedHosts)) {
      jsonRpcError(res, 403, "Forbidden host");
      return;
    }

    if (path !== MCP_PATH) {
      jsonRpcError(res, 404, "Not found");
      return;
    }

    if (!isAuthorized(req.headers.authorization, config.authToken)) {
      jsonRpcError(res, 401, "Unauthorized", { "WWW-Authenticate": "Bearer" });
      return;
    }

    // Stateless mode: no SSE stream (GET) or session teardown (DELETE).
    if (req.method !== "POST") {
      jsonRpcError(res, 405, "Method not allowed", { Allow: "POST" });
      return;
    }

    handleMcpPost(req, res).catch((error) => {
      console.error("Error handling MCP request:", error);
      if (!res.headersSent) {
        jsonRpcError(res, 500, "Internal server error");
      }
    });
  });
}

/**
 * Starts the HTTP transport and resolves once it is listening.
 */
export async function startHttpServer(config: HttpConfig): Promise<HttpServer> {
  const httpServer = createMcpHttpServer(config);
  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(config.port, config.host, () => resolve());
  });
  return httpServer;
}
