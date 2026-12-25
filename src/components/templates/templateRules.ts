import type { TaskTemplate } from "../../lib/tauri";

export type RecurrenceType = TaskTemplate["recurrenceType"];

export const RECURRENCE_TYPES: RecurrenceType[] = ["daily", "weekly", "monthly", "custom", "one_time"];

/**
 * Quick capture stores every one-off task under its own one-time template, so
 * the Templates screen lists only templates meant for reuse: recurring ones,
 * and one-time templates that belong to a checklist.
 */
export function isReusableTemplate(template: Pick<TaskTemplate, "recurrenceType" | "checklistTemplateId">): boolean {
  return template.recurrenceType !== "one_time" || Boolean(template.checklistTemplateId);
}

/** Days in a `days:N` custom rule (14 when missing or malformed). */
export function recurrenceDays(rule: string | null | undefined): number {
  const days = Number(rule?.startsWith("days:") ? rule.slice(5) : NaN);
  return Number.isInteger(days) && days >= 1 && days <= 365 ? days : 14;
}
