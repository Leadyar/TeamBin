import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Person } from "../../lib/tauri";
import { AssigneePicker } from "./AssigneePicker";

const person: Person = {
  id: "p-1",
  workspaceId: "ws-1",
  teamId: null,
  firstName: "Sara",
  lastName: "Nouri",
  role: "Product Designer",
  avatarUrl: null,
  email: "sara@example.com",
  phone: null,
  dateOfBirth: null,
  createdAt: "2026-01-01T00:00:00Z",
};

describe("AssigneePicker", () => {
  it("renders the first and last name in the selected compact value", () => {
    const markup = renderToStaticMarkup(
      createElement(AssigneePicker, {
        people: [person],
        value: [person.id],
        onChange: () => undefined,
        label: "Unassigned",
        compact: true,
      }),
    );

    expect(markup).toContain("Sara Nouri");
    expect(markup).not.toContain("Legacy label");
  });

  it("keeps the selector trigger available when no person is selected", () => {
    const markup = renderToStaticMarkup(
      createElement(AssigneePicker, {
        people: [person],
        value: [],
        onChange: () => undefined,
        label: "Unassigned",
        compact: true,
      }),
    );

    expect(markup).toContain("Unassigned");
    expect(markup).toContain('aria-expanded="false"');
  });
});
