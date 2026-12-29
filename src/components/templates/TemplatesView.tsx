import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  createChecklistTemplate,
  createTaskTemplate,
  deleteChecklistTemplate,
  deleteTaskTemplate,
  generateChecklistInstance,
  generateTasks,
  getTemplateAssigneeIds,
  listTaskTemplateUsage,
  updateChecklistTemplate,
  updateTaskTemplate,
  type ChecklistTemplate,
  type ImportanceLevel,
  type OutcomeVisibility,
  type Person,
  type TaskTemplate,
  type TaskTemplateUsage,
  type Team,
  type Workspace,
} from "../../lib/tauri";
import { dateKeyInTimezone, dateKeyToDueIso, formatCommandError, formatDateInWorkspaceTimezone } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { AssigneePicker } from "../shared/AssigneePicker";
import { DatePicker } from "../shared/DatePicker";
import { ImportanceSelect } from "../shared/ImportanceSelect";
import {
  AlertCircleIcon,
  EditIcon,
  PlayIcon,
  PlusIcon,
  RepeatIcon,
  SearchIcon,
  TrashIcon,
  XIcon,
} from "../shared/Icons";
import { isReusableTemplate, recurrenceDays, RECURRENCE_TYPES, type RecurrenceType } from "./templateRules";
import { PageHeader } from "../shared/PageHeader";
import { nameOf } from "../../lib/people";

type Props = {
  workspace: Workspace;
  timezone: string;
  people: Person[];
  teams: Team[];
  taskTemplates: TaskTemplate[];
  checklistTemplates: ChecklistTemplate[];
  /** Reloads workspace data after a change (generated tasks, edited templates). */
  onChanged: () => Promise<void>;
};

type Filter = { kind: "all" } | { kind: "recurrence"; value: RecurrenceType } | { kind: "checklist"; id: string };

type TemplateDraft = {
  id: string | null;
  name: string;
  description: string;
  recurrenceType: RecurrenceType;
  customDays: number;
  assigneeIds: string[];
  importance: ImportanceLevel;
  outcomeVisibility: OutcomeVisibility;
  checklistTemplateId: string;
};

type ChecklistDraft = {
  id: string | null;
  name: string;
  recurrenceType: RecurrenceType;
  customDays: number;
  active: boolean;
};

type GenerateDraft = { kind: "template"; template: TaskTemplate; dateKey: string; count: number } | { kind: "checklist"; checklist: ChecklistTemplate; dateKey: string };

const ruleFor = (type: RecurrenceType, days: number) => (type === "custom" ? `days:${days}` : null);

/**
 * Recurring task templates and checklists: create, edit, delete, and generate
 * tasks from them. Quick-captured one-off tasks also own a one-time template;
 * those are not shown here.
 */
export function TemplatesView({ workspace, timezone, people, teams, taskTemplates, checklistTemplates, onChanged }: Props) {
  const { t, locale, calendarSystem } = useI18n();
  const [filter, setFilter] = useState<Filter>({ kind: "all" });
  const [search, setSearch] = useState("");
  const [usage, setUsage] = useState<Map<string, TaskTemplateUsage>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [templateDraft, setTemplateDraft] = useState<TemplateDraft | null>(null);
  const [checklistDraft, setChecklistDraft] = useState<ChecklistDraft | null>(null);
  const [generateDraft, setGenerateDraft] = useState<GenerateDraft | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refreshUsage = useCallback(async () => {
    try {
      const rows = await listTaskTemplateUsage(workspace.id);
      setUsage(new Map(rows.map((row) => [row.templateId, row])));
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }, [workspace.id]);

  useEffect(() => {
    void refreshUsage();
  }, [refreshUsage, taskTemplates]);

  const reusable = useMemo(() => taskTemplates.filter(isReusableTemplate), [taskTemplates]);
  const peopleById = useMemo(() => new Map(people.map((person) => [person.id, person])), [people]);
  const checklistById = useMemo(() => new Map(checklistTemplates.map((item) => [item.id, item])), [checklistTemplates]);
  const today = dateKeyInTimezone(new Date().toISOString(), timezone);

  const needle = search.trim().toLocaleLowerCase();
  const visible = reusable.filter((template) => {
    if (filter.kind === "recurrence" && template.recurrenceType !== filter.value) return false;
    if (filter.kind === "checklist" && template.checklistTemplateId !== filter.id) return false;
    if (!needle) return true;
    return `${template.name} ${template.description ?? ""}`.toLocaleLowerCase().includes(needle);
  });
  const selectedChecklist = filter.kind === "checklist" ? checklistById.get(filter.id) ?? null : null;

  const recurrenceText = (type: string, rule: string | null) =>
    type === "custom"
      ? t(($) => $.templatesPage.recurrence.everyDays, { count: recurrenceDays(rule) })
      : t(($) => $.templatesPage.recurrence[type as RecurrenceType]);
  const formatDay = (iso: string) => formatDateInWorkspaceTimezone(iso, timezone, locale, calendarSystem);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (reason) {
      setError(formatCommandError(reason));
    } finally {
      setBusy(false);
    }
  }

  const openNewTemplate = () =>
    setTemplateDraft({
      id: null,
      name: "",
      description: "",
      recurrenceType: "weekly",
      customDays: 14,
      assigneeIds: [],
      importance: "medium",
      outcomeVisibility: "observable",
      checklistTemplateId: filter.kind === "checklist" ? filter.id : "",
    });

  const openEditTemplate = (template: TaskTemplate) =>
    setTemplateDraft({
      id: template.id,
      name: template.name,
      description: template.description ?? "",
      recurrenceType: template.recurrenceType,
      customDays: recurrenceDays(template.recurrenceRule),
      assigneeIds: getTemplateAssigneeIds(template),
      importance: template.importance,
      outcomeVisibility: template.outcomeVisibility,
      checklistTemplateId: template.checklistTemplateId ?? "",
    });

  const saveTemplate = (event: FormEvent) => {
    event.preventDefault();
    const draft = templateDraft;
    if (!draft || !draft.name.trim()) return;
    void run(async () => {
      const options = {
        description: draft.description.trim() || null,
        checklistTemplateId: draft.checklistTemplateId || null,
        defaultAssigneeId: draft.assigneeIds[0] ?? null,
        defaultAssigneeIds: draft.assigneeIds,
        importance: draft.importance,
        outcomeVisibility: draft.outcomeVisibility,
      };
      const rule = ruleFor(draft.recurrenceType, draft.customDays);
      if (draft.id) await updateTaskTemplate(workspace.id, draft.id, draft.name.trim(), draft.recurrenceType, rule, options);
      else await createTaskTemplate(workspace.id, draft.name.trim(), draft.recurrenceType, rule, options);
      setTemplateDraft(null);
      await onChanged();
    });
  };

  const saveChecklist = (event: FormEvent) => {
    event.preventDefault();
    const draft = checklistDraft;
    if (!draft || !draft.name.trim()) return;
    void run(async () => {
      const rule = ruleFor(draft.recurrenceType, draft.customDays);
      if (draft.id) await updateChecklistTemplate(workspace.id, draft.id, draft.name.trim(), draft.recurrenceType, rule, draft.active);
      else {
        const created = await createChecklistTemplate(workspace.id, draft.name.trim(), draft.recurrenceType, rule);
        setFilter({ kind: "checklist", id: created.id });
      }
      setChecklistDraft(null);
      await onChanged();
    });
  };

  const generate = (event: FormEvent) => {
    event.preventDefault();
    const draft = generateDraft;
    if (!draft) return;
    void run(async () => {
      const dueAt = dateKeyToDueIso(draft.dateKey, 17, 0);
      if (draft.kind === "template") {
        const created = await generateTasks(workspace.id, draft.template.id, dueAt, draft.count);
        setNotice(t(($) => $.templatesPage.generated, { count: created.length, name: draft.template.name }));
      } else {
        await generateChecklistInstance(workspace.id, draft.checklist.id, dueAt);
        setNotice(t(($) => $.templatesPage.checklistGenerated, { name: draft.checklist.name }));
      }
      setGenerateDraft(null);
      await onChanged();
      await refreshUsage();
    });
  };

  const removeTemplate = (template: TaskTemplate) =>
    run(async () => {
      await deleteTaskTemplate(workspace.id, template.id);
      setConfirmDelete(null);
      await onChanged();
    });

  const removeChecklist = (checklist: ChecklistTemplate) =>
    run(async () => {
      await deleteChecklistTemplate(workspace.id, checklist.id);
      setConfirmDelete(null);
      setFilter({ kind: "all" });
      await onChanged();
    });

  const filterButton = (key: string, active: boolean, label: string, count: number, onClick: () => void) => (
    <button
      type="button"
      key={key}
      aria-pressed={active}
      className={`tm-filter-item ${active ? "is-active" : ""}`}
      onClick={() => {
        onClick();
        setConfirmDelete(null);
      }}
    >
      <span className="tm-filter-label">{label}</span>
      <span className="tm-filter-count">{count}</span>
    </button>
  );

  return (
    <section className="panel-card app-page sx-page tm-page lb-page tp-page" aria-labelledby="templates-page-title">
      <PageHeader
        titleId="templates-page-title"
        title={t(($) => $.templatesPage.title)}
        subtitle={t(($) => $.templatesPage.subtitle)}
        actions={
          <>
            <button
              type="button"
              className="sx-btn"
              onClick={() => setChecklistDraft({ id: null, name: "", recurrenceType: "weekly", customDays: 14, active: true })}
            >
              <PlusIcon size={15} />
              <span>{t(($) => $.templatesPage.newChecklist)}</span>
            </button>
            <button type="button" className="btn-cta" onClick={openNewTemplate}>
              <span className="btn-cta-icon" aria-hidden="true"><PlusIcon size={16} /></span>
              <span>{t(($) => $.templatesPage.newTemplate)}</span>
            </button>
          </>
        }
      />

      {error && (
        <div className="sx-msg is-error tm-error" role="alert">
          <AlertCircleIcon size={15} />
          <span>{error}</span>
          <button type="button" className="tm-icon-btn" aria-label={t(($) => $.common.close)} onClick={() => setError(null)}>
            <XIcon size={14} />
          </button>
        </div>
      )}
      {notice && (
        <div className="sx-msg is-success tm-error" role="status">
          <span>{notice}</span>
          <button type="button" className="tm-icon-btn" aria-label={t(($) => $.common.close)} onClick={() => setNotice(null)}>
            <XIcon size={14} />
          </button>
        </div>
      )}

      {reusable.length === 0 && checklistTemplates.length === 0 ? (
        <div className="sx-empty">
          <RepeatIcon size={32} className="muted" />
          <p className="tm-empty-title">{t(($) => $.templatesPage.emptyTitle)}</p>
          <p>{t(($) => $.templatesPage.emptyDesc)}</p>
          <button type="button" className="sx-btn is-primary" onClick={openNewTemplate}>
            <PlusIcon size={15} />
            <span>{t(($) => $.templatesPage.newTemplate)}</span>
          </button>
        </div>
      ) : (
        <section className="sx-group tm-people lb-body">
          <div className="sx-group-info">
            <div className="sx-group-title">
              <h3 id="templates-repeat-title">{t(($) => $.templatesPage.repeatFilter)}</h3>
            </div>
            <div className="tm-filter" role="group" aria-labelledby="templates-repeat-title">
              {filterButton("all", filter.kind === "all", t(($) => $.common.all), reusable.length, () => setFilter({ kind: "all" }))}
              {RECURRENCE_TYPES.filter((type) => type !== "one_time").map((type) =>
                filterButton(
                  type,
                  filter.kind === "recurrence" && filter.value === type,
                  t(($) => $.templatesPage.recurrence[type]),
                  reusable.filter((item) => item.recurrenceType === type).length,
                  () => setFilter({ kind: "recurrence", value: type }),
                ),
              )}
            </div>
            {checklistTemplates.length > 0 && (
              <>
                <div className="sx-group-title tp-filter-heading">
                  <h3 id="templates-checklist-title">{t(($) => $.templatesPage.checklists)}</h3>
                </div>
                <div className="tm-filter" role="group" aria-labelledby="templates-checklist-title">
                  {checklistTemplates.map((checklist) =>
                    filterButton(
                      checklist.id,
                      filter.kind === "checklist" && filter.id === checklist.id,
                      checklist.name,
                      reusable.filter((item) => item.checklistTemplateId === checklist.id).length,
                      () => setFilter({ kind: "checklist", id: checklist.id }),
                    ),
                  )}
                </div>
              </>
            )}
          </div>

          <div className="sx-group-body">
            {selectedChecklist && (
              <div className="sx-card lb-detail-head tp-checklist-head">
                <div className="tp-checklist-copy">
                  <h3 className="lb-name" title={selectedChecklist.name}>
                    {selectedChecklist.name}
                  </h3>
                  <span className="lb-count">
                    {recurrenceText(selectedChecklist.recurrenceType, selectedChecklist.recurrenceRule)}
                    {" · "}
                    {selectedChecklist.active ? t(($) => $.common.active) : t(($) => $.common.disabled)}
                  </span>
                </div>
                {confirmDelete === selectedChecklist.id ? (
                  <span className="lb-confirm" role="group" aria-label={t(($) => $.templatesPage.deleteChecklistConfirm)}>
                    <span>{t(($) => $.templatesPage.deleteChecklistConfirm)}</span>
                    <button type="button" className="sx-btn is-sm is-danger" disabled={busy} onClick={() => void removeChecklist(selectedChecklist)}>
                      {t(($) => $.common.delete)}
                    </button>
                    <button type="button" className="sx-btn is-sm" onClick={() => setConfirmDelete(null)}>
                      {t(($) => $.common.cancel)}
                    </button>
                  </span>
                ) : (
                  <span className="tp-row-actions">
                    <button
                      type="button"
                      className="sx-btn is-sm"
                      disabled={!selectedChecklist.active}
                      onClick={() => setGenerateDraft({ kind: "checklist", checklist: selectedChecklist, dateKey: today })}
                    >
                      <PlayIcon size={13} />
                      <span>{t(($) => $.templatesPage.generateChecklist)}</span>
                    </button>
                    <button
                      type="button"
                      className="tm-icon-btn"
                      aria-label={t(($) => $.common.edit)}
                      title={t(($) => $.common.edit)}
                      onClick={() =>
                        setChecklistDraft({
                          id: selectedChecklist.id,
                          name: selectedChecklist.name,
                          recurrenceType: selectedChecklist.recurrenceType,
                          customDays: recurrenceDays(selectedChecklist.recurrenceRule),
                          active: Boolean(selectedChecklist.active),
                        })
                      }
                    >
                      <EditIcon size={15} />
                    </button>
                    <button
                      type="button"
                      className="tm-icon-btn is-danger"
                      aria-label={t(($) => $.common.delete)}
                      title={t(($) => $.common.delete)}
                      onClick={() => setConfirmDelete(selectedChecklist.id)}
                    >
                      <TrashIcon size={15} />
                    </button>
                  </span>
                )}
              </div>
            )}

            <div className="tm-search">
              <SearchIcon size={15} />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t(($) => $.templatesPage.searchPlaceholder)}
                aria-label={t(($) => $.templatesPage.searchPlaceholder)}
              />
            </div>

            {visible.length === 0 ? (
              <div className="sx-empty lb-empty">
                <p>{t(($) => $.templatesPage.noMatches)}</p>
              </div>
            ) : (
              <ul className="sx-card lb-tasks tp-list">
                {visible.map((template) => {
                  const stats = usage.get(template.id);
                  const assignees = getTemplateAssigneeIds(template)
                    .map((id) => nameOf(peopleById.get(id)))
                    .filter(Boolean)
                    .join(", ");
                  const checklist = template.checklistTemplateId ? checklistById.get(template.checklistTemplateId) : undefined;
                  const meta = [
                    recurrenceText(template.recurrenceType, template.recurrenceRule),
                    assignees || t(($) => $.templatesPage.noAssignee),
                    t(($) => $.badges.importance[template.importance]),
                    checklist && filter.kind !== "checklist" ? checklist.name : null,
                  ].filter(Boolean);
                  return (
                    <li key={template.id} className="lb-task tp-row">
                      <span className="tp-row-copy">
                        <span className="lb-task-title" title={template.name}>
                          {template.name}
                        </span>
                        <small className="tp-row-meta">{meta.join(" · ")}</small>
                        <small className="tp-row-meta">
                          {stats
                            ? t(($) => $.templatesPage.usage, {
                                count: stats.taskCount,
                                open: stats.openCount,
                                last: stats.lastDueAt ? formatDay(stats.lastDueAt) : "—",
                              })
                            : t(($) => $.templatesPage.unused)}
                        </small>
                      </span>
                      {confirmDelete === template.id ? (
                        <span className="lb-confirm" role="group" aria-label={t(($) => $.templatesPage.deleteConfirm)}>
                          <span>{t(($) => $.templatesPage.deleteConfirm)}</span>
                          <button type="button" className="sx-btn is-sm is-danger" disabled={busy} onClick={() => void removeTemplate(template)}>
                            {t(($) => $.common.delete)}
                          </button>
                          <button type="button" className="sx-btn is-sm" onClick={() => setConfirmDelete(null)}>
                            {t(($) => $.common.cancel)}
                          </button>
                        </span>
                      ) : (
                        <span className="tp-row-actions">
                          <button
                            type="button"
                            className="sx-btn is-sm"
                            onClick={() => setGenerateDraft({ kind: "template", template, dateKey: today, count: 4 })}
                          >
                            <PlayIcon size={13} />
                            <span>{t(($) => $.templatesPage.generate)}</span>
                          </button>
                          <button
                            type="button"
                            className="tm-icon-btn"
                            aria-label={`${t(($) => $.common.edit)}: ${template.name}`}
                            title={t(($) => $.common.edit)}
                            onClick={() => openEditTemplate(template)}
                          >
                            <EditIcon size={15} />
                          </button>
                          <button
                            type="button"
                            className="tm-icon-btn is-danger"
                            disabled={Boolean(stats)}
                            aria-label={`${t(($) => $.common.delete)}: ${template.name}`}
                            title={stats ? t(($) => $.templatesPage.deleteBlocked) : t(($) => $.common.delete)}
                            onClick={() => setConfirmDelete(template.id)}
                          >
                            <TrashIcon size={15} />
                          </button>
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>
      )}

      {templateDraft && (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setTemplateDraft(null)}>
          <form
            className="modal-card lb-modal tp-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="template-modal-title"
            onMouseDown={(event) => event.stopPropagation()}
            onSubmit={saveTemplate}
          >
            <div className="modal-header">
              <h3 id="template-modal-title">
                {templateDraft.id ? t(($) => $.templatesPage.editTemplate) : t(($) => $.templatesPage.newTemplate)}
              </h3>
              <button type="button" className="modal-close-btn" onClick={() => setTemplateDraft(null)} aria-label={t(($) => $.common.close)}>
                <XIcon size={16} />
              </button>
            </div>
            <div className="lb-modal-body tp-modal-body">
              <label className="sx-field">
                <span className="sx-field-label">{t(($) => $.templatesPage.nameField)}</span>
                <input
                  className="sx-input"
                  autoFocus
                  value={templateDraft.name}
                  onChange={(event) => setTemplateDraft({ ...templateDraft, name: event.target.value })}
                  placeholder={t(($) => $.templatesPage.namePlaceholder)}
                />
              </label>
              <label className="sx-field">
                <span className="sx-field-label">{t(($) => $.common.description)}</span>
                <textarea
                  className="sx-input"
                  rows={3}
                  value={templateDraft.description}
                  onChange={(event) => setTemplateDraft({ ...templateDraft, description: event.target.value })}
                />
              </label>
              <RecurrenceFields
                allowOneTime={templateDraft.recurrenceType === "one_time"}
                type={templateDraft.recurrenceType}
                days={templateDraft.customDays}
                onChange={(recurrenceType, customDays) => setTemplateDraft({ ...templateDraft, recurrenceType, customDays })}
              />
              <div className="sx-field">
                <span className="sx-field-label">{t(($) => $.templatesPage.assigneesField)}</span>
                <AssigneePicker
                  people={people}
                  teams={teams}
                  value={templateDraft.assigneeIds}
                  onChange={(assigneeIds) => setTemplateDraft({ ...templateDraft, assigneeIds })}
                  label={t(($) => $.templatesPage.assigneesField)}
                  multiple
                />
              </div>
              <div className="sx-field-grid">
                <div className="sx-field">
                  <span className="sx-field-label">{t(($) => $.common.priority)}</span>
                  <ImportanceSelect
                    value={templateDraft.importance}
                    mode="exact"
                    ariaLabel={t(($) => $.common.priority)}
                    onChange={(importance) => setTemplateDraft({ ...templateDraft, importance })}
                  />
                </div>
                <label className="sx-field">
                  <span className="sx-field-label">{t(($) => $.templatesPage.checklistField)}</span>
                  <select
                    className="quiet-select"
                    value={templateDraft.checklistTemplateId}
                    onChange={(event) => setTemplateDraft({ ...templateDraft, checklistTemplateId: event.target.value })}
                  >
                    <option value="">{t(($) => $.templatesPage.noChecklist)}</option>
                    {checklistTemplates.map((checklist) => (
                      <option key={checklist.id} value={checklist.id}>
                        {checklist.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="tp-check">
                <input
                  type="checkbox"
                  checked={templateDraft.outcomeVisibility === "non_observable"}
                  onChange={(event) =>
                    setTemplateDraft({ ...templateDraft, outcomeVisibility: event.target.checked ? "non_observable" : "observable" })
                  }
                />
                <span>{t(($) => $.templatesPage.behindScenes)}</span>
              </label>
            </div>
            <div className="calendar-modal-footer">
              <button type="button" className="sx-btn" onClick={() => setTemplateDraft(null)}>
                {t(($) => $.common.cancel)}
              </button>
              <button type="submit" className="sx-btn is-primary" disabled={busy || !templateDraft.name.trim()}>
                {t(($) => $.templatesPage.save)}
              </button>
            </div>
          </form>
        </div>
      )}

      {checklistDraft && (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setChecklistDraft(null)}>
          <form
            className="modal-card lb-modal tp-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="checklist-modal-title"
            onMouseDown={(event) => event.stopPropagation()}
            onSubmit={saveChecklist}
          >
            <div className="modal-header">
              <h3 id="checklist-modal-title">
                {checklistDraft.id ? t(($) => $.templatesPage.editChecklist) : t(($) => $.templatesPage.newChecklist)}
              </h3>
              <button type="button" className="modal-close-btn" onClick={() => setChecklistDraft(null)} aria-label={t(($) => $.common.close)}>
                <XIcon size={16} />
              </button>
            </div>
            <div className="lb-modal-body tp-modal-body">
              <p className="sx-hint">{t(($) => $.templatesPage.checklistHint)}</p>
              <label className="sx-field">
                <span className="sx-field-label">{t(($) => $.templatesPage.nameField)}</span>
                <input
                  className="sx-input"
                  autoFocus
                  value={checklistDraft.name}
                  onChange={(event) => setChecklistDraft({ ...checklistDraft, name: event.target.value })}
                  placeholder={t(($) => $.templatesPage.checklistPlaceholder)}
                />
              </label>
              <RecurrenceFields
                allowOneTime
                type={checklistDraft.recurrenceType}
                days={checklistDraft.customDays}
                onChange={(recurrenceType, customDays) => setChecklistDraft({ ...checklistDraft, recurrenceType, customDays })}
              />
              {checklistDraft.id && (
                <label className="tp-check">
                  <input
                    type="checkbox"
                    checked={checklistDraft.active}
                    onChange={(event) => setChecklistDraft({ ...checklistDraft, active: event.target.checked })}
                  />
                  <span>{t(($) => $.templatesPage.checklistActive)}</span>
                </label>
              )}
            </div>
            <div className="calendar-modal-footer">
              <button type="button" className="sx-btn" onClick={() => setChecklistDraft(null)}>
                {t(($) => $.common.cancel)}
              </button>
              <button type="submit" className="sx-btn is-primary" disabled={busy || !checklistDraft.name.trim()}>
                {t(($) => $.templatesPage.save)}
              </button>
            </div>
          </form>
        </div>
      )}

      {generateDraft && (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setGenerateDraft(null)}>
          <form
            className="modal-card lb-modal tp-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="generate-modal-title"
            onMouseDown={(event) => event.stopPropagation()}
            onSubmit={generate}
          >
            <div className="modal-header">
              <div>
                <h3 id="generate-modal-title">
                  {generateDraft.kind === "template"
                    ? t(($) => $.templatesPage.generateTitle)
                    : t(($) => $.templatesPage.generateChecklistTitle)}
                </h3>
                <p className="modal-subtitle">
                  {generateDraft.kind === "template" ? generateDraft.template.name : generateDraft.checklist.name}
                </p>
              </div>
              <button type="button" className="modal-close-btn" onClick={() => setGenerateDraft(null)} aria-label={t(($) => $.common.close)}>
                <XIcon size={16} />
              </button>
            </div>
            <div className="lb-modal-body tp-modal-body">
              <div className="sx-field">
                <span className="sx-field-label">
                  {generateDraft.kind === "template" ? t(($) => $.templatesPage.firstDue) : t(($) => $.templatesPage.periodDate)}
                </span>
                <DatePicker
                  value={generateDraft.dateKey}
                  onChange={(dateKey) => dateKey && setGenerateDraft({ ...generateDraft, dateKey })}
                  ariaLabel={t(($) => $.templatesPage.firstDue)}
                />
              </div>
              {generateDraft.kind === "template" && (
                <label className="sx-field">
                  <span className="sx-field-label">{t(($) => $.templatesPage.countField)}</span>
                  <input
                    className="sx-input"
                    type="number"
                    min={1}
                    max={generateDraft.template.recurrenceType === "one_time" ? 1 : 52}
                    value={generateDraft.count}
                    onChange={(event) =>
                      setGenerateDraft({ ...generateDraft, count: Math.max(1, Math.min(52, Number(event.target.value) || 1)) })
                    }
                  />
                  <span className="sx-hint">
                    {t(($) => $.templatesPage.countHint, {
                      recurrence: recurrenceText(generateDraft.template.recurrenceType, generateDraft.template.recurrenceRule),
                    })}
                  </span>
                </label>
              )}
            </div>
            <div className="calendar-modal-footer">
              <button type="button" className="sx-btn" onClick={() => setGenerateDraft(null)}>
                {t(($) => $.common.cancel)}
              </button>
              <button type="submit" className="sx-btn is-primary" disabled={busy}>
                {t(($) => $.templatesPage.generate)}
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}

function RecurrenceFields({
  allowOneTime = false,
  type,
  days,
  onChange,
}: {
  /** One-time task templates would be hidden from this screen, so they are offered only where they stay visible. */
  allowOneTime?: boolean;
  type: RecurrenceType;
  days: number;
  onChange: (type: RecurrenceType, days: number) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="sx-field-grid">
      <label className="sx-field">
        <span className="sx-field-label">{t(($) => $.templatesPage.repeatField)}</span>
        <select className="quiet-select" value={type} onChange={(event) => onChange(event.target.value as RecurrenceType, days)}>
          {RECURRENCE_TYPES.filter((value) => allowOneTime || value !== "one_time").map((value) => (
            <option key={value} value={value}>
              {t(($) => $.templatesPage.recurrence[value])}
            </option>
          ))}
        </select>
      </label>
      {type === "custom" && (
        <label className="sx-field">
          <span className="sx-field-label">{t(($) => $.templatesPage.everyField)}</span>
          <input
            className="sx-input"
            type="number"
            min={1}
            max={365}
            value={days}
            onChange={(event) => onChange(type, Math.max(1, Math.min(365, Number(event.target.value) || 1)))}
          />
        </label>
      )}
    </div>
  );
}
