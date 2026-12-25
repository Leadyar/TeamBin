import { useState, useRef, useMemo, useEffect, type ChangeEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import {
  AlignLeftIcon,
  AlignRightIcon,
  CheckIcon,
  CodeIcon,
  CopyIcon,
  ExternalLinkIcon,
  LinkIcon,
  Maximize2Icon,
  Minimize2Icon,
} from "./Icons";
import { useI18n } from "../../lib/i18n";

const RTL_REGEX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const LTR_REGEX = /[a-zA-Z]/;

export function detectTextDirection(text: string): "rtl" | "ltr" {
  for (const ch of text) {
    if (RTL_REGEX.test(ch)) return "rtl";
    if (LTR_REGEX.test(ch)) return "ltr";
  }
  return "rtl";
}

// ============================================================================
// Code Block Component with Copy & Syntax Styling
// ============================================================================

const SQL_KEYWORDS = new Set([
  "select", "from", "where", "insert", "into", "update", "set", "delete",
  "join", "inner", "left", "right", "outer", "cross", "on", "and", "or",
  "not", "in", "is", "null", "like", "order", "by", "group", "having",
  "limit", "offset", "create", "table", "alter", "drop", "index", "as",
  "distinct", "values", "primary", "key", "foreign", "references", "default",
  "check", "union", "all", "case", "when", "then", "else", "end", "with"
]);

const JS_KEYWORDS = new Set([
  "const", "let", "var", "function", "return", "if", "else", "for", "while",
  "do", "switch", "case", "break", "continue", "new", "try", "catch", "finally",
  "throw", "async", "await", "import", "export", "from", "default", "class",
  "extends", "this", "super", "typeof", "instanceof", "in", "of", "void"
]);

export function highlightSqlLine(line: string): ReactNode[] {
  // Tokenize comments, strings, numbers, words, and symbols
  const parts: ReactNode[] = [];
  const regex =
    /(--.*$)|('(?:[^'\\]|\\.)*')|(-?\d+(?:\.\d+)?)|(\b[a-zA-Z_][a-zA-Z0-9_]*\b)|([^\s\w]+)|\s+/g;
  let match: RegExpExecArray | null;
  let lastIndex = 0;

  while ((match = regex.exec(line)) !== null) {
    const [full, comment, str, num, word, symbol] = match;
    const key = `sql-${match.index}`;

    if (comment) {
      parts.push(<span key={key} className="code-tok-comment">{comment}</span>);
    } else if (str) {
      parts.push(<span key={key} className="code-tok-string">{str}</span>);
    } else if (num) {
      parts.push(<span key={key} className="code-tok-number">{num}</span>);
    } else if (word && SQL_KEYWORDS.has(word.toLowerCase())) {
      parts.push(<span key={key} className="code-tok-keyword">{word}</span>);
    } else if (word) {
      parts.push(word);
    } else if (symbol) {
      parts.push(symbol);
    } else {
      parts.push(full);
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < line.length) {
    parts.push(line.slice(lastIndex));
  }
  return parts;
}

export function highlightJsonLine(line: string): ReactNode[] {
  const parts: ReactNode[] = [];
  // Tokenize:
  // 1. Quoted string with optional colon: ("...")(\s*:)?
  // 2. Literal: (\b(?:true|false|null)\b)
  // 3. Identifier with colon (unquoted JS object key): (\b[a-zA-Z_$][a-zA-Z0-9_$]*\b)(\s*:)
  // 4. Number: (-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)
  // 5. Symbols: ([^\s\w"]+)
  // 6. Whitespace: \s+
  const regex =
    /("(?:[^"\\]|\\.)*")(\s*:)?|(\b(?:true|false|null)\b)|(\b[a-zA-Z_$][a-zA-Z0-9_$]*\b)(\s*:)|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|([^\s\w"]+)|\s+/g;
  let match: RegExpExecArray | null;
  let lastIndex = 0;

  while ((match = regex.exec(line)) !== null) {
    const [full, str, colon1, literal, ident, colon2, number, symbol] = match;
    const key = `json-${match.index}`;

    if (str && colon1) {
      parts.push(<span key={key} className="code-tok-key">{str}</span>);
      parts.push(colon1);
    } else if (str) {
      parts.push(<span key={key} className="code-tok-string">{str}</span>);
    } else if (literal) {
      parts.push(<span key={key} className="code-tok-literal">{literal}</span>);
    } else if (ident && colon2) {
      parts.push(<span key={key} className="code-tok-key">{ident}</span>);
      parts.push(colon2);
    } else if (number) {
      parts.push(<span key={key} className="code-tok-number">{number}</span>);
    } else if (symbol) {
      parts.push(symbol);
    } else {
      parts.push(full);
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < line.length) {
    parts.push(line.slice(lastIndex));
  }
  return parts;
}

export function highlightJsLine(line: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const regex =
    /(\/\/.*$)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)|(\b(?:true|false|null|undefined)\b)|(-?\d+(?:\.\d+)?)|(\b[a-zA-Z_$][a-zA-Z0-9_$]*\b)|([^\s\w]+)|\s+/g;
  let match: RegExpExecArray | null;
  let lastIndex = 0;

  while ((match = regex.exec(line)) !== null) {
    const [full, comment, str, literal, num, word, symbol] = match;
    const key = `js-${match.index}`;

    if (comment) {
      parts.push(<span key={key} className="code-tok-comment">{comment}</span>);
    } else if (str) {
      parts.push(<span key={key} className="code-tok-string">{str}</span>);
    } else if (literal) {
      parts.push(<span key={key} className="code-tok-literal">{literal}</span>);
    } else if (num) {
      parts.push(<span key={key} className="code-tok-number">{num}</span>);
    } else if (word && JS_KEYWORDS.has(word)) {
      parts.push(<span key={key} className="code-tok-keyword">{word}</span>);
    } else if (word) {
      parts.push(word);
    } else if (symbol) {
      parts.push(symbol);
    } else {
      parts.push(full);
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < line.length) {
    parts.push(line.slice(lastIndex));
  }
  return parts;
}

export function CodeBlock({
  language,
  code,
}: {
  language: string;
  code: string;
}) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);

  const handleCopy = (e: MouseEvent) => {
    e.stopPropagation();
    navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const langNormalized = (language || "").trim().toLowerCase();
  const displayLang = langNormalized
    ? langNormalized.toUpperCase()
    : "CODE";

  const lines = useMemo(() => code.split(/\r?\n/), [code]);

  return (
    <div className="rich-code-card" dir="ltr">
      <div className="rich-code-header">
        <div className="rich-code-badge">
          <CodeIcon size={12} />
          <span>{displayLang}</span>
        </div>
        <button
          type="button"
          className={`rich-code-copy-btn ${copied ? "is-copied" : ""}`}
          onClick={handleCopy}
          title={copied ? t(($) => $.richEditor.copiedTooltip) : t(($) => $.richEditor.copyToClipboard)}
          aria-label={copied ? t(($) => $.common.copied) : t(($) => $.richEditor.copyToClipboard)}
        >
          {copied ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
          <span>{copied ? t(($) => $.common.copied) : t(($) => $.richEditor.copy)}</span>
        </button>
      </div>
      <pre className="rich-code-pre">
        <code>
          {lines.map((line, idx) => {
            let renderedLine: ReactNode[] | string = line;
            if (langNormalized === "sql") {
              renderedLine = highlightSqlLine(line);
            } else if (langNormalized === "json") {
              renderedLine = highlightJsonLine(line);
            } else if (
              langNormalized === "javascript" ||
              langNormalized === "js" ||
              langNormalized === "typescript" ||
              langNormalized === "ts"
            ) {
              renderedLine = highlightJsLine(line);
            }
            return (
              <span key={idx} className="rich-code-line">
                {renderedLine}
                {idx < lines.length - 1 && "\n"}
              </span>
            );
          })}
        </code>
      </pre>
    </div>
  );
}

// ============================================================================
// Inline Markdown & Links Tokenizer
// ============================================================================

export function renderInlineContent(text: string): ReactNode[] {
  // Regex to match:
  // 1. Markdown link: \[([^\]]+)\]\((https?:\/\/[^\s)]+)\)
  // 2. Raw URL: (https?:\/\/[^\s<]+[^<.,:;"')\]\s])
  // 3. Inline code: `([^`]+)`
  // 4. Bold: \*\*([^*]+)\*\*
  const regex =
    /(\[([^\]]+)\]\((https?:\/\/[^\s)]+)\))|(https?:\/\/[^\s<]+[^<.,:;"')\]\s])|(`([^`]+)`)|(\*\*([^*]+)\*\*)/g;

  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.substring(lastIndex, match.index));
    }

    const key = `inline-${match.index}`;

    if (match[1]) {
      // Markdown link: [text](url)
      const linkText = match[2];
      const linkUrl = match[3];
      nodes.push(
        <a
          key={key}
          href={linkUrl}
          target="_blank"
          rel="noreferrer"
          className="rich-description-link"
          onClick={(e) => e.stopPropagation()}
          title={linkUrl}
          dir="ltr"
        >
          <span>{linkText}</span>
          <ExternalLinkIcon size={11} className="rich-link-icon" />
        </a>
      );
    } else if (match[4]) {
      // Raw URL: https://...
      const rawUrl = match[4];
      nodes.push(
        <a
          key={key}
          href={rawUrl}
          target="_blank"
          rel="noreferrer"
          className="rich-description-link"
          onClick={(e) => e.stopPropagation()}
          title={rawUrl}
          dir="ltr"
        >
          <span>{rawUrl}</span>
          <ExternalLinkIcon size={11} className="rich-link-icon" />
        </a>
      );
    } else if (match[5]) {
      // Inline code: `code`
      const inlineCode = match[6];
      nodes.push(
        <code key={key} className="rich-inline-code" dir="ltr">
          {inlineCode}
        </code>
      );
    } else if (match[7]) {
      // Bold: **text**
      const boldText = match[8];
      nodes.push(<strong key={key}>{boldText}</strong>);
    }

    lastIndex = regex.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.substring(lastIndex));
  }

  return nodes;
}

// ============================================================================
// Formatted Description View (Presentation)
// ============================================================================

export type Block =
  | { type: "code"; language: string; content: string }
  | { type: "paragraph"; content: string; direction: "rtl" | "ltr" };

export function markdownToJiraCodeBlocks(markdown: string): string {
  const lines = markdown.split(/\r?\n/);
  const out: string[] = [];
  let inCode = false;

  for (const line of lines) {
    const trimmedStart = line.trimStart();
    if (!inCode) {
      if (trimmedStart.startsWith("```")) {
        inCode = true;
        const lang = trimmedStart.slice(3).trim().toLowerCase();
        let normalizedLang = lang;
        if (lang === "js" || lang === "ts") normalizedLang = "javascript";
        else if (lang === "py") normalizedLang = "python";
        else if (lang === "sh" || lang === "shell" || lang === "zsh") normalizedLang = "bash";
        else if (lang === "yml") normalizedLang = "yaml";
        else if (lang === "golang") normalizedLang = "go";

        out.push(normalizedLang ? `{code:${normalizedLang}}` : "{code}");
      } else {
        out.push(line);
      }
    } else {
      if (trimmedStart.startsWith("```")) {
        inCode = false;
        out.push("{code}");
      } else {
        out.push(line);
      }
    }
  }

  if (inCode) {
    out.push("{code}");
  }

  return out.join("\n");
}

export function jiraCodeBlocksToMarkdown(text: string): string {
  const lines = text.split(/\r?\n/);
  const out: string[] = [];
  let inCode = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!inCode) {
      if (trimmed.startsWith("{code") && trimmed.endsWith("}")) {
        inCode = true;
        const inner = trimmed.slice(5, -1);
        const lang = inner
          .split("|")[0]
          .replace(/^[:=]/, "")
          .replace(/^language=/, "")
          .trim();
        out.push(lang ? `\`\`\`${lang}` : "```");
      } else {
        out.push(line);
      }
    } else {
      if (trimmed === "{code}" || trimmed.startsWith("{code}")) {
        inCode = false;
        out.push("```");
      } else {
        out.push(line);
      }
    }
  }

  if (inCode) {
    out.push("```");
  }

  return out.join("\n");
}

export function parseDescriptionBlocks(markdown: string): Block[] {
  const blocks: Block[] = [];
  const lines = markdown.split(/\r?\n/);
  let inCode = false;
  let codeLang = "";
  let codeLines: string[] = [];
  let currentParagraph: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    const isMdFence = trimmed.startsWith("```");
    const isJiraCodeOpen = !inCode && trimmed.startsWith("{code") && trimmed.endsWith("}");
    const isJiraCodeClose = inCode && (trimmed === "{code}" || trimmed.startsWith("{code}"));

    if (!inCode && (isMdFence || isJiraCodeOpen)) {
      if (currentParagraph.length > 0) {
        const pText = currentParagraph.join("\n");
        blocks.push({
          type: "paragraph",
          content: pText,
          direction: detectTextDirection(pText),
        });
        currentParagraph = [];
      }
      inCode = true;
      if (isMdFence) {
        codeLang = trimmed.slice(3).trim();
      } else {
        const inner = trimmed.slice(5, -1);
        codeLang = inner
          .split("|")[0]
          .replace(/^[:=]/, "")
          .replace(/^language=/, "")
          .trim();
      }
      codeLines = [];
      continue;
    }

    if (inCode && (isMdFence || isJiraCodeClose)) {
      blocks.push({
        type: "code",
        language: codeLang.toLowerCase(),
        content: codeLines.join("\n"),
      });
      inCode = false;
      codeLang = "";
      codeLines = [];
      continue;
    }

    if (inCode) {
      codeLines.push(line);
      continue;
    }

    if (line.trim() === "") {
      if (currentParagraph.length > 0) {
        const pText = currentParagraph.join("\n");
        blocks.push({
          type: "paragraph",
          content: pText,
          direction: detectTextDirection(pText),
        });
        currentParagraph = [];
      }
      continue;
    }

    currentParagraph.push(line);
  }

  if (inCode) {
    blocks.push({
      type: "code",
      language: codeLang,
      content: codeLines.join("\n"),
    });
  } else if (currentParagraph.length > 0) {
    const pText = currentParagraph.join("\n");
    blocks.push({
      type: "paragraph",
      content: pText,
      direction: detectTextDirection(pText),
    });
  }

  return blocks;
}

export function FormattedDescriptionView({
  content,
  className = "",
  direction = "auto",
}: {
  content?: string | null;
  className?: string;
  direction?: "auto" | "rtl" | "ltr";
}) {
  const text = (content || "").trim();

  const blocks = useMemo(() => {
    if (!text) return [];
    return parseDescriptionBlocks(text);
  }, [text]);

  if (!text) return null;

  return (
    <div className={`rich-description-view ${className}`}>
      {blocks.map((block, idx) => {
        if (block.type === "code") {
          return (
            <CodeBlock
              key={idx}
              language={block.language}
              code={block.content}
            />
          );
        }

        const lines = block.content.split(/\r?\n/);

        return (
          <div
            key={idx}
            className="rich-description-paragraph"
            dir={direction === "auto" ? "auto" : direction}
          >
            {lines.map((line, lineIdx) => {
              if (!line.trim()) {
                return (
                  <div
                    key={lineIdx}
                    className="rich-desc-line-empty"
                    aria-hidden="true"
                  />
                );
              }
              const lineDir =
                direction === "auto" ? detectTextDirection(line) : direction;
              return (
                <div
                  key={lineIdx}
                  className={`rich-desc-line ${
                    lineDir === "rtl" ? "is-rtl" : "is-ltr"
                  }`}
                  dir={lineDir}
                >
                  {renderInlineContent(line)}
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

// ============================================================================
// Rich Description Editor (Enhanced Textarea with Toolbar & Direction)
// ============================================================================

export type RichDescriptionEditorProps = {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  rows?: number;
  minHeight?: string;
  id?: string;
  autoFocus?: boolean;
  className?: string;
};

export function RichDescriptionEditor({
  value,
  onChange,
  placeholder,
  rows = 6,
  minHeight,
  id,
  autoFocus,
  className = "",
}: RichDescriptionEditorProps) {
  const { t } = useI18n();
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const [direction, setDirection] = useState<"auto" | "rtl" | "ltr">("auto");
  const [showCodeMenu, setShowCodeMenu] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fullscreenTextareaRef = useRef<HTMLTextAreaElement>(null);

  // When direction is "auto", pass native "auto" to textarea so browser
  // handles line-by-line / paragraph-by-paragraph bidi with unicode-bidi: plaintext
  const textareaDir = direction === "auto" ? "auto" : direction;

  useEffect(() => {
    if (!isExpanded) return;
    const handleGlobalKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsExpanded(false);
      }
    };
    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => window.removeEventListener("keydown", handleGlobalKeyDown);
  }, [isExpanded]);

  const insertSnippet = (before: string, after: string = "", defaultText: string = "") => {
    const el = isExpanded ? fullscreenTextareaRef.current : textareaRef.current;
    if (!el) {
      onChange(value + before + defaultText + after);
      return;
    }

    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = value.substring(start, end);
    const middle = selected || defaultText;

    const nextValue =
      value.substring(0, start) + before + middle + after + value.substring(end);

    onChange(nextValue);

    setTimeout(() => {
      el.focus();
      const newCursorPos = start + before.length + middle.length;
      el.setSelectionRange(
        selected ? newCursorPos : start + before.length,
        selected ? newCursorPos : start + before.length + defaultText.length
      );
    }, 0);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Tab") {
      e.preventDefault();
      insertSnippet("  ", "");
    }
  };

  const renderEditorUI = (fullscreen: boolean) => (
    <div className={`rich-editor-wrapper ${fullscreen ? "is-fullscreen" : ""} ${className}`}>
      {/* Editor Toolbar */}
      <div className="rich-editor-toolbar">
        <div className="rich-editor-toolbar-group">
          {/* Alignment / Direction Controls */}
          <div className="rich-editor-dir-buttons">
            <button
              type="button"
              className={`rich-tb-btn ${direction === "auto" ? "is-active" : ""}`}
              onClick={() => setDirection("auto")}
              title={t(($) => $.richEditor.directionAutoTitle)}
            >
              <span>{t(($) => $.richEditor.directionAuto)}</span>
            </button>
            <button
              type="button"
              className={`rich-tb-btn ${direction === "rtl" ? "is-active" : ""}`}
              onClick={() => setDirection("rtl")}
              title={t(($) => $.richEditor.directionRtlTitle)}
              aria-label={t(($) => $.richEditor.directionRtl)}
            >
              <AlignRightIcon size={13} />
              <span>RTL</span>
            </button>
            <button
              type="button"
              className={`rich-tb-btn ${direction === "ltr" ? "is-active" : ""}`}
              onClick={() => setDirection("ltr")}
              title={t(($) => $.richEditor.directionLtrTitle)}
              aria-label={t(($) => $.richEditor.directionLtr)}
            >
              <AlignLeftIcon size={13} />
              <span>LTR</span>
            </button>
          </div>

          <span className="rich-tb-sep" aria-hidden="true" />

          {/* Code Block Presets Dropdown/Buttons */}
          <div className="rich-code-menu-container">
            <button
              type="button"
              className="rich-tb-btn"
              onClick={() => setShowCodeMenu((v) => !v)}
              title={t(($) => $.richEditor.insertCodeBlock)}
            >
              <CodeIcon size={13} />
              <span>{t(($) => $.richEditor.code)}</span>
            </button>

            {showCodeMenu && (
              <div
                className="rich-code-menu-dropdown"
                onClick={() => setShowCodeMenu(false)}
              >
                <button
                  type="button"
                  className="rich-code-menu-item"
                  onClick={() => insertSnippet("```sql\n", "\n```", "SELECT * FROM table;")}
                >
                  <span className="code-menu-lang">SQL</span>
                  <span className="code-menu-desc">{t(($) => $.richEditor.codeSql)}</span>
                </button>
                <button
                  type="button"
                  className="rich-code-menu-item"
                  onClick={() => insertSnippet("```json\n", "\n```", '{\n  "key": "value"\n}')}
                >
                  <span className="code-menu-lang">JSON</span>
                  <span className="code-menu-desc">{t(($) => $.richEditor.codeJson)}</span>
                </button>
                <button
                  type="button"
                  className="rich-code-menu-item"
                  onClick={() => insertSnippet("```javascript\n", "\n```", "const x = 1;")}
                >
                  <span className="code-menu-lang">JS</span>
                  <span className="code-menu-desc">{t(($) => $.richEditor.codeJs)}</span>
                </button>
                <button
                  type="button"
                  className="rich-code-menu-item"
                  onClick={() => insertSnippet("```bash\n", "\n```", "npm run dev")}
                >
                  <span className="code-menu-lang">BASH</span>
                  <span className="code-menu-desc">{t(($) => $.richEditor.codeShell)}</span>
                </button>
                <button
                  type="button"
                  className="rich-code-menu-item"
                  onClick={() => insertSnippet("```\n", "\n```", "code")}
                >
                  <span className="code-menu-lang">CODE</span>
                  <span className="code-menu-desc">{t(($) => $.richEditor.codePlain)}</span>
                </button>
                <button
                  type="button"
                  className="rich-code-menu-item"
                  onClick={() => insertSnippet("`", "`", "code")}
                >
                  <span className="code-menu-lang">`...`</span>
                  <span className="code-menu-desc">{t(($) => $.richEditor.codeInline)}</span>
                </button>
              </div>
            )}
          </div>

          {/* Link Button */}
          <button
            type="button"
            className="rich-tb-btn"
            onClick={() => insertSnippet("[", "](https://...)", t(($) => $.richEditor.linkTitlePlaceholder))}
            title={t(($) => $.richEditor.insertLink)}
          >
            <LinkIcon size={12} />
            <span>{t(($) => $.richEditor.link)}</span>
          </button>
        </div>

        {/* View / Edit Mode Tabs & Fullscreen Toggle */}
        <div className="rich-editor-toolbar-group">
          <div className="rich-editor-mode-tabs">
            <button
              type="button"
              className={`rich-mode-tab ${mode === "edit" ? "is-active" : ""}`}
              onClick={() => setMode("edit")}
            >
              {t(($) => $.common.edit)}
            </button>
            <button
              type="button"
              className={`rich-mode-tab ${mode === "preview" ? "is-active" : ""}`}
              onClick={() => setMode("preview")}
            >
              {t(($) => $.richEditor.preview)}
            </button>
          </div>

          <button
            type="button"
            className={`rich-tb-btn rich-tb-expand-btn ${isExpanded ? "is-active" : ""}`}
            onClick={() => setIsExpanded((v) => !v)}
            title={fullscreen ? t(($) => $.richEditor.collapseTitle) : t(($) => $.richEditor.expandTitle)}
            aria-label={fullscreen ? t(($) => $.richEditor.collapse) : t(($) => $.richEditor.fullscreen)}
          >
            {fullscreen ? <Minimize2Icon size={13} /> : <Maximize2Icon size={13} />}
            <span>{fullscreen ? t(($) => $.richEditor.collapse) : t(($) => $.richEditor.fullscreen)}</span>
          </button>
        </div>
      </div>

      {/* Content Area: Textarea or Live Preview */}
      {mode === "edit" ? (
        <div className="rich-textarea-container">
          <textarea
            ref={fullscreen ? fullscreenTextareaRef : textareaRef}
            id={fullscreen ? `${id || "desc"}-fullscreen` : id}
            rows={fullscreen ? 20 : rows}
            dir={textareaDir}
            className="rich-textarea"
            style={fullscreen ? undefined : minHeight ? { minHeight } : undefined}
            placeholder={placeholder ?? t(($) => $.richEditor.placeholder)}
            value={value}
            onChange={(e: ChangeEvent<HTMLTextAreaElement>) => onChange(e.target.value)}
            onKeyDown={handleKeyDown}
            autoFocus={fullscreen || autoFocus}
          />
        </div>
      ) : (
        <div
          className="rich-preview-container"
          style={fullscreen ? undefined : minHeight ? { minHeight } : undefined}
        >
          {value.trim() ? (
            <FormattedDescriptionView content={value} direction={direction} />
          ) : (
            <span className="rich-preview-empty">{t(($) => $.richEditor.previewEmpty)}</span>
          )}
        </div>
      )}
    </div>
  );

  return (
    <>
      {renderEditorUI(false)}

      {isExpanded && (
        <div
          className="rich-editor-modal-backdrop"
          onClick={() => setIsExpanded(false)}
        >
          <div
            className="rich-editor-modal-dialog"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label={t(($) => $.richEditor.fullscreenAria)}
          >
            <div className="rich-editor-modal-header">
              <div className="rich-editor-modal-title">
                <CodeIcon size={14} />
                <span>{t(($) => $.richEditor.fullscreenTitle)}</span>
                <span className="rich-editor-modal-hint">{t(($) => $.richEditor.fullscreenHint)}</span>
              </div>
              <button
                type="button"
                className="rich-editor-modal-close"
                onClick={() => setIsExpanded(false)}
                title={t(($) => $.richEditor.exitFullscreenTitle)}
              >
                <Minimize2Icon size={13} />
                <span>{t(($) => $.richEditor.collapse)}</span>
              </button>
            </div>
            <div className="rich-editor-modal-body">
              {renderEditorUI(true)}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
