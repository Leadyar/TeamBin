import type {
  ImportanceLevel,
  ObservationEntryKind,
  OutcomeVisibility,
  TaskInstance,
} from "../../lib/tauri";
import { useI18n } from "../../lib/i18n";
import { AlertIcon, ExecutionStatusIcon, EyeIcon, EyeOffIcon } from "./Icons";

export const IMPORTANCE_ORDER: ImportanceLevel[] = ["low", "medium", "high", "critical"];

export const IMPORTANCE_META: Record<
  ImportanceLevel,
  { rank: number; className: string }
> = {
  critical: { rank: 4, className: "badge-critical" },
  high: { rank: 3, className: "badge-high" },
  medium: { rank: 2, className: "badge-medium" },
  low: { rank: 1, className: "badge-low" },
};

export function importanceRank(level: ImportanceLevel): number {
  return IMPORTANCE_META[level]?.rank ?? 2;
}

export function ImportanceBadge({ level }: { level: ImportanceLevel }) {
  const { t } = useI18n();
  const meta = IMPORTANCE_META[level] ?? IMPORTANCE_META.medium;
  const label = t(($) => $.badges.importance[level]) ?? t(($) => $.badges.importance.medium);
  return <span className={`pill ${meta.className}`}>{label}</span>;
}

export function VisibilityBadge({ visibility }: { visibility: OutcomeVisibility }) {
  const { t } = useI18n();
  return visibility === "observable" ? (
    <span
      className="pill badge-visibility-observable"
      title={t(($) => $.badges.visibility.observableTitle)}
    >
      <EyeIcon size={11} /> {t(($) => $.badges.visibility.observable)}
    </span>
  ) : (
    <span
      className="pill badge-visibility-coordination"
      title={t(($) => $.badges.visibility.nonObservableTitle)}
    >
      <EyeOffIcon size={11} /> {t(($) => $.badges.visibility.non_observable)}
    </span>
  );
}

export function ExecutionBadge({ status }: { status: TaskInstance["executionStatus"] }) {
  const { t } = useI18n();
  const classMap: Record<TaskInstance["executionStatus"], string> = {
    pending: "pill-subtle",
    in_progress: "pill-info",
    ready_for_qa: "badge-purple",
    ready_for_deploy: "badge-warn",
    blocked: "badge-critical",
    completed: "pill-success",
    cancelled: "pill-muted",
  };
  return (
    <span className={`pill ${classMap[status] ?? "pill-subtle"}`}>
      <ExecutionStatusIcon status={status} size={11} />
      {t(($) => $.badges.execution[status]) ?? status}
    </span>
  );
}

export function EntryKindBadge({ kind }: { kind: ObservationEntryKind }) {
  const { t } = useI18n();
  if (kind === "problem") {
    return (
      <span className="pill badge-critical">
        <AlertIcon size={12} /> {t(($) => $.badges.entryKind.problem)}
      </span>
    );
  }
  if (kind === "recognition") {
    return <span className="pill pill-success">{t(($) => $.badges.entryKind.recognition)}</span>;
  }
  return <span className="pill pill-subtle">{t(($) => $.badges.entryKind.note)}</span>;
}
