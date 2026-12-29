export type TextDirection = "rtl" | "ltr";
/** What the reader picked: a fixed direction, or one per paragraph. */
export type DirectionChoice = "auto" | TextDirection;

const RTL_WORD = /[֐-ࣿיִ-﷿ﹰ-ﻼ]/;
const LTR_WORD = /\p{L}/u;
/** Parts of Markdown that are written left to right in any language. */
const NOT_PROSE = /```[\s\S]*?(?:```|$)|`[^`]*`|\]\([^)]*\)|https?:\/\/\S+|<[^>]*>|&#?\w+;/g;
/** Persian text about software is full of English names, so a third is enough. */
const RTL_SHARE = 0.3;

/**
 * The direction prose reads in, or null without any letters. Unlike the
 * browser's `dir="auto"` it does not go by the first letter: a Persian
 * sentence that starts with "Kafka" still reads from right to left.
 */
export function proseDirection(text: string): TextDirection | null {
  let rtl = 0;
  let ltr = 0;
  for (const word of text.replace(NOT_PROSE, " ").split(/[\s‌/|_.,:;()[\]-]+/)) {
    if (RTL_WORD.test(word)) rtl += 1;
    else if (LTR_WORD.test(word)) ltr += 1;
  }
  if (rtl + ltr === 0) return null;
  return rtl / (rtl + ltr) >= RTL_SHARE ? "rtl" : "ltr";
}
