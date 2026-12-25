import {
  BarChartIcon,
  BellIcon,
  BriefcaseIcon,
  CalendarCheckIcon,
  CalendarIcon,
  CheckSquareIcon,
  EyeIcon,
  FileTextIcon,
  FlagIcon,
  FolderIcon,
  HistoryIcon,
  JiraIcon,
  MailIcon,
  SettingsIcon,
  SlidersIcon,
  MessageSquareIcon,
  RepeatIcon,
  TagIcon,
  UsersIcon,
  WifiIcon,
  type ScreenId,
} from "../components/shared";

export type PrimaryNavItem = {
  id: Extract<ScreenId, "today" | "schedule" | "followups" | "reviews" | "inbox">;
  shortcut: string;
};

export const PRIMARY_NAV: PrimaryNavItem[] = [
  { id: "today", shortcut: "1" },
  { id: "schedule", shortcut: "2" },
  { id: "followups", shortcut: "3" },
  { id: "reviews", shortcut: "4" },
  { id: "inbox", shortcut: "5" },
];

export type SecondaryNavId = Exclude<ScreenId, PrimaryNavItem["id"] | "person">;

type MoreMenuGroup = {
  labelKey: "moreWorkspaceSection" | "morePlanningSection" | "morePreferencesSection";
  ids: SecondaryNavId[];
};

export const MORE_MENU_GROUPS: MoreMenuGroup[] = [
  { labelKey: "moreWorkspaceSection", ids: ["meetings", "team", "history", "documents", "workspaces"] },
  { labelKey: "morePlanningSection", ids: ["reports", "analytics", "integrations", "calendars", "templates"] },
  { labelKey: "morePreferencesSection", ids: ["notifications", "sync", "settings", "labels"] },
];

export const SECONDARY_NAV_IDS: SecondaryNavId[] = MORE_MENU_GROUPS.flatMap((group) => group.ids);

export function primaryNavIcon(id: PrimaryNavItem["id"]) {
  switch (id) {
    case "today": return <CheckSquareIcon size={15} />;
    case "schedule": return <CalendarIcon size={15} />;
    case "followups": return <FlagIcon size={15} />;
    case "reviews": return <EyeIcon size={15} />;
    case "inbox": return <MailIcon size={15} />;
  }
}

export function secondaryNavIcon(id: SecondaryNavId) {
  switch (id) {
    case "history": return <HistoryIcon size={15} />;
    case "documents": return <FolderIcon size={15} />;
    case "team": return <UsersIcon size={15} />;
    case "workspaces": return <BriefcaseIcon size={15} />;
    case "reports": return <FileTextIcon size={15} />;
    case "analytics": return <BarChartIcon size={15} />;
    case "integrations": return <JiraIcon size={15} />;
    case "calendars": return <CalendarCheckIcon size={15} />;
    case "labels": return <TagIcon size={15} />;
    case "templates": return <RepeatIcon size={15} />;
    case "meetings": return <MessageSquareIcon size={15} />;
    case "notifications": return <BellIcon size={15} />;
    case "sync": return <WifiIcon size={15} />;
    case "settings": return <SettingsIcon size={15} />;
    default: return <SlidersIcon size={15} />;
  }
}
