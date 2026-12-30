import type { ReactNode } from "react";

/** One settings topic: explanation on the start side, controls on the end side. */
export function SettingsGroup({
  title,
  description,
  aside,
  children,
}: {
  title: string;
  description?: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="sx-group">
      <div className="sx-group-info">
        <div className="sx-group-title">
          <h3>{title}</h3>
          {aside}
        </div>
        {description && <p>{description}</p>}
      </div>
      <div className="sx-group-body">{children}</div>
    </section>
  );
}

/** A labelled line inside a group body with its control at the end. */
export function SettingsRow({
  label,
  hint,
  labelId,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  labelId?: string;
  children: ReactNode;
}) {
  return (
    <div className="sx-row">
      <div className="sx-row-copy">
        <span className="sx-row-label" id={labelId}>
          {label}
        </span>
        {hint && <span className="sx-row-hint">{hint}</span>}
      </div>
      <div className="sx-row-control">{children}</div>
    </div>
  );
}
