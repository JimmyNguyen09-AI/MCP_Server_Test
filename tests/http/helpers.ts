import { Client as V1Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport as V1Transport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

export const A = process.env.HTTP_A!;
export const B = process.env.HTTP_B!;
export const TOKEN_A = process.env.HTTP_A_TOKEN!;
export const TOKEN_B = process.env.HTTP_B_TOKEN!;
export const TEST_TOKEN = process.env.HTTP_TEST_TOKEN!;
export const ORIGIN = process.env.HTTP_ORIGIN!;
export const B_HAS_DB = process.env.HTTP_B_DB === "1";

export const RPC_HEADERS = { "content-type": "application/json", accept: "application/json, text/event-stream" };
export const LIST = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });

type Hdrs = Record<string, string>;

/** Client dòng v2 (@modelcontextprotocol/client). */
export async function v2(base: string, path: string, headers: Hdrs = {}) {
  const client = new Client({ name: "http-test-v2", version: "0.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(base + path), { requestInit: { headers: { Origin: ORIGIN, ...headers } } }));
  return client;
}

/** Client dòng v1 (@modelcontextprotocol/sdk 1.x): kiểm tương thích với client 2025. */
export async function v1(base: string, path: string, headers: Hdrs = {}) {
  const client = new V1Client({ name: "http-test-v1", version: "0.0.0" });
  await client.connect(new V1Transport(new URL(base + path), { requestInit: { headers: { Origin: ORIGIN, ...headers } } }));
  return client;
}

export const bearer = (t: string): Hdrs => ({ Authorization: `Bearer ${t}` });
// Nhận kết quả của client v1 hoặc v2 (kiểu khác nhau): chỉ cần có content[0].text.
export const text = (r: unknown): string => ((r as { content?: Array<{ text?: string }> }).content?.[0]?.text ?? "");
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- kết quả JSON tuỳ công cụ
export const json = (r: unknown): any => JSON.parse(text(r));
