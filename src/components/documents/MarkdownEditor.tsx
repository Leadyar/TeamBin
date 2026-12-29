import { useDeferredValue, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useI18n } from "../../lib/i18n";
import { applyEdit, continueLine, toggleLines, wrapSelection, type LineStyle, type TextEdit } from "../../lib/markdownEditing";
import type { DirectionChoice } from "../../lib/textDirection";
import { CheckSquareIcon, CodeIcon, LinkIcon, ListIcon, TableIcon } from "../shared/Icons";
import { DirectionToggle } from "./DirectionToggle";
import { MarkdownView } from "./MarkdownView";

type MarkdownEditorProps = {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder?: string;
  /** "split" shows the text and the result side by side. */
  initialMode?: "write" | "split";
  breaks?: boolean;
  autoFocus?: boolean;
};

const TABLE = "\n| A | B |\n| --- | --- |\n|  |  |\n";

/** A Markdown text field with a toolbar and a live preview. */
export function MarkdownEditor({ value, onChange, label, placeholder, initialMode = "write", breaks, autoFocus }: MarkdownEditorProps) {
  const { t } = useI18n();
  const [mode, setMode] = useState<"write" | "split" | "preview">(initialMode);
  const [direction, setDirection] = useState<DirectionChoice>("auto");
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const previewed = useDeferredValue(value);

  function apply(edit: TextEdit) {
    const field = fieldRef.current;
    if (!field) return;
    field.focus();
    field.setSelectionRange(edit.from, edit.to);
    // Typing through the browser keeps the change in its undo history.
    const typed = edit.insert ? document.execCommand?.("insertText", false, edit.insert) : document.execCommand?.("delete");
    if (!typed) onChange(applyEdit(value, edit));
    requestAnimationFrame(() => field.setSelectionRange(edit.start, edit.end));
  }

  function wrap(before: string, after: string, placeholder: string) {
    const field = fieldRef.current;
    if (field) apply(wrapSelection(value, field.selectionStart, field.selectionEnd, before, after, placeholder));
  }

  function lines(style: LineStyle) {
    const field = fieldRef.current;
    if (field) apply(toggleLines(value, field.selectionStart, field.selectionEnd, style));
  }

  const sample = t(($) => $.documents.markdown.sampleText);
  const bold = () => wrap("**", "**", sample);
  const italic = () => wrap("*", "*", sample);
  const link = () => wrap("[", "](https://)", sample);

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing) return;
    if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey) {
      // By key position: a Persian keyboard types other letters there.
      const action = { KeyB: bold, KeyI: italic, KeyK: link }[event.code];
      if (action) {
        event.preventDefault();
        event.stopPropagation();
        action();
      }
      return;
    }
    if (event.key !== "Enter" || event.shiftKey || event.altKey) return;
    const { selectionStart, selectionEnd } = event.currentTarget;
    const edit = selectionStart === selectionEnd ? continueLine(value, selectionStart) : null;
    if (!edit) return;
    event.preventDefault();
    apply(edit);
  }

  const tool = (name: string, content: ReactNode, action: () => void) => (
    <button type="button" className="rich-tb-btn" title={name} aria-label={name} disabled={mode === "preview"} onClick={action}>
      {content}
    </button>
  );
  const tab = (id: typeof mode, name: string) => (
    <button type="button" className={`rich-mode-tab ${mode === id ? "is-active" : ""}`} aria-pressed={mode === id} onClick={() => setMode(id)}>
      {name}
    </button>
  );

  return (
    <div className={`rich-editor-wrapper md-editor is-${mode}`}>
      <div className="rich-editor-toolbar">
        <div className="rich-editor-toolbar-group">
          <DirectionToggle value={direction} onChange={setDirection} />
          <span className="rich-tb-sep" aria-hidden="true" />
          {tool(t(($) => $.documents.markdown.heading), <b>H</b>, () => lines("heading"))}
          {tool(t(($) => $.documents.markdown.bold), <b>B</b>, bold)}
          {tool(t(($) => $.documents.markdown.italic), <i>I</i>, italic)}
          <span className="rich-tb-sep" aria-hidden="true" />
          {tool(t(($) => $.documents.markdown.bullets), <ListIcon size={13} />, () => lines("bullet"))}
          {tool(t(($) => $.documents.markdown.numbers), <span>1.</span>, () => lines("ordered"))}
          {tool(t(($) => $.documents.markdown.tasks), <CheckSquareIcon size={13} />, () => lines("task"))}
          {tool(t(($) => $.documents.markdown.quote), <b>&rdquo;</b>, () => lines("quote"))}
          <span className="rich-tb-sep" aria-hidden="true" />
          {tool(t(($) => $.richEditor.insertLink), <LinkIcon size={13} />, link)}
          {tool(t(($) => $.richEditor.insertCodeBlock), <CodeIcon size={13} />, () => wrap("```\n", "\n```", "code"))}
          {tool(t(($) => $.documents.markdown.table), <TableIcon size={13} />, () => wrap(TABLE, "", ""))}
        </div>
        <div className="rich-editor-mode-tabs" role="group" aria-label={t(($) => $.documents.markdown.view)}>
          {tab("write", t(($) => $.documents.markdown.write))}
          {tab("split", t(($) => $.documents.markdown.split))}
          {tab("preview", t(($) => $.richEditor.preview))}
        </div>
      </div>
      <div className="md-editor-panes">
        {mode !== "preview" && (
          <textarea
            ref={fieldRef}
            className="rich-textarea"
            dir={direction}
            value={value}
            aria-label={label}
            placeholder={placeholder}
            autoFocus={autoFocus}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={onKeyDown}
          />
        )}
        {mode !== "write" && (
          <div className="md-editor-preview">
            {previewed.trim() ? (
              <MarkdownView text={previewed} direction={direction} breaks={breaks} />
            ) : (
              <span className="rich-preview-empty">{t(($) => $.richEditor.previewEmpty)}</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
