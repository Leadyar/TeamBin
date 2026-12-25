import type { Person } from "../../lib/tauri";
import type { MeetingActionItem } from "../../lib/tauri/meetings";
import { previewPostMortemPdf, savePostMortemPdf, type PostMortem } from "../../lib/tauri/postMortems";
import { formatInWorkspaceTimezone } from "../../lib/format";
import type { AppLocale, CalendarSystem, Translate } from "../../lib/i18n";
import { buildPostMortemPdf } from "../../lib/postMortemPdf";
import { nameOf } from "../../lib/people";

type Options = {
  t: Translate;
  locale: AppLocale;
  calendarSystem: CalendarSystem;
  timezone: string;
  people: Person[];
  record: PostMortem;
  items: MeetingActionItem[];
};

function payloadFor({ t, locale, calendarSystem, timezone, people, record, items }: Options) {
  const formatDate = (iso: string) => formatInWorkspaceTimezone(iso, timezone, locale, calendarSystem);
  const personName = (id: string | null) => nameOf(people.find((person) => person.id === id)) ?? t(($) => $.meetingsPage.me);
  return buildPostMortemPdf(t, locale, { record, items, formatDate, personName });
}

/** The PDF's pages as base64 PNG images, for the preview. */
export function previewPostMortemReport(options: Options) {
  return previewPostMortemPdf(options.record.note.workspaceId, options.record.note.id, payloadFor(options));
}

/** Builds the post-mortem PDF and asks where to save it. Returns the path, or null when cancelled. */
export function savePostMortemReport(options: Options) {
  const { t, record } = options;
  const fileName = t(($) => $.meetingsPage.postMortem.pdf.fileName, { date: record.note.heldAt.slice(0, 10) });
  return savePostMortemPdf(record.note.workspaceId, record.note.id, fileName, payloadFor(options));
}
