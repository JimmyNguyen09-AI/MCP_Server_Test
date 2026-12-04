import { TODAY, addMonths, day, iso, tsAt } from "./dates";
import { employedOn, type Ctx, type Emp, type Row } from "./types";

const INDUSTRIES = ["Bán lẻ", "Tài chính", "Y tế", "Giáo dục", "Vận tải", "Sản xuất", "Du lịch", "Truyền thông", "Năng lượng", "Công nghệ", "Bất động sản", "Thực phẩm"];
const SUFFIX = ["TNHH", "Cổ phần", "Giải pháp", "Công nghệ", "Thương mại", "Dịch vụ"];
const ROLES = ["Giám đốc CNTT", "Trưởng phòng mua hàng", "Quản trị hệ thống", "Kế toán trưởng", "Chuyên viên vận hành", "Giám đốc sản phẩm"];
const TICKET_SUBJECTS = ["Không đăng nhập được", "Báo cáo xuất chậm", "Hoá đơn sai thông tin", "Yêu cầu thêm người dùng", "Lỗi đồng bộ dữ liệu", "Hỏi về gói dịch vụ", "Không nhận được email thông báo", "Yêu cầu tích hợp API", "Lỗi hiển thị trên di động", "Đặt lại mật khẩu quản trị"];
const AGENT_REPLIES = ["Chúng tôi đã ghi nhận và đang kiểm tra.", "Vui lòng cung cấp thêm ảnh chụp màn hình.", "Lỗi đã được sửa ở bản phát hành mới nhất.", "Chúng tôi đã áp dụng giải pháp tạm thời, mời anh/chị thử lại.", "Yêu cầu đã được chuyển cho nhóm kỹ thuật."];
const CUSTOMER_REPLIES = ["Tôi gặp lỗi này từ sáng nay.", "Đã thử lại nhưng vẫn không được.", "Cảm ơn, tôi đã thử và hoạt động bình thường.", "Xin cập nhật tiến độ giúp tôi.", "Đây là ảnh chụp màn hình đính kèm."];

const PLANS: Array<[code: string, name: string, price: number, seats: number | null, features: Record<string, unknown>]> = [
  ["free", "Miễn phí", 0, 5, { support: "community", sso: false, api_rate_limit: 60 }],
  ["starter", "Khởi đầu", 490_000, 20, { support: "email", sso: false, api_rate_limit: 600 }],
  ["team", "Nhóm", 1_900_000, 100, { support: "email", sso: false, api_rate_limit: 3000 }],
  ["business", "Doanh nghiệp", 6_900_000, 500, { support: "24x7", sso: true, api_rate_limit: 10000 }],
  ["enterprise", "Tập đoàn", 19_000_000, null, { support: "24x7", sso: true, api_rate_limit: 100000, dedicated: true }],
];
const PLAN_BY_TIER: Record<string, number[]> = { free: [1], standard: [2, 3], premium: [3, 4], enterprise: [4, 5] };

export function genCrm(ctx: Ctx, emps: Emp[], productIds: number[]): void {
  const { rng, data } = ctx;
  const sales = emps.filter((e) => e.deptCode === "SAL");
  const support = emps.filter((e) => e.deptCode === "SUP");
  const empById = new Map(emps.map((e) => [e.id, e]));
  const pickEmployed = (pool: Emp[], at: number) => {
    const ok = pool.filter((e) => employedOn(e, at) && e.hired + 7 <= at);
    return ok.length ? rng.pick(ok) : undefined;
  };

  // --- khách hàng, liên hệ ---
  const customers: Row[] = [];
  for (let i = 1; i <= 150; i++) {
    const tier = rng.weighted([["free", 20], ["standard", 45], ["premium", 25], ["enterprise", 10]] as const);
    const created = rng.int(day("2016-09-01"), day("2026-09-30"));
    const am = tier === "free" ? undefined : pickEmployed(sales, created);
    customers.push({
      id: i, name: `Công ty Mẫu ${String(i).padStart(3, "0")} ${rng.pick(SUFFIX)}`, industry: rng.pick(INDUSTRIES), tier,
      country_code: rng.weighted([["VN", 85], ["SG", 5], ["JP", 4], ["AU", 3], ["US", 3]] as const), account_manager_id: am ? am.id : null,
      parent_customer_id: i > 20 && rng.chance(0.08) ? rng.int(1, i - 1) : null, created_on: iso(created),
    });
  }
  data.crm_customers = customers;
  const contacts: Row[] = [];
  const contactsOf = new Map<number, Row[]>();
  for (const c of customers) {
    const n = rng.int(2, 4);
    for (let k = 1; k <= n; k++) {
      const row: Row = {
        id: contacts.length + 1, customer_id: c.id as number, full_name: `Liên hệ Mẫu ${String(c.id).padStart(3, "0")}-${k}`,
        email: `lh${String(c.id).padStart(3, "0")}-${k}@example.com`, job_role: rng.chance(0.9) ? rng.pick(ROLES) : null, is_primary: k === 1,
      };
      contacts.push(row);
      contactsOf.set(c.id as number, [...(contactsOf.get(c.id as number) ?? []), row]);
    }
  }
  data.crm_contacts = contacts;

  // --- gói và thuê bao ---
  data.crm_plans = PLANS.map(([code, name, price, seats, features], i) => ({ id: i + 1, code, name, price_monthly: price, seat_limit: seats, features }));
  const subs: Row[] = [];
  for (const c of customers) {
    const created = day(c.created_on as string);
    const planIds = PLAN_BY_TIER[c.tier as string];
    let start = created + rng.int(0, 20);
    const older = created < TODAY - 500 && rng.chance(0.25);
    if (older) {
      const firstEnd = Math.min(TODAY - 200, start + rng.int(200, 600));
      subs.push({ id: subs.length + 1, customer_id: c.id as number, plan_id: planIds[0], status: "cancelled", cycle: "monthly", seats: rng.int(1, 20), started_on: iso(start), ends_on: iso(firstEnd) });
      start = firstEnd;
    }
    if (start >= TODAY - 1) start = TODAY - rng.int(3, 20);
    const planId = rng.pick(planIds);
    const plan = PLANS[planId - 1];
    const status = start > TODAY - 30 && rng.chance(0.5) ? "trial" : rng.weighted([["active", 84], ["past_due", 6], ["cancelled", 10]] as const);
    subs.push({
      id: subs.length + 1, customer_id: c.id as number, plan_id: planId, status, cycle: rng.chance(0.3) ? "annual" : "monthly",
      seats: rng.int(1, plan[3] ?? 800), started_on: iso(start), ends_on: status === "cancelled" ? iso(Math.min(TODAY - 1, start + rng.int(60, 400))) : null,
    });
  }
  // thuê bao cancelled phải kết thúc sau khi bắt đầu
  for (const s of subs) if (s.ends_on !== null && day(s.ends_on as string) <= day(s.started_on as string)) s.ends_on = iso(day(s.started_on as string) + 30);
  data.crm_subscriptions = subs;

  // --- hoá đơn, dòng hoá đơn, thanh toán ---
  type Pending = { sub: Row; issued: number; periodLabel: string };
  const pending: Pending[] = [];
  const cutoff = TODAY - 548;
  for (const s of subs) {
    const plan = PLANS[(s.plan_id as number) - 1];
    if (plan[2] === 0 || s.status === "trial") continue;
    const stepMonths = s.cycle === "annual" ? 12 : 1;
    const endDay = Math.min(TODAY, s.ends_on ? day(s.ends_on as string) : TODAY);
    for (let d = day(s.started_on as string); d <= endDay; d = addMonths(d, stepMonths)) {
      if (d < cutoff) continue;
      pending.push({ sub: s, issued: d, periodLabel: iso(d).slice(0, 7) });
    }
  }
  pending.sort((a, b) => a.issued - b.issued || (a.sub.id as number) - (b.sub.id as number));
  const invoices: Row[] = [];
  const lines: Row[] = [];
  const payments: Row[] = [];
  const seqByYear = new Map<number, number>();
  for (const p of pending) {
    const plan = PLANS[(p.sub.plan_id as number) - 1];
    const year = Number(iso(p.issued).slice(0, 4));
    const seq = (seqByYear.get(year) ?? 0) + 1;
    seqByYear.set(year, seq);
    const annual = p.sub.cycle === "annual";
    const seats = p.sub.seats as number;
    const unit = annual ? Math.round((plan[2] * 12 * 0.85) / 1000) * 1000 : plan[2];
    const invLines: Array<{ description: string; quantity: number; unit_price: number }> = [
      { description: `Gói ${plan[1]} (${seats} chỗ), kỳ ${p.periodLabel}${annual ? " (cả năm)" : ""}`, quantity: seats, unit_price: unit },
    ];
    if (rng.chance(0.18)) invLines.push({ description: "Dịch vụ triển khai và đào tạo", quantity: rng.int(2, 16), unit_price: 1_200_000 });
    const subtotal = invLines.reduce((n, l) => n + l.quantity * l.unit_price, 0);
    invLines.push({ description: "Thuế VAT (10%)", quantity: 1, unit_price: Math.round(subtotal * 0.1) });
    const total = invLines.reduce((n, l) => n + l.quantity * l.unit_price, 0);
    const due = p.issued + 30;
    let status: string;
    if (p.issued > TODAY - 3) status = rng.pick(["draft", "issued"]);
    else if (due < TODAY) status = rng.weighted([["paid", 91], ["overdue", 6], ["void", 3]] as const);
    else status = rng.weighted([["issued", 70], ["paid", 30]] as const);
    const id = invoices.length + 1;
    invoices.push({ id, number: `HD-${year}-${String(seq).padStart(6, "0")}`, customer_id: p.sub.customer_id as number, subscription_id: p.sub.id as number, status, issued_on: iso(p.issued), due_on: iso(due), total, currency: "VND" });
    for (const l of invLines) lines.push({ id: lines.length + 1, invoice_id: id, ...l });
    if (status === "paid") {
      const paidDay = Math.min(TODAY, p.issued + rng.int(1, 28));
      const method = () => rng.weighted([["bank_transfer", 65], ["credit_card", 25], ["e_wallet", 10]] as const);
      if (rng.chance(0.15)) {
        const first = Math.round(total * 0.6);
        payments.push({ id: payments.length + 1, invoice_id: id, paid_on: iso(paidDay), amount: first, method: method(), reference: `GD-${rng.hex(8)}` });
        payments.push({ id: payments.length + 1, invoice_id: id, paid_on: iso(Math.min(TODAY, paidDay + rng.int(1, 10))), amount: total - first, method: method(), reference: `GD-${rng.hex(8)}` });
      } else payments.push({ id: payments.length + 1, invoice_id: id, paid_on: iso(paidDay), amount: total, method: method(), reference: `GD-${rng.hex(8)}` });
    }
  }
  data.crm_invoices = invoices;
  data.crm_invoice_lines = lines;
  data.crm_payments = payments;

  // --- cơ hội bán hàng ---
  const STAGE_PROB: Record<string, number> = { lead: 10, qualified: 25, proposal: 50, negotiation: 75, won: 100, lost: 0 };
  const opps: Row[] = [];
  for (let i = 1; i <= 300; i++) {
    const c = rng.pick(customers);
    const created = rng.int(day(c.created_on as string), TODAY - 5);
    const owner = pickEmployed(sales, created) ?? sales[0];
    const stage = rng.weighted([["lead", 20], ["qualified", 18], ["proposal", 16], ["negotiation", 12], ["won", 22], ["lost", 12]] as const);
    const closed = stage === "won" || stage === "lost";
    opps.push({
      id: i, customer_id: c.id as number, owner_id: owner.id, stage, amount: rng.int(20, 2000) * 1_000_000, probability: STAGE_PROB[stage],
      expected_close: iso(closed ? Math.min(TODAY, created + rng.int(20, 150)) : created + rng.int(30, 180)), created_at: tsAt(created, rng.int(480, 1020)),
    });
  }
  data.crm_opportunities = opps;

  // --- vé hỗ trợ và phản hồi ---
  const tickets: Row[] = [];
  const replies: Row[] = [];
  for (let i = 1; i <= 900; i++) {
    const c = rng.pick(customers);
    const opened = rng.int(day(c.created_on as string) + 1, TODAY - 1);
    const old = opened < TODAY - 20;
    const status = old ? rng.weighted([["closed", 55], ["resolved", 40], ["pending", 3], ["open", 2]] as const) : rng.weighted([["open", 40], ["pending", 25], ["resolved", 25], ["closed", 10]] as const);
    const done = status === "resolved" || status === "closed";
    const openedMin = rng.int(420, 1100);
    const closedAbs = done ? Math.min(TODAY * 1440 + 600, opened * 1440 + openedMin + rng.int(60, 10 * 1440)) : null;
    const cl = contactsOf.get(c.id as number)!;
    const assignee = pickEmployed(support, opened);
    tickets.push({
      id: i, customer_id: c.id as number, contact_id: rng.chance(0.8) ? (rng.pick(cl).id as number) : null, product_id: rng.chance(0.7) ? rng.pick(productIds) : null,
      assignee_id: assignee ? assignee.id : null, subject: rng.pick(TICKET_SUBJECTS), priority: rng.weighted([["low", 20], ["normal", 55], ["high", 20], ["urgent", 5]] as const), status,
      opened_at: tsAt(opened, openedMin), closed_at: closedAbs === null ? null : tsAt(0, closedAbs),
    });
    const n = rng.int(1, 5);
    let abs = opened * 1440 + openedMin;
    const limit = closedAbs ?? TODAY * 1440 + 600;
    for (let k = 0; k < n; k++) {
      abs += rng.int(10, 2 * 1440);
      if (abs > limit) break;
      const agent = k % 2 === 1;
      let author: Emp | undefined;
      if (agent) author = assignee && employedOn(assignee, Math.floor(abs / 1440)) ? assignee : pickEmployed(support, Math.floor(abs / 1440));
      if (agent && !author) continue;
      replies.push({
        id: replies.length + 1, ticket_id: i, author_kind: agent ? "agent" : "customer", author_employee_id: agent ? author!.id : null,
        body: agent ? rng.pick(AGENT_REPLIES) : rng.pick(CUSTOMER_REPLIES), created_at: tsAt(0, abs),
      });
    }
  }
  data.crm_tickets = tickets;
  data.crm_ticket_replies = replies;
  void empById;
}
