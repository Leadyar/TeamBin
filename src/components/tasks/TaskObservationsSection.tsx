import type { Observation } from "../../lib/tauri";
import { formatInWorkspaceTimezone } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { EntryKindBadge, ImportanceBadge } from "../shared/Badges";

export interface TaskObservationsSectionProps {
  taskObservations: Observation[];
  workspaceTimezone: string;
}

export function TaskObservationsSection({
  taskObservations,
  workspaceTimezone,
}: TaskObservationsSectionProps) {
  const { t, locale, calendarSystem } = useI18n();

  if (taskObservations.length === 0) {
    return null;
  }

  return (
    <div className="drawer-card">
      <h4 className="drawer-card-label">
        {t(($) => $.drawer.obsListHeading, { n: taskObservations.length })}
      </h4>
      <ul className="drawer-feed-list">
        {taskObservations.map((obs) => (
          <li
            key={obs.id}
            className={`drawer-feed-item tone-${
              obs.entryKind === "problem"
                ? "red"
                : obs.entryKind === "recognition"
                  ? "green"
                  : "teal"
            }`}
          >
            <div className="drawer-feed-main">
              <div className="row-title-line">
                <EntryKindBadge kind={obs.entryKind} />
                <ImportanceBadge level={obs.importance} />
                <strong>{obs.title}</strong>
              </div>
              <small className="muted" style={{ fontSize: ".78rem" }}>
                {obs.detail}
              </small>
            </div>
            <small className="drawer-feed-time">
              {formatInWorkspaceTimezone(obs.createdAt, workspaceTimezone, locale, calendarSystem)}
            </small>
          </li>
        ))}
      </ul>
    </div>
  );
}
