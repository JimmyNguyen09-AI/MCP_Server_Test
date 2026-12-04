import type { McpServer } from "@modelcontextprotocol/server";
import { createMcpServer } from "@/lib/mcp/server-options";
import * as z from "zod/v4";
import { jsonResult } from "@/lib/mcp/result";

export const TOOL_NAMES = ["schema_enum", "schema_nested", "schema_one_of", "schema_array", "schema_optional", "schema_formats"] as const;

export function createNhieuKieuSchemaServer(): McpServer {
  const server = createMcpServer("jn-mcp-test-nhieu-kieu-schema");
  const ro = { readOnlyHint: true, openWorldHint: false } as const;
  const echo = (args: unknown) => jsonResult({ received: args as Record<string, unknown> });

  server.registerTool("schema_enum", { description: "Tham số kiểu enum. Trả lại đúng tham số nhận được.", inputSchema: z.object({ level: z.enum(["low", "medium", "high"]) }), annotations: ro }, echo);
  server.registerTool(
    "schema_nested",
    {
      description: "Đối tượng lồng nhiều cấp (đơn hàng → khách → địa chỉ → toạ độ) kèm mảng đối tượng.",
      inputSchema: z.object({
        order: z.object({
          customer: z.object({ name: z.string(), address: z.object({ city: z.string(), geo: z.object({ lat: z.number(), lng: z.number() }).optional() }) }),
          items: z.array(z.object({ sku: z.string(), qty: z.number().int().min(1) })).min(1),
        }),
      }),
      annotations: ro,
    },
    echo,
  );
  server.registerTool(
    "schema_one_of",
    {
      description: "Hình học theo kind (oneOf): circle hoặc rect.",
      inputSchema: z.object({
        shape: z.discriminatedUnion("kind", [z.object({ kind: z.literal("circle"), r: z.number().positive() }), z.object({ kind: z.literal("rect"), w: z.number(), h: z.number().optional() })]),
      }),
      annotations: ro,
    },
    echo,
  );
  server.registerTool(
    "schema_array",
    {
      description: "Mảng có minItems / maxItems, mảng lồng mảng, mảng đối tượng.",
      inputSchema: z.object({
        tags: z.array(z.string().min(1)).min(1).max(5),
        matrix: z.array(z.array(z.number())).optional(),
        people: z.array(z.object({ name: z.string(), age: z.number().int().min(0).max(150) })).max(3).optional(),
      }),
      annotations: ro,
    },
    echo,
  );
  server.registerTool(
    "schema_optional",
    {
      description: "Tham số tuỳ chọn và có giá trị mặc định.",
      inputSchema: z.object({
        required_text: z.string(),
        limit: z.number().int().min(1).max(100).default(10),
        verbose: z.boolean().default(false),
        note: z.string().optional(),
        mode: z.enum(["fast", "safe"]).optional(),
      }),
      annotations: ro,
    },
    echo,
  );
  server.registerTool(
    "schema_formats",
    {
      description: "Các định dạng chuỗi: date-time, uri, email, độ dài, mẫu regex.",
      inputSchema: z.object({
        when: z.iso.datetime(),
        link: z.url(),
        email: z.email(),
        code: z.string().min(3).max(10).regex(/^[A-Z]{3}-\d+$/),
      }),
      annotations: ro,
    },
    echo,
  );
  return server;
}
