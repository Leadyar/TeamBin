import { useI18n } from "../../lib/i18n";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronsLeftIcon,
  ChevronsRightIcon,
} from "../shared/Icons";

export interface JiraIssuesPaginationProps {
  currentPage: number;
  totalCount: number;
  pageSize: number;
  numFmt: Intl.NumberFormat;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
}

export function JiraIssuesPagination({
  currentPage,
  totalCount,
  pageSize,
  numFmt,
  onPageChange,
  onPageSizeChange,
}: JiraIssuesPaginationProps) {
  const { t, dir } = useI18n();
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const validPage = Math.min(currentPage, totalPages);

  function getPaginationItems(current: number, total: number) {
    if (total <= 7) {
      return Array.from({ length: total }, (_, i) => i + 1);
    }
    const items: (number | "ellipsis")[] = [1];
    if (current > 3) items.push("ellipsis");
    const start = Math.max(2, current - 1);
    const end = Math.min(total - 1, current + 1);
    for (let i = start; i <= end; i++) {
      items.push(i);
    }
    if (current < total - 2) items.push("ellipsis");
    items.push(total);
    return items;
  }

  return (
    <div className="jira-pagination-bar">
      <div className="jira-pagination-info-group">
        <span className="jira-pagination-range">
          {t(($) => $.integrations.paginationRange, { start: numFmt.format((validPage - 1) * pageSize + 1), end: numFmt.format(Math.min(validPage * pageSize, totalCount)), total: numFmt.format(totalCount) })}
        </span>

        <div className="jira-pagination-size-wrap">
          <span className="jira-pagination-size-label">{t(($) => $.integrations.pageSizeLabel)}</span>
          <div className="jira-pagination-size-chips">
            {[10, 15, 25, 50].map((size) => (
              <button
                key={size}
                type="button"
                className={`jira-page-size-chip ${pageSize === size ? "is-active" : ""}`}
                onClick={() => {
                  onPageSizeChange(size);
                  onPageChange(1);
                }}
              >
                {numFmt.format(size)}
              </button>
            ))}
          </div>
        </div>
      </div>

      {totalPages > 1 && (
        <div className="jira-pagination-nav">
          <button
            type="button"
            className="jira-page-nav-btn"
            disabled={validPage <= 1}
            onClick={() => onPageChange(1)}
            title={t(($) => $.integrations.paginationFirst)}
            aria-label={t(($) => $.integrations.paginationFirst)}
          >
            {dir === "rtl" ? <ChevronsRightIcon size={14} /> : <ChevronsLeftIcon size={14} />}
          </button>

          <button
            type="button"
            className="jira-page-nav-btn"
            disabled={validPage <= 1}
            onClick={() => onPageChange(Math.max(1, validPage - 1))}
            title={t(($) => $.integrations.paginationPrev)}
            aria-label={t(($) => $.integrations.paginationPrev)}
          >
            {dir === "rtl" ? <ChevronRightIcon size={14} /> : <ChevronLeftIcon size={14} />}
          </button>

          <div className="jira-page-numbers">
            {getPaginationItems(validPage, totalPages).map((item, idx) =>
              item === "ellipsis" ? (
                <span key={`ellipsis-${idx}`} className="jira-page-ellipsis">
                  …
                </span>
              ) : (
                <button
                  key={item}
                  type="button"
                  className={`jira-page-num-btn ${item === validPage ? "is-active" : ""}`}
                  onClick={() => onPageChange(item)}
                >
                  {numFmt.format(item)}
                </button>
              ),
            )}
          </div>

          <button
            type="button"
            className="jira-page-nav-btn"
            disabled={validPage >= totalPages}
            onClick={() => onPageChange(Math.min(totalPages, validPage + 1))}
            title={t(($) => $.integrations.paginationNext)}
            aria-label={t(($) => $.integrations.paginationNext)}
          >
            {dir === "rtl" ? <ChevronLeftIcon size={14} /> : <ChevronRightIcon size={14} />}
          </button>

          <button
            type="button"
            className="jira-page-nav-btn"
            disabled={validPage >= totalPages}
            onClick={() => onPageChange(totalPages)}
            title={t(($) => $.integrations.paginationLast)}
            aria-label={t(($) => $.integrations.paginationLast)}
          >
            {dir === "rtl" ? <ChevronsLeftIcon size={14} /> : <ChevronsRightIcon size={14} />}
          </button>
        </div>
      )}
    </div>
  );
}
