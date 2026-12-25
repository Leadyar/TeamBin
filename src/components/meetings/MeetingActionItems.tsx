import { useId } from "react";
import type { FollowUpAction, Person } from "../../lib/tauri";
import type { MeetingActionItem } from "../../lib/tauri/meetings";
import { actionState } from "../../lib/postMortems";
import { formatDateInWorkspaceTimezone } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { DatePicker } from "../shared/DatePicker";
import { CheckIcon, PlusIcon } from "../shared/Icons";
import { getPersonDisplayName, nameOf } from "../../lib/people";

type Props = {
  items: MeetingActionItem[];
  people: Person[];
  timezone: string;
  busy: boolean;
  /** The new item's title, owner (person id, or "" for me) and due date key. */
  title: string;
  owner: string;
  due: string;
  onTitleChange: (value: string) => void;
  onOwnerChange: (value: string) => void;
  onDueChange: (value: string) => void;
  onAdd: () => void;
  onToggle: (item: FollowUpAction) => void;
  /** Replaces the default line under the heading. */
  description?: string;
  /** Lets an action be a task instead of a follow-up. */
  tasks?: {
    /** Whether the new item is added as a task. */
    addAsTask: boolean;
    onAddAsTaskChange: (value: boolean) => void;
    onMakeTask: (item: FollowUpAction) => void;
    onOpenTask: (taskId: string) => void;
  };
};

/** Action items of a meeting: follow-ups that point back to the note. */
export function MeetingActionItems({ items, people, timezone, busy, title, owner, due, onTitleChange, onOwnerChange, onDueChange, onAdd, onToggle, description, tasks }: Props) {
  const { t, locale, calendarSystem } = useI18n();
  const headingId = useId();
  const personName = (id: string | null) => nameOf(people.find((person) => person.id === id)) ?? t(($) => $.meetingsPage.me);
  return (
    <section className="mt-items" aria-labelledby={headingId}>
      <div className="lb-section-head">
        <div>
          <h4 id={headingId}>{t(($) => $.meetingsPage.editor.actionItems)}</h4>
          <p>{description ?? t(($) => $.meetingsPage.editor.actionItemsDesc)}</p>
        </div>
      </div>
      {items.length > 0 && (
        <ul className="sx-card lb-tasks">
          {items.map((item) => {
            const { taskStatus, done } = tasks ? actionState(item) : { taskStatus: null, done: item.status === "completed" };
            return (
              <li key={item.id} className={`lb-task mt-item ${done ? "is-completed" : ""}`}>
                {taskStatus ? (
                  // The task's own status decides; it is changed on the task.
                  <span className={`mt-item-check ${done ? "is-done" : "is-task"}`} aria-hidden="true">
                    {done && <CheckIcon size={12} />}
                  </span>
                ) : (
                  <button
                    type="button"
                    className={`mt-item-check ${done ? "is-done" : ""}`}
                    aria-pressed={done}
                    aria-label={t(($) => $.meetingsPage.editor.toggleDone, { title: item.title })}
                    onClick={() => onToggle(item)}
                  >
                    {done && <CheckIcon size={12} />}
                  </button>
                )}
                <span className="lb-task-title" dir="auto" title={item.title}>
                  {item.title}
                </span>
                <small className="muted">
                  {personName(item.assigneePersonId)} · {formatDateInWorkspaceTimezone(item.dueAt, timezone, locale, calendarSystem)}
                </small>
                {tasks && taskStatus && item.resultingTaskInstanceId && (
                  <button
                    type="button"
                    className={`lb-status mt-item-task is-${taskStatus}`}
                    title={t(($) => $.meetingsPage.postMortem.actions.openTask, { title: item.title })}
                    onClick={() => item.resultingTaskInstanceId && tasks.onOpenTask(item.resultingTaskInstanceId)}
                  >
                    {t(($) => $.meetingsPage.postMortem.actions.taskStatus, { status: t(($) => $.badges.execution[taskStatus]) })}
                  </button>
                )}
                {tasks && !taskStatus && (item.status === "open" || item.status === "in_progress") && (
                  <button
                    type="button"
                    className="sx-btn is-sm is-ghost mt-item-make"
                    disabled={busy}
                    aria-label={t(($) => $.meetingsPage.postMortem.actions.makeTaskNamed, { title: item.title })}
                    onClick={() => tasks.onMakeTask(item)}
                  >
                    {t(($) => $.meetingsPage.postMortem.actions.makeTask)}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <div className={`mt-item-add ${tasks ? "has-kind" : ""}`}>
        <input
          className="sx-input"
          dir="auto"
          value={title}
          onChange={(event) => onTitleChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              onAdd();
            }
          }}
          placeholder={t(($) => $.meetingsPage.editor.itemPlaceholder)}
          aria-label={t(($) => $.meetingsPage.editor.itemPlaceholder)}
        />
        {tasks && (
          <select
            className="quiet-select"
            value={tasks.addAsTask ? "task" : "follow_up"}
            onChange={(event) => tasks.onAddAsTaskChange(event.target.value === "task")}
            aria-label={t(($) => $.meetingsPage.postMortem.actions.kind)}
          >
            <option value="follow_up">{t(($) => $.meetingsPage.postMortem.actions.followUp)}</option>
            <option value="task">{t(($) => $.meetingsPage.postMortem.actions.task)}</option>
          </select>
        )}
        <select
          className="quiet-select"
          value={owner}
          onChange={(event) => onOwnerChange(event.target.value)}
          aria-label={t(($) => $.meetingsPage.editor.owner)}
        >
          <option value="">{t(($) => $.meetingsPage.me)}</option>
          {people.map((person) => (
            <option key={person.id} value={person.id}>
              {getPersonDisplayName(person)}
            </option>
          ))}
        </select>
        <DatePicker value={due} onChange={(value) => value && onDueChange(value)} ariaLabel={t(($) => $.meetingsPage.editor.due)} compact />
        <button type="button" className="sx-btn" disabled={busy || !title.trim()} onClick={onAdd}>
          <PlusIcon size={14} />
          <span>{t(($) => $.meetingsPage.editor.addItem)}</span>
        </button>
      </div>
    </section>
  );
}
