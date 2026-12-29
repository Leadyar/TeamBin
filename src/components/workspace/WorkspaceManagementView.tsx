import { useEffect, useState, type FormEvent } from "react";
import {
  createWorkspace,
  deleteWorkspace,
  seedSampleWorkspace,
  updateWorkspace,
  type Workspace,
} from "../../lib/tauri";
import { formatCommandError } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { AlertCircleIcon, CheckCircleIcon, CheckIcon, PlusIcon } from "../shared/Icons";
import { WorkspaceCreateForm } from "./WorkspaceCreateForm";
import { WorkspaceDetails, workspaceColorStyle } from "./WorkspaceDetails";
import { WorkspaceDeleteModal } from "./WorkspaceDeleteModal";
import { PageHeader } from "../shared/PageHeader";
import { DEFAULT_WORKSPACE_COLOR } from "../../lib/workspaceColor";

type WorkspaceManagementViewProps = {
  workspaces: Workspace[];
  activeWorkspaceId: string | null;
  defaultTimezone: string;
  onSelectWorkspace: (id: string) => void;
  onWorkspaceCreated: (workspace: Workspace) => void;
  onWorkspaceUpdated: (workspace: Workspace) => void;
  onWorkspaceDeleted: (id: string) => void;
};

export function WorkspaceManagementView({
  workspaces,
  activeWorkspaceId,
  defaultTimezone,
  onSelectWorkspace,
  onWorkspaceCreated,
  onWorkspaceUpdated,
  onWorkspaceDeleted,
}: WorkspaceManagementViewProps) {
  const { locale, t } = useI18n();
  const [newName, setNewName] = useState("");
  const [newTimezone, setNewTimezone] = useState(defaultTimezone);
  const [newColor, setNewColor] = useState(DEFAULT_WORKSPACE_COLOR);
  // A workspace id, "new" for the create form, or null for the active workspace.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editTimezone, setEditTimezone] = useState("");
  const [editColor, setEditColor] = useState(DEFAULT_WORKSPACE_COLOR);
  const [seedingSample, setSeedingSample] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // High-security delete modal state
  const [workspaceToDelete, setWorkspaceToDelete] = useState<Workspace | null>(null);
  const [isDeletingWorkspace, setIsDeletingWorkspace] = useState(false);

  const isCreating = selectedId === "new" || workspaces.length === 0;
  const selected = isCreating
    ? null
    : (workspaces.find((workspace) => workspace.id === selectedId) ??
      workspaces.find((workspace) => workspace.id === activeWorkspaceId) ??
      workspaces[0] ??
      null);

  function resetEditFields(workspace: Workspace | null) {
    setEditName(workspace?.name ?? "");
    setEditTimezone(workspace?.timezone ?? "");
    setEditColor(workspace?.color || DEFAULT_WORKSPACE_COLOR);
  }

  // Load the form whenever another workspace is selected or the selected one changes.
  useEffect(() => {
    resetEditFields(selected);
  }, [selected?.id, selected?.name, selected?.timezone, selected?.color]);

  function selectItem(id: string) {
    setSelectedId(id);
    setError(null);
    setNotice(null);
  }

  function openDeleteModal(workspace: Workspace) {
    if (workspaces.length <= 1) return;
    setWorkspaceToDelete(workspace);
    setError(null);
  }

  function closeDeleteModal() {
    if (isDeletingWorkspace) return;
    setWorkspaceToDelete(null);
  }

  async function executeDelete() {
    if (!workspaceToDelete || workspaces.length <= 1) return;
    setIsDeletingWorkspace(true);
    setError(null);
    setNotice(null);
    try {
      await deleteWorkspace(workspaceToDelete.id);
      onWorkspaceDeleted(workspaceToDelete.id);
      setSelectedId(null);
      setNotice(t(($) => $.workspaces.deletedNotice, { name: workspaceToDelete.name }));
      setWorkspaceToDelete(null);
    } catch (reason) {
      setError(formatCommandError(reason));
    } finally {
      setIsDeletingWorkspace(false);
    }
  }

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const workspace = await createWorkspace(newName, newTimezone, newColor);
      onWorkspaceCreated(workspace);
      setSelectedId(workspace.id);
      setNewName("");
      setNewColor(DEFAULT_WORKSPACE_COLOR);
      setNotice(t(($) => $.workspaces.createdNotice, { name: workspace.name }));
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }

  async function handleUpdate(event: FormEvent) {
    event.preventDefault();
    if (!selected) return;
    setError(null);
    setNotice(null);
    try {
      const workspace = await updateWorkspace(selected.id, editName, editTimezone, editColor);
      onWorkspaceUpdated(workspace);
      setNotice(t(($) => $.workspaces.updatedNotice, { name: workspace.name }));
    } catch (reason) {
      setError(formatCommandError(reason));
    }
  }

  async function handleSeedSample() {
    setError(null);
    setNotice(null);
    setSeedingSample(true);
    try {
      const workspace = await seedSampleWorkspace(undefined, defaultTimezone, locale);
      onWorkspaceCreated(workspace);
      onSelectWorkspace(workspace.id);
      setSelectedId(workspace.id);
      setNotice(t(($) => $.workspaces.createdNotice, { name: workspace.name }));
    } catch (reason) {
      setError(formatCommandError(reason));
    } finally {
      setSeedingSample(false);
    }
  }

  return (
    <section className="panel-card app-page sx-page tm-page ws-page" aria-labelledby="workspaces-title">
      <PageHeader
        titleId="workspaces-title"
        title={t(($) => $.workspaces.title)}
        subtitle={t(($) => $.workspaces.subtitle)}
        actions={
          <>
            <button type="button" className="btn-cta" onClick={() => selectItem("new")}>
              <span className="btn-cta-icon" aria-hidden="true"><PlusIcon size={16} /></span>
              <span>{t(($) => $.workspaces.newWorkspaceItem)}</span>
            </button>
          </>
        }
      />

      {error && !workspaceToDelete && (
        <p className="sx-msg is-error tm-error" role="alert">
          <AlertCircleIcon size={15} />
          <span>{error}</span>
        </p>
      )}
      {notice && (
        <p className="sx-msg is-success ws-notice" role="status">
          <CheckCircleIcon size={15} />
          <span>{notice}</span>
        </p>
      )}

      <section className="sx-group tm-people ws-layout">
        <div className="sx-group-info">
          <div className="sx-group-title">
            <h3 id="workspace-list-title">{t(($) => $.workspaces.listTitle)}</h3>
            <span className="sx-count">{workspaces.length}</span>
          </div>
          <p>{t(($) => $.workspaces.listDesc)}</p>
          <div className="tm-filter ws-list" role="group" aria-labelledby="workspace-list-title">
            {workspaces.map((workspace) => {
              const current = !isCreating && selected?.id === workspace.id;
              return (
                <button
                  key={workspace.id}
                  type="button"
                  aria-pressed={current}
                  className={`tm-filter-item ws-list-item ${current ? "is-active" : ""}`}
                  style={workspaceColorStyle(workspace.color)}
                  onClick={() => selectItem(workspace.id)}
                >
                  <span className="ws-swatch" aria-hidden="true" />
                  <span className="ws-list-copy">
                    <span className="tm-filter-label">{workspace.name}</span>
                    <span className="ws-list-tz" dir="ltr">
                      {workspace.timezone}
                    </span>
                  </span>
                  {workspace.id === activeWorkspaceId && (
                    <span className="ws-active-tag is-compact" title={t(($) => $.common.active)}>
                      <CheckIcon size={11} />
                      <span className="ws-active-text">{t(($) => $.common.active)}</span>
                    </span>
                  )}
                </button>
              );
            })}
            <button
              type="button"
              aria-pressed={isCreating}
              className={`tm-filter-item ws-list-item is-new ${isCreating ? "is-active" : ""}`}
              onClick={() => selectItem("new")}
            >
              <span className="ws-swatch is-new" aria-hidden="true">
                <PlusIcon size={13} />
              </span>
              <span className="tm-filter-label">{t(($) => $.workspaces.newWorkspaceItem)}</span>
            </button>
          </div>
        </div>

        <div className="sx-group-body sx-panel" key={isCreating ? "new" : selected?.id}>
          {isCreating || !selected ? (
            <WorkspaceCreateForm
              newName={newName}
              onNewNameChange={setNewName}
              newTimezone={newTimezone}
              onNewTimezoneChange={setNewTimezone}
              newColor={newColor}
              onNewColorChange={setNewColor}
              seedingSample={seedingSample}
              onSubmit={handleCreate}
              onSeedSample={() => void handleSeedSample()}
            />
          ) : (
            <WorkspaceDetails
              workspace={selected}
              isActive={selected.id === activeWorkspaceId}
              canDelete={workspaces.length > 1}
              editName={editName}
              onEditNameChange={setEditName}
              editTimezone={editTimezone}
              onEditTimezoneChange={setEditTimezone}
              editColor={editColor}
              onEditColorChange={setEditColor}
              onSelect={() => onSelectWorkspace(selected.id)}
              onDiscard={() => resetEditFields(selected)}
              onSave={handleUpdate}
              onDeleteRequest={() => openDeleteModal(selected)}
            />
          )}
        </div>
      </section>

      {/* High-security modal for permanently deleting a workspace */}
      <WorkspaceDeleteModal
        workspace={workspaceToDelete}
        isDeleting={isDeletingWorkspace}
        error={error}
        onClose={closeDeleteModal}
        onConfirm={executeDelete}
      />
    </section>
  );
}
