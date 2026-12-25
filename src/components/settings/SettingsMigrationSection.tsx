import type { MigrationStatus } from "../../lib/tauri";
import { useI18n } from "../../lib/i18n";
import { SettingsGroup } from "../shared/SettingsLayout";

export interface SettingsMigrationSectionProps {
  migrationStatus: MigrationStatus | null;
}

export function SettingsMigrationSection({ migrationStatus }: SettingsMigrationSectionProps) {
  const { t } = useI18n();

  return (
    <SettingsGroup
      title={t(($) => $.settings.migrationTitle)}
      description={t(($) => $.settings.databaseGroupDesc)}
    >
      {migrationStatus ? (
        <dl className="sx-stats">
          <div className="sx-stat">
            <dt>{t(($) => $.settings.schemaVersionLabel)}</dt>
            <dd>v{migrationStatus.schemaVersion}</dd>
          </div>
          <div className="sx-stat">
            <dt>{t(($) => $.settings.appliedMigrationsLabel)}</dt>
            <dd>{migrationStatus.appliedCount}</dd>
          </div>
          <div className="sx-stat">
            <dt>{t(($) => $.settings.safetySnapshotsLabel)}</dt>
            <dd>{migrationStatus.preMigrationBackups.length}</dd>
          </div>
        </dl>
      ) : (
        <p className="sx-hint">{t(($) => $.settings.loadingMigration)}</p>
      )}
    </SettingsGroup>
  );
}
