import {
  getTaskAssigneeIds,
  type Person,
  type TaskInstance,
  type TaskTemplate,
} from "../../lib/tauri";
import { formatDayHeading, dateKeyInTimezone } from "../../lib/format";
import { taskPlannedDateKey } from "../../lib/taskDate";
import {
  BanIcon,
  ClockIcon,
  HourglassIcon,
  InboxIcon,
  ZapIcon,
} from "../shared/Icons";
import { useI18n } from "../../lib/i18n";
import { PersonAvatar } from "../shared/PersonAvatar";
import type { FlowReportTab } from "./OperationalFlowMetrics";
import { getPersonDisplayName } from "../../lib/people";

export interface OperationalFlowTableProps {
  activeTab: FlowReportTab;
  onTabChange: (tab: FlowReportTab) => void;
  activeTasks: TaskInstance[];
  postponedTasks: TaskInstance[];
  cancelledTasks: TaskInstance[];
  inboundMonthTasks: TaskInstance[];
  templateMap: Map<string, TaskTemplate>;
  peopleMap: Map<string, Person>;
  workspaceTimezone: string;
  numFmt: Intl.NumberFormat;
  onInspectTask?: (task: TaskInstance) => void;
  onSetExecutionStatus: (
    task: TaskInstance,
    status: TaskInstance["executionStatus"],
  ) => Promise<void>;
}

export function OperationalFlowTable({
  activeTab,
  onTabChange,
  activeTasks,
  postponedTasks,
  cancelledTasks,
  inboundMonthTasks,
  templateMap,
  peopleMap,
  workspaceTimezone,
  numFmt,
  onInspectTask,
  onSetExecutionStatus,
}: OperationalFlowTableProps) {
  const { locale, calendarSystem, t } = useI18n();

  return (
    <div className="flow-lists-container">
      <div className="flow-tabs-nav" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "active"}
          className={`flow-tab-btn ${activeTab === "active" ? "is-active" : ""}`}
          onClick={() => onTabChange("active")}
        >
          <span>
            <ZapIcon size={13} className="tone-accent" />
            <span>{t(($) => $.analytics.tabActive)}</span>
          </span>
          <span className="tab-count-badge">{numFmt.format(activeTasks.length)}</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "postponed"}
          className={`flow-tab-btn ${activeTab === "postponed" ? "is-active" : ""}`}
          onClick={() => onTabChange("postponed")}
        >
          <span>
            <HourglassIcon size={13} className="tone-amber" />
            <span>{t(($) => $.analytics.tabPostponed)}</span>
          </span>
          <span className="tab-count-badge">{numFmt.format(postponedTasks.length)}</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "cancelled"}
          className={`flow-tab-btn ${activeTab === "cancelled" ? "is-active" : ""}`}
          onClick={() => onTabChange("cancelled")}
        >
          <span>
            <BanIcon size={13} className="tone-muted" />
            <span>{t(($) => $.analytics.tabCancelled)}</span>
          </span>
          <span className="tab-count-badge">{numFmt.format(cancelledTasks.length)}</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "inbound"}
          className={`flow-tab-btn ${activeTab === "inbound" ? "is-active" : ""}`}
          onClick={() => onTabChange("inbound")}
        >
          <span>
            <InboxIcon size={13} className="tone-blue" />
            <span>{t(($) => $.analytics.tabIntake)}</span>
          </span>
          <span className="tab-count-badge">{numFmt.format(inboundMonthTasks.length)}</span>
        </button>
      </div>

      {/* Active Tasks List */}
      {activeTab === "active" && (
        <div className="flow-list-view">
          {activeTasks.length === 0 ? (
            <p className="flow-empty-msg">{t(($) => $.analytics.noActiveHeading)}</p>
          ) : (
            <div className="flow-table-wrapper">
              <table className="flow-table">
                <thead>
                  <tr>
                    <th>{t(($) => $.today.checklistForDay)}</th>
                    <th>{t(($) => $.drawer.assignee)}</th>
                    <th>{t(($) => $.common.plannedDate)}</th>
                    <th>{t(($) => $.analytics.inProgressDuration)}</th>
                    <th>{t(($) => $.drawer.executionStatus)}</th>
                  </tr>
                </thead>
                <tbody>
                  {activeTasks.map((task) => {
                    const tpl = templateMap.get(task.templateId);
                    const title = tpl?.name ?? t(($) => $.taskRow.fallbackTask);
                    const assignedPeople = getTaskAssigneeIds(task)
                      .map((id) => peopleMap.get(id))
                      .filter((person): person is Person => Boolean(person));
                    const dueKey = taskPlannedDateKey(task, workspaceTimezone);
                    const createdMs = new Date(task.createdAt).getTime();
                    const ageDays = Math.max(0, Math.floor((Date.now() - createdMs) / 86_400_000));

                    return (
                      <tr
                        key={task.id}
                        onClick={() => onInspectTask?.(task)}
                        className="flow-row-clickable"
                      >
                        <td className="task-title-cell">
                          <span className={`priority-dot priority-dot-${task.importance}`} />
                          <strong>{title}</strong>
                        </td>
                        <td>
                          {assignedPeople.length > 0 ? (
                            <span
                              className="flow-assignee-stack"
                              aria-label={assignedPeople
                                .map((person) => getPersonDisplayName(person))
                                .join(", ")}
                            >
                              {assignedPeople.map((person) => (
                                <PersonAvatar key={person.id} person={person} size={22} />
                              ))}
                            </span>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                        <td>{formatDayHeading(dueKey, locale, calendarSystem)}</td>
                        <td>
                          <span className={`flow-age-pill ${ageDays >= 7 ? "is-long" : ""}`}>
                            <ClockIcon size={11} />
                            {ageDays === 0
                              ? t(($) => $.today.createdTodayBadge)
                              : ageDays < 7
                                ? t(($) => $.today.ongoingBadge, { count: ageDays })
                                : t(($) => $.today.weeksOngoingBadge, { count: Math.floor(ageDays / 7) })}
                          </span>
                        </td>
                        <td>
                          <span className={`status-badge status-${task.executionStatus}`}>
                            {t(($) => $.badges.execution[task.executionStatus])}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Postponed to Future List */}
      {activeTab === "postponed" && (
        <div className="flow-list-view">
          {postponedTasks.length === 0 ? (
            <p className="flow-empty-msg">{t(($) => $.analytics.noPostponedHeading)}</p>
          ) : (
            <div className="flow-table-wrapper">
              <table className="flow-table">
                <thead>
                  <tr>
                    <th>{t(($) => $.today.checklistForDay)}</th>
                    <th>{t(($) => $.drawer.originalDue)}</th>
                    <th>{t(($) => $.common.plannedDate)}</th>
                    <th>{t(($) => $.analytics.scheduleShift)}</th>
                    <th>{t(($) => $.drawer.executionStatus)}</th>
                  </tr>
                </thead>
                <tbody>
                  {postponedTasks.map((task) => {
                    const tpl = templateMap.get(task.templateId);
                    const title = tpl?.name ?? t(($) => $.taskRow.fallbackTask);
                    const origKey = dateKeyInTimezone(task.originalDueAt, workspaceTimezone);
                    const dueKey = taskPlannedDateKey(task, workspaceTimezone);
                    const origMs = new Date(origKey).getTime();
                    const dueMs = new Date(dueKey).getTime();
                    const shiftDays = Math.max(1, Math.round((dueMs - origMs) / 86_400_000));

                    return (
                      <tr
                        key={task.id}
                        onClick={() => onInspectTask?.(task)}
                        className="flow-row-clickable"
                      >
                        <td className="task-title-cell">
                          <strong>{title}</strong>
                        </td>
                        <td className="text-muted">
                          {formatDayHeading(origKey, locale, calendarSystem)}
                        </td>
                        <td className="text-warn font-semibold">
                          {formatDayHeading(dueKey, locale, calendarSystem)}
                        </td>
                        <td>
                          <span className="flow-shift-pill">
                            {t(($) => $.analytics.postponedShift, { days: shiftDays })}
                          </span>
                        </td>
                        <td>
                          <span className={`status-badge status-${task.executionStatus}`}>
                            {t(($) => $.badges.execution[task.executionStatus])}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Cancelled Tasks List */}
      {activeTab === "cancelled" && (
        <div className="flow-list-view">
          {cancelledTasks.length === 0 ? (
            <p className="flow-empty-msg">{t(($) => $.analytics.noCancelledHeading)}</p>
          ) : (
            <div className="flow-table-wrapper">
              <table className="flow-table">
                <thead>
                  <tr>
                    <th>{t(($) => $.today.checklistForDay)}</th>
                    <th>{t(($) => $.common.plannedDate)}</th>
                    <th>{t(($) => $.analytics.status)}</th>
                    <th>{t(($) => $.analytics.actions)}</th>
                  </tr>
                </thead>
                <tbody>
                  {cancelledTasks.map((task) => {
                    const tpl = templateMap.get(task.templateId);
                    const title = tpl?.name ?? t(($) => $.taskRow.fallbackTask);
                    const dueKey = taskPlannedDateKey(task, workspaceTimezone);

                    return (
                      <tr key={task.id}>
                        <td className="task-title-cell">
                          <span className="line-through text-muted">{title}</span>
                        </td>
                        <td className="text-muted">
                          {formatDayHeading(dueKey, locale, calendarSystem)}
                        </td>
                        <td>
                          <span className="status-badge status-cancelled">
                            {t(($) => $.badges.execution.cancelled)}
                          </span>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="btn-primary btn-sm"
                            onClick={() => void onSetExecutionStatus(task, "pending")}
                          >
                            ⟲ {t(($) => $.today.reopenTask)}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Monthly Inbound List */}
      {activeTab === "inbound" && (
        <div className="flow-list-view">
          <div className="flow-table-wrapper">
            <table className="flow-table">
              <thead>
                <tr>
                  <th>{t(($) => $.today.checklistForDay)}</th>
                  <th>{t(($) => $.taskDates.creationDateTitle)}</th>
                  <th>{t(($) => $.common.plannedDate)}</th>
                  <th>{t(($) => $.drawer.executionStatus)}</th>
                </tr>
              </thead>
              <tbody>
                {inboundMonthTasks.map((task) => {
                  const tpl = templateMap.get(task.templateId);
                  const title = tpl?.name ?? t(($) => $.taskRow.fallbackTask);
                  const createdKey = dateKeyInTimezone(task.createdAt, workspaceTimezone);
                  const dueKey = taskPlannedDateKey(task, workspaceTimezone);

                  return (
                    <tr
                      key={task.id}
                      onClick={() => onInspectTask?.(task)}
                      className="flow-row-clickable"
                    >
                      <td className="task-title-cell">
                        <strong>{title}</strong>
                      </td>
                      <td>{formatDayHeading(createdKey, locale, calendarSystem)}</td>
                      <td>{formatDayHeading(dueKey, locale, calendarSystem)}</td>
                      <td>
                        <span className={`status-badge status-${task.executionStatus}`}>
                          {t(($) => $.badges.execution[task.executionStatus])}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
