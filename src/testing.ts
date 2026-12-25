import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { vi } from "vitest";
import { I18nProvider } from "./lib/i18n";

let root: Root | null = null;

/** Renders into the page in English. Needs `@vitest-environment jsdom`. */
export async function mount(element: ReactElement) {
  if (!root) {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    localStorage.setItem("teambin.locale", "en");
    root = createRoot(document.body.appendChild(document.createElement("div")));
  }
  await act(async () => root!.render(createElement(I18nProvider, null, element)));
}

/** For `afterEach`. */
export async function unmount() {
  await act(async () => root?.unmount());
  root = null;
  document.body.replaceChildren();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
}

export function button(name: string) {
  const found = [...document.querySelectorAll("button")].find(
    (node) => node.textContent?.trim() === name || node.getAttribute("aria-label") === name,
  );
  if (!found) throw new Error(`no button "${name}"`);
  return found;
}

export async function click(element: HTMLElement) {
  await act(async () => element.click());
}

export async function type(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    // React ignores a value that is set through its own property.
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

export async function press(element: Element, key: string) {
  await act(async () => {
    element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
}
