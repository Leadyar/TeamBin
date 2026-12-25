import type { Evidence } from "../../lib/tauri";
import { useI18n } from "../../lib/i18n";
import { EvidenceComposer, EvidenceListAndPreview } from "../shared/MediaPreview";
import { LinkedDocuments } from "../documents/LinkedDocuments";

export interface TaskEvidenceTabProps {
  workspaceId: string;
  taskId: string;
  evidence: Evidence[];
  onEvidenceCreated: (evidence: Evidence) => void;
}

export function TaskEvidenceTab({
  workspaceId,
  taskId,
  evidence,
  onEvidenceCreated,
}: TaskEvidenceTabProps) {
  const { t } = useI18n();

  return (
    <>
      <div className="drawer-card">
        <h3 className="drawer-card-label">{t(($) => $.history.attachHeading)}</h3>
        <EvidenceComposer
          workspaceId={workspaceId}
          taskInstanceId={taskId}
          observationId={null}
          onCreated={onEvidenceCreated}
        />
      </div>

      <div className="drawer-card">
        <h3 className="drawer-card-label">
          {t(($) => $.drawer.tabEvidence)} ({evidence.length})
        </h3>
        <EvidenceListAndPreview workspaceId={workspaceId} items={evidence} />
      </div>

      <div className="drawer-card">
        <LinkedDocuments workspaceId={workspaceId} targetType="task" targetId={taskId} />
      </div>
    </>
  );
}
