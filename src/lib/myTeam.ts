import { useCallback, useEffect, useRef, useState } from "react";

/** My team if it still exists in `teams`, else null (all teams). */
export function existingTeam(myTeamId: string | null | undefined, teams: Array<{ id: string }>): string | null {
  return myTeamId && teams.some((team) => team.id === myTeamId) ? myTeamId : null;
}

/**
 * A screen's team choice that opens on My team (Settings → General).
 * `myTeamId` is undefined while it loads; the screen keeps `initial` until
 * then. Once the user picks a team, My team no longer overrides it.
 * `fromTeam` maps a team id (null = all teams) to the screen's own value.
 * A new `scope` (the workspace id) forgets the user's pick and applies My team again.
 */
export function useTeamChoice<T>(
  myTeamId: string | null | undefined,
  teams: Array<{ id: string }>,
  initial: T,
  fromTeam: (teamId: string | null) => T,
  scope: string,
): { value: T; choose: (next: T) => void; ready: boolean; touched: () => boolean } {
  const [value, setValue] = useState<T>(() => (myTeamId === undefined ? initial : fromTeam(existingTeam(myTeamId, teams))));
  const touched = useRef(false);
  const resolved = myTeamId === undefined ? undefined : existingTeam(myTeamId, teams);
  const fromTeamRef = useRef(fromTeam);
  fromTeamRef.current = fromTeam;

  const scopeRef = useRef(scope);

  useEffect(() => {
    if (scopeRef.current !== scope) {
      scopeRef.current = scope;
      touched.current = false;
    }
    if (resolved === undefined || touched.current) return;
    setValue(fromTeamRef.current(resolved));
  }, [resolved, scope]);

  const choose = useCallback((next: T) => {
    touched.current = true;
    setValue(next);
  }, []);
  const isTouched = useCallback(() => touched.current, []);

  return { value, choose, ready: myTeamId !== undefined, touched: isTouched };
}
