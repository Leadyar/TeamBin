import { useEffect, useRef, useState, type CSSProperties } from "react";
import { CheckIcon, ChevronDownIcon, SlidersIcon } from "../shared/Icons";
import { useI18n } from "../../lib/i18n";
import type { Workspace } from "../../lib/tauri";
import { workspaceCssColor } from "../../lib/workspaceColor";

function workspaceStyle(color: string | undefined): CSSProperties {
  return { "--workspace-color": workspaceCssColor(color) } as CSSProperties;
}

type WorkspaceSwitcherProps = {
  workspaces: Workspace[];
  activeWorkspaceId: string | null;
  onChange: (workspaceId: string) => void;
  onOpenSettings: () => void;
};

export function WorkspaceSwitcher({
  workspaces,
  activeWorkspaceId,
  onChange,
  onOpenSettings,
}: WorkspaceSwitcherProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const activeWorkspace = workspaces.find((workspace) => workspace.id === activeWorkspaceId) ?? null;

  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: PointerEvent) {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [open]);

  useEffect(() => {
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("keydown", handleEscape);
    return () => document.removeEventListener("keydown", handleEscape);
  }, []);

  function selectWorkspace(id: string) {
    onChange(id);
    setOpen(false);
  }

  if (workspaces.length <= 1) {
    return null;
  }

  return (
    <div className="workspace-switcher-wrap" ref={wrapperRef}>
      <button
        type="button"
        className={`workspace-switcher ${open ? "is-open" : ""}`}
        style={workspaceStyle(activeWorkspace?.color)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t(($) => $.nav.workspaceEyebrow)}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="workspace-switcher-dot" aria-hidden="true" />
        <span className="workspace-switcher-copy">
          <span className="workspace-switcher-label">{t(($) => $.nav.workspaceEyebrow)}</span>
          <strong>{activeWorkspace?.name ?? t(($) => $.nav.noWorkspaceYet)}</strong>
        </span>
        <ChevronDownIcon size={15} />
      </button>

      {open && (
        <div className="workspace-menu" role="menu" aria-label={t(($) => $.nav.workspaceEyebrow)}>
          <div className="workspace-menu-heading">
            <span className="eyebrow">{t(($) => $.nav.workspaceEyebrow)}</span>
            <strong>{t(($) => $.nav.workspaceSwitcherTitle)}</strong>
          </div>
          {workspaces.length > 0 ? (
            <div className="workspace-menu-list">
              {workspaces.map((workspace) => {
                const isActive = workspace.id === activeWorkspaceId;
                return (
                  <button
                    key={workspace.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={isActive}
                    className={`workspace-menu-item ${isActive ? "is-active" : ""}`}
                    style={workspaceStyle(workspace.color)}
                    onClick={() => selectWorkspace(workspace.id)}
                  >
                    <span className="workspace-menu-dot" aria-hidden="true" />
                    <span className="workspace-menu-item-copy">
                      <strong>{workspace.name}</strong>
                      <small className="workspace-menu-jira">
                        {workspace.connectedJira
                          ? `${t(($) => $.workspaces.connectedJiraPrefix)} ${workspace.connectedJira}`
                          : t(($) => $.workspaces.noConnectedJira)}
                      </small>
                    </span>
                    {isActive && <CheckIcon size={15} />}
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="workspace-menu-empty">{t(($) => $.nav.noWorkspaceYet)}</p>
          )}
          <div className="workspace-menu-divider" />
          <button
            type="button"
            role="menuitem"
            className="workspace-menu-manage"
            onClick={() => {
              setOpen(false);
              onOpenSettings();
            }}
          >
            <SlidersIcon size={14} />
            <span>{t(($) => $.nav.workspaceManage)}</span>
          </button>
        </div>
      )}
    </div>
  );
}
