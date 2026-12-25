// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { attachmentKind, isPreviewableImage, normalizeContentId, sanitizeMailHtml } from "./mail-html";

/** The body of the sanitized document, parsed back for assertions. */
function bodyOf(documentHtml: string): HTMLElement {
  return new DOMParser().parseFromString(documentHtml, "text/html").body;
}

describe("sanitizeMailHtml", () => {
  it("keeps the sender's styles", () => {
    const { document } = sanitizeMailHtml(`
      <html><head><style>.hero { color: rebeccapurple; font-size: 22px; }</style></head>
      <body style="background-color: whitesmoke" bgcolor="whitesmoke">
        <table width="600"><tr><td class="hero" style="padding: 12px; font-weight: bold">Hi</td></tr></table>
      </body></html>`);
    expect(document).toContain(".hero { color: rebeccapurple; font-size: 22px; }");
    expect(document).toMatch(/<body style="background-color: whitesmoke" bgcolor="whitesmoke" dir="auto">/);
    const cell = bodyOf(document).querySelector("td.hero");
    expect(cell?.getAttribute("style")).toBe("padding: 12px; font-weight: bold");
    expect(bodyOf(document).querySelector("table")?.getAttribute("width")).toBe("600");
  });

  it("removes scripts, event handlers, forms and embedded frames", () => {
    const { document } = sanitizeMailHtml(`
      <p onclick="steal()" onmouseover="x()">Text</p>
      <script>alert(1)</script>
      <iframe src="https://evil.test"></iframe>
      <object data="x.swf"></object>
      <form action="https://evil.test"><input name="password"><span>Inside</span></form>
      <a href="javascript:alert(1)">bad</a>
      <a href="https://example.com/a">good</a>
      <a href="mailto:team@example.com">mail</a>
      <svg><script>alert(2)</script></svg>`);
    const body = bodyOf(document);
    expect(document).not.toMatch(/<script|<iframe|<object|<form|<input|onclick|onmouseover|javascript:/i);
    expect(body.textContent).toContain("Inside");
    expect(body.querySelector('a[href="https://example.com/a"]')?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(body.querySelector('a[href="mailto:team@example.com"]')).not.toBeNull();
  });

  it("marks inline images and strips remote ones", () => {
    const result = sanitizeMailHtml(`
      <img src="cid:Logo@Mail" alt="Logo">
      <img src="CID:%3Cchart%40mail%3E">
      <img src="https://tracker.test/open.gif" width="1" height="1">
      <img src="http://cdn.test/banner.png" srcset="http://cdn.test/banner@2x.png 2x" alt="Banner">
      <img src="data:image/png;base64,iVBORw0KGgo=">
      <div style="background-image: url('https://cdn.test/bg.png'); color: navy">Box</div>`);
    expect(result.inlineImageIds).toEqual(["logo@mail", "chart@mail"]);
    expect(result.remoteImages).toBe(2);
    const body = bodyOf(result.document);
    expect(body.querySelector('img[data-mail-cid="logo@mail"]')?.hasAttribute("src")).toBe(false);
    // The pixel disappears; the banner leaves its alt text behind.
    expect(body.querySelectorAll("img")).toHaveLength(3);
    expect(body.querySelector("[data-mail-blocked-image]")?.textContent).toBe("Banner");
    expect(result.document).not.toContain("tracker.test");
    expect(result.document).not.toContain("cdn.test");
    expect(body.querySelector('img[src^="data:image/png"]')).not.toBeNull();
    expect(body.querySelector("div")?.getAttribute("style")).toContain("color: navy");
  });

  it("blocks remote CSS and locks the frame down", () => {
    const { document } = sanitizeMailHtml(
      `<style>@import url("https://fonts.test/a.css"); .x { background: url(https://cdn.test/a.png) }</style><p class="x">A</p>`,
    );
    expect(document).not.toContain("fonts.test");
    expect(document).not.toContain("cdn.test");
    expect(document).toContain(`http-equiv="Content-Security-Policy"`);
    expect(document).toContain("default-src 'none'");
  });

  it("wraps plain fragments in a full document", () => {
    const { document } = sanitizeMailHtml("Hello <b>team</b>");
    expect(document.startsWith("<!doctype html>")).toBe(true);
    expect(bodyOf(document).innerHTML.trim()).toBe("Hello <b>team</b>");
  });
});

describe("attachment helpers", () => {
  it("normalizes content ids", () => {
    expect(normalizeContentId("<Image001.PNG@01DA>")).toBe("image001.png@01da");
    expect(normalizeContentId("%3Cx%40y%3E")).toBe("x@y");
  });

  it("detects previewable images and file kinds", () => {
    expect(isPreviewableImage("photo.JPG", null)).toBe(true);
    expect(isPreviewableImage("scan", "image/png; name=scan")).toBe(true);
    expect(isPreviewableImage("vector.svg", "image/svg+xml")).toBe(false);
    expect(isPreviewableImage("notes.pdf", "application/pdf")).toBe(false);
    expect(attachmentKind("rollout-plan.xlsx")).toBe("XLSX");
    expect(attachmentKind("README")).toBe("FILE");
  });
});
