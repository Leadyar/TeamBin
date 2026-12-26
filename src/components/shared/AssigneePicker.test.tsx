// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { createElement, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Person, Team } from "../../lib/tauri";
import { button, click, mount, type, unmount } from "../../testing";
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

describe("AssigneePicker with my team", () => {
  const teams = [{ id: "t-mine" }, { id: "t-other" }] as Team[];
  const people: Person[] = [
    { ...person, id: "p-other", firstName: "Omid", teamId: "t-other" },
    { ...person, id: "p-mine", firstName: "Mina", teamId: "t-mine" },
    { ...person, id: "p-none", firstName: "Navid", teamId: null },
  ];

  function Harness({ myTeamId, selected = [] }: { myTeamId: string | null; selected?: string[] }) {
    const [value, onChange] = useState(selected);
    return createElement(AssigneePicker, { people, teams, myTeamId, value, onChange, label: "Unassigned", compact: true });
  }

  const listed = () =>
    [...document.querySelectorAll(".assignee-picker-option > span:not([aria-hidden])")].map(
      (node) => node.textContent?.split(" ")[0],
    );
  const trigger = () => document.querySelector<HTMLElement>(".assignee-picker-trigger")!;

  afterEach(unmount);

  it("opens on my team and shows everyone else on demand", async () => {
    await mount(createElement(Harness, { myTeamId: "t-mine" }));
    await click(trigger());
    expect(listed()).toEqual(["Mina"]);

    await click(button("Show 2 other people"));
    expect(listed()).toEqual(["Mina", "Omid", "Navid"]);

    await click(button("Show only my team"));
    expect(listed()).toEqual(["Mina"]);
  });

  it("starts on my team again after it was closed", async () => {
    await mount(createElement(Harness, { myTeamId: "t-mine" }));
    await click(trigger());
    await click(button("Show 2 other people"));
    await click(trigger());
    await click(trigger());
    expect(listed()).toEqual(["Mina"]);
  });

  it("searches everyone", async () => {
    await mount(createElement(Harness, { myTeamId: "t-mine" }));
    await click(trigger());
    await type(document.querySelector("input")!, "Omid");
    expect(listed()).toEqual(["Omid"]);
  });

  it("keeps a selected person from another team listed", async () => {
    await mount(createElement(Harness, { myTeamId: "t-mine", selected: ["p-other"] }));
    await click(trigger());
    expect(listed()).toEqual(["Mina", "Omid"]);
    expect(button("Show 1 other person")).toBeTruthy();
  });

  it.each([
    ["no team is set", null],
    ["the team is gone", "t-deleted"],
  ])("lists everyone when %s", async (_name, myTeamId) => {
    await mount(createElement(Harness, { myTeamId }));
    await click(trigger());
    expect(listed()).toEqual(["Omid", "Mina", "Navid"]);
    expect(document.querySelector(".assignee-picker-others")).toBeNull();
  });

  it("lists everyone when my team has no members", async () => {
    await mount(
      createElement(AssigneePicker, {
        people: people.filter((p) => p.teamId !== "t-mine"),
        teams,
        myTeamId: "t-mine",
        value: [],
        onChange: () => undefined,
        label: "Unassigned",
        compact: true,
      }),
    );
    await click(trigger());
    expect(listed()).toEqual(["Omid", "Navid"]);
  });
});
