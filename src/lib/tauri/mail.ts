import { invoke } from "@tauri-apps/api/core";

/** An Exchange ActiveSync connection that can read mail. */
export type MailAccount = {
  id: string;
  name: string;
};

export type MailMessage = {
  serverId: string;
  subject: string;
  fromName: string | null;
  fromEmail: string | null;
  to: string | null;
  cc: string | null;
  receivedAt: string | null;
  isRead: boolean;
  /** 0 low, 1 normal, 2 high. */
  importance: number;
  preview: string;
  hasAttachments: boolean;
};

export type MailInbox = {
  folderId: string;
  messages: MailMessage[];
};

export type MailAttachment = {
  /** Server handle used to download the file. */
  fileReference: string;
  name: string;
  /** Approximate size in bytes. */
  size: number | null;
  contentType: string | null;
  /** Referenced from the HTML body as `cid:` when this is an inline image. */
  contentId: string | null;
  isInline: boolean;
};

export type MailBody = {
  /** Plain text, when the message has no HTML version. */
  text: string;
  /** The HTML version as sent; sanitize before showing it. */
  html: string | null;
  truncated: boolean;
  attachments: MailAttachment[];
};

export type MailAttachmentData = {
  contentType: string | null;
  dataBase64: string;
};

export type SavedMailAttachment = {
  path: string;
  /** False when the file was only shown in its folder (always for programs and scripts). */
  opened: boolean;
};

export function listMailAccounts(workspaceId: string): Promise<MailAccount[]> {
  return invoke("mail_accounts", { input: { workspaceId } });
}

/** Inbox mail of the last `days` days, newest first, without meeting invitations or replies. */
export function getMailInbox(workspaceId: string, connectionId: string, days: number): Promise<MailInbox> {
  return invoke("mail_inbox", { input: { workspaceId, connectionId, days } });
}

export function getMailBody(
  workspaceId: string,
  connectionId: string,
  folderId: string,
  serverId: string,
): Promise<MailBody> {
  return invoke("mail_message_body", { input: { workspaceId, connectionId, folderId, serverId } });
}

export function getMailAttachmentData(
  workspaceId: string,
  connectionId: string,
  fileReference: string,
): Promise<MailAttachmentData> {
  return invoke("mail_attachment_data", { input: { workspaceId, connectionId, fileReference } });
}

/** Saves an attachment to Downloads, then opens it (`open`) or shows it in its folder. */
export function saveMailAttachment(
  workspaceId: string,
  connectionId: string,
  attachment: Pick<MailAttachment, "fileReference" | "name">,
  open: boolean,
): Promise<SavedMailAttachment> {
  return invoke("mail_attachment_save", {
    input: { workspaceId, connectionId, fileReference: attachment.fileReference, name: attachment.name, open },
  });
}
