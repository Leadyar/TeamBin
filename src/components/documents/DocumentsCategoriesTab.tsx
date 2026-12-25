import { useMemo, useState } from "react";
import { formatCommandError } from "../../lib/format";
import { intlLocale, useI18n } from "../../lib/i18n";
import { deleteDocumentCategory, saveDocumentCategory, type DocumentCategory } from "../../lib/tauri/documents";
import { EditIcon, PlusIcon, TrashIcon } from "../shared/Icons";
import { SettingsGroup } from "../shared/SettingsLayout";
import { categoryLabel } from "./documentLabels";

type DocumentsCategoriesTabProps = {
  workspaceId: string;
  categories: DocumentCategory[];
  /** An AI run is placing documents; categories cannot change meanwhile. */
  agentBusy: boolean;
  /** Shows the category's documents in the library. */
  onShow: (categoryId: string) => void;
  onChanged: () => void;
  onError: (message: string) => void;
};

type CategoryDraft = { id?: string; name: string; keywords: string; extensions: string };

/** What documents are about, across all folders: open a category's documents or edit how it is recognized. */
export function DocumentsCategoriesTab({ workspaceId, categories, agentBusy, onShow, onChanged, onError }: DocumentsCategoriesTabProps) {
  const { locale, t } = useI18n();
  const numFmt = useMemo(() => new Intl.NumberFormat(intlLocale(locale)), [locale]);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<CategoryDraft | null>(null);

  const used = categories.filter((category) => category.itemCount > 0).sort((a, b) => b.itemCount - a.itemCount);
  const unused = categories.filter((category) => category.itemCount === 0);

  async function run<T>(action: () => Promise<T>): Promise<T | undefined> {
    setBusy(true);
    try {
      return await action();
    } catch (reason) {
      onError(formatCommandError(reason));
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  async function saveCategory() {
    if (!draft) return;
    const saved = await run(() =>
      saveDocumentCategory(workspaceId, {
        id: draft.id,
        name: draft.name.trim() || null,
        keywords: draft.keywords,
        extensions: draft.extensions,
      }),
    );
    if (saved) {
      setDraft(null);
      onChanged();
    }
  }

  async function removeCategory(category: DocumentCategory) {
    const done = await run(async () => {
      await deleteDocumentCategory(workspaceId, category.id);
      return true;
    });
    if (done) {
      setDraft(null);
      onChanged();
    }
  }

  function renderCategory(category: DocumentCategory) {
    if (draft?.id === category.id) {
      return (
        <CategoryEditor
          key={category.id}
          draft={draft}
          folderName={category.folderName}
          busy={busy || agentBusy}
          canDelete={!category.isFallback && category.itemCount === 0}
          onDraft={setDraft}
          onSave={() => void saveCategory()}
          onCancel={() => setDraft(null)}
          onDelete={() => void removeCategory(category)}
        />
      );
    }
    const name = categoryLabel(t, category);
    const rule = category.isFallback ? t(($) => $.documents.settings.fallbackHint) : category.keywords || category.extensions;
    return (
      <div key={category.id} className="sx-row docs-category-row">
        <button
          type="button"
          className="docs-category-open"
          disabled={category.itemCount === 0}
          title={category.itemCount > 0 ? t(($) => $.documents.categories.show, { name }) : undefined}
          onClick={() => onShow(category.id)}
        >
          <span className="sx-row-label" dir="auto">
            {name}
          </span>
          <span className="sx-row-hint" dir="auto" title={rule}>
            {rule || t(($) => $.documents.categories.noRule)}
          </span>
        </button>
        <span className="docs-count">{numFmt.format(category.itemCount)}</span>
        <button
          type="button"
          className="tm-icon-btn"
          disabled={agentBusy}
          onClick={() => setDraft({ id: category.id, name: category.name ?? "", keywords: category.keywords, extensions: category.extensions })}
          aria-label={`${t(($) => $.common.edit)}: ${name}`}
          title={t(($) => $.common.edit)}
        >
          <EditIcon size={14} />
        </button>
      </div>
    );
  }

  return (
    <div className="docs-settings">
      <SettingsGroup title={t(($) => $.documents.settings.categoriesTitle)} description={t(($) => $.documents.settings.categoriesDesc)}>
        {used.length > 0 && <div className="sx-card">{used.map(renderCategory)}</div>}
        {draft && !draft.id ? (
          <div className="sx-card">
            <CategoryEditor
              draft={draft}
              busy={busy || agentBusy}
              canDelete={false}
              onDraft={setDraft}
              onSave={() => void saveCategory()}
              onCancel={() => setDraft(null)}
            />
          </div>
        ) : (
          <div>
            <button
              type="button"
              className="sx-btn is-ghost is-sm"
              disabled={agentBusy}
              onClick={() => setDraft({ name: "", keywords: "", extensions: "" })}
            >
              <PlusIcon size={13} />
              <span>{t(($) => $.documents.settings.addCategory)}</span>
            </button>
          </div>
        )}
      </SettingsGroup>
      {unused.length > 0 && (
        <SettingsGroup title={t(($) => $.documents.categories.unusedTitle)} description={t(($) => $.documents.categories.unusedDesc)}>
          <div className="sx-card">{unused.map(renderCategory)}</div>
        </SettingsGroup>
      )}
    </div>
  );
}

function CategoryEditor({
  draft,
  folderName,
  busy,
  canDelete,
  onDraft,
  onSave,
  onCancel,
  onDelete,
}: {
  draft: CategoryDraft;
  /** Directory for its documents that are in no folder. */
  folderName?: string;
  busy: boolean;
  canDelete: boolean;
  onDraft: (draft: CategoryDraft) => void;
  onSave: () => void;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const { t } = useI18n();
  return (
    <form
      className="docs-category-editor"
      onSubmit={(event) => {
        event.preventDefault();
        onSave();
      }}
    >
      <label className="docs-field">
        <span>{t(($) => $.documents.settings.categoryName)}</span>
        <input
          className="sx-input"
          value={draft.name}
          autoFocus
          required={!draft.id}
          placeholder={draft.id ? t(($) => $.documents.settings.categoryNameDefault) : ""}
          onChange={(event) => onDraft({ ...draft, name: event.target.value })}
        />
      </label>
      <label className="docs-field">
        <span>{t(($) => $.documents.settings.keywords)}</span>
        <textarea
          className="sx-input"
          rows={2}
          value={draft.keywords}
          placeholder={t(($) => $.documents.settings.keywordsHint)}
          onChange={(event) => onDraft({ ...draft, keywords: event.target.value })}
        />
      </label>
      <label className="docs-field">
        <span>{t(($) => $.documents.settings.extensions)}</span>
        <input
          className="sx-input"
          value={draft.extensions}
          placeholder={t(($) => $.documents.settings.extensionsHint)}
          onChange={(event) => onDraft({ ...draft, extensions: event.target.value })}
        />
      </label>
      {folderName && <p className="muted docs-category-folder">{t(($) => $.documents.categories.folderHint, { folder: folderName })}</p>}
      <div className="docs-editor-actions">
        {canDelete && onDelete && (
          <button type="button" className="sx-btn is-sm is-danger" disabled={busy} onClick={onDelete}>
            <TrashIcon size={13} />
            <span>{t(($) => $.common.delete)}</span>
          </button>
        )}
        <span className="docs-spacer" />
        <button type="button" className="sx-btn is-sm" onClick={onCancel}>
          {t(($) => $.common.cancel)}
        </button>
        <button type="submit" className="sx-btn is-sm is-primary" disabled={busy}>
          {t(($) => $.documents.save)}
        </button>
      </div>
    </form>
  );
}
