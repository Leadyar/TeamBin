import { useState } from "react";
import { useI18n } from "../../lib/i18n";
import { Modal } from "./Modal";

type Request = { message: string; action: string; answer: (confirmed: boolean) => void };

/**
 * Asks before something that cannot be undone:
 * `if (!(await confirm(message, action))) return;`. Render `confirmDialog` too.
 *
 * Do not use `window.confirm`: Tauri's dialog plugin replaces it with an async
 * function, so its result is a promise and always counts as "yes".
 */
export function useConfirm() {
  const { t } = useI18n();
  const [request, setRequest] = useState<Request | null>(null);

  const confirm = (message: string, action: string) => {
    const before = document.activeElement;
    return new Promise<boolean>((resolve) =>
      setRequest({
        message,
        action,
        answer: (confirmed) => {
          setRequest(null);
          if (before instanceof HTMLElement) before.focus();
          resolve(confirmed);
        },
      }),
    );
  };

  const confirmDialog = request && (
    <Modal
      isOpen
      size="sm"
      ariaLabel={request.message}
      onClose={() => request.answer(false)}
      footer={
        <>
          <button type="button" className="btn-ghost" autoFocus onClick={() => request.answer(false)}>
            {t(($) => $.common.cancel)}
          </button>
          <button type="button" className="btn-danger-solid" onClick={() => request.answer(true)}>
            {request.action}
          </button>
        </>
      }
    >
      <p>{request.message}</p>
    </Modal>
  );

  return { confirm, confirmDialog };
}
