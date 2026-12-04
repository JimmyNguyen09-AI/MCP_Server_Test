import { TODAY, day, isWeekday, iso, tsAt } from "./dates";
import { employedOn, type Ctx, type Emp, type Row } from "./types";

const PROJECT_NAMES = [
  "Nền tảng thanh toán v2", "Ứng dụng di động mới", "Hệ thống báo cáo thời gian thực", "Di chuyển sang đám mây", "Cổng đăng nhập một lần",
  "Trợ lý AI cho tài liệu", "Tối ưu chi phí hạ tầng", "Làm mới giao diện quản trị", "Tích hợp đối tác vận chuyển", "Kho dữ liệu hợp nhất",
  "Bảo mật và tuân thủ", "Cải tiến tìm kiếm", "Công cụ nội bộ cho hỗ trợ", "Hệ thống thông báo đa kênh", "Nâng cấp cơ sở dữ liệu",
  "Chương trình đối tác", "Cổng khách hàng tự phục vụ", "Tự động hoá kiểm thử", "Đo lường sản phẩm", "Số hoá quy trình nhân sự",
];
const VERBS = ["Thêm", "Sửa lỗi", "Tối ưu", "Thiết kế lại", "Viết tài liệu cho", "Kiểm thử", "Di chuyển", "Tích hợp", "Cấu hình", "Điều tra"];
const NOUNS = ["màn hình đăng nhập", "báo cáo doanh thu", "hàng đợi công việc", "trang hồ sơ", "API tìm kiếm", "thông báo email", "biểu đồ tổng quan", "phân trang danh sách", "xác thực hai lớp", "xuất dữ liệu", "đồng bộ ngoại tuyến", "trang thanh toán", "bộ lọc nâng cao", "cache truy vấn", "nhật ký hoạt động", "quyền truy cập"];
const COMMENTS = ["Đã tái hiện được lỗi trên môi trường staging.", "Cần thêm thông tin về trường hợp biên.", "Đã mở pull request, nhờ review giúp.", "Giải pháp tạm thời đã được áp dụng.", "Chuyển sang sprint sau vì phụ thuộc vào nhóm khác.", "Đã cập nhật tài liệu liên quan.", "Kiểm thử hồi quy đã đạt.", "Ước lượng lại: phức tạp hơn dự kiến.", "Đồng ý với hướng tiếp cận này.", "Cần xác nhận với bên kinh doanh."];
const LABELS: Array<[string, string]> = [
  ["frontend", "#3b82f6"], ["backend", "#10b981"], ["mobile", "#8b5cf6"], ["hạ tầng", "#f59e0b"], ["bảo mật", "#ef4444"], ["hiệu năng", "#06b6d4"], ["dữ liệu", "#14b8a6"],
  ["ux", "#ec4899"], ["tài liệu", "#6b7280"], ["kiểm thử", "#84cc16"], ["nợ kỹ thuật", "#a16207"], ["khẩn cấp", "#dc2626"], ["khách hàng yêu cầu", "#2563eb"],
  ["api", "#0ea5e9"], ["tích hợp", "#7c3aed"], ["i18n", "#d946ef"], ["a11y", "#22c55e"], ["di chuyển", "#f97316"], ["nghiên cứu", "#64748b"], ["quick-win", "#eab308"],
];
const FIB = [1, 2, 3, 5, 8, 13] as const;

export function genPm(ctx: Ctx, emps: Emp[], engineers: Emp[], productIds: number[]): void {
  const { rng, data } = ctx;
  const seniors = emps.filter((e) => e.level >= 4 && ["PLAT", "APP", "DATA", "PRD", "OPS"].includes(e.deptCode) && e.terminated === null);

  // --- dự án ---
  const statuses = ["completed", "completed", "completed", "completed", "completed", "completed", "active", "active", "active", "active", "active", "active", "active", "active", "active", "on_hold", "on_hold", "planned", "planned", "cancelled"];
  const projects: Row[] = [];
  const teams = new Map<number, Emp[]>();
  const projectSprints = new Map<number, Row[]>();
  statuses.forEach((status, i) => {
    const id = i + 1;
    let start: number;
    let end: number | null = null;
    if (status === "completed") { start = rng.int(day("2023-01-10"), day("2025-03-01")); end = Math.min(TODAY - 20, start + rng.int(10, 20) * 14); }
    else if (status === "cancelled") { start = rng.int(day("2024-01-10"), day("2025-09-01")); end = start + rng.int(3, 8) * 14; }
    else if (status === "planned") { start = TODAY + rng.int(14, 90); }
    else if (status === "on_hold") { start = rng.int(day("2025-06-01"), day("2026-02-01")); }
    else { start = rng.int(TODAY - 330, TODAY - 40); }
    const lead = rng.pick(seniors.filter((e) => e.hired + 30 <= start || status === "planned")) ?? rng.pick(seniors);
    projects.push({
      id, code: `PRJ-${String(id).padStart(3, "0")}`, name: PROJECT_NAMES[i], product_id: rng.chance(0.8) ? rng.pick(productIds) : null,
      lead_id: lead.id, status, start_date: iso(start), end_date: end === null ? null : iso(end), budget: rng.chance(0.9) ? rng.int(200, 5000) * 1_000_000 : null,
    });
    const pool = emps.filter((e) => ["PLAT", "APP", "DATA", "QA", "DSN", "PRD"].includes(e.deptCode) && employedOn(e, Math.max(start, e.hired)) && e.hired <= Math.min(TODAY, start + 60));
    teams.set(id, [lead, ...rng.sample(pool, rng.int(5, 12))]);
  });
  data.pm_projects = projects;

  // --- sprint ---
  const sprints: Row[] = [];
  for (const p of projects) {
    if (p.status === "planned") continue;
    const start = day(p.start_date as string);
    let count: number;
    if (p.status === "completed" || p.status === "cancelled") count = Math.max(1, Math.round((day(p.end_date as string) - start) / 14));
    else if (p.status === "on_hold") count = rng.int(3, 8);
    else count = Math.floor((TODAY - start) / 14) + 1; // gồm sprint hiện tại
    count = Math.min(20, count);
    const list: Row[] = [];
    for (let k = 1; k <= count; k++) {
      const s = start + (k - 1) * 14;
      list.push({ id: sprints.length + 1, project_id: p.id as number, number: k, start_date: iso(s), end_date: iso(s + 13), goal: rng.chance(0.85) ? `Mục tiêu sprint ${k}: ${rng.pick(VERBS)} ${rng.pick(NOUNS)}` : null });
      sprints.push(list[list.length - 1]);
    }
    projectSprints.set(p.id as number, list);
  }
  data.pm_sprints = sprints;

  // --- epic ---
  const epics: Row[] = [];
  const epicsByProject = new Map<number, Row[]>();
  for (const p of projects) {
    if (p.status === "planned") continue;
    for (let k = 0; k < rng.int(2, 6); k++) {
      const done = p.status === "completed";
      const row: Row = {
        id: epics.length + 1, project_id: p.id as number, title: `Epic: ${rng.pick(VERBS)} ${rng.pick(NOUNS)}`,
        status: done ? "done" : rng.weighted([["open", 30], ["in_progress", 50], ["done", 20]] as const), owner_id: rng.pick(teams.get(p.id as number)!).id,
      };
      epics.push(row);
      epicsByProject.set(p.id as number, [...(epicsByProject.get(p.id as number) ?? []), row]);
    }
  }
  data.pm_epics = epics;

  // --- issue ---
  const issues: Row[] = [];
  const active = projects.filter((p) => p.status !== "planned");
  const weight = new Map(active.map((p) => [p.id as number, rng.int(60, 100)]));
  const totalW = [...weight.values()].reduce((a, b) => a + b, 0);
  const TARGET = 3500;
  const empById = new Map(emps.map((e) => [e.id, e]));
  for (const p of active) {
    const pid = p.id as number;
    const n = Math.round((TARGET * (weight.get(pid) as number)) / totalW);
    const team = teams.get(pid)!;
    const pStart = day(p.start_date as string);
    const sprintsOf = projectSprints.get(pid) ?? [];
    for (let k = 0; k < n; k++) {
      const sprint = rng.chance(0.72) && sprintsOf.length ? rng.pick(sprintsOf) : null;
      const sStart = sprint ? day(sprint.start_date as string) : 0;
      const sEnd = sprint ? day(sprint.end_date as string) : 0;
      const createdDay = sprint ? Math.max(pStart, sStart - rng.int(0, 14)) : rng.int(pStart, Math.min(TODAY - 1, pStart + 300));
      let status: string;
      if (sprint && sEnd < TODAY) status = rng.weighted([["done", 88], ["cancelled", 12]] as const);
      else if (sprint && sStart <= TODAY) status = rng.weighted([["todo", 15], ["in_progress", 35], ["in_review", 20], ["done", 30]] as const);
      else status = rng.weighted([["backlog", 65], ["todo", 25], ["cancelled", 10]] as const);
      const createdMin = rng.int(480, 1020);
      const finished = status === "done" || status === "cancelled";
      let resolvedAbs: number | null = null;
      if (finished) {
        const from = (sprint ? Math.max(createdDay, sStart) : createdDay) * 1440 + 600;
        const to = Math.min(TODAY * 1440 + 600, (sprint ? sEnd + 2 : createdDay + 60) * 1440);
        resolvedAbs = Math.max(createdDay * 1440 + createdMin + 30, rng.int(Math.min(from, to), Math.max(from, to)));
        if (resolvedAbs > TODAY * 1440 + 600) { status = "in_progress"; resolvedAbs = null; }
      }
      const pool = team.filter((e) => employedOn(empById.get(e.id)!, createdDay));
      const reporter = pool.length ? rng.pick(pool) : team[0];
      const assignee = status === "backlog" && rng.chance(0.7) ? null : rng.chance(0.93) ? (pool.length ? rng.pick(pool) : null) : null;
      const kind = rng.weighted([["bug", 35], ["feature", 25], ["task", 30], ["chore", 10]] as const);
      const epicList = epicsByProject.get(pid) ?? [];
      issues.push({
        id: issues.length + 1, project_id: pid, epic_id: epicList.length && rng.chance(0.65) ? (rng.pick(epicList).id as number) : null,
        sprint_id: sprint ? (sprint.id as number) : null, kind, priority: rng.weighted([["low", 20], ["medium", 50], ["high", 22], ["critical", 8]] as const), status,
        title: `${kind === "bug" ? "Sửa lỗi" : rng.pick(VERBS)} ${rng.pick(NOUNS)}`, reporter_id: reporter.id, assignee_id: assignee ? assignee.id : null,
        story_points: rng.chance(0.85) ? rng.pick(FIB) : null, created_at: tsAt(createdDay, createdMin), resolved_at: resolvedAbs === null ? null : tsAt(0, resolvedAbs),
      });
    }
  }
  issues.forEach((r, i) => { r.id = i + 1; });
  data.pm_issues = issues;

  // --- bình luận ---
  const comments: Row[] = [];
  for (let i = 0; i < 3000; i++) {
    const issue = rng.pick(issues);
    const team = teams.get(issue.project_id as number)!;
    const createdAbs = Math.floor(Date.parse(issue.created_at as string) / 60000);
    const endAbs = issue.resolved_at ? Math.floor(Date.parse(issue.resolved_at as string) / 60000) : TODAY * 1440 + 600;
    const abs = rng.int(createdAbs + 5, Math.max(createdAbs + 6, endAbs));
    const pool = team.filter((e) => employedOn(empById.get(e.id)!, Math.floor(abs / 1440)));
    if (!pool.length || abs > TODAY * 1440 + 600) continue;
    comments.push({ id: comments.length + 1, issue_id: issue.id as number, author_id: rng.pick(pool).id, body: rng.pick(COMMENTS), created_at: tsAt(0, abs) });
  }
  comments.sort((a, b) => (a.created_at as string).localeCompare(b.created_at as string));
  comments.forEach((r, i) => { r.id = i + 1; });
  data.pm_issue_comments = comments;

  // --- nhãn ---
  data.pm_labels = LABELS.map(([name, color], i) => ({ id: i + 1, name, color }));
  const il: Row[] = [];
  for (const issue of issues) {
    const k = rng.weighted([[0, 25], [1, 40], [2, 25], [3, 10]] as const);
    for (const label of rng.sample(LABELS.map((_, i) => i + 1), k)) il.push({ issue_id: issue.id as number, label_id: label });
  }
  data.pm_issue_labels = il;

  // --- timesheet ---
  const timesheets: Row[] = [];
  const assigned = issues.filter((i) => i.assignee_id !== null);
  for (let tries = 0; tries < 9000 && timesheets.length < 4000; tries++) {
    const issue = rng.pick(assigned);
    const emp = empById.get(issue.assignee_id as number)!;
    const lo = Math.max(day((issue.created_at as string).slice(0, 10)), emp.hired);
    const hi = Math.min(issue.resolved_at ? day((issue.resolved_at as string).slice(0, 10)) : TODAY - 1, emp.terminated ?? TODAY - 1, TODAY - 1);
    if (hi < lo) continue;
    const d = rng.int(lo, hi);
    if (!isWeekday(d)) continue;
    timesheets.push({
      id: timesheets.length + 1, employee_id: emp.id, project_id: issue.project_id as number, issue_id: rng.chance(0.85) ? (issue.id as number) : null,
      work_date: iso(d), hours: rng.int(1, 32) / 4, note: rng.chance(0.3) ? rng.pick(["Họp nhóm", "Review mã", "Viết kiểm thử", "Sửa lỗi", "Điều tra sự cố"]) : null,
    });
  }
  timesheets.sort((a, b) => (a.work_date as string).localeCompare(b.work_date as string));
  timesheets.forEach((r, i) => { r.id = i + 1; });
  data.pm_timesheets = timesheets;
  void engineers;
}
