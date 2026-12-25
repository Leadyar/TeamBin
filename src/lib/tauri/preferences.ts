import { invoke } from "@tauri-apps/api/core";

/** Workspace preferences shared by the lead's devices. */
export type WorkspacePreferences = {
  /** The lead's own team; screens listing people open on it. */
  myTeamId: string | null;
};

export function getWorkspacePreferences(workspaceId: string): Promise<WorkspacePreferences> {
  return invoke<WorkspacePreferences>("workspace_preferences_get", { input: { workspaceId } });
}

/** `null` clears it, so screens show every team. */
export function setMyTeam(workspaceId: string, teamId: string | null): Promise<WorkspacePreferences> {
  return invoke<WorkspacePreferences>("workspace_my_team_set", { input: { workspaceId, teamId } });
}
