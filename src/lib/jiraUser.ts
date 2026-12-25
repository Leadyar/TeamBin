import type { JiraUser } from "./tauri/jira";

export function isJiraUserInactive(u: JiraUser): boolean {
  if (u.active === false) return true;
  const name = (u.displayName || "").toLowerCase();
  const username = (u.jiraUsername || "").toLowerCase();
  // Matches remote Jira data written in English or Persian; not UI text, so it stays out of the catalogs.
  return (
    name.includes("غیرفعال") ||
    name.includes("غیر فعال") ||
    name.includes("قطع همکاری") ||
    name.includes("خارج شده") ||
    name.includes("(inactive)") ||
    name.includes("[inactive]") ||
    name.includes("- inactive") ||
    name.includes("(disabled)") ||
    name.includes("[disabled]") ||
    name.includes("(deactivated)") ||
    name.includes("[deactivated]") ||
    username.includes("_disabled") ||
    username.includes("_inactive") ||
    username.includes("_deactivated")
  );
}
