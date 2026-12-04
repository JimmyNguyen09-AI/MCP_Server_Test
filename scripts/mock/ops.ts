import { TODAY, addMonths, day, iso, monthStart } from "./dates";
import { employedOn, type Ctx, type Emp, type Row } from "./types";

const VENDORS: Array<[string, string, string]> = [
  ["Nhà cung cấp Mẫu 01", "Thiết bị", "VN"], ["Nhà cung cấp Mẫu 02", "Thiết bị", "VN"], ["Nhà cung cấp Mẫu 03", "Thiết bị", "SG"], ["Nhà cung cấp Mẫu 04", "Phần mềm", "US"],
  ["Nhà cung cấp Mẫu 05", "Phần mềm", "US"], ["Nhà cung cấp Mẫu 06", "Đám mây", "US"], ["Nhà cung cấp Mẫu 07", "Đám mây", "SG"], ["Nhà cung cấp Mẫu 08", "Mạng", "VN"],
  ["Nhà cung cấp Mẫu 09", "Mạng", "JP"], ["Nhà cung cấp Mẫu 10", "Văn phòng", "VN"], ["Nhà cung cấp Mẫu 11", "Văn phòng", "VN"], ["Nhà cung cấp Mẫu 12", "Thiết bị", "TW"],
  ["Nhà cung cấp Mẫu 13", "Phần mềm", "DE"], ["Nhà cung cấp Mẫu 14", "Đào tạo", "VN"], ["Nhà cung cấp Mẫu 15", "Tuyển dụng", "VN"], ["Nhà cung cấp Mẫu 16", "Thiết bị", "KR"],
  ["Nhà cung cấp Mẫu 17", "Bảo mật", "IL"], ["Nhà cung cấp Mẫu 18", "Bảo mật", "US"], ["Nhà cung cấp Mẫu 19", "Đám mây", "AU"], ["Nhà cung cấp Mẫu 20", "Văn phòng", "VN"],
  ["Nhà cung cấp Mẫu 21", "Mạng", "VN"], ["Nhà cung cấp Mẫu 22", "Thiết bị", "VN"], ["Nhà cung cấp Mẫu 23", "Phần mềm", "VN"], ["Nhà cung cấp Mẫu 24", "Đào tạo", "SG"], ["Nhà cung cấp Mẫu 25", "Khác", "VN"],
];
const MODELS: Record<string, string[]> = {
  laptop: ["Laptop Mẫu 14 inch", "Laptop Mẫu 16 inch", "Laptop Mẫu Mỏng nhẹ"], monitor: ["Màn hình Mẫu 27 inch", "Màn hình Mẫu 32 inch 4K"],
  phone: ["Điện thoại Mẫu A", "Điện thoại Mẫu B"], server: ["Máy chủ Mẫu 1U", "Máy chủ Mẫu 2U"], network: ["Bộ định tuyến Mẫu", "Switch Mẫu 24 cổng"],
};
const PRICE: Record<string, [number, number]> = { laptop: [18, 55], monitor: [4, 14], phone: [8, 28], server: [120, 480], network: [6, 60] };
const CLOUD_SERVICES: Record<string, string[]> = {
  aws: ["Compute", "Storage", "Database", "Network", "Monitoring", "Queue"], gcp: ["Compute", "Storage", "BigQuery", "Network", "Kubernetes"],
  azure: ["Compute", "Storage", "Database", "Network"], onprem: ["Điện", "Làm mát", "Bảo trì"],
};

export function genOps(ctx: Ctx, emps: Emp[]): void {
  const { rng, data } = ctx;
  const ops = emps.filter((e) => ["OPS", "FIN", "PLAT"].includes(e.deptCode));

  data.ops_vendors = VENDORS.map(([name, category, country], i) => ({ id: i + 1, name, category, country_code: country, contact_email: rng.chance(0.85) ? `ncc${String(i + 1).padStart(2, "0")}@example.com` : null }));

  // --- tài sản ---
  const assets: Row[] = [];
  const kinds = [["laptop", 58], ["monitor", 22], ["phone", 8], ["server", 5], ["network", 7]] as const;
  const holders = new Set<number>();
  for (let i = 1; i <= 420; i++) {
    const kind = rng.weighted(kinds);
    const purchased = rng.int(day("2017-01-01"), TODAY - 10);
    const [lo, hi] = PRICE[kind];
    let status = rng.weighted([["assigned", 62], ["in_stock", 18], ["repair", 5], ["retired", 15]] as const);
    let assignee: Emp | undefined;
    if (status === "assigned") {
      const pool = emps.filter((e) => employedOn(e, TODAY) && e.hired <= purchased + 400 && !holders.has(e.id * 10 + (kind === "laptop" ? 1 : 0)));
      assignee = pool.length ? rng.pick(pool) : undefined;
      if (assignee) holders.add(assignee.id * 10 + (kind === "laptop" ? 1 : 0));
      else status = "in_stock";
    }
    assets.push({
      id: i, asset_tag: `TS-${String(i).padStart(6, "0")}`, kind, model: rng.pick(MODELS[kind]), vendor_id: rng.chance(0.92) ? rng.int(1, VENDORS.length) : null, status,
      assigned_to: assignee ? assignee.id : null, purchased_on: iso(purchased), purchase_price: rng.int(lo, hi) * 1_000_000,
    });
  }
  data.ops_assets = assets;

  // --- đơn mua ---
  const pos: Row[] = [];
  const raw: Array<{ d: number; row: Omit<Row, "number" | "id"> }> = [];
  for (let i = 0; i < 140; i++) {
    const d = rng.int(day("2022-01-01"), TODAY - 1);
    const requester = rng.pick(ops.filter((e) => employedOn(e, d) && e.hired + 14 <= d));
    raw.push({ d, row: { vendor_id: rng.int(1, VENDORS.length), requested_by: requester.id, status: d > TODAY - 20 ? rng.pick(["draft", "ordered"]) : rng.weighted([["received", 82], ["cancelled", 10], ["ordered", 8]] as const), ordered_on: iso(d), total: rng.int(5, 900) * 1_000_000 } });
  }
  raw.sort((a, b) => a.d - b.d);
  raw.forEach(({ row }, i) => pos.push({ id: i + 1, number: `PO-${String(row.ordered_on).slice(0, 4)}-${String(i + 1).padStart(4, "0")}`, ...row }));
  data.ops_purchase_orders = pos;

  // --- tài khoản đám mây, chi phí ---
  const accounts: Row[] = [];
  const spec: Array<[string, string, number | null]> = [
    ["aws", "lam-mau-aws-prod", 3], ["aws", "lam-mau-aws-staging", 2], ["aws", "lam-mau-aws-dev", 1], ["aws", "lam-mau-aws-dr", 4], ["gcp", "lam-mau-gcp-data", 3],
    ["gcp", "lam-mau-gcp-ml", 2], ["azure", "lam-mau-azure-erp", 3], ["azure", "lam-mau-azure-sandbox", 1], ["onprem", "lam-mau-onprem-hn", null], ["onprem", "lam-mau-onprem-hcm", null],
    ["aws", "lam-mau-aws-shared", null], ["gcp", "lam-mau-gcp-sandbox", 1],
  ];
  spec.forEach(([provider, name, env], i) => {
    const owner = rng.pick(ops.filter((e) => e.terminated === null));
    accounts.push({ id: i + 1, provider, name, environment_id: env, owner_id: owner.id });
  });
  data.ops_cloud_accounts = accounts;
  const costs: Row[] = [];
  for (const a of accounts) {
    const services = CLOUD_SERVICES[a.provider as string];
    const base = rng.int(5, 200) * 1_000_000;
    let m = monthStart(day("2025-01-01"));
    for (let k = 0; m <= TODAY; k++, m = addMonths(m, 1)) {
      if (monthStart(TODAY) === m && TODAY - m < 3) continue; // tháng hiện tại chưa chốt
      for (const s of services) costs.push({ account_id: a.id as number, month: iso(m), service: s, amount: Math.round((base / services.length) * (1 + k * 0.02) * (0.8 + rng.next() * 0.4)) });
    }
  }
  data.ops_cloud_costs = costs;
}
