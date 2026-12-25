import { invoke } from "@tauri-apps/api/core";

/** A certificate the user trusted for a host (matched by SHA-256 fingerprint). */
export type TrustedCertificate = {
  id: string;
  host: string;
  sha256: string;
  reason: string | null;
  createdAt: string;
};

/** A certificate a server presented that failed verification in this session. */
export type BlockedCertificate = {
  host: string;
  sha256: string;
  reason: string;
  lastSeenAt: string;
};

export type TlsCertificates = {
  trusted: TrustedCertificate[];
  blocked: BlockedCertificate[];
};

/** Emitted when a server presents a certificate that is not trusted. */
export const TLS_CERTIFICATE_REJECTED_EVENT = "teambin://tls-certificate-rejected";

export function listCertificates() {
  return invoke<TlsCertificates>("tls_certificates");
}

export function trustCertificate(host: string, sha256: string) {
  return invoke<TrustedCertificate>("tls_certificate_trust", { input: { host, sha256 } });
}

export function removeTrustedCertificate(id: string) {
  return invoke<void>("tls_certificate_remove", { input: { id } });
}
