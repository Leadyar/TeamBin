import { SettingsSyncSection } from "./SettingsSyncSection";
import { useI18n } from "../../lib/i18n";
import { PageHeader } from "../shared/PageHeader";

export function SyncView() {
  const { t } = useI18n();

  return (
    <section className="panel-card app-page sh-page" aria-labelledby="sync-view-title">
      <PageHeader titleId="sync-view-title" title={t(($) => $.sync.hub.title)} subtitle={t(($) => $.sync.hub.subtitle)} />
      <SettingsSyncSection />
    </section>
  );
}
