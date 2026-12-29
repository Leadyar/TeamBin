import type { ReactNode } from "react";
import { useI18n } from "../../lib/i18n";
import type { DirectionChoice } from "../../lib/textDirection";
import { AlignLeftIcon, AlignRightIcon } from "../shared/Icons";

type DirectionToggleProps = {
  value: DirectionChoice;
  onChange: (value: DirectionChoice) => void;
};

/** Reading direction of a text: by its language, or fixed. */
export function DirectionToggle({ value, onChange }: DirectionToggleProps) {
  const { t } = useI18n();
  const option = (choice: DirectionChoice, title: string, content: ReactNode) => (
    <button
      type="button"
      className={`rich-tb-btn ${value === choice ? "is-active" : ""}`}
      aria-pressed={value === choice}
      aria-label={title}
      title={title}
      onClick={() => onChange(choice)}
    >
      {content}
    </button>
  );
  return (
    <div className="rich-editor-dir-buttons" role="group" aria-label={t(($) => $.documents.markdown.direction)}>
      {option("auto", t(($) => $.richEditor.directionAutoTitle), <span>{t(($) => $.richEditor.directionAuto)}</span>)}
      {option("rtl", t(($) => $.richEditor.directionRtlTitle), <AlignRightIcon size={13} />)}
      {option("ltr", t(($) => $.richEditor.directionLtrTitle), <AlignLeftIcon size={13} />)}
    </div>
  );
}
