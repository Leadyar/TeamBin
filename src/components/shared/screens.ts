export type ScreenId =
  | "today"
  | "schedule"
  | "followups"
  | "reviews"
  | "inbox"
  | "history"
  | "documents"
  | "team"
  | "analytics"
  | "reports"
  | "integrations"
  | "calendars"
  | "workspaces"
  | "notifications"
  | "sync"
  | "settings"
  | "labels"
  | "templates"
  | "meetings"
  /** A person's profile; opened from Team or 1:1s, not listed in menus or search. */
  | "person";

/** Every screen, in the order search offers them. */
export const SCREEN_IDS: ScreenId[] = [
  "today",
  "schedule",
  "followups",
  "reviews",
  "inbox",
  "history",
  "documents",
  "team",
  "reports",
  "analytics",
  "integrations",
  "calendars",
  "workspaces",
  "notifications",
  "sync",
  "settings",
  "labels",
  "templates",
  "meetings",
];
