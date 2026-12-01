/**
 * The database refused to create a profile because the member has not recorded their date of birth and 18+
 * confirmation (attest_adult) while database-level age attestation is on (P2-03). A self-declaration, not
 * verification.
 */
export class AgeAttestationRequiredError extends Error {}

/** Recognises the database's refusal (raised by private.profile_age_attestation). */
export function isAgeAttestationRefusal(
  err: { code?: string; message?: string } | null | undefined,
): boolean {
  return err?.code === "P0001" && /confirm your date of birth/i.test(err.message ?? "");
}

/** The database's contact-detail guard refused the text (private.reject_contact_info: SQLSTATE 23514, detail
 *  "contact:<kind>"). Its message is written for members, so the API passes it through unchanged. */
export class ContactInfoError extends Error {
  constructor(
    message: string,
    readonly kind: string,
  ) {
    super(message);
  }
}

export function contactRefusalKind(
  err: { code?: string; details?: string | null } | null | undefined,
): string | null {
  if (err?.code !== "23514") return null;
  const m = /^contact:([a-z]+)$/.exec(err.details ?? "");
  return m ? m[1] : null;
}
