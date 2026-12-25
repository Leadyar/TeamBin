import { describe, expect, it } from "vitest";
import type { MailMessage } from "./tauri/mail";
import { groupMailByDay, linkifyMailText, mailAvatarTone, mailInitials, matchesMailQuery } from "./mail";

function message(overrides: Partial<MailMessage>): MailMessage {
  return {
    serverId: "1",
    subject: "Release notes",
    fromName: "Sara Ahmadi",
    fromEmail: "sara@company.com",
    to: "Team",
    cc: null,
    receivedAt: "2026-12-19T08:00:00+00:00",
    isRead: false,
    importance: 1,
    preview: "The build is out",
    hasAttachments: false,
    ...overrides,
  };
}

describe("mail helpers", () => {
  it("builds avatar initials from names and addresses", () => {
    expect(mailInitials("Sara Ahmadi", "sara@company.com")).toBe("SA");
    expect(mailInitials("  reza  ", null)).toBe("R");
    expect(mailInitials(null, "noreply@company.com")).toBe("N");
    expect(mailInitials(null, "jane.doe@company.com")).toBe("J");
    expect(mailInitials("حسن مرادی", null)).toBe("حم");
    expect(mailInitials(null, null)).toBe("?");
  });

  it("keeps one avatar tone per sender", () => {
    expect(mailAvatarTone("sara@company.com")).toBe(mailAvatarTone("SARA@company.com"));
    expect(mailAvatarTone("a")).toBeGreaterThanOrEqual(0);
    expect(mailAvatarTone("a")).toBeLessThan(6);
  });

  it("groups mail by received day in the workspace time zone", () => {
    const groups = groupMailByDay(
      [
        message({ serverId: "a", receivedAt: "2026-12-19T06:00:00+00:00" }),
        // 23:30 UTC on the 18th is already the 19th in Tehran.
        message({ serverId: "b", receivedAt: "2026-12-18T21:00:00+00:00" }),
        message({ serverId: "c", receivedAt: "2026-12-18T10:00:00+00:00" }),
        message({ serverId: "d", receivedAt: "2026-12-15T10:00:00+00:00" }),
        message({ serverId: "e", receivedAt: null }),
      ],
      "Asia/Tehran",
      "2026-12-19",
    );
    expect(groups.map((g) => [g.key, g.messages.map((m) => m.serverId).join("")])).toEqual([
      ["today", "ab"],
      ["yesterday", "c"],
      ["2026-12-15", "d"],
      ["undated", "e"],
    ]);
  });

  it("searches sender, subject and preview with every word", () => {
    const m = message({});
    expect(matchesMailQuery(m, "")).toBe(true);
    expect(matchesMailQuery(m, "sara build")).toBe(true);
    expect(matchesMailQuery(m, "RELEASE")).toBe(true);
    expect(matchesMailQuery(m, "sara invoice")).toBe(false);
  });

  it("turns links into segments without trailing punctuation", () => {
    expect(linkifyMailText("See https://x.com/a, then (https://y.com/b).")).toEqual([
      { type: "text", value: "See " },
      { type: "link", value: "https://x.com/a" },
      { type: "text", value: ", then (" },
      { type: "link", value: "https://y.com/b" },
      { type: "text", value: ")." },
    ]);
    expect(linkifyMailText("https://en.wikipedia.org/wiki/Foo_(bar)")).toEqual([
      { type: "link", value: "https://en.wikipedia.org/wiki/Foo_(bar)" },
    ]);
    expect(linkifyMailText("no links")).toEqual([{ type: "text", value: "no links" }]);
  });
});
