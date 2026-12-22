export interface AuditLogEntry {
  id: number;
  /** "public" for trigger rows; "v1" for history imported from the old Stamboken (read-only). */
  schema_name?: string;
  operation: "INSERT" | "UPDATE" | "DELETE";
  changed_fields: string[] | null;
  old_data: Record<string, unknown> | null;
  new_data: Record<string, unknown> | null;
  changed_by: string | null;
  changed_at: string;
  transaction_id: number | null;
  /** Why the change was made (#484); null when none was given or it was purged after 13 months. */
  reason?: string | null;
  /** "breeding" marks a change of the rabbit's litter, shown with the rabbit's own (#484). */
  table_name?: string;
}

/** Registrera utan foto (#334): why the certificate was not photographed; `reason` is null once purged (13 months). */
export interface WithoutPhotoNote {
  reason: string | null;
  created_at: string;
  changed_by: string | null;
}

export interface AuditLogResponse {
  status: string;
  data: AuditLogEntry[];
  /** What the numbers in the entries point at (#663): AuditRefs in admin/_lib/auditValues.ts. */
  refs?: Record<string, Record<string, string>>;
  /** Only for an individual. */
  without_photo?: WithoutPhotoNote | null;
  total: number;
  page: number;
  per_page: number;
}
