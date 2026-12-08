import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { isAllowedHost, isAuthorized, loadHttpConfig, startHttpServer } from "./http.js";

const TOKEN = "a".repeat(64);

describe("loadHttpConfig", () => {
  it("throws when MCP_AUTH_TOKEN is missing", () => {
    expect(() => loadHttpConfig({})).toThrow(/MCP_AUTH_TOKEN/);
  });

  it("throws when MCP_AUTH_TOKEN is shorter than 32 characters", () => {
    expect(() => loadHttpConfig({ MCP_AUTH_TOKEN: "short" })).toThrow(/at least 32/);
  });

  it("defaults to loopback bind and localhost-only host allowlist", () => {
    const config = loadHttpConfig({ MCP_AUTH_TOKEN: TOKEN });
    expect(config.host).toBe("127.0.0.1");
    expect(config.port).toBe(3000);
    expect(config.allowedHosts).toEqual(["localhost", "127.0.0.1"]);
  });

  it("parses and normalizes MCP_ALLOWED_HOSTS", () => {
    const config = loadHttpConfig({ MCP_AUTH_TOKEN: TOKEN, MCP_ALLOWED_HOSTS: " Planka-MCP.example.com , localhost " });
    expect(config.allowedHosts).toEqual(["planka-mcp.example.com", "localhost"]);
  });

  it("rejects an invalid port", () => {
    expect(() => loadHttpConfig({ MCP_AUTH_TOKEN: TOKEN, MCP_HTTP_PORT: "abc" })).toThrow(/MCP_HTTP_PORT/);
  });
});

describe("isAuthorized", () => {
  it("accepts the exact bearer token", () => {
    expect(isAuthorized(`Bearer ${TOKEN}`, TOKEN)).toBe(true);
  });

  it("rejects a missing header, wrong scheme, or wrong token", () => {
    expect(isAuthorized(undefined, TOKEN)).toBe(false);
    expect(isAuthorized(`Basic ${TOKEN}`, TOKEN)).toBe(false);
    expect(isAuthorized(`Bearer ${TOKEN}x`, TOKEN)).toBe(false);
  });
});

describe("isAllowedHost", () => {
  it("ignores port and case", () => {
    expect(isAllowedHost("LocalHost:3000", ["localhost"])).toBe(true);
  });

  it("rejects unlisted or missing hosts", () => {
    expect(isAllowedHost("evil.example.com", ["localhost"])).toBe(false);
    expect(isAllowedHost(undefined, ["localhost"])).toBe(false);
  });
});

describe("HTTP transport", () => {
  let httpServer: HttpServer;
  let baseUrl: string;

  beforeAll(async () => {
    httpServer = await startHttpServer({ host: "127.0.0.1", port: 0, authToken: TOKEN, allowedHosts: ["127.0.0.1"] });
    const { port } = httpServer.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => httpServer.close(resolve));
  });

  const initialize = {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } },
  };

  function post(body: unknown, headers: Record<string, string> = {}) {
    return fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  }

  it("serves /healthz without auth", async () => {
    const res = await fetch(`${baseUrl}/healthz`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });

  it("returns 401 with WWW-Authenticate when the token is missing", async () => {
    const res = await post(initialize);
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBe("Bearer");
  });

  it("returns 401 when the token is wrong", async () => {
    const res = await post(initialize, { Authorization: "Bearer wrong" });
    expect(res.status).toBe(401);
  });

  it("returns 403 for a Host header not on the allowlist, even with a valid token", async () => {
    // fetch forbids overriding Host, so use node:http directly
    const { request } = await import("node:http");
    const status = await new Promise<number>((resolve, reject) => {
      const req = request(`${baseUrl}/mcp`, {
        method: "POST",
        headers: { Host: "evil.example.com", Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
      }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
      req.on("error", reject);
      req.end(JSON.stringify(initialize));
    });
    expect(status).toBe(403);
  });

  it("returns 404 for unknown paths", async () => {
    const res = await fetch(`${baseUrl}/other`, { headers: { Authorization: `Bearer ${TOKEN}` } });
    expect(res.status).toBe(404);
  });

  it("returns 405 for GET on /mcp in stateless mode", async () => {
    const res = await fetch(`${baseUrl}/mcp`, { headers: { Authorization: `Bearer ${TOKEN}` } });
    expect(res.status).toBe(405);
  });

  it("returns 400 for malformed JSON", async () => {
    const res = await post("{not json", { Authorization: `Bearer ${TOKEN}` });
    expect(res.status).toBe(400);
  });

  it("returns 413 for bodies over 1 MiB", async () => {
    const res = await post("x".repeat(1024 * 1024 + 1), { Authorization: `Bearer ${TOKEN}` });
    expect(res.status).toBe(413);
  });

  it("lists PLANKA tools to an authenticated MCP client", async () => {
    const client = new Client({ name: "test", version: "0" });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } },
    });
    await client.connect(transport);
    const { tools } = await client.listTools();
    await client.close();

    const names = tools.map((t) => t.name);
    expect(names).toContain("planka_get_card");
    expect(names).toContain("planka_create_card");
  });
});
