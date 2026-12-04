import { TODAY, tsAt } from "./dates";
import type { Ctx, Emp, Row } from "./types";

const ACTIONS = ["create", "update", "update", "update", "delete", "export", "login"];
const ENTITIES = ["hr_employees", "pm_issues", "crm_invoices", "crm_customers", "eng_deployments", "hr_leave_requests", "crm_tickets"];

export function genSys(ctx: Ctx, emps: Emp[]): void {
  const { rng, data } = ctx;
  const idsOf = (t: string) => data[t].map((r) => r.id as number);
  const pools: Record<string, number[]> = Object.fromEntries(ENTITIES.map((t) => [t, idsOf(t)]));

  const log: Row[] = [];
  for (let i = 0; i < 2000; i++) {
    const actor = rng.pick(emps.filter((e) => e.terminated === null || e.terminated > TODAY - 400));
    const lo = Math.max(actor.hired + 1, TODAY - 400);
    const hi = Math.min(actor.terminated ?? TODAY, TODAY);
    if (hi <= lo) continue;
    const abs = rng.int(lo, hi) * 1440 + rng.int(0, 1439);
    if (abs > TODAY * 1440 + 600) continue;
    const action = rng.pick(ACTIONS);
    const entity = action === "login" ? "session" : rng.pick(ENTITIES);
    log.push({
      occurred_at: tsAt(0, abs), actor_id: actor.id, action, entity_type: entity, entity_id: entity === "session" ? null : rng.pick(pools[entity]),
      details: action === "update" ? { field: rng.pick(["status", "assignee_id", "priority", "total"]), source: "web" } : action === "export" ? { format: rng.pick(["csv", "xlsx"]), rows: rng.int(10, 5000) } : { source: rng.pick(["web", "api", "mobile"]) },
    });
  }
  log.sort((a, b) => (a.occurred_at as string).localeCompare(b.occurred_at as string));
  log.forEach((r, i) => { r.id = i + 1; });
  data.sys_audit_log = log.map((r) => ({ id: r.id, ...r }));

  const issues = data.pm_issues;
  const notes: Row[] = [];
  for (let i = 0; i < 1500; i++) {
    const kind = rng.weighted([["assignment", 40], ["mention", 25], ["invoice", 15], ["incident", 20]] as const);
    let recipient: Emp;
    let payload: Record<string, unknown>;
    let title: string;
    let after = 0;
    if (kind === "assignment" || kind === "mention") {
      const issue = rng.pick(issues.filter((x) => x.assignee_id !== null));
      recipient = emps.find((e) => e.id === issue.assignee_id)!;
      payload = { issue_id: issue.id };
      title = kind === "assignment" ? `Bạn được giao issue #${issue.id as number}` : `Bạn được nhắc tới trong issue #${issue.id as number}`;
      after = Math.floor(Date.parse(issue.created_at as string) / 60000);
    } else if (kind === "invoice") {
      const inv = rng.pick(data.crm_invoices);
      recipient = rng.pick(emps.filter((e) => e.deptCode === "FIN" && e.terminated === null));
      payload = { invoice_id: inv.id };
      title = `Hoá đơn ${inv.number as string} cần xử lý`;
      after = (Math.floor(Date.parse(`${inv.issued_on as string}T00:00:00Z`) / 60000));
    } else {
      const inc = rng.pick(data.eng_incidents);
      recipient = rng.pick(emps.filter((e) => ["PLAT", "APP", "OPS"].includes(e.deptCode) && e.terminated === null));
      payload = { incident_id: inc.id };
      title = `Sự cố mới: ${inc.title as string}`;
      after = Math.floor(Date.parse(inc.started_at as string) / 60000);
    }
    const created = Math.max(after + 1, recipient.hired * 1440) + rng.int(0, 600);
    if (created > TODAY * 1440 + 600) continue;
    const read = rng.chance(0.6) ? Math.min(TODAY * 1440 + 600, created + rng.int(1, 3000)) : null;
    notes.push({ id: rng.uuid(), recipient_id: recipient.id, kind, title, payload, created_at: tsAt(0, created), read_at: read === null ? null : tsAt(0, read) });
  }
  data.sys_notifications = notes;
}
