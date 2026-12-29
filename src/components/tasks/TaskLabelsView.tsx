import { useMemo, useState, type CSSProperties } from "react";
import { createTaskLabel, deleteTaskLabel, getTaskLabels, updateTaskLabel, updateTaskMeta, type TaskInstance, type TaskLabel, type TaskTemplate, type Workspace } from "../../lib/tauri";
import { formatCommandError } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { AlertCircleIcon, PlusIcon, SearchIcon, TagIcon, TrashIcon, XIcon } from "../shared/Icons";
import { PageHeader } from "../shared/PageHeader";

type Props = { workspace: Workspace; labels: TaskLabel[]; tasks: TaskInstance[]; templates: TaskTemplate[]; onLabelsChanged: (labels: TaskLabel[]) => void; onTasksChanged: (tasks: TaskInstance[]) => void };

const STATUSES: TaskInstance["executionStatus"][] = [
  "pending",
  "in_progress",
  "ready_for_qa",
  "ready_for_deploy",
  "blocked",
  "completed",
  "cancelled",
];
const DEFAULT_COLOR = "#2563eb";
const dotStyle = (color: string) => ({ "--team-color": color }) as CSSProperties;

export function TaskLabelsView({ workspace, labels, tasks, templates, onLabelsChanged, onTasksChanged }: Props) {
  const { t } = useI18n();
  const [selectedId, setSelectedId] = useState(labels[0]?.id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newColor, setNewColor] = useState(DEFAULT_COLOR);
  const [assignOpen, setAssignOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const selected = labels.find((label) => label.id === selectedId) ?? labels[0] ?? null;
  const templateNames = useMemo(() => new Map(templates.map((template) => [template.id, template.name])), [templates]);
  const taskTitle = (task: TaskInstance) => templateNames.get(task.templateId) ?? task.id;
  const assigned = selected ? tasks.filter((task) => getTaskLabels(task)[0] === selected.name) : [];
  const needle = search.trim().toLocaleLowerCase();
  const available = selected ? tasks.filter((task) => getTaskLabels(task)[0] !== selected.name && taskTitle(task).toLocaleLowerCase().includes(needle)) : [];

  async function run(action: () => Promise<void>) {
    try { setError(null); await action(); } catch (reason) { setError(formatCommandError(reason)); }
  }

  const assign = (task: TaskInstance, labelName: string[]) => run(async () => {
    const updated = await updateTaskMeta({ workspaceId: workspace.id, taskId: task.id, assigneeId: task.assigneeId, assigneeIds: Array.isArray(task.assigneeIds) ? task.assigneeIds : undefined, labels: labelName, importance: task.importance, outcomeVisibility: task.outcomeVisibility });
    const next = tasks.map((item) => item.id === updated.id ? updated : item);
    onTasksChanged(next);
    // Keep the list counts in step with the task list.
    onLabelsChanged(labels.map((label) => ({ ...label, assignedTaskCount: next.filter((item) => getTaskLabels(item)[0] === label.name).length })));
  });

  const addLabel = () => run(async () => {
    if (!newName.trim()) return;
    const created = await createTaskLabel(workspace.id, newName.trim(), newColor);
    onLabelsChanged([...labels, created]);
    setSelectedId(created.id);
    setCreateOpen(false); setNewName(""); setNewColor(DEFAULT_COLOR);
  });

  const changeColor = (color: string) => run(async () => {
    if (!selected) return;
    const updated = await updateTaskLabel({ workspaceId: workspace.id, id: selected.id, name: selected.name, color });
    onLabelsChanged(labels.map((label) => label.id === updated.id ? updated : label));
  });

  const removeLabel = () => run(async () => {
    if (!selected) return;
    await deleteTaskLabel(workspace.id, selected.id);
    onLabelsChanged(labels.filter((label) => label.id !== selected.id));
    setSelectedId(""); setConfirmDelete(false);
  });

  const openCreate = () => { setNewName(""); setNewColor(DEFAULT_COLOR); setCreateOpen(true); };
  const statusText = (status: TaskInstance["executionStatus"]) => t(($) => $.badges.execution[status]);
  const statusCounts = STATUSES.map((status) => ({ status, count: assigned.filter((task) => task.executionStatus === status).length })).filter((item) => item.count > 0);
  const countText = (count: number) => t(($) => $.labelsPage.tasksCount, { count });

  return <section className="panel-card app-page sx-page tm-page lb-page" aria-labelledby="labels-page-title">
    <PageHeader
      titleId="labels-page-title"
      title={t(($) => $.settings.taskLabelsTitle)}
      subtitle={t(($) => $.labelsPage.subtitle)}
      actions={
        <>
          <button type="button" className="btn-cta" onClick={openCreate}><span className="btn-cta-icon" aria-hidden="true"><PlusIcon size={16} /></span><span>{t(($) => $.labelsPage.newLabel)}</span></button>
        </>
      }
    />

    {error && <div className="sx-msg is-error tm-error" role="alert"><AlertCircleIcon size={15} /><span>{error}</span><button type="button" className="tm-icon-btn" aria-label={t(($) => $.common.close)} onClick={() => setError(null)}><XIcon size={14} /></button></div>}

    {labels.length === 0 ? <div className="sx-empty">
      <TagIcon size={32} className="muted" />
      <p className="tm-empty-title">{t(($) => $.labelsPage.emptyTitle)}</p>
      <p>{t(($) => $.labelsPage.emptyDesc)}</p>
      <button type="button" className="sx-btn is-primary" onClick={openCreate}><PlusIcon size={15} /><span>{t(($) => $.labelsPage.newLabel)}</span></button>
    </div> : <section className="sx-group tm-people lb-body">
      <div className="sx-group-info">
        <div className="sx-group-title"><h3 id="labels-list-title">{t(($) => $.labelsPage.listTitle)}</h3></div>
        <p>{t(($) => $.labelsPage.listDesc)}</p>
        <div className="tm-filter" role="group" aria-labelledby="labels-list-title">
          {labels.map((label) => <button type="button" key={label.id} aria-pressed={selected?.id === label.id} className={`tm-filter-item ${selected?.id === label.id ? "is-active" : ""}`} onClick={() => { setSelectedId(label.id); setConfirmDelete(false); }}>
            <span className="tm-dot" style={dotStyle(label.color)} aria-hidden="true" />
            <span className="tm-filter-label">{label.name}</span>
            <span className="tm-filter-count">{label.assignedTaskCount}</span>
          </button>)}
        </div>
      </div>

      <div className="sx-group-body">{selected && <>
        <div className="sx-card lb-detail-head">
          <label className="lb-color" style={dotStyle(selected.color)}>
            <input type="color" value={selected.color} onChange={(event) => void changeColor(event.target.value)} aria-label={t(($) => $.settings.taskLabelColor)} />
          </label>
          <h3 className="lb-name" title={selected.name}>{selected.name}</h3>
          <span className="lb-count">{countText(assigned.length)}</span>
          {confirmDelete
            ? <span className="lb-confirm" role="group" aria-label={t(($) => $.labelsPage.deleteConfirm)}>
                <span>{t(($) => $.labelsPage.deleteConfirm)}</span>
                <button type="button" className="sx-btn is-sm is-danger" onClick={() => void removeLabel()}>{t(($) => $.common.delete)}</button>
                <button type="button" className="sx-btn is-sm" onClick={() => setConfirmDelete(false)}>{t(($) => $.common.cancel)}</button>
              </span>
            : <button type="button" className="tm-icon-btn is-danger" onClick={() => setConfirmDelete(true)} aria-label={t(($) => $.common.delete)} title={t(($) => $.common.delete)}><TrashIcon size={15} /></button>}
        </div>

        {statusCounts.length > 0 && <ul className="lb-status-summary" aria-label={t(($) => $.labelsPage.statusSummary)}>
          {statusCounts.map(({ status, count }) => <li key={status} className={`lb-status is-${status}`}><span className="lb-status-count">{count}</span>{statusText(status)}</li>)}
        </ul>}

        <div className="lb-section-head">
          <div><h4>{t(($) => $.labelsPage.assignedHeading)}</h4><p>{t(($) => $.labelsPage.assignedDesc)}</p></div>
          <button type="button" className="sx-btn" onClick={() => { setSearch(""); setAssignOpen(true); }}><PlusIcon size={14} /><span>{t(($) => $.settings.assignTaskLabel)}</span></button>
        </div>

        {assigned.length === 0
          ? <div className="sx-empty lb-empty"><p>{t(($) => $.settings.noAssignedTasks)}</p></div>
          : <ul className="sx-card lb-tasks">{assigned.map((task) => <li key={task.id} className="lb-task">
              <span className="tm-dot" style={dotStyle(selected.color)} aria-hidden="true" />
              <span className="lb-task-title" title={taskTitle(task)}>{taskTitle(task)}</span>
              <span className={`lb-status is-${task.executionStatus}`}>{statusText(task.executionStatus)}</span>
              <button type="button" className="tm-icon-btn" onClick={() => void assign(task, [])} aria-label={`${t(($) => $.settings.removeTaskLabel)}: ${taskTitle(task)}`} title={t(($) => $.settings.removeTaskLabel)}><XIcon size={14} /></button>
            </li>)}</ul>}
      </>}</div>
    </section>}

    {createOpen && <div className="modal-backdrop" role="presentation" onMouseDown={() => setCreateOpen(false)}>
      <form className="modal-card lb-modal" role="dialog" aria-modal="true" aria-labelledby="label-create-title" onMouseDown={(event) => event.stopPropagation()} onSubmit={(event) => { event.preventDefault(); void addLabel(); }}>
        <div className="modal-header"><h3 id="label-create-title">{t(($) => $.labelsPage.createTitle)}</h3><button type="button" className="modal-close-btn" onClick={() => setCreateOpen(false)} aria-label={t(($) => $.common.close)}><XIcon size={16} /></button></div>
        <div className="lb-modal-body">
          <label className="sx-field"><span className="sx-field-label">{t(($) => $.labelsPage.nameField)}</span>
            <span className="lb-create-row"><label className="lb-color" style={dotStyle(newColor)}><input type="color" value={newColor} onChange={(event) => setNewColor(event.target.value)} aria-label={t(($) => $.settings.taskLabelColor)} /></label>
              <input className="sx-input" autoFocus value={newName} onChange={(event) => setNewName(event.target.value)} placeholder={t(($) => $.settings.taskLabelNamePlaceholder)} /></span>
          </label>
        </div>
        <div className="calendar-modal-footer"><button type="button" className="sx-btn" onClick={() => setCreateOpen(false)}>{t(($) => $.common.cancel)}</button><button type="submit" className="sx-btn is-primary" disabled={!newName.trim()}>{t(($) => $.settings.addTaskLabel)}</button></div>
      </form>
    </div>}

    {assignOpen && selected && <div className="modal-backdrop" role="presentation" onMouseDown={() => setAssignOpen(false)}>
      <div className="modal-card lb-modal" role="dialog" aria-modal="true" aria-labelledby="task-label-assign-title" onMouseDown={(event) => event.stopPropagation()}>
        <div className="modal-header"><div><h3 id="task-label-assign-title">{t(($) => $.settings.assignTaskLabel)}</h3><p className="modal-subtitle">{selected.name}</p></div><button type="button" className="modal-close-btn" onClick={() => setAssignOpen(false)} aria-label={t(($) => $.common.close)}><XIcon size={16} /></button></div>
        <div className="lb-modal-body">
          <div className="tm-search"><SearchIcon size={15} /><input type="search" autoFocus value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t(($) => $.settings.searchTasksPlaceholder)} aria-label={t(($) => $.settings.searchTasksPlaceholder)} /></div>
          <ul className="sx-card lb-tasks lb-results">
            {available.slice(0, 30).map((task) => {
              const current = getTaskLabels(task)[0];
              const currentColor = labels.find((label) => label.name === current)?.color;
              return <li key={task.id} className="lb-task">
                <span className={`tm-dot ${currentColor ? "" : "is-neutral"}`} style={currentColor ? dotStyle(currentColor) : undefined} aria-hidden="true" />
                <span className="lb-task-title" title={taskTitle(task)}>{taskTitle(task)}{current && <small>{t(($) => $.labelsPage.currentLabel, { name: current })}</small>}</span>
                <span className={`lb-status is-${task.executionStatus}`}>{statusText(task.executionStatus)}</span>
                <button type="button" className="sx-btn is-sm" onClick={() => { void assign(task, [selected.name]); setAssignOpen(false); }}>{t(($) => $.settings.assignTaskLabel)}</button>
              </li>;
            })}
            {available.length === 0 && <li className="lb-task lb-none">{t(($) => $.labelsPage.noMatches)}</li>}
          </ul>
        </div>
      </div>
    </div>}
  </section>;
}
