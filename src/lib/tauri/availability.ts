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

/** Leave for some hours of one day; the day stays a working day. */
export type HourLeave = {
  id: string;
  workspaceId: string;
  personId: string;
  kind: TimeOffKind;
  date: string;
  /** HH:MM in the workspace timezone. */
  startTime: string;
  endTime: string;
  note: string;
  createdAt: string;
  updatedAt: string;
};

export type WorkPlace = "on_site" | "remote";

/** Dates worked somewhere else than in the usual week; both ends included. */
export type WorkLocation = {
  id: string;
  workspaceId: string;
  personId: string;
  location: WorkPlace;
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
  /** Weekdays usually worked remotely (Sunday = 0); null when no location is recorded. */
  remoteDays: number[] | null;
  /** Available days by location; days without a recorded one are in neither. */
  onSite: number;
  remote: number;
  /** Null when not recorded, or not working today. */
  locationToday: WorkPlace | null;
  /** Hourly leave on available days. */
  hourLeaveMinutes: number;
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

export function listHourLeave(workspaceId: string, personId: string): Promise<HourLeave[]> {
  return invoke<HourLeave[]>("hour_leave_list", { input: { workspaceId, personId } });
}

export function saveHourLeave(
  input: { id: string | null } & Omit<HourLeave, "id" | "createdAt" | "updatedAt">,
): Promise<HourLeave> {
  return invoke<HourLeave>("hour_leave_save", { input });
}

export function deleteHourLeave(workspaceId: string, id: string): Promise<void> {
  return invoke<void>("hour_leave_delete", { input: { workspaceId, id } });
}

export function listWorkLocations(workspaceId: string, personId: string): Promise<WorkLocation[]> {
  return invoke<WorkLocation[]>("work_location_list", { input: { workspaceId, personId } });
}

export function saveWorkLocation(
  input: { id: string | null } & Omit<WorkLocation, "id" | "createdAt" | "updatedAt">,
): Promise<WorkLocation> {
  return invoke<WorkLocation>("work_location_save", { input });
}

export function deleteWorkLocation(workspaceId: string, id: string): Promise<void> {
  return invoke<void>("work_location_delete", { input: { workspaceId, id } });
}

/** `remoteDays`: weekdays worked remotely, the others on site; null: not recorded. */
export function setLocationPlan(workspaceId: string, personId: string, remoteDays: number[] | null): Promise<void> {
  return invoke<void>("location_plan_set", { input: { workspaceId, personId, remoteDays } });
}
