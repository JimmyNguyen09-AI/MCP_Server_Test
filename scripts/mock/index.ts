import { genCrm } from "./crm";
import { genEng } from "./eng";
import { genHr } from "./hr";
import { genOps } from "./ops";
import { genPm } from "./pm";
import { Rng } from "./rng";
import { genSys } from "./sys";
import type { Ctx, Dataset } from "./types";

/** Thứ tự chèn an toàn với khoá ngoại (bảng cha trước bảng con). */
export const INSERT_ORDER = [
  "hr_departments", "hr_job_titles", "hr_employees", "hr_contracts", "hr_payroll_periods", "hr_payslips", "hr_leave_requests", "hr_trainings",
  "hr_employee_trainings", "hr_skills", "hr_employee_skills",
  "eng_products", "eng_releases", "eng_repositories", "eng_pull_requests", "eng_builds", "eng_environments", "eng_deployments", "eng_services",
  "eng_service_dependencies", "eng_incidents", "eng_postmortems", "eng_feature_flags",
  "pm_projects", "pm_sprints", "pm_epics", "pm_issues", "pm_issue_comments", "pm_labels", "pm_issue_labels", "pm_timesheets",
  "crm_customers", "crm_contacts", "crm_plans", "crm_subscriptions", "crm_invoices", "crm_invoice_lines", "crm_payments", "crm_opportunities",
  "crm_tickets", "crm_ticket_replies",
  "ops_vendors", "ops_assets", "ops_purchase_orders", "ops_cloud_accounts", "ops_cloud_costs",
  "sys_audit_log", "sys_notifications",
] as const;

export const DEFAULT_SEED = 20261204;

export function generateSeed(seed: number = DEFAULT_SEED): { data: Dataset; post: string[] } {
  const ctx: Ctx = { rng: new Rng(seed), data: {}, post: [] };
  const emps = genHr(ctx);
  const eng = genEng(ctx, emps);
  genPm(ctx, emps, eng.engineers, eng.productIds);
  genCrm(ctx, emps, eng.productIds);
  genOps(ctx, emps);
  genSys(ctx, emps);
  return { data: ctx.data, post: ctx.post };
}
