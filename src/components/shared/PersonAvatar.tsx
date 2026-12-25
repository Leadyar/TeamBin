import { useState } from "react";
import { useI18n } from "../../lib/i18n";
import { getPersonDisplayName } from "../../lib/people";
import type { Person, Team } from "../../lib/tauri";

type PersonAvatarProps = {
  person: Person;
  team?: Team | null;
  teams?: Team[];
  size?: number;
  className?: string;
  showTooltip?: boolean;
  tooltipText?: string;
};

export function PersonAvatar({
  person,
  team,
  teams,
  size = 26,
  className = "",
  showTooltip = true,
  tooltipText,
}: PersonAvatarProps) {
  const { t } = useI18n();
  const [imgError, setImgError] = useState(false);

  const resolvedTeam = team !== undefined ? team : teams?.find((t) => t.id === person.teamId);
  const teamColor = resolvedTeam?.color || "rgba(148, 163, 184, 0.4)";
  const teamName = resolvedTeam?.name || t(($) => $.common.noTeam);
  const displayName = getPersonDisplayName(person);

  const initials = (() => {
    if (person.firstName || person.lastName) {
      const f = (person.firstName || "").trim().slice(0, 1);
      const l = (person.lastName || "").trim().slice(0, 1);
      return (f + l).toUpperCase() || t(($) => $.common.unknownInitial);
    }
    const cleanName = (getPersonDisplayName(person) || "").trim();
    if (!cleanName) return t(($) => $.common.unknownInitial);
    const parts = cleanName.split(/\s+/);
    if (parts.length >= 2) {
      return (parts[0].slice(0, 1) + parts[1].slice(0, 1)).toUpperCase();
    }
    return cleanName.slice(0, 1).toUpperCase();
  })();

  const computedTooltip =
    tooltipText ?? `${displayName} (${teamName})`;

  const hasImage = Boolean(person.avatarUrl && !imgError);

  return (
    <div
      className={`person-avatar-circle ${className}`}
      style={{
        width: `${size}px`,
        height: `${size}px`,
        minWidth: `${size}px`,
        minHeight: `${size}px`,
        borderColor: teamColor,
      }}
      data-tooltip={showTooltip ? computedTooltip : undefined}
      aria-label={displayName}
    >
      {hasImage ? (
        <img
          src={person.avatarUrl!}
          alt={displayName}
          className="person-avatar-circle-img"
          width={size}
          height={size}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
        />
      ) : (
        <span
          className="person-avatar-initials"
          style={{ fontSize: `${Math.max(10, Math.floor(size * 0.42))}px` }}
        >
          {initials}
        </span>
      )}
    </div>
  );
}

