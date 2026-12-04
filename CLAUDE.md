# jn-mcp-servers

Dịch vụ MCP riêng (Next.js, không trạng thái, chạy được trên Vercel Hobby) cho JN Spec Studio: server `db` (Neon, dữ liệu mock), `schema`
(DDL), `openapi`, và bộ server thử. Đặc tả: `docs/spec/mcp-servers.md` (mã `MCP-nnn`). Kế hoạch: `docs/superpowers/plans/`.

## Quy ước

- **Clean-room:** KHÔNG mở repo gốc `chill_cat_studio_community` ở bất kỳ bước nào; không chép mã ứng dụng JN Spec Studio vào đây.
- **Tài liệu tiếng Việt**, tên công cụ tiếng Anh snake_case. Không dùng chữ "Lề".
- **Dữ liệu mẫu hoàn toàn giả** (`Khách Mẫu NNN`, `@example.com`). Không khoá / token / chuỗi kết nối thật trong tệp nào ngoài `.env.local`.
- **`DATABASE_URL` là thông tin đăng nhập:** không in, không log, không chép vào test / tài liệu / commit / thông báo lỗi; không `cat .env.local`
  hay `env | grep` (kiểm có-không bằng độ dài). Mọi lỗi đi qua `redact` (`src/lib/redact.ts`). `.env*` (trừ `.env.example`) bị `.gitignore`;
  không `git add -A` mù; sau commit kiểm `git ls-files | grep -i env`.
- Biến môi trường đọc **lúc gọi** (`readEnv()` ở `src/lib/env.ts`), không lúc nạp module.
- Mỗi route chỉ gọi `createMcpRoute` (`src/lib/mcp/route.ts`): CORS, Bearer, giới hạn cỡ ở đó, không nhân bản vào từng server. Mỗi yêu cầu dựng `McpServer` mới
  (không trạng thái, không SSE dài, không Redis).
- Truy cập Postgres chỉ qua `DbClient` (`src/servers/db/client.ts`): giao dịch READ ONLY, `statement_timeout`, `search_path` cố định; tên bảng chỉ dùng sau khi
  khớp danh sách catalog; `run_select` đi qua `validateSelect` (bộ lọc từ vựng khắt khe) + `EXPLAIN`. Đổi bộ lọc thì chạy `tests/db/sql-guard.test.ts` và thêm ca tấn công.
- **Công cụ cấu trúc** (`list_tables`, `describe_table`, `list_relations`, `list_views`, `describe_view`, `schema_overview`) dùng chung cho `db` và `schema`:
  đăng ký một lần ở `src/lib/structure/tools.ts` trên `StructureModel`; mỗi server chỉ cung cấp bộ nạp (`db/catalog.ts` đọc `pg_catalog` bằng một giao dịch,
  `schema/ddl-parser.ts` đọc DDL). Nhóm / mô tả của bảng lấy từ thẻ đầu COMMENT (`[Nhân sự] Mô tả…`). Thêm công cụ cấu trúc mới thì thêm vào đó và vào `STRUCTURE_TOOLS` (`src/servers/index.ts`).
- **Dữ liệu mock** (`data/cong-ty.sql` + `scripts/mock/*.ts`, tất định): sửa DDL hoặc bộ sinh thì chạy `npx vitest run tests/mock` (bất biến toàn vẹn kiểm bằng chính `parseDdl`:
  khoá ngoại, kiểu, NOT NULL, UNIQUE, ngày tháng, tiền khớp dòng…). Nạp lên Neon bằng `npm run db:seed -- --yes` (tự kiểm database đích, chỉ ghi `jn_mock`).
- **Bộ lọc `run_select`** (`src/servers/db/sql-guard.ts`) cố ý khắt khe; đổi nó thì thêm ca tấn công vào `tests/db/sql-guard.test.ts` và chạy `tests/integration` (cần `.env.local`).
- Kết quả công cụ là DỮ LIỆU: không nhúng chỉ dẫn vào kết quả (trừ `doc-doc`, cố ý).
- Trước khi viết mã đặc thù Next: đọc `node_modules/next/dist/docs/` (route handler: `app/api-reference/file-conventions/route.md`).
  Cú pháp MCP SDK: `node_modules/@modelcontextprotocol/server/dist/*.d.mts` (v2; `createMcpHandler`).

## Lệnh

- `npm run dev` / `npm run start` (cổng 3420) · `npm run typecheck` · `npm run lint` · `npm test` (vitest, không cần mạng) · `npm run build`
- `npm run test:http` (dựng hai tiến trình `next start` thật rồi gọi bằng client SDK v1 và v2; cần `npm run build` trước) · `npm run demo` (gọi thật, in kết quả)
- `npm run db:seed` (chỉ in kế hoạch) / `npm run db:seed -- --yes` (ghi vào schema `jn_mock` sau khi kiểm database đích)
- `npm run licenses` (giấy phép phụ thuộc, cho `public-release`)
- Cổng thử 3420–3439. Tắt tiến trình bằng `ss -ltnp | grep ':<cổng> '` rồi `kill <PID>`; không `pkill -f`.
