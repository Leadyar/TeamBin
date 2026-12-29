// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { I18nProvider } from "../../lib/i18n";
import { MonthPager } from "./MonthPager";

it("shows the month between a previous and a next button", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const onStep = vi.fn();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(createElement(I18nProvider, null, createElement(MonthPager, { label: "December 2026", onStep }))));

  const [previous, month, next] = [...host.querySelector(".month-pager")!.children] as HTMLElement[];
  expect(month.textContent).toBe("December 2026");
  await act(async () => previous.click());
  await act(async () => next.click());
  expect(onStep.mock.calls).toEqual([[-1], [1]]);
  await act(async () => root.unmount());
});
