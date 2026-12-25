import { invoke } from "@tauri-apps/api/core";

export type TimeOffKind = "vacation" | "sick" | "other";

/** Time off for one person; dates are YYYY-MM-DD in the workspace timezone, both ends included. */
export type TimeOff = {
  id: string;
  workspaceId: string;
  personId: string;
  kind: TimeOffKind;
  startDate: string;
  endDate: string;
  note: string;
  createdAt: string;
  updatedAt: string;
};

export type Holiday = {
  id: string;
  workspaceId: string;
  date: string;
  name: string;
  createdAt: string;
  updatedAt: string;
};

export type DayCounts = {
  scheduled: number;
  holidays: number;
  timeOff: number;
  available: number;
};

export type PersonAvailability = {
  personId: string;
  /** The person's own working days (Sunday = 0); null when the workspace days apply. */
  workingDays: number[] | null;
  days: DayCounts;
  awayNow: TimeOff | null;
  nextTimeOff: TimeOff | null;
};

export type AvailabilityOverview = {
  startDate: string;
  endDate: string;
  today: string;
  workspaceWorkingDays: number[];
  holidays: Holiday[];
  people: PersonAvailability[];
};

export function listTimeOff(workspaceId: string, personId?: string): Promise<TimeOff[]> {
  return invoke<TimeOff[]>("time_off_list", { input: { workspaceId, personId: personId ?? null } });
}

export function saveTimeOff(input: {
  workspaceId: string;
  id?: string | null;
  personId: string;
  kind: TimeOffKind;
  startDate: string;
  endDate: string;
  note?: string;
}): Promise<TimeOff> {
  return invoke<TimeOff>("time_off_save", { input });
}

export function deleteTimeOff(workspaceId: string, id: string): Promise<void> {
  return invoke<void>("time_off_delete", { input: { workspaceId, id } });
}

export function listHolidays(workspaceId: string): Promise<Holiday[]> {
  return invoke<Holiday[]>("holiday_list", { input: { workspaceId } });
}

/** Adds a holiday, or renames the one already on that date. */
export function saveHoliday(workspaceId: string, date: string, name: string): Promise<Holiday> {
  return invoke<Holiday>("holiday_save", { input: { workspaceId, date, name } });
}

export function deleteHoliday(workspaceId: string, id: string): Promise<void> {
  return invoke<void>("holiday_delete", { input: { workspaceId, id } });
}

/** `null` returns the person to the workspace working days. */
export function setPersonSchedule(workspaceId: string, personId: string, workingDays: number[] | null): Promise<void> {
  return invoke<void>("person_schedule_set", { input: { workspaceId, personId, workingDays } });
}

export function getAvailabilityOverview(workspaceId: string, since: string, until: string): Promise<AvailabilityOverview> {
  return invoke<AvailabilityOverview>("availability_overview", { input: { workspaceId, since, until } });
}
