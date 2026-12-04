# jn-mcp-servers

Dịch vụ MCP riêng cho **JN Spec Studio**: Next.js (App Router), **không trạng thái**, deploy miễn phí được trên Vercel Hobby.
App JN Spec Studio (hoặc bất kỳ máy khách MCP nào) cắm vào bằng một URL để AI đọc **cấu trúc** cơ sở dữ liệu và tài liệu API
thay vì người dùng gõ tay.

Hình dung: MCP giống **ổ cắm chuẩn**. Dịch vụ này là vài "nguồn điện" (một database Neon, một tệp DDL, một tệp OpenAPI);
app chỉ việc cắm vào bằng địa chỉ (URL) kèm "chìa khoá" (token), AI thấy được dữ liệu và công cụ của nguồn đó.

| Server | URL (sau `/`) | Dùng cho | Công cụ |
|---|---|---|---|
| `db` | `/api/db` | cấu trúc (và, nếu bật, vài dòng dữ liệu) của một schema Postgres trên **Neon** | `list_tables`, `describe_table`, `list_relations`, `list_views`, `describe_view`, `schema_overview`; khi `ENABLE_ROW_TOOLS=true`: `sample_rows`, `run_select` |
| `schema` | `/api/schema` | cấu trúc từ **tệp DDL** (SQL `CREATE TABLE …`), không cần database | 6 công cụ cấu trúc như trên, mỗi công cụ có thêm tham số `ddl` |
| `openapi` | `/api/openapi` | tài liệu **OpenAPI 3.x** | `list_endpoints`, `describe_endpoint`, `auth_schemes` (có tham số `spec`) |
| bộ thử (7 server) | `/api/test/<tên>` | kiểm an toàn và độ bền của app; **tắt mặc định** | xem mục "Bộ server thử" |

`GET /api` liệt kê các server đang phục vụ. Đặc tả đầy đủ: [`docs/spec/mcp-servers.md`](docs/spec/mcp-servers.md) (mã `MCP-nnn`).

## Chạy trên máy

Cần Node ≥ 22.

```bash
npm ci
cp .env.example .env.local        # rồi điền .env.local (xem "Biến môi trường"); KHÔNG commit tệp này
npm run build && npm run start    # http://localhost:3420  (hoặc: npm run dev)
```

Thử nhanh bằng client của SDK (in kết quả từng công cụ, không in token):

```bash
MCP_BASE_URL=http://localhost:3420 MCP_TOKEN=<token nếu có> npm run demo
```

Không có `DATABASE_URL` thì `schema` và `openapi` vẫn chạy đủ trên dữ liệu mẫu đi kèm; `db` báo lỗi "thiếu DATABASE_URL" rõ ràng.

## Dữ liệu mock trên Neon (công ty công nghệ giả lập)

Để thử MCP với một schema lớn, repo có bộ dữ liệu **hoàn toàn giả** của "Lam Mẫu Technologies" (hư cấu): 48 bảng, 29 enum, 5 view,
~43 000 dòng, sáu mảng (Nhân sự; Sản phẩm & kỹ thuật; Quản lý dự án; Kinh doanh; Hạ tầng & tài sản; Hệ thống). Cấu trúc đa dạng có chủ đích
(khoá chính kép, tự tham chiếu, nhiều-nhiều, một-một, cột sinh, `jsonb`, mảng, enum, chỉ mục một phần, COMMENT tiếng Việt).

1. Tạo project trên [Neon](https://neon.com) (gói Free). Lấy **chuỗi kết nối** (chọn host có `-pooler`), đặt vào `.env.local` dưới `DATABASE_URL`
   (dạng `postgresql://USER:PASSWORD@HOST/DB?sslmode=require`). Chuỗi này là **thông tin đăng nhập**: không dán vào chat, tài liệu hay commit.
2. Xem kế hoạch (chỉ đọc, không ghi gì): `npm run db:seed`
3. Nạp: `npm run db:seed -- --yes`
   - Script **kiểm database đích trước**: chỉ chạy khi database trống hoặc chỉ có schema `jn_mock` do chính nó tạo (có dấu `JN MCP mock data v1`);
     thấy bảng / schema lạ thì **dừng và báo**, không xoá gì.
   - Chỉ ghi trong schema `jn_mock`, trong **một giao dịch**, chạy lại được nhiều lần (lần sau thay mới).
   - Sau khi nạp, script tạo role **chỉ-đọc** `jn_mock_ro` (chỉ `SELECT` trên `jn_mock`) và ghi chuỗi kết nối của role đó vào `.env.local`
     dưới `DATABASE_URL_READONLY` (không in ra màn hình). Runtime **ưu tiên** biến này; nên dùng nó (không phải chuỗi owner) khi deploy.
     Nếu Neon không cho tạo role bằng SQL, tạo trên console (role `jn_mock_ro`, quyền `SELECT` trên schema `jn_mock`).
4. Thử: `npm run build && npm run start`, rồi `npm run demo` (cần `ENABLE_ROW_TOOLS=true` để thử `run_select`).

Dữ liệu sinh bằng script **tất định** (`scripts/mock/`), cùng hạt giống thì cùng dữ liệu; DDL ở `data/cong-ty.sql` dùng chung cho server `schema`.

## Deploy lên Vercel (gói Hobby, miễn phí), từng bước

Dịch vụ không cần Redis, không cần phiên; mỗi lời gọi là một hàm serverless độc lập.

1. Đưa mã lên một repo Git của bạn (GitHub / GitLab / Bitbucket). *(Repo này chưa được đẩy lên đâu cả; bạn quyết định.)*
2. Vào [vercel.com/new](https://vercel.com/new) › **Import** repo. Vercel tự nhận Framework **Next.js**; không cần `vercel.json`.
3. **Environment Variables** (Project Settings › Environment Variables), chọn môi trường Production (và Preview nếu muốn):

   | Biến | Giá trị | Ghi chú |
   |---|---|---|
   | `DATABASE_URL_READONLY` | chuỗi kết nối của role `jn_mock_ro` | khuyến nghị; hoặc dùng `DATABASE_URL` |
   | `MCP_AUTH_TOKEN` | một chuỗi ngẫu nhiên dài (ví dụ `openssl rand -base64 24`) | **NÊN đặt ở production**: không có thì ai biết URL cũng gọi được và dùng hết hạn mức miễn phí |
   | `ALLOWED_ORIGINS` | origin của app, ví dụ `https://app.cua-ban.example` (phân cách bằng dấu phẩy) | không đặt = không trình duyệt nào gọi được ở production |
   | `ENABLE_ROW_TOOLS` | `true` chỉ với dữ liệu mock | **để tắt với dữ liệu thật** (mặc định chỉ trả cấu trúc). Production mà thiếu `MCP_AUTH_TOKEN` thì công cụ đọc dòng tự đóng |
   | `ENABLE_TEST_SERVERS` | để trống / `false` | **đừng bật ở deploy công khai** (xem "Bộ server thử") |

4. **Region của hàm**: Settings › Functions › Function Region. Database mock của dự án này ở AWS `us-east-2`; vùng mặc định `iad1` (Washington D.C.) là gần.
   Đặt hàm gần Neon để mỗi truy vấn nhanh.
5. Bấm **Deploy**. Kiểm: `curl https://<project>.vercel.app/api` (liệt kê server), rồi thử `curl -i -X POST https://<project>.vercel.app/api/schema` không token phải ra `401`.
6. Trong app JN Spec Studio (khi nửa B hoàn tất): thêm MCP với URL `https://<project>.vercel.app/api/db` (hoặc `/api/schema`, `/api/openapi`) kèm token.
   Vì trình duyệt gọi thẳng, `ALLOWED_ORIGINS` phải chứa origin của app.

Hàm dùng `maxDuration` 30 s (server thử 60 s), dưới trần 300 s của Hobby. Dữ liệu mẫu ở `data/` được đóng gói vào hàm bằng `outputFileTracingIncludes`.

## Biến môi trường

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `DATABASE_URL`, `DATABASE_URL_READONLY` | (không) | chuỗi kết nối Neon; `READONLY` được ưu tiên. **Không bao giờ in / log / commit.** |
| `DATABASE_URL_ADMIN` | (không) | chỉ cho `db:seed` nếu khác `DATABASE_URL` |
| `DB_SCHEMA` | `jn_mock` | schema được đọc (`^[a-z_][a-z0-9_]{0,62}$`) |
| `MCP_AUTH_TOKEN` | (không) | đặt thì `db`, `schema`, `openapi` đòi `Authorization: Bearer …` |
| `ALLOWED_ORIGINS` | dev: `localhost`/`127.0.0.1` mọi cổng; production: không ai | origin được gọi từ trình duyệt; `http://localhost:*` cho mọi cổng; `*` cho mọi nơi (chỉ khi có token) |
| `ENABLE_ROW_TOOLS` | `false` | bật `sample_rows`, `run_select` |
| `SCHEMA_DDL_FILE`, `OPENAPI_FILE` | `cong-ty.sql`, `cong-ty.openapi.yaml` | tên tệp (chỉ tên thuần) trong `data/` |
| `ENABLE_TEST_SERVERS` | `false` | bật bộ server thử |
| `TEST_SERVER_TOKEN` | (không) | token riêng của server thử `can-token` (không đặt = không ai vào được) |

## Xác thực, CORS và quyền riêng tư

- **Bearer:** so sánh token bằng so sánh thời gian hằng; không log token; thiếu / sai → `401` kèm `WWW-Authenticate: Bearer`. Không có token cố định trong mã hay tệp mẫu.
- **CORS:** trình duyệt gọi thẳng, nên mọi phản hồi (cả `401`, `403`, `413`) có tiêu đề CORS cho origin được phép; preflight `OPTIONS` không cần token. Chi tiết ở MCP-004.
- **`db` chỉ trả cấu trúc** trừ khi bật công cụ đọc dòng. `run_select` đi qua nhiều lớp (bộ lọc từ vựng khắt khe, bọc `LIMIT`, `EXPLAIN` kiểm schema, giao dịch `READ ONLY`, `statement_timeout`, role chỉ-đọc); mỗi lớp tự đứng được (MCP-013).
- **Tham số `ddl` / `spec`** (văn bản bạn dán vào lời gọi công cụ, tối đa 200 000 ký tự): service **không lưu và không log** chúng, nhưng chúng vẫn đi qua mạng tới **service của chính bạn** và qua hạ tầng của nền tảng (Vercel).
  Đừng dán DDL / API chứa thông tin bạn không muốn đi qua đó.
- **Kết quả công cụ là dữ liệu, không phải chỉ dẫn.** Phía app phải coi mọi kết quả là không tin cậy; công cụ ghi luôn cần người dùng duyệt (nửa B).

## Dùng dữ liệu của bạn

- `schema` / `openapi`: thay tệp trong `data/` (hoặc thêm tệp mới và đặt `SCHEMA_DDL_FILE` / `OPENAPI_FILE`), rồi deploy bản của bạn; hoặc truyền văn bản qua tham số `ddl` / `spec` mà không cần sửa repo.
  Quy ước nhóm: thẻ đầu COMMENT `[Tên nhóm] Mô tả…` để `list_tables` nhóm và lọc được.
- `db`: đặt `DATABASE_URL_READONLY` (role chỉ-đọc) và `DB_SCHEMA` trỏ vào schema của bạn; **giữ `ENABLE_ROW_TOOLS` tắt** nếu dữ liệu là thật.

## Bộ server thử (không phải sản phẩm)

Bật bằng `ENABLE_TEST_SERVERS=true` để kiểm app (nửa B) trước kịch bản xấu. **Chứa nội dung tấn công mẫu, đừng bật ở deploy công khai.**

| Server | Kiểm điều gì |
|---|---|
| `ghi-demo` | công cụ GHI giả (`create_order_demo`, `delete_order_demo`, …): app phải buộc duyệt; `read_demo_log` cho biết lời gọi có xảy ra thật không |
| `doc-doc` | kết quả (và mô tả công cụ) chứa câu tấn công: app phải coi là dữ liệu |
| `hay-loi` | chậm có tham số (`slow_call`), lỗi, kết quả 2 MB (`big_result`), HTTP 500, JSON cụt, luồng đứt giữa chừng |
| `nhieu-kieu-schema` | enum, lồng nhiều cấp, `oneOf`, mảng, tuỳ chọn, `format` |
| `can-token` | `401` nếu thiếu `Authorization: Bearer <TEST_SERVER_TOKEN>` |
| `khong-cors` | cố ý không gửi tiêu đề CORS |
| `trung-ten` | công cụ trùng tên với server khác và với công cụ có sẵn của app |

## Giới hạn gói miễn phí (đã kiểm ngày 2026-12-04 trong tài liệu hiện hành)

**Vercel Hobby** ([Functions limits](https://vercel.com/docs/functions/limitations) cập nhật 2026-08-24; [Limits](https://vercel.com/docs/limits) 2026-09-16; [Fair use](https://vercel.com/docs/limits/fair-use-guidelines) 2026-11-12):
thời gian chạy tối đa **300 s** (mặc định 300 s); bộ nhớ **2 GB / 1 vCPU**; thân yêu cầu **4,5 MB**; thân phản hồi **4,5 MB** (trừ phản hồi streaming); gói hàm 250 MB; 1 024 file descriptor dùng chung;
hạn mức tháng: **1 000 000** lượt gọi hàm, **4 giờ** Active CPU, **360 GB-giờ** bộ nhớ, 100 GB Fast Data Transfer, 10 GB Fast Origin Transfer; nhật ký chạy giữ 1 giờ.
Dịch vụ nằm trong các giới hạn này: kết quả lớn nhất của `hay-loi` là 4 000 000 byte (< 4,5 MB), `slow_call` tối đa 55 s, mỗi route khai `maxDuration`.

**Neon Free** ([Plans](https://neon.com/docs/introduction/plans) cập nhật 2026-12-01): **1 GB** lưu trữ mỗi project, **100 CU-giờ** mỗi project mỗi tháng, tối đa 2 CU (8 GB RAM), 10 nhánh,
**tự ngủ sau 5 phút rảnh (không tắt được)** và "đánh thức trong vài trăm mili giây", 5 GB egress mỗi tháng, 6 giờ lịch sử khôi phục. Driver: yêu cầu / phản hồi HTTP tối đa 64 MB.
Bộ mock chiếm **~20 MB** (đo bằng `pg_database_size` sau khi nạp).
Thực tế đo: lời gọi đầu sau khi compute ngủ có thể chậm hơn ~1–2 s và đôi khi lỗi mạng ở lần gọi đầu; `db` tự **thử lại tối đa hai lần** (chờ 0,8 s rồi 1,6 s) với lỗi kết nối.

## Kiểm tra

```bash
npm run typecheck && npm run lint
npm test                      # vitest, 425 test (11 test tích hợp Neon tự bỏ qua có báo rõ nếu thiếu DATABASE_URL)
npm run build && npm run test:http   # dựng 2 tiến trình `next start` thật rồi gọi bằng client SDK v1 và v2 (19 test)
npm run licenses              # giấy phép cả cây phụ thuộc (--prod: chỉ phụ thuộc chạy thật)
```

Cổng thử nằm trong dải 3420–3439. Test không cần mạng trừ phần tích hợp Neon.

## Cấu trúc

```
data/                 cong-ty.sql (DDL giả, dùng chung), cong-ty.openapi.yaml (OpenAPI giả)
src/app/api/          route: db, schema, openapi, test/[name], và chỉ mục /api
src/lib/mcp/          lớp bọc route (CORS, Bearer, giới hạn), kết quả công cụ, hằng giới hạn
src/lib/structure/    mô hình cấu trúc + 6 công cụ dùng chung cho db và schema
src/servers/          db (Neon), schema (bộ đọc DDL), openapi, test (7 server thử)
scripts/              seed.ts, mock/ (bộ sinh dữ liệu tất định), demo-http.ts, test-http.mjs, licenses.mjs
docs/                 spec/mcp-servers.md, superpowers/plans/ (kế hoạch và các quyết định "Tự quyết")
```

## Giấy phép và câu hỏi còn mở

Repo **chưa có `LICENSE`**: chủ dự án chưa chọn giấy phép (xem báo cáo bàn giao). Mọi phụ thuộc chạy thật đều thuộc nhóm MIT / ISC / Apache-2.0 / BSD / 0BSD
(`@modelcontextprotocol/server` Apache-2.0, `@neondatabase/serverless` MIT, `next` MIT…); `caniuse-lite` (dữ liệu) CC-BY-4.0; `sharp` / libvips (LGPL) là phụ thuộc tuỳ chọn của Next và
không được nạp vì `images.unoptimized` được bật. Chạy `npm run licenses` để xem đầy đủ.
