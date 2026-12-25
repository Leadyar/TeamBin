import { describe, expect, it } from "vitest";
import { existingTeam } from "./myTeam";

describe("existingTeam", () => {
  it("keeps My team only while the team exists", () => {
    const teams = [{ id: "t1" }, { id: "t2" }];
    expect(existingTeam("t1", teams)).toBe("t1");
    expect(existingTeam("gone", teams)).toBeNull();
    expect(existingTeam(null, teams)).toBeNull();
    expect(existingTeam(undefined, teams)).toBeNull();
  });
});
