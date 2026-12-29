import { lexer, type Token, type Tokens } from "marked";
import { Fragment, useMemo, type MouseEvent, type ReactNode } from "react";
import { proseDirection, type DirectionChoice, type TextDirection } from "../../lib/textDirection";
import { CodeBlock } from "../shared/RichDescription";

type MarkdownViewProps = {
  text: string;
  direction?: DirectionChoice;
  /** A single line break starts a new line, as people expect in notes. */
  breaks?: boolean;
};

type Context = {
  /** Direction of this block, given the one of the block around it. */
  directionOf: (source: string, around: TextDirection) => TextDirection;
};

const FRONT_MATTER = /^---\n([\s\S]*?)\n---(?:\n|$)/;

/**
 * Markdown as React elements; HTML in the file is never run. Each paragraph,
 * heading, list, quote, and table gets its own direction, so a document can
 * mix Persian and English. Code always reads left to right.
 */
export function MarkdownView({ text, direction = "auto", breaks = false }: MarkdownViewProps) {
  const { tokens, frontMatter, base } = useMemo(() => {
    const source = text.replace(/\r\n/g, "\n");
    const front = FRONT_MATTER.exec(source);
    return {
      frontMatter: front?.[1],
      tokens: lexer(front ? source.slice(front[0].length) : source, { gfm: true, breaks }),
      base: proseDirection(source) ?? "ltr",
    };
  }, [text, breaks]);

  const context: Context = {
    directionOf: (source, around) => (direction === "auto" ? (proseDirection(source) ?? around) : direction),
  };
  const dir = direction === "auto" ? base : direction;

  return (
    <div className="md-view" dir={dir}>
      {frontMatter && <CodeBlock language="yaml" code={frontMatter} />}
      {renderBlocks(tokens, dir, context)}
    </div>
  );
}

function renderBlocks(tokens: Token[], around: TextDirection, context: Context): ReactNode[] {
  return tokens.map((token, key) => <Fragment key={key}>{renderBlock(token, around, context)}</Fragment>);
}

function renderBlock(token: Token, around: TextDirection, context: Context): ReactNode {
  switch (token.type) {
    case "heading": {
      const { depth, text, tokens } = token as Tokens.Heading;
      const Heading = `h${depth}` as "h1";
      return (
        <Heading dir={context.directionOf(text, around)} data-anchor={anchorOf(plainText(tokens))}>
          {renderInline(tokens)}
        </Heading>
      );
    }
    case "paragraph":
      return <p dir={context.directionOf(token.raw, around)}>{renderInline((token as Tokens.Paragraph).tokens)}</p>;
    // The text of a list item without blank lines around it.
    case "text": {
      const { tokens, text } = token as Tokens.Text;
      return tokens ? renderInline(tokens) : decode(text);
    }
    case "code": {
      const { lang, text } = token as Tokens.Code;
      return <CodeBlock language={(lang ?? "").split(/\s/)[0]} code={text} />;
    }
    case "blockquote": {
      const dir = context.directionOf(token.raw, around);
      return <blockquote dir={dir}>{renderBlocks((token as Tokens.Blockquote).tokens, dir, context)}</blockquote>;
    }
    case "list":
      return renderList(token as Tokens.List, around, context);
    case "table":
      return renderTable(token as Tokens.Table, around, context);
    case "hr":
      return <hr />;
    case "html": {
      // Tags such as <div dir="rtl"> only wrap other blocks; show what they hold.
      const text = withoutTags(token.raw);
      return text ? <p dir={context.directionOf(text, around)}>{decode(text)}</p> : null;
    }
    default:
      return null;
  }
}

/** One direction for the whole list, so its markers stay on one side. */
function renderList(list: Tokens.List, around: TextDirection, context: Context): ReactNode {
  const dir = context.directionOf(list.raw, around);
  const items = list.items.map((item, key) => (
    <li key={key} className={item.task ? "is-task" : undefined}>
      {item.task && <input type="checkbox" checked={Boolean(item.checked)} readOnly disabled />}
      {item.task ? <div>{renderBlocks(item.tokens, dir, context)}</div> : renderBlocks(item.tokens, dir, context)}
    </li>
  ));
  return list.ordered ? (
    <ol dir={dir} start={Number(list.start) || 1}>
      {items}
    </ol>
  ) : (
    <ul dir={dir}>{items}</ul>
  );
}

/** The table's direction orders its columns; each cell's text keeps its own. */
function renderTable(table: Tokens.Table, around: TextDirection, context: Context): ReactNode {
  const dir = context.directionOf(table.raw, around);
  const side = dir === "rtl" ? "right" : "left";
  const cell = (data: Tokens.TableCell, key: number) => {
    const Cell = data.header ? "th" : "td";
    return (
      <Cell key={key} dir={context.directionOf(data.text, dir)} style={{ textAlign: data.align ?? side }}>
        {renderInline(data.tokens)}
      </Cell>
    );
  };
  return (
    <div className="md-table" dir={dir}>
      <table>
        <thead>
          <tr>{table.header.map(cell)}</tr>
        </thead>
        <tbody>
          {table.rows.map((row, key) => (
            <tr key={key}>{row.map(cell)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function renderInline(tokens: Token[] = []): ReactNode[] {
  return tokens.map((token, key) => <Fragment key={key}>{renderInlineToken(token)}</Fragment>);
}

function renderInlineToken(token: Token): ReactNode {
  switch (token.type) {
    case "text":
      return decode((token as Tokens.Text).text);
    case "escape":
      return (token as Tokens.Escape).text;
    case "strong":
      return <strong>{renderInline(token.tokens)}</strong>;
    case "em":
      return <em>{renderInline(token.tokens)}</em>;
    case "del":
      return <del>{renderInline(token.tokens)}</del>;
    case "codespan":
      return (
        <code className="rich-inline-code" dir="ltr">
          {(token as Tokens.Codespan).text}
        </code>
      );
    case "br":
      return <br />;
    case "link": {
      const { href, tokens } = token as Tokens.Link;
      return renderLink(href, renderInline(tokens));
    }
    case "image": {
      // Pictures are not loaded: a remote one would tell its server who reads the file.
      const { href, text } = token as Tokens.Image;
      return renderLink(href, text || href);
    }
    case "html":
      return /^<br\s*\/?>/i.test(token.raw) ? <br /> : null;
    default:
      return null;
  }
}

function renderLink(href: string, children: ReactNode): ReactNode {
  if (/^(https?:|mailto:)/i.test(href)) {
    return (
      <a className="rich-description-link" href={href} target="_blank" rel="noreferrer" title={href} dir="auto">
        {children}
      </a>
    );
  }
  if (href.startsWith("#")) {
    return (
      <a className="rich-description-link" href={href} dir="auto" onClick={(event) => scrollToHeading(event, href.slice(1))}>
        {children}
      </a>
    );
  }
  return (
    <span className="md-local-link" title={href} dir="auto">
      {children}
    </span>
  );
}

/** Heading ids as GitHub makes them, which tables of contents link to. */
function anchorOf(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}‌ _-]/gu, "")
    .replace(/ /g, "-");
}

function scrollToHeading(event: MouseEvent<HTMLElement>, hash: string) {
  // The app has no page addresses; following the link would leave the screen.
  event.preventDefault();
  let anchor = hash;
  try {
    anchor = decodeURIComponent(hash);
  } catch {
    // Not percent-encoded: use it as written.
  }
  const headings = event.currentTarget.closest(".md-view")?.querySelectorAll<HTMLElement>("[data-anchor]") ?? [];
  [...headings].find((heading) => heading.dataset.anchor === anchor.toLowerCase())?.scrollIntoView({ block: "start" });
}

function plainText(tokens: Token[] = []): string {
  return tokens.map((token) => ("tokens" in token && token.tokens ? plainText(token.tokens) : "text" in token ? String(token.text) : "")).join("");
}

function withoutTags(html: string): string {
  return html
    .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
    .replace(/<(script|style)\b[\s\S]*?(?:<\/\1>|$)/gi, "")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .trim();
}

/** `&zwnj;` and other entities as characters. */
function decode(text: string): string {
  return text.replace(/&(?:#\d+|#x[\da-f]+|[a-z][\da-z]*);/gi, (entity) => new DOMParser().parseFromString(entity, "text/html").documentElement.textContent || entity);
}
