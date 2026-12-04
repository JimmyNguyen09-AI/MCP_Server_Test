import { FOUNDED, TODAY, addMonths, clampDay, day, iso, ts } from "./dates";
import type { Ctx, Emp, Row } from "./types";

const DEPARTMENTS: Array<[code: string, name: string, parent: string | null, weight: number]> = [
  ["ENG", "Khối Kỹ thuật", null, 0],
  ["PLAT", "Nền tảng", "ENG", 40],
  ["APP", "Ứng dụng", "ENG", 70],
  ["DATA", "Dữ liệu", "ENG", 25],
  ["QA", "Đảm bảo chất lượng", "ENG", 30],
  ["PRD", "Sản phẩm", null, 15],
  ["DSN", "Thiết kế", "PRD", 15],
  ["SAL", "Kinh doanh", null, 25],
  ["SUP", "Hỗ trợ khách hàng", "SAL", 35],
  ["MKT", "Marketing", "SAL", 15],
  ["HR", "Nhân sự", null, 8],
  ["FIN", "Tài chính", null, 10],
  ["OPS", "Vận hành CNTT", null, 22],
  ["EXE", "Ban điều hành", null, 0],
];

// [chức danh, cấp, hướng, lương tối thiểu, lương tối đa] (VND, giả)
const TITLES: Array<[string, number, "ic" | "management" | "support", number, number]> = [
  ["Thực tập sinh", 1, "ic", 6e6, 9e6],
  ["Kỹ sư mới", 2, "ic", 10e6, 16e6],
  ["Kỹ sư", 3, "ic", 16e6, 28e6],
  ["Kỹ sư cao cấp", 4, "ic", 28e6, 45e6],
  ["Kỹ sư chính", 5, "ic", 45e6, 65e6],
  ["Kiến trúc sư", 6, "ic", 60e6, 85e6],
  ["Trưởng nhóm", 5, "management", 50e6, 70e6],
  ["Trưởng phòng", 6, "management", 65e6, 90e6],
  ["Giám đốc khối", 7, "management", 90e6, 130e6],
  ["Giám đốc điều hành", 8, "management", 130e6, 200e6],
  ["Chuyên viên", 3, "support", 12e6, 24e6],
  ["Chuyên viên cao cấp", 4, "support", 24e6, 40e6],
  ["Quản lý tài khoản", 4, "support", 25e6, 45e6],
  ["Nhà thiết kế", 3, "ic", 15e6, 30e6],
  ["Nhà thiết kế cao cấp", 4, "ic", 30e6, 50e6],
  ["Kỹ sư kiểm thử", 3, "ic", 14e6, 26e6],
  ["Chuyên viên nhân sự", 3, "support", 12e6, 22e6],
  ["Kế toán", 3, "support", 12e6, 24e6],
];
const T = (name: string) => TITLES.findIndex((t) => t[0] === name) + 1; // id = vị trí + 1

const ENG_DEPTS = new Set(["PLAT", "APP", "DATA"]);
const TITLE_BY_DEPT: Record<string, Array<[string, number]>> = {
  PLAT: [["Kỹ sư mới", 14], ["Kỹ sư", 30], ["Kỹ sư cao cấp", 25], ["Kỹ sư chính", 12], ["Kiến trúc sư", 4], ["Trưởng nhóm", 8], ["Thực tập sinh", 5]],
  APP: [["Kỹ sư mới", 14], ["Kỹ sư", 30], ["Kỹ sư cao cấp", 25], ["Kỹ sư chính", 12], ["Kiến trúc sư", 4], ["Trưởng nhóm", 8], ["Thực tập sinh", 5]],
  DATA: [["Kỹ sư mới", 14], ["Kỹ sư", 30], ["Kỹ sư cao cấp", 25], ["Kỹ sư chính", 12], ["Kiến trúc sư", 4], ["Trưởng nhóm", 8], ["Thực tập sinh", 5]],
  QA: [["Kỹ sư kiểm thử", 80], ["Kỹ sư cao cấp", 10], ["Trưởng nhóm", 10]],
  DSN: [["Nhà thiết kế", 70], ["Nhà thiết kế cao cấp", 25], ["Trưởng nhóm", 5]],
  PRD: [["Chuyên viên", 50], ["Chuyên viên cao cấp", 40], ["Trưởng nhóm", 10]],
  SAL: [["Chuyên viên", 45], ["Quản lý tài khoản", 45], ["Trưởng nhóm", 10]],
  SUP: [["Chuyên viên", 75], ["Chuyên viên cao cấp", 15], ["Trưởng nhóm", 10]],
  MKT: [["Chuyên viên", 70], ["Chuyên viên cao cấp", 25], ["Trưởng nhóm", 5]],
  HR: [["Chuyên viên nhân sự", 80], ["Chuyên viên cao cấp", 20]],
  FIN: [["Kế toán", 85], ["Chuyên viên cao cấp", 15]],
  OPS: [["Chuyên viên", 40], ["Kỹ sư", 40], ["Kỹ sư cao cấp", 15], ["Trưởng nhóm", 5]],
};

const TRAININGS: Array<[string, string, number, boolean]> = [
  ["An toàn thông tin cơ bản", "Nội bộ", 4, false], ["Quy trình code review", "Nội bộ", 3, false], ["Giao tiếp với khách hàng", "Nội bộ", 6, false],
  ["Quản lý thời gian", "Học viện Mẫu", 8, false], ["Lãnh đạo nhóm nhỏ", "Học viện Mẫu", 16, false], ["Thuyết trình hiệu quả", "Học viện Mẫu", 8, false],
  ["Chứng chỉ Cloud Practitioner (giả)", "Hội đồng Cloud Mẫu", 20, true], ["Chứng chỉ Kiến trúc sư giải pháp (giả)", "Hội đồng Cloud Mẫu", 40, true],
  ["Chứng chỉ Kubernetes quản trị (giả)", "Quỹ Container Mẫu", 30, true], ["Chứng chỉ Scrum Master (giả)", "Liên đoàn Agile Mẫu", 16, true],
  ["Chứng chỉ Quản lý dự án (giả)", "Viện Dự án Mẫu", 35, true], ["Chứng chỉ An ninh mạng (giả)", "Hội An ninh Mẫu", 40, true],
  ["Tiếng Anh giao tiếp B2", "Trung tâm Ngoại ngữ Mẫu", 60, false], ["Tiếng Anh kỹ thuật", "Trung tâm Ngoại ngữ Mẫu", 30, false],
  ["Phân tích dữ liệu với SQL", "Nội bộ", 12, false], ["Thiết kế hệ thống phân tán", "Nội bộ", 24, false], ["Kiểm thử tự động", "Nội bộ", 16, false],
  ["Ứng cứu sự cố", "Nội bộ", 8, false], ["Kỹ năng phỏng vấn", "Nội bộ", 6, false], ["Luật lao động cơ bản", "Học viện Mẫu", 4, false],
  ["Kế toán quản trị", "Học viện Mẫu", 20, false], ["Thiết kế trải nghiệm người dùng", "Nội bộ", 14, false], ["Bán hàng giải pháp", "Học viện Mẫu", 18, false],
  ["Chăm sóc khách hàng nâng cao", "Nội bộ", 10, false], ["Sức khoẻ và an toàn lao động", "Nội bộ", 2, false],
];

const SKILLS: Array<[string, string]> = [
  ["TypeScript", "Ngôn ngữ"], ["Python", "Ngôn ngữ"], ["Go", "Ngôn ngữ"], ["Java", "Ngôn ngữ"], ["Rust", "Ngôn ngữ"], ["SQL", "Ngôn ngữ"], ["Kotlin", "Ngôn ngữ"], ["Swift", "Ngôn ngữ"],
  ["React", "Framework"], ["Next.js", "Framework"], ["Node.js", "Framework"], ["Spring Boot", "Framework"], ["Django", "Framework"], ["FastAPI", "Framework"],
  ["PostgreSQL", "Dữ liệu"], ["Redis", "Dữ liệu"], ["Kafka", "Dữ liệu"], ["Spark", "Dữ liệu"], ["Airflow", "Dữ liệu"], ["Mô hình hoá dữ liệu", "Dữ liệu"],
  ["Docker", "Hạ tầng"], ["Kubernetes", "Hạ tầng"], ["Terraform", "Hạ tầng"], ["CI/CD", "Hạ tầng"], ["Quan sát hệ thống", "Hạ tầng"], ["Linux", "Hạ tầng"],
  ["Scrum", "Quy trình"], ["Kanban", "Quy trình"], ["Code review", "Quy trình"], ["Kiểm thử tự động", "Quy trình"], ["Quản lý sự cố", "Quy trình"],
  ["Figma", "Thiết kế"], ["Nghiên cứu người dùng", "Thiết kế"], ["Thiết kế hệ thống giao diện", "Thiết kế"],
  ["Thuyết trình", "Kỹ năng mềm"], ["Đàm phán", "Kỹ năng mềm"], ["Viết tài liệu", "Kỹ năng mềm"], ["Cố vấn đồng nghiệp", "Kỹ năng mềm"], ["Tiếng Anh", "Kỹ năng mềm"], ["Quản lý khách hàng", "Kinh doanh"],
];
const SKILL_POOL: Record<string, string[]> = {
  tech: ["Ngôn ngữ", "Framework", "Dữ liệu", "Hạ tầng", "Quy trình", "Kỹ năng mềm"],
  design: ["Thiết kế", "Quy trình", "Kỹ năng mềm"],
  biz: ["Kinh doanh", "Kỹ năng mềm", "Quy trình"],
};

const money = (n: number) => Math.round(n / 100_000) * 100_000;

export function genHr(ctx: Ctx): Emp[] {
  const { rng, data } = ctx;

  // --- phòng ban ---
  data.hr_departments = DEPARTMENTS.map(([code, name, parent], i) => ({
    id: i + 1,
    code,
    name,
    parent_id: parent ? DEPARTMENTS.findIndex((d) => d[0] === parent) + 1 : null,
    head_employee_id: null, // gán sau khi có nhân viên (vòng khoá ngoại): xem ctx.post
    cost_center: `CC-${code}`,
    created_on: iso(FOUNDED),
  }));
  const deptId = (code: string) => DEPARTMENTS.findIndex((d) => d[0] === code) + 1;

  data.hr_job_titles = TITLES.map(([title, level, track, min, max], i) => ({ id: i + 1, title, level, track, min_salary: min, max_salary: max }));

  // --- nhân viên (id theo thứ tự ngày vào; quản lý luôn có id nhỏ hơn) ---
  const N = 320;
  const END = day("2026-10-20");
  const plans: Array<{ deptCode: string; title: string; hired: number; head?: boolean }> = [];
  plans.push({ deptCode: "EXE", title: "Giám đốc điều hành", hired: FOUNDED });
  for (const [code] of DEPARTMENTS) {
    if (code === "EXE") continue;
    plans.push({ deptCode: code, title: code === "ENG" ? "Giám đốc khối" : "Trưởng phòng", hired: FOUNDED + rng.int(10, 700), head: true });
  }
  const weighted = DEPARTMENTS.filter((d) => d[3] > 0).map((d) => [d[0], d[3]] as const);
  while (plans.length < N) {
    const deptCode = rng.weighted(weighted);
    const title = rng.weighted(TITLE_BY_DEPT[deptCode].map(([t, w]) => [t, w] as const));
    const u = Math.sqrt(rng.next()); // thiên về người vào gần đây
    plans.push({ deptCode, title, hired: FOUNDED + 150 + Math.floor(u * (END - FOUNDED - 150)) });
  }
  plans.sort((a, b) => a.hired - b.hired || (a.head ? -1 : 0) - (b.head ? -1 : 0));

  const emps: Emp[] = [];
  const empRows: Row[] = [];
  const headOf = new Map<string, number>();
  const byDept = new Map<string, Emp[]>();
  plans.forEach((p, i) => {
    const id = i + 1;
    const titleId = T(p.title);
    const level = TITLES[titleId - 1][1];
    let status: string = "active";
    let terminated: number | null = null;
    if (id > 1 && !p.head) {
      if (p.hired > TODAY - 90) status = "probation";
      else {
        status = rng.weighted([["active", 93], ["on_leave", 3], ["terminated", 4]] as const);
        if (status === "terminated") terminated = Math.min(TODAY - 5, p.hired + rng.int(120, 2200));
      }
    }
    if (terminated !== null && terminated <= p.hired) terminated = p.hired + 60;
    // quản lý: người cùng phòng vào trước và cấp cao hơn; nếu không có thì trưởng phòng (nếu vào trước), không thì CEO
    let manager: number | null = null;
    if (id > 1) {
      const pool = (byDept.get(p.deptCode) ?? []).filter((e) => e.level > level && e.terminated === null);
      const head = headOf.get(p.deptCode);
      manager = pool.length > 0 && !p.head ? rng.pick(pool).id : p.head ? 1 : (head ?? 1);
    }
    const code = `NV${String(id).padStart(4, "0")}`;
    const emp: Emp = { id, hired: p.hired, terminated, deptCode: p.deptCode, deptId: deptId(p.deptCode), level };
    emps.push(emp);
    if (p.head) headOf.set(p.deptCode, id);
    byDept.set(p.deptCode, [...(byDept.get(p.deptCode) ?? []), emp]);
    empRows.push({
      id,
      employee_code: code,
      full_name: `Nhân viên Mẫu ${String(id).padStart(4, "0")}`,
      email: `nv${String(id).padStart(4, "0")}@example.com`,
      department_id: emp.deptId,
      title_id: titleId,
      manager_id: manager,
      status,
      hired_on: iso(p.hired),
      terminated_on: terminated === null ? null : iso(terminated),
      work_location: rng.weighted([["hanoi", 35], ["hcmc", 40], ["danang", 10], ["remote", 15]] as const),
      profile: { locale: "vi-VN", timezone: "Asia/Ho_Chi_Minh", languages: rng.chance(0.7) ? ["vi", "en"] : ["vi"], remote_days_per_week: rng.int(0, 3) },
      created_at: ts(p.hired, 9, 0),
    });
  });
  data.hr_employees = empRows;
  for (const [code, id] of headOf) ctx.post.push(`UPDATE hr_departments SET head_employee_id = ${id} WHERE id = ${deptId(code)}`);
  ctx.post.push(`UPDATE hr_departments SET head_employee_id = 1 WHERE id = ${deptId("EXE")}`);

  // --- hợp đồng ---
  const contracts: Row[] = [];
  const salaryAt = new Map<number, Array<{ start: number; end: number | null; salary: number }>>();
  for (const e of emps) {
    const title = TITLES[(empRows[e.id - 1].title_id as number) - 1];
    const base = money(title[3] + (title[4] - title[3]) * rng.next() * 0.8);
    const intern = title[1] === 1;
    const kind = intern ? "intern" : rng.weighted([["full_time", 88], ["part_time", 5], ["contractor", 7]] as const);
    const spans: Array<{ start: number; end: number | null; salary: number; kind: string }> = [];
    const renewals = intern ? 0 : e.terminated !== null ? rng.int(0, 1) : Math.min(3, Math.floor((TODAY - e.hired) / 800)) && rng.int(0, 2);
    let start = e.hired;
    let salary = base;
    for (let k = 0; k <= renewals; k++) {
      const last = k === renewals;
      const length = kind === "full_time" && last ? null : rng.int(300, 800);
      let end: number | null = length === null ? null : start + length;
      if (e.terminated !== null && last) end = Math.max(start + 1, e.terminated);
      if (end !== null && end > TODAY && !last) end = TODAY - 1;
      if (!last && end === null) end = start + 365;
      spans.push({ start, end, salary, kind: k === 0 ? kind : "full_time" });
      if (end === null || end > TODAY) break;
      start = end;
      salary = money(Math.min(title[4], salary * (1 + rng.int(3, 15) / 100)));
    }
    salaryAt.set(e.id, spans);
    for (const s of spans) {
      contracts.push({
        id: contracts.length + 1,
        employee_id: e.id,
        kind: s.kind,
        start_date: iso(s.start),
        end_date: s.end === null ? null : iso(s.end),
        base_salary: s.salary,
        currency: "VND",
        signed_at: ts(Math.max(FOUNDED, s.start - rng.int(1, 14)), 10, 30),
      });
    }
  }
  data.hr_contracts = contracts;

  // --- kỳ lương và phiếu lương (2026-01 … 2026-11) ---
  const periods: Row[] = [];
  const periodDays: Array<{ id: number; start: number; end: number }> = [];
  for (let m = 0; m < 11; m++) {
    const start = addMonths(day("2026-01-01"), m);
    const end = addMonths(start, 1) - 1;
    const id = m + 1;
    periodDays.push({ id, start, end });
    periods.push({ id, period_start: iso(start), period_end: iso(end), status: end < TODAY - 5 ? (m < 9 ? "paid" : "calculated") : "open" });
  }
  data.hr_payroll_periods = periods;
  const payslips: Row[] = [];
  for (const p of periodDays) {
    for (const e of emps) {
      if (e.hired > p.end || (e.terminated !== null && e.terminated < p.start)) continue;
      const span = (salaryAt.get(e.id) ?? []).find((s) => s.start <= p.start && (s.end === null || s.end > p.start)) ?? salaryAt.get(e.id)![0];
      const gross = Math.round(span.salary * (rng.chance(0.08) ? 1.1 : 1));
      payslips.push({
        id: payslips.length + 1,
        period_id: p.id,
        employee_id: e.id,
        gross,
        tax: Math.round(gross * (0.05 + (rng.int(0, 10) / 100))),
        insurance: Math.round(gross * 0.105),
        paid_at: periods[p.id - 1].status === "paid" ? ts(p.end + 3, 15, 0) : null,
      });
    }
  }
  data.hr_payslips = payslips;

  // --- nghỉ phép ---
  const leaves: Row[] = [];
  for (let i = 0; i < 900; i++) {
    const e = rng.pick(emps);
    const lo = Math.max(e.hired + 30, day("2025-01-01"));
    const hi = Math.min(e.terminated ?? TODAY + 60, TODAY + 60);
    if (hi <= lo) continue;
    const start = rng.int(lo, hi);
    const kind = rng.weighted([["annual", 60], ["sick", 28], ["unpaid", 4], ["parental", 8]] as const);
    const n = kind === "parental" ? rng.int(20, 30) : kind === "sick" ? rng.int(1, 3) : rng.int(1, 5);
    const end = start + n - 1;
    const past = end < TODAY;
    const status = past ? rng.weighted([["approved", 82], ["rejected", 8], ["cancelled", 10]] as const) : rng.weighted([["pending", 50], ["approved", 50]] as const);
    leaves.push({
      id: leaves.length + 1,
      employee_id: e.id,
      kind,
      start_date: iso(start),
      end_date: iso(end),
      days: n === 1 && rng.chance(0.25) ? 0.5 : n,
      status,
      approver_id: status === "pending" ? null : ((empRows[e.id - 1].manager_id as number | null) ?? 1),
      requested_at: ts(clampDay(start - rng.int(2, 30), e.hired, TODAY), rng.int(8, 17), rng.int(0, 59)),
    });
  }
  data.hr_leave_requests = leaves;

  // --- đào tạo, kỹ năng ---
  data.hr_trainings = TRAININGS.map(([name, provider, hours, cert], i) => ({ id: i + 1, name, provider, hours, is_certification: cert }));
  const et = new Set<string>();
  const empTrainings: Row[] = [];
  for (let i = 0; i < 1100 && empTrainings.length < 700; i++) {
    const e = rng.pick(emps);
    const t = rng.int(1, TRAININGS.length);
    const key = `${e.id}-${t}`;
    if (et.has(key)) continue;
    const done = rng.int(e.hired + 20, Math.max(e.hired + 21, Math.min(TODAY - 1, e.terminated ?? TODAY - 1)));
    if (done > TODAY - 1 || (e.terminated !== null && done > e.terminated)) continue;
    et.add(key);
    const cert = TRAININGS[t - 1][3];
    empTrainings.push({
      employee_id: e.id,
      training_id: t,
      completed_on: iso(done),
      expires_on: cert ? iso(addMonths(done, rng.pick([24, 36]))) : null,
      score: Math.round((60 + rng.next() * 40) * 100) / 100,
    });
  }
  data.hr_employee_trainings = empTrainings;

  data.hr_skills = SKILLS.map(([name, category], i) => ({ id: i + 1, name, category }));
  const es = new Set<string>();
  const empSkills: Row[] = [];
  for (const e of emps) {
    const kind = ENG_DEPTS.has(e.deptCode) || e.deptCode === "QA" || e.deptCode === "OPS" ? "tech" : e.deptCode === "DSN" ? "design" : "biz";
    const pool = SKILLS.map((s, i) => [s, i + 1] as const).filter(([s]) => SKILL_POOL[kind].includes(s[1]));
    for (const [, id] of rng.sample(pool, rng.int(2, 6))) {
      const key = `${e.id}-${id}`;
      if (es.has(key)) continue;
      es.add(key);
      empSkills.push({ employee_id: e.id, skill_id: id, proficiency: rng.weighted([[1, 8], [2, 20], [3, 35], [4, 27], [5, 10]] as const) });
    }
  }
  data.hr_employee_skills = empSkills;

  return emps;
}
