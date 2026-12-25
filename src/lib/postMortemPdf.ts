import type { Translate } from "./i18n";
import { directionForLocale, formatList, type AppLocale } from "./i18n";
import { durationText } from "./oneOnOneTiming";
import { actionState, incidentWindow, orderedTimeline, TEXT_SECTION_GROUPS } from "./postMortems";
import type { MeetingActionItem } from "./tauri/meetings";
import type { PostMortem } from "./tauri/postMortems";

/**
 * The post-mortem minutes for the Rust PDF template: every string translated
 * and formatted here, so the template only lays out an A4 document.
 */

/** A paragraph of free text; lines that start with "-", "*" or "•" are bullets. */
export type PdfLine = { text: string; bullet: boolean };

export type PostMortemPdf = {
  lang: string;
  dir: "ltr" | "rtl";
  numbering: string;
  footer: string;
  cover: {
    kicker: string;
    title: string;
    status: string;
    severity: { label: string; level: string } | null;
    meta: Array<{ label: string; value: string }>;
    stats: Array<{ label: string; value: string }>;
    blameless: string;
  };
  /** Free-text sections in template order; an empty body reads `emptyText`. */
  groups: Array<{ title: string; entries: Array<{ label: string; lines: PdfLine[] }> }>;
  /** Index in `groups` after which the timeline is placed. */
  timelineAfter: number;
  timeline: { title: string; rows: Array<{ at: string; text: string }> };
  /** Rust adds `image` (a file path) to rows whose library document is an
   *  image, and sets `note` to `videoLabel` for videos, which a PDF cannot play. */
  documents: {
    title: string;
    videoLabel: string;
    rows: Array<{ title: string; url: string; note: string; documentId: string | null }>;
  };
  /** Filled in by Rust with the images stored on this device. */
  screenshots: { title: string; items: Array<{ path: string; caption: string }> };
  actions: {
    title: string;
    ownerLabel: string;
    dueLabel: string;
    rows: Array<{ text: string; owner: string; due: string; done: boolean; status: string }>;
  };
  notes: { title: string; lines: PdfLine[] } | null;
  emptyText: string;
};

export type PostMortemPdfInput = {
  record: PostMortem;
  items: MeetingActionItem[];
  formatDate: (iso: string) => string;
  /** A person's name; the lead ("me") when the id is null or unknown. */
  personName: (id: string | null) => string;
};

const BULLET = /^\s*[-*•]\s+/;

export function pdfLines(text: string): PdfLine[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== "")
    .map((line) => (BULLET.test(line) ? { text: line.replace(BULLET, ""), bullet: true } : { text: line.trim(), bullet: false }));
}

export function buildPostMortemPdf(t: Translate, locale: AppLocale, input: PostMortemPdfInput): PostMortemPdf {
  const pm = ($: Parameters<Parameters<Translate>[0]>[0]) => $.meetingsPage.postMortem;
  const { record, items, formatDate, personName } = input;
  const n = (value: number) => t(($) => $.meetingsPage.scores.number, { value });
  const window = incidentWindow(record);
  const duration = (minutes: number | null) => (minutes === null ? t(($) => pm($).pdf.none) : durationText(t, minutes));

  const participants = record.participantIds.map((id) => personName(id)).filter(Boolean);
  const meta: Array<{ label: string; value: string }> = [
    { label: t(($) => pm($).pdf.held), value: formatDate(record.note.heldAt) },
  ];
  if (record.facilitatorPersonId) meta.push({ label: t(($) => pm($).pdf.facilitator), value: personName(record.facilitatorPersonId) });
  if (participants.length > 0) meta.push({ label: t(($) => pm($).pdf.participants), value: formatList(locale, participants, "conjunction") });
  if (record.guests) meta.push({ label: t(($) => pm($).fields.guests), value: record.guests });
  if (record.affected) meta.push({ label: t(($) => pm($).fields.affected), value: record.affected });
  for (const key of ["startedAt", "detectedAt", "resolvedAt"] as const) {
    const at = record[key];
    if (at) meta.push({ label: t(($) => pm($).fields[key]), value: formatDate(at) });
  }

  const stats: Array<{ label: string; value: string }> = window.outOfOrder
    ? []
    : [
        { label: t(($) => pm($).fields.toDetect), value: duration(window.toDetect) },
        { label: t(($) => pm($).fields.toResolve), value: duration(window.toResolve) },
        { label: t(($) => pm($).fields.duration), value: duration(window.duration) },
      ];
  stats.push({ label: t(($) => pm($).pdf.actionsTitle), value: n(items.length) });

  const groups = TEXT_SECTION_GROUPS.map((group) => ({
    title: t(($) => pm($).groups[group.key]),
    entries: group.sections.map((key) => ({
      label: t(($) => pm($).sections[key].label),
      lines: pdfLines(record[key]),
    })),
  }));

  return {
    lang: locale,
    dir: directionForLocale(locale),
    numbering: t(($) => pm($).pdf.pageNumbering),
    footer: t(($) => pm($).pdf.footer, { brand: t(($) => $.nav.brand), title: record.note.title, date: formatDate(record.note.heldAt) }),
    cover: {
      kicker: t(($) => pm($).kind),
      title: record.note.title,
      status: t(($) => pm($).status[record.status]),
      severity: record.severity ? { label: t(($) => pm($).severity[record.severity!]), level: record.severity } : null,
      meta,
      stats,
      blameless: t(($) => pm($).pdf.blamelessNote),
    },
    groups,
    timelineAfter: 0,
    timeline: {
      title: t(($) => pm($).timeline.title),
      rows: orderedTimeline(record.timeline).map((entry) => ({
        at: entry.at ? formatDate(entry.at) : t(($) => pm($).pdf.none),
        text: entry.text,
      })),
    },
    documents: {
      title: t(($) => pm($).documents.title),
      videoLabel: t(($) => pm($).documents.videoInPdf),
      rows: record.documents.map((doc) => ({
        title: doc.title || doc.url || t(($) => pm($).documents.libraryItem),
        url: doc.url ?? "",
        note: doc.documentId ? t(($) => pm($).documents.libraryItem) : "",
        documentId: doc.documentId ?? null,
      })),
    },
    screenshots: { title: t(($) => pm($).screenshots.pdfTitle), items: [] },
    actions: {
      title: t(($) => pm($).pdf.actionsTitle),
      ownerLabel: t(($) => pm($).pdf.owner),
      dueLabel: t(($) => pm($).pdf.due),
      rows: items.map((item) => {
        const { taskStatus, done } = actionState(item);
        return {
          text: item.title,
          owner: personName(item.assigneePersonId),
          due: formatDate(item.dueAt),
          done,
          status: taskStatus ? t(($) => $.badges.execution[taskStatus]) : t(($) => (done ? pm($).pdf.done : pm($).pdf.open)),
        };
      }),
    },
    notes: record.note.notes.trim() ? { title: t(($) => pm($).otherNotes), lines: pdfLines(record.note.notes) } : null,
    emptyText: t(($) => pm($).pdf.emptySection),
  };
}
