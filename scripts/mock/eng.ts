import { TODAY, addMonths, day, iso, tsAt } from "./dates";
import { employedOn, type Ctx, type Emp, type Row } from "./types";

const PRODUCTS: Array<[code: string, name: string, dept: string, lifecycle: string, launched: string, tags: string[]]> = [
  ["CLOUD", "Lam Mẫu Cloud", "PLAT", "active", "2017-02-01", ["hạ tầng", "b2b"]],
  ["CHAT", "Lam Mẫu Chat", "APP", "active", "2019-05-15", ["giao tiếp", "mobile"]],
  ["INSIGHT", "Lam Mẫu Insight", "DATA", "active", "2021-09-01", ["phân tích", "b2b"]],
  ["PAY", "Lam Mẫu Pay", "APP", "maintenance", "2018-03-10", ["thanh toán"]],
  ["DOCS", "Lam Mẫu Docs", "APP", "incubating", "2025-04-01", ["tài liệu", "ai"]],
  ["ERP", "Lam Mẫu ERP (cũ)", "OPS", "sunset", "2016-09-01", ["nội bộ", "kế thừa"]],
];
const COMPONENTS = ["api", "web", "mobile", "worker", "infra", "sdk", "data", "gateway"];
const LANGS = ["TypeScript", "Go", "Python", "Java", "Kotlin", "Rust"];
const PR_VERBS = ["Thêm", "Sửa lỗi", "Tối ưu", "Tái cấu trúc", "Cập nhật", "Bổ sung kiểm thử cho", "Loại bỏ", "Nâng cấp"];
const PR_NOUNS = ["luồng đăng nhập", "bộ nhớ đệm", "báo cáo tháng", "hàng đợi tin nhắn", "trang cài đặt", "API thanh toán", "bộ lọc tìm kiếm", "thông báo đẩy", "phân quyền", "nhật ký kiểm toán", "xuất tệp CSV", "tích hợp webhook", "truy vấn chậm", "trang tổng quan"];
const INCIDENT_TITLES = ["Độ trễ tăng cao", "Lỗi 5xx tăng đột biến", "Hết dung lượng đĩa", "Mất kết nối cơ sở dữ liệu", "Hàng đợi bị nghẽn", "Chứng chỉ hết hạn", "Triển khai gây lỗi", "Bộ nhớ đệm không đồng bộ", "Gián đoạn nhà cung cấp đám mây"];
const FLAG_FEATURES = ["new_checkout", "dark_mode", "ai_summary", "bulk_export", "realtime_sync", "sso_login", "beta_dashboard", "fast_search", "audit_trail", "smart_reply", "offline_mode", "usage_alerts", "team_billing", "webhooks_v2", "csv_import"];

export interface EngOut {
  engineers: Emp[];
  productIds: number[];
}

export function genEng(ctx: Ctx, emps: Emp[]): EngOut {
  const { rng, data } = ctx;
  const engineers = emps.filter((e) => ["PLAT", "APP", "DATA", "QA", "OPS"].includes(e.deptCode));
  const deptId = (code: string) => data.hr_departments.find((d) => d.code === code)!.id as number;
  const pickEngineer = (at: number): Emp | undefined => {
    const pool = engineers.filter((e) => employedOn(e, at) && e.hired + 14 <= at);
    return pool.length ? rng.pick(pool) : undefined;
  };

  data.eng_products = PRODUCTS.map(([code, name, dept, lifecycle, launched, tags], i) => ({
    id: i + 1, code, name, department_id: deptId(dept), lifecycle, launched_on: launched, tags,
  }));
  const launched = PRODUCTS.map((p) => day(p[4]));

  // --- bản phát hành ---
  const releases: Row[] = [];
  PRODUCTS.forEach((p, pi) => {
    let d = launched[pi] + rng.int(20, 60);
    let major = 1, minor = 0, patch = 0;
    for (let k = 0; k < 12 && d < TODAY - 5; k++) {
      const channel = k === 0 ? "stable" : rng.weighted([["alpha", 15], ["beta", 25], ["stable", 60]] as const);
      releases.push({
        id: releases.length + 1, product_id: pi + 1, version: `${major}.${minor}.${patch}`, channel, released_on: iso(d),
        notes: rng.chance(0.8) ? `Bản ${channel} ${major}.${minor}.${patch}: sửa lỗi và cải tiến hiệu năng.` : null,
      });
      const r = rng.next();
      if (r < 0.15) { major++; minor = 0; patch = 0; } else if (r < 0.6) { minor++; patch = 0; } else patch++;
      d += rng.int(25, 70);
    }
  });
  data.eng_releases = releases;

  // --- kho mã ---
  const repos: Row[] = [];
  PRODUCTS.forEach((p, pi) => {
    for (const comp of rng.sample(COMPONENTS, rng.int(5, 7))) {
      repos.push({
        id: repos.length + 1, name: `${p[0].toLowerCase()}-${comp}`, product_id: pi + 1, language: rng.pick(LANGS), default_branch: "main",
        is_private: rng.chance(0.9), created_on: iso(launched[pi] - rng.int(0, 60)),
      });
    }
  });
  data.eng_repositories = repos;

  // --- pull request ---
  const prs: Row[] = [];
  const prByRepo = new Map<number, Row[]>();
  for (const repo of repos) {
    const created = day(repo.created_on as string);
    const list: Array<{ author: Emp; opened: number }> = [];
    const want = rng.int(25, 55);
    for (let i = 0; i < want * 2 && list.length < want; i++) {
      const author = rng.pick(engineers);
      const lo = Math.max(created + 3, author.hired + 14);
      const hi = Math.min(author.terminated ?? TODAY - 1, TODAY - 1);
      if (hi <= lo) continue;
      list.push({ author, opened: rng.int(lo, hi) });
    }
    list.sort((a, b) => a.opened - b.opened);
    list.forEach(({ author, opened }, i) => {
      const old = opened < TODAY - 30;
      const status = rng.weighted(old ? ([["merged", 80], ["closed", 15], ["open", 3], ["draft", 2]] as const) : ([["merged", 45], ["closed", 5], ["open", 35], ["draft", 15]] as const));
      const openedMin = rng.int(8 * 60, 18 * 60);
      const mergedMin = openedMin + rng.int(30, 72 * 60);
      const row: Row = {
        id: prs.length + 1, repo_id: repo.id as number, number: i + 1, author_id: author.id,
        title: `${rng.pick(PR_VERBS)} ${rng.pick(PR_NOUNS)}`, branch: `${rng.pick(["feature", "fix", "chore"])}/${rng.pick(PR_NOUNS).replace(/ /g, "-")}-${rng.int(100, 999)}`,
        status, opened_at: tsAt(opened, openedMin),
        merged_at: status === "merged" ? tsAt(opened, Math.min(mergedMin, (TODAY - opened) * 1440 + 600)) : null,
        additions: rng.int(1, 900), deletions: rng.int(0, 400),
      };
      // merged_at không được vượt quá hiện tại
      if (row.merged_at !== null && (row.merged_at as string) < (row.opened_at as string)) row.merged_at = row.opened_at;
      prs.push(row);
      prByRepo.set(repo.id as number, [...(prByRepo.get(repo.id as number) ?? []), row]);
    });
  }
  data.eng_pull_requests = prs;

  // --- build ---
  const builds: Row[] = [];
  const NOW_MIN = TODAY * 1440 + 600;
  /** `abs` = số phút kể từ 1970-01-01 (UTC). */
  const addBuild = (repoId: number, pr: Row | null, abs: number, by: number | null) => {
    const recent = abs >= (TODAY - 1) * 1440;
    const status = recent ? rng.weighted([["queued", 10], ["running", 20], ["passed", 60], ["failed", 10]] as const) : rng.weighted([["passed", 72], ["failed", 22], ["cancelled", 6]] as const);
    builds.push({
      id: builds.length + 1, repo_id: repoId, pull_request_id: pr ? (pr.id as number) : null, commit_sha: rng.hex(40), status,
      started_at: tsAt(0, abs), duration_s: status === "queued" || status === "running" ? null : rng.int(40, 1800), triggered_by: by,
    });
  };
  for (const pr of prs) {
    const openedAbs = Math.floor(Date.parse(pr.opened_at as string) / 60000);
    const n = rng.weighted([[1, 40], [2, 40], [3, 20]] as const);
    let abs = openedAbs;
    for (let k = 0; k < n; k++) {
      abs += rng.int(5, 120);
      if (abs <= NOW_MIN) addBuild(pr.repo_id as number, pr, abs, pr.author_id as number);
    }
  }
  while (builds.length < 3000) {
    const repo = rng.pick(repos);
    addBuild(repo.id as number, null, rng.int(day(repo.created_on as string) + 5, TODAY - 1) * 1440 + rng.int(0, 1439), null);
  }
  data.eng_builds = builds;

  // --- môi trường, triển khai ---
  data.eng_environments = [
    { id: 1, name: "dev", region: "ap-southeast-1", is_production: false },
    { id: 2, name: "staging", region: "ap-southeast-1", is_production: false },
    { id: 3, name: "prod", region: "ap-southeast-1", is_production: true },
    { id: 4, name: "dr", region: "ap-northeast-1", is_production: true },
  ];
  const passedBuildsByProduct = new Map<number, Row[]>();
  for (const b of builds) {
    if (b.status !== "passed") continue;
    const pid = repos[(b.repo_id as number) - 1].product_id as number;
    passedBuildsByProduct.set(pid, [...(passedBuildsByProduct.get(pid) ?? []), b]);
  }
  const deployments: Row[] = [];
  const addDeploy = (rel: Row, env: number, at: number, minute: number) => {
    const pool = (passedBuildsByProduct.get(rel.product_id as number) ?? []).filter((b) => (b.started_at as string).slice(0, 10) <= iso(at));
    const by = pickEngineer(at);
    if (!by) return;
    const status = rng.weighted([["succeeded", 88], ["failed", 6], ["rolled_back", 5], ["pending", at >= TODAY - 1 ? 10 : 1]] as const);
    deployments.push({
      id: deployments.length + 1, release_id: rel.id as number, environment_id: env,
      build_id: pool.length && rng.chance(0.85) ? (rng.pick(pool).id as number) : null, status, deployed_at: tsAt(at, minute), deployed_by: by.id,
    });
  };
  for (const rel of releases) {
    const d = day(rel.released_on as string);
    const envs = rel.channel === "stable" ? [1, 2, 3] : rel.channel === "beta" ? [1, 2] : [1];
    envs.forEach((env, i) => addDeploy(rel, env, Math.min(TODAY - 1, d - (envs.length - 1 - i) * rng.int(1, 4)), rng.int(540, 1000)));
    if (rel.channel === "stable" && rng.chance(0.4)) addDeploy(rel, 4, Math.min(TODAY - 1, d + rng.int(1, 5)), rng.int(540, 1000));
  }
  while (deployments.length < 400) {
    const rel = rng.pick(releases.filter((r) => r.channel === "stable"));
    addDeploy(rel, rng.pick([2, 3, 3]), Math.min(TODAY - 1, day(rel.released_on as string) + rng.int(1, 40)), rng.int(540, 1000));
  }
  data.eng_deployments = deployments;

  // --- dịch vụ và phụ thuộc ---
  const services: Row[] = [];
  PRODUCTS.forEach((p, pi) => {
    const prodRepos = repos.filter((r) => r.product_id === pi + 1);
    for (const comp of rng.sample(["gateway", "auth", "billing", "search", "notify", "report", "sync", "storage", "scheduler"], rng.int(4, 7))) {
      const repo = prodRepos.length && rng.chance(0.8) ? rng.pick(prodRepos) : null;
      services.push({
        id: services.length + 1, name: `${p[0].toLowerCase()}-${comp}`, product_id: pi + 1, repo_id: repo ? (repo.id as number) : null,
        owner_department_id: deptId(rng.pick(["PLAT", "APP", "DATA"])), tier: rng.weighted([[0, 10], [1, 30], [2, 40], [3, 20]] as const),
      });
    }
  });
  data.eng_services = services;
  const deps: Row[] = [];
  const seen = new Set<string>();
  for (let i = 1; i < services.length; i++) {
    for (let k = 0; k < rng.int(1, 3); k++) {
      const j = rng.int(0, i - 1);
      const key = `${i}-${j}`;
      if (seen.has(key)) continue;
      seen.add(key);
      deps.push({ service_id: services[i].id as number, depends_on_id: services[j].id as number, kind: rng.weighted([["sync", 65], ["async", 25], ["data", 10]] as const) });
    }
  }
  data.eng_service_dependencies = deps;

  // --- sự cố và bài học ---
  const incidents: Row[] = [];
  const start = day("2025-01-01");
  for (let i = 0; i < 120; i++) {
    const service = rng.pick(services);
    const startedDay = rng.int(start, TODAY - 1);
    const startedMin = rng.int(0, 1439);
    const severity = rng.weighted([["sev1", 5], ["sev2", 20], ["sev3", 45], ["sev4", 30]] as const);
    const open = startedDay >= TODAY - 2 && rng.chance(0.6);
    const lasts = { sev1: [30, 480], sev2: [20, 360], sev3: [10, 240], sev4: [5, 120] }[severity] as number[];
    const minutes = rng.int(lasts[0], lasts[1]);
    const resolvedAbs = startedDay * 1440 + startedMin + minutes;
    const resolved = !open && resolvedAbs <= TODAY * 1440 + 600;
    const commander = pickEngineer(startedDay);
    incidents.push({
      id: i + 1, service_id: service.id as number, severity, status: resolved ? "resolved" : rng.pick(["investigating", "mitigated"]),
      title: `${rng.pick(INCIDENT_TITLES)} ở ${service.name}`, started_at: tsAt(startedDay, startedMin),
      resolved_at: resolved ? tsAt(0, resolvedAbs) : null, commander_id: commander ? commander.id : null,
    });
  }
  incidents.sort((a, b) => (a.started_at as string).localeCompare(b.started_at as string));
  incidents.forEach((r, i) => { r.id = i + 1; });
  data.eng_incidents = incidents;

  const postmortems: Row[] = [];
  for (const inc of incidents) {
    if (inc.resolved_at === null) continue;
    const want = inc.severity === "sev1" || inc.severity === "sev2" ? 0.95 : inc.severity === "sev3" ? 0.25 : 0;
    if (!rng.chance(want)) continue;
    const published = day((inc.resolved_at as string).slice(0, 10)) + rng.int(3, 14);
    if (published > TODAY) continue;
    postmortems.push({
      id: postmortems.length + 1, incident_id: inc.id as number, summary: `Tóm tắt: ${inc.title as string}.`,
      root_cause: rng.pick(["Cấu hình sai khi triển khai", "Thiếu giới hạn tài nguyên", "Phụ thuộc bên thứ ba chậm", "Lỗi logic trong bản phát hành mới", "Thiếu cảnh báo sớm"]),
      action_items: Array.from({ length: rng.int(1, 3) }, (_, k) => ({ id: k + 1, task: rng.pick(["Thêm cảnh báo", "Viết kiểm thử hồi quy", "Cập nhật runbook", "Đặt giới hạn tài nguyên"]), owner_id: (pickEngineer(published) ?? engineers[0]).id })),
      tags: rng.sample(["capacity", "deploy", "config", "dependency", "monitoring", "human-error"], rng.int(1, 3)),
      published_on: iso(published),
    });
  }
  data.eng_postmortems = postmortems;

  // --- cờ tính năng ---
  const flags: Row[] = [];
  const used = new Set<string>();
  while (flags.length < 80) {
    const pi = rng.int(0, PRODUCTS.length - 1);
    const key = `${PRODUCTS[pi][0].toLowerCase()}.${rng.pick(FLAG_FEATURES)}_${rng.int(1, 9)}`;
    if (used.has(key)) continue;
    used.add(key);
    const enabled = rng.chance(0.55);
    const owner = pickEngineer(TODAY - 30);
    flags.push({
      id: rng.uuid(), key, product_id: pi + 1, enabled, rollout_percent: enabled ? rng.pick([5, 10, 25, 50, 100, 100]) : 0,
      owner_id: owner ? owner.id : null, updated_at: tsAt(rng.int(addMonths(TODAY, -10), TODAY - 1), rng.int(0, 1439)),
    });
  }
  data.eng_feature_flags = flags;

  return { engineers, productIds: PRODUCTS.map((_, i) => i + 1) };
}
