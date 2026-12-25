import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import type { WidgetMode } from "./components/widget";
import { I18nProvider } from "./lib/i18n";
import { openExternalUrl } from "./lib/tauri";
import "./styles.css";

// The main window and the desktop widget windows load separate bundles.
const App = lazy(() => import("./app/App"));
const WidgetApp = lazy(() =>
  import("./components/widget/WidgetApp").then((m) => ({ default: m.WidgetApp })),
);

const modeParam = new URLSearchParams(window.location.search).get("mode");
const widgetMode: WidgetMode | null =
  modeParam === "popover" || modeParam === "hud" || modeParam === "widget" ? modeParam : null;

const MODAL_BACKDROP_SELECTOR =
  ".modal-backdrop, .drawer-backdrop, .calendar-modal-backdrop, .create-task-modal-backdrop, .drawer-layer-backdrop";

function installModalScrollLock() {
  if (typeof document === "undefined") return;
  let lockedScrollY: number | null = null;

  const syncScrollLock = () => {
    const hasOpenModal = document.querySelector(MODAL_BACKDROP_SELECTOR) !== null;
    if (hasOpenModal && lockedScrollY === null) {
      lockedScrollY = window.scrollY;
      document.body.style.position = "fixed";
      document.body.style.top = `-${lockedScrollY}px`;
      document.body.style.left = "0";
      document.body.style.right = "0";
    } else if (!hasOpenModal && lockedScrollY !== null) {
      const restoreY = lockedScrollY;
      lockedScrollY = null;
      document.body.style.position = "";
      document.body.style.top = "";
      document.body.style.left = "";
      document.body.style.right = "";
      window.scrollTo(0, restoreY);
    }
  };

  const observer = new MutationObserver(syncScrollLock);
  observer.observe(document.body, { childList: true, subtree: true });
}

function installExternalLinkHandler() {
  if (typeof document === "undefined") return;
  document.addEventListener("click", (event) => {
    if (event.defaultPrevented) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const anchor = target.closest('a[target="_blank"][href]');
    if (!(anchor instanceof HTMLAnchorElement)) return;
    const href = anchor.getAttribute("href")?.trim();
    if (!href || !/^(https?:\/\/|www\.)/i.test(href)) return;
    event.preventDefault();
    void openExternalUrl(href);
  });
}

installModalScrollLock();
installExternalLinkHandler();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <I18nProvider>
      <Suspense fallback={null}>{widgetMode ? <WidgetApp mode={widgetMode} /> : <App />}</Suspense>
    </I18nProvider>
  </StrictMode>,
);
