import { describe, expect, it } from "vitest";
import { proseDirection } from "./textDirection";

describe("proseDirection", () => {
  it("goes by the language of the sentence, not its first word", () => {
    expect(proseDirection("Kafka برای ارسال پیام استفاده می‌شود")).toBe("rtl");
    expect(proseDirection("The team سلام uses Kafka for messages")).toBe("ltr");
  });

  it("ignores code, links, and addresses", () => {
    expect(proseDirection("اجرا: `npm run build --watch now please` و https://example.com/a/b/c")).toBe("rtl");
    expect(proseDirection("```\nconst a = 1\n```")).toBeNull();
    expect(proseDirection("12 + 30")).toBeNull();
  });
});
