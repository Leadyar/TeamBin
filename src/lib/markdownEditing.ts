/** Text changes of the Markdown editor's toolbar and keys, apart from the DOM. */

/** Replaces `from`..`to` with `insert`, then selects `start`..`end`. */
export type TextEdit = { from: number; to: number; insert: string; start: number; end: number };

export type LineStyle = "heading" | "bullet" | "ordered" | "task" | "quote";

/** Puts `before` and `after` around the selection, or takes them away when they are there. */
export function wrapSelection(value: string, start: number, end: number, before: string, after: string, placeholder: string): TextEdit {
  const selected = value.slice(start, end);
  if (selected && value.slice(0, start).endsWith(before) && value.slice(end).startsWith(after)) {
    const from = start - before.length;
    return { from, to: end + after.length, insert: selected, start: from, end: from + selected.length };
  }
  const text = selected || placeholder;
  const at = start + before.length;
  return { from: start, to: end, insert: before + text + after, start: at, end: at + text.length };
}

const LIST_MARK = /^(\s*)(?:[-*+] \[[ xX]\] |[-*+] |\d+[.)] )/;
const HAS_STYLE: Record<LineStyle, RegExp> = {
  heading: /^#{1,6} /,
  quote: /^> ?/,
  task: /^\s*[-*+] \[[ xX]\] /,
  bullet: /^\s*[-*+] (?!\[[ xX]\] )/,
  ordered: /^\s*\d+[.)] /,
};

/** Turns the selected lines into a heading, list, or quote, or back into plain lines. */
export function toggleLines(value: string, start: number, end: number, style: LineStyle): TextEdit {
  const from = value.lastIndexOf("\n", start - 1) + 1;
  const lineEnd = value.indexOf("\n", end);
  const to = lineEnd === -1 ? value.length : lineEnd;
  const lines = value.slice(from, to).split("\n");
  const written = lines.filter((line) => line.trim());
  const remove = written.length > 0 && written.every((line) => HAS_STYLE[style].test(line));
  let number = 0;
  const changed = lines.map((line) => {
    if (!line.trim() && lines.length > 1) return line;
    if (style === "heading" || style === "quote") {
      const plain = line.replace(HAS_STYLE[style], "");
      return remove ? plain : `${style === "heading" ? "## " : "> "}${plain}`;
    }
    const indent = /^\s*/.exec(line)![0];
    const plain = LIST_MARK.test(line) ? line.replace(LIST_MARK, "") : line.slice(indent.length);
    if (remove) return indent + plain;
    number += 1;
    return `${indent}${style === "ordered" ? `${number}. ` : style === "task" ? "- [ ] " : "- "}${plain}`;
  });
  const insert = changed.join("\n");
  const caret = from + insert.length;
  return { from, to, insert, start: start === end ? caret : from, end: caret };
}

/** Enter inside a list or quote: the next line gets the marker; an empty item ends the list. */
export function continueLine(value: string, caret: number): TextEdit | null {
  const from = value.lastIndexOf("\n", caret - 1) + 1;
  const line = value.slice(from, caret);
  const mark = /^(\s*)(?:([-*+])( \[[ xX]\])? |(\d+)([.)]) |(> ?))/.exec(line);
  if (!mark) return null;
  if (line === mark[0]) {
    return { from, to: caret, insert: "", start: from, end: from };
  }
  const [, indent, bullet, box, number, dot, quote] = mark;
  const next = bullet ? `${bullet}${box ? " [ ]" : ""} ` : number ? `${Number(number) + 1}${dot} ` : quote;
  const insert = `\n${indent}${next}`;
  return { from: caret, to: caret, insert, start: caret + insert.length, end: caret + insert.length };
}

export function applyEdit(value: string, edit: TextEdit): string {
  return value.slice(0, edit.from) + edit.insert + value.slice(edit.to);
}
