import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    include: ["tests/**/*.test.ts"],
    // tests/http cần `next start` thật: chạy bằng `npm run test:http`.
    exclude: ["tests/http/**", "node_modules/**"],
    environment: "node",
    testTimeout: 20_000,
    globalSetup: ["./tests/global-setup.ts"],
  },
});
