import { modKeyLabel } from "../lib/format";
import { useI18n } from "../lib/i18n";
import { PRIMARY_NAV } from "./navigation";

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const mod = modKeyLabel();

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t(($) => $.shortcutsModal.title)}
      onClick={onClose}
    >
      <div className="palette-card" onClick={(e) => e.stopPropagation()}>
        <div className="operations-heading">
          <h3>{t(($) => $.shortcutsModal.title)}</h3>
          <button type="button" className="btn-ghost" onClick={onClose}>
            {t(($) => $.common.close)}
          </button>
        </div>
        <ul className="compact-list spaced-top">
          <li>
            <span>{t(($) => $.shortcutsModal.quickCapture)}</span>
            <kbd>N</kbd>
          </li>
          <li>
            <span>{t(($) => $.shortcutsModal.palette)}</span>
            <kbd>{mod}K</kbd>
          </li>
          <li>
            <span>{t(($) => $.shortcutsModal.documents)}</span>
            <kbd>{mod}⇧D</kbd>
          </li>
          <li>
            <span>{t(($) => $.shortcutsModal.settings)}</span>
            <kbd>{mod},</kbd>
          </li>
          <li>
            <span>{t(($) => $.shortcutsModal.primaryViews)}</span>
            <kbd>1 – {PRIMARY_NAV.length}</kbd>
          </li>
          <li>
            <span>{t(($) => $.shortcutsModal.escape)}</span>
            <kbd>Esc</kbd>
          </li>
        </ul>
      </div>
    </div>
  );
}
