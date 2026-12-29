// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { mount, unmount } from "../../testing";
import { MarkdownView } from "./MarkdownView";

afterEach(unmount);
const dirOf = (selector: string) => document.querySelector(selector)?.getAttribute("dir");

describe("MarkdownView", () => {
  it("gives each block its own direction and keeps code left to right", async () => {
    await mount(
      <MarkdownView text={"# راهنمای نصب\n\nRun the installer first.\n\n- گزینهٔ اول\n- API\n\n| نام | مقدار |\n| --- | --- |\n| timeout value | ۳۰ ثانیه |\n\nفایل `src/app.ts` را باز کنید"} />,
    );
    expect(dirOf(".md-view")).toBe("rtl");
    expect(dirOf("h1")).toBe("rtl");
    expect(dirOf("p")).toBe("ltr");
    expect(dirOf("ul")).toBe("rtl");
    expect(dirOf(".md-table")).toBe("rtl");
    expect(dirOf("td")).toBe("ltr");
    expect(dirOf("code")).toBe("ltr");
  });

  it("uses the picked direction for all prose", async () => {
    await mount(<MarkdownView text={"سلام\n\n> Hello there"} direction="ltr" />);
    expect(dirOf("p")).toBe("ltr");
    expect(dirOf("blockquote")).toBe("ltr");
  });

  it("never runs HTML, opens unsafe links, or loads pictures", async () => {
    await mount(<MarkdownView text={'<img src=x onerror="alert(1)">\n\n<script>alert(1)</script>\n\n[bad](javascript:alert(1)) ![pic](https://example.com/p.png)\n\n<div dir="rtl">\n\nمتن&zwnj;ها\n\n</div>'} />);
    expect(document.querySelector("img, script")).toBeNull();
    expect([...document.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["https://example.com/p.png"]);
    expect(document.body.textContent).toContain("متن‌ها");
    expect(document.body.textContent).not.toContain("alert(1)</");
  });
});
