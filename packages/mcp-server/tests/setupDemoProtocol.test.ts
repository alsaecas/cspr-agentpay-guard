import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";

import { createAgentPayMcpServer } from "../src/server";
import { loadMcpServerConfig } from "../src/config";

describe("MCP demo reset confirmation", () => {
  let client: Client;
  let server: ReturnType<typeof createAgentPayMcpServer>;
  const fetchMock = vi.fn(async () =>
    Response.json({
      merchant: { merchantId: "demo-merchant", displayName: "Mock merchant" },
      policy: {
        policyId: "demo-policy",
        agentId: "demo-agent",
        maxAmountPerPayment: "100",
        totalBudget: "200",
        status: "active",
        expiresAt: "2099-01-01T00:00:00.000Z",
      },
      auditEvents: [],
    }),
  );

  beforeEach(async () => {
    fetchMock.mockClear();
    vi.stubGlobal("fetch", fetchMock);
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    client = new Client({ name: "reset-confirmation-test", version: "1.0.0" });
    server = createAgentPayMcpServer(
      loadMcpServerConfig({
        AGENTPAY_PAID_API_BASE_URL: "http://127.0.0.1:19998",
        AGENTPAY_AUTO_SETUP: "false",
      }),
    );
    await server.connect(serverTransport);
    await client.connect(clientTransport);
  });

  afterEach(async () => {
    try {
      await client.close();
      await server.close();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("advertises reset as a required input", async () => {
    const tool = (await client.listTools()).tools.find(
      (item) => item.name === "setup_demo",
    );
    expect(tool?.inputSchema.required ?? []).toContain("reset");
  });

  it.each([
    ["omitted arguments", undefined],
    ["empty arguments", {}],
    ["explicit false", { reset: false }],
    ["string true", { reset: "true" }],
    ["numeric true", { reset: 1 }],
    ["null", { reset: null }],
  ] as const)(
    "rejects %s without contacting the demo API",
    async (_label, args) => {
      const result = CallToolResultSchema.parse(
        await client.callTool({
          name: "setup_demo",
          ...(args === undefined ? {} : { arguments: args }),
        }),
      );
      expect(fetchMock).not.toHaveBeenCalled();
      expect(result.isError).toBe(true);
    },
  );

  it("calls the mock demo API exactly once for explicit reset: true", async () => {
    const result = CallToolResultSchema.parse(
      await client.callTool({
        name: "setup_demo",
        arguments: { reset: true },
      }),
    );
    expect(result.isError).not.toBe(true);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      "http://127.0.0.1:19998/demo/setup",
      expect.objectContaining({ method: "POST" }),
    );
    expect(result.content[0]).toMatchObject({
      type: "text",
      text: expect.stringContaining("Demo state initialized."),
    });
  });
});
