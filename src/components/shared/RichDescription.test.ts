import { describe, expect, it } from "vitest";
import {
  detectTextDirection,
  highlightJsonLine,
  highlightSqlLine,
  highlightJsLine,
  parseDescriptionBlocks,
  renderInlineContent,
  FormattedDescriptionView,
  markdownToJiraCodeBlocks,
  jiraCodeBlocksToMarkdown,
} from "./RichDescription";
import { createElement, isValidElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

describe("RichDescription", () => {
  describe("detectTextDirection", () => {
    it("detects RTL for Persian text", () => {
      expect(detectTextDirection("این یک تست است")).toBe("rtl");
      expect(detectTextDirection("سلام دنیا")).toBe("rtl");
    });

    it("detects LTR for English text", () => {
      expect(detectTextDirection("Hello world")).toBe("ltr");
      expect(detectTextDirection("SELECT * FROM users")).toBe("ltr");
      expect(detectTextDirection('{"user": "omid"}')).toBe("ltr");
    });

    it("detects RTL when starting with Persian even if contains English", () => {
      expect(detectTextDirection("سلام بر همه developers")).toBe("rtl");
    });

    it("detects LTR when starting with English even if contains Persian later", () => {
      expect(detectTextDirection("Task name: انجام کار")).toBe("ltr");
    });
  });

  describe("highlightJsonLine", () => {
    it("preserves complete string tokens and does not truncate to single characters", () => {
      const line = '  "mobile": "09120000000",';
      const parts = highlightJsonLine(line);
      // Key should be '"mobile"' and value should be '"09120000000"'
      const keyElem = parts.find(
        (p) => isValidElement(p) && (p.props as { className?: string }).className === "code-tok-key"
      );
      const strElem = parts.find(
        (p) => isValidElement(p) && (p.props as { className?: string }).className === "code-tok-string"
      );

      expect(isValidElement(keyElem)).toBe(true);
      expect((keyElem as any).props.children).toBe('"mobile"');

      expect(isValidElement(strElem)).toBe(true);
      expect((strElem as any).props.children).toBe('"09120000000"');
    });

    it("correctly highlights Persian string values in JSON", () => {
      const line = '  "first_name": "علی",';
      const parts = highlightJsonLine(line);
      const strElem = parts.find(
        (p) => isValidElement(p) && (p.props as { className?: string }).className === "code-tok-string"
      );
      expect(isValidElement(strElem)).toBe(true);
      expect((strElem as any).props.children).toBe('"علی"');
    });

    it("correctly highlights boolean, null, and numbers", () => {
      const line = '  "active": true, "count": 42, "data": null';
      const parts = highlightJsonLine(line);
      const litElems = parts.filter(
        (p) => isValidElement(p) && (p.props as { className?: string }).className === "code-tok-literal"
      );
      const numElem = parts.find(
        (p) => isValidElement(p) && (p.props as { className?: string }).className === "code-tok-number"
      );
      expect(litElems).toHaveLength(2);
      expect((litElems[0] as any).props.children).toBe("true");
      expect((litElems[1] as any).props.children).toBe("null");
      expect(isValidElement(numElem)).toBe(true);
      expect((numElem as any).props.children).toBe("42");
    });
  });

  describe("highlightSqlLine", () => {
    it("highlights SQL keywords, numbers and comments", () => {
      const line = "SELECT id, name FROM users WHERE id = 10 -- comment";
      const parts = highlightSqlLine(line);
      const kwElems = parts.filter(
        (p) => isValidElement(p) && (p.props as { className?: string }).className === "code-tok-keyword"
      );
      const numElem = parts.find(
        (p) => isValidElement(p) && (p.props as { className?: string }).className === "code-tok-number"
      );
      const commentElem = parts.find(
        (p) => isValidElement(p) && (p.props as { className?: string }).className === "code-tok-comment"
      );

      expect(kwElems.map((e: any) => e.props.children)).toEqual(["SELECT", "FROM", "WHERE"]);
      expect((numElem as any).props.children).toBe("10");
      expect((commentElem as any).props.children).toBe("-- comment");
    });
  });

  describe("highlightJsLine", () => {
    it("highlights JS keywords, strings and variables", () => {
      const line = 'const message = "سلام";';
      const parts = highlightJsLine(line);
      const kwElem = parts.find(
        (p) => isValidElement(p) && (p.props as { className?: string }).className === "code-tok-keyword"
      );
      const strElem = parts.find(
        (p) => isValidElement(p) && (p.props as { className?: string }).className === "code-tok-string"
      );

      expect((kwElem as any).props.children).toBe("const");
      expect((strElem as any).props.children).toBe('"سلام"');
    });
  });

  describe("parseDescriptionBlocks", () => {
    it("parses plain paragraphs with correct direction", () => {
      const input = "این پاراگراف اول است.\n\nThis is paragraph two.";
      const blocks = parseDescriptionBlocks(input);
      expect(blocks).toHaveLength(2);
      expect(blocks[0]).toEqual({
        type: "paragraph",
        content: "این پاراگراف اول است.",
        direction: "rtl",
      });
      expect(blocks[1]).toEqual({
        type: "paragraph",
        content: "This is paragraph two.",
        direction: "ltr",
      });
    });

    it("parses fenced code blocks for SQL and JSON", () => {
      const input = `این یک کوئری اس‌کیو‌ال است:
\`\`\`sql
select * from users;
\`\`\`
و نمونه جی‌سان:
\`\`\`json
{"user":"omid"}
\`\`\``;
      const blocks = parseDescriptionBlocks(input);
      expect(blocks).toHaveLength(4);
      expect(blocks[0].type).toBe("paragraph");
      expect(blocks[1]).toEqual({
        type: "code",
        language: "sql",
        content: "select * from users;",
      });
      expect(blocks[2].type).toBe("paragraph");
      expect(blocks[3]).toEqual({
        type: "code",
        language: "json",
        content: '{"user":"omid"}',
      });
    });

    it("handles code block without language", () => {
      const input = `\`\`\`\nconsole.log(123);\n\`\`\``;
      const blocks = parseDescriptionBlocks(input);
      expect(blocks).toHaveLength(1);
      expect(blocks[0]).toEqual({
        type: "code",
        language: "",
        content: "console.log(123);",
      });
    });

    it("parses Jira code blocks {code:sql} and {code}", () => {
      const input = `متن:\n{code:sql}\nSELECT * FROM users;\n{code}\n{code}\nplain\n{code}`;
      const blocks = parseDescriptionBlocks(input);
      expect(blocks).toHaveLength(3);
      expect(blocks[0].type).toBe("paragraph");
      expect(blocks[1]).toEqual({
        type: "code",
        language: "sql",
        content: "SELECT * FROM users;",
      });
      expect(blocks[2]).toEqual({
        type: "code",
        language: "",
        content: "plain",
      });
    });
  });

  describe("Jira Code Block Conversions", () => {
    it("converts markdown code blocks to Jira code blocks", () => {
      const md = `این یک تست است:
\`\`\`sql
SELECT * FROM users WHERE active = 1;
\`\`\`
نمونه جی‌سان:
\`\`\`json
{"user": "omid"}
\`\`\``;
      const expected = `این یک تست است:
{code:sql}
SELECT * FROM users WHERE active = 1;
{code}
نمونه جی‌سان:
{code:json}
{"user": "omid"}
{code}`;
      expect(markdownToJiraCodeBlocks(md)).toBe(expected);
    });

    it("converts Jira code blocks to markdown code blocks", () => {
      const jira = `{code:sql}
SELECT * FROM users;
{code}`;
      const expected = `\`\`\`sql
SELECT * FROM users;
\`\`\``;
      expect(jiraCodeBlocksToMarkdown(jira)).toBe(expected);
    });
  });

  describe("renderInlineContent", () => {
    it("renders plain text without changes", () => {
      const nodes = renderInlineContent("یک متن ساده");
      expect(nodes).toEqual(["یک متن ساده"]);
    });

    it("tokenizes auto-detected raw URLs", () => {
      const nodes = renderInlineContent("لینک سایت https://example.com اینجاست.");
      expect(nodes).toHaveLength(3);
      expect(nodes[0]).toBe("لینک سایت ");
      expect(typeof nodes[1]).toBe("object"); // React element
      expect(nodes[2]).toBe(" اینجاست.");
    });

    it("tokenizes markdown links", () => {
      const nodes = renderInlineContent("به [سایت نمونه](https://example.com) سر بزنید.");
      expect(nodes).toHaveLength(3);
      expect(nodes[0]).toBe("به ");
      expect(typeof nodes[1]).toBe("object"); // React element
      expect(nodes[2]).toBe(" سر بزنید.");
    });

    it("tokenizes inline code", () => {
      const nodes = renderInlineContent("دستور `git status` را اجرا کنید.");
      expect(nodes).toHaveLength(3);
      expect(nodes[0]).toBe("دستور ");
      expect(typeof nodes[1]).toBe("object"); // React element
      expect(nodes[2]).toBe(" را اجرا کنید.");
    });
  });

  describe("Line-by-line direction detection", () => {
    it("correctly detects direction for mixed bullet points and headers", () => {
      expect(detectTextDirection("- تسک فارسی")).toBe("rtl");
      expect(detectTextDirection("- English task")).toBe("ltr");
      expect(detectTextDirection("1. مرحله اول")).toBe("rtl");
      expect(detectTextDirection("2. Step two")).toBe("ltr");
      expect(detectTextDirection("curl -X POST https://api.example.com")).toBe("ltr");
      expect(detectTextDirection("خطا: ۴۰۴")).toBe("rtl");
    });

    it("renders FormattedDescriptionView with per-line RTL and LTR direction elements", () => {
      const content = "این خط اول فارسی است.\nThis is second line in English.\nخط سوم مجدداً فارسی.";
      const html = renderToStaticMarkup(createElement(FormattedDescriptionView, { content }));
      
      expect(html).toContain('class="rich-desc-line is-rtl" dir="rtl">این خط اول فارسی است.</div>');
      expect(html).toContain('class="rich-desc-line is-ltr" dir="ltr">This is second line in English.</div>');
      expect(html).toContain('class="rich-desc-line is-rtl" dir="rtl">خط سوم مجدداً فارسی.</div>');
    });
  });
});
