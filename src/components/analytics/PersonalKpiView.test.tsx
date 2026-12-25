import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Person, Team } from "../../lib/tauri";
import { PersonalKpiView } from "./PersonalKpiView";

const sampleTeams: Team[] = [
  {
    id: "team-1",
    workspaceId: "w1",
    name: "Core Engineering",
    color: "#0d9488",
    createdAt: "2026-06-01T08:00:00Z",
  },
];

const samplePeople: Person[] = [
  {
    id: "p1",
    workspaceId: "w1",
    teamId: "team-1",
    firstName: "Sara",
    lastName: "Ahmadi",
    role: "Engineer",
    avatarUrl: null,
    email: null,
    phone: null,
    dateOfBirth: null,
    createdAt: "2026-06-01T08:00:00Z",
  },
];

describe("PersonalKpiView", () => {
  it("renders minimal h1 header, accessible preset buttons, and collapsed progressive filter drawer", () => {
    const html = renderToStaticMarkup(
      createElement(PersonalKpiView, {
        workspaceId: "w1",
        workspaceTimezone: "UTC",
        people: samplePeople,
        teams: sampleTeams,
      }),
    );

    expect(html).toContain('<h1 id="personal-kpi-title">');
    expect(html).toContain('aria-controls="personal-kpi-filters-panel"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('id="personal-kpi-filters-panel"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('aria-pressed="false"');
  });
});
