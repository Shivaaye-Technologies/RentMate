import { useEffect, useState } from "react";
import { supabase } from "../supabase";
import { marketError } from "./marketText";

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(marketError(error));
  return data as T;
}

interface Settings {
  enforced: boolean;
  premium_rule_enabled: boolean;
  premium_rule_approval: string | null;
  female_grace_days: number;
  updated_at: string;
}

interface CheckRow {
  kind: string;
  status: string | null;
  provider: string | null;
  adult: boolean | null;
  verified_gender: string | null;
  id_last4: string | null;
  verified_at: string | null;
  expires_at: string | null;
  phone: boolean;
  email: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Verification and companion eligibility. Moderators look up a member's results; admins record a manual document
 * review (audited, reason required); only super admins switch enforcement or the Premium rule (F-12 needs a legal
 * approval reference). The database enforces every one of these limits.
 */
export function VerificationAdmin() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [approval, setApproval] = useState("");
  const [user, setUser] = useState("");
  const [rows, setRows] = useState<CheckRow[] | null>(null);
  const [review, setReview] = useState({
    kind: "selfie",
    status: "verified",
    note: "",
    adult: true,
    gender: "",
    last4: "",
  });

  const load = () =>
    rpc<Settings[]>("admin_verification_settings")
      .then((s) => setSettings(s?.[0] ?? null))
      .catch((e: Error) => setError(e.message));
  useEffect(() => {
    void load();
  }, []);

  async function run(label: string, fn: () => Promise<unknown>) {
    setError(null);
    setNotice(null);
    try {
      await fn();
      setNotice(label);
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function lookup() {
    setRows(null);
    if (!UUID.test(user.trim())) {
      setError("Enter the member's user ID.");
      return;
    }
    await run("Loaded.", async () =>
      setRows(await rpc<CheckRow[]>("admin_user_verification", { p_user: user.trim() })),
    );
  }

  return (
    <section className="panel" aria-label="Verification administration">
      {error && (
        <p className="alert error" role="alert">
          {error}
        </p>
      )}
      {notice && <p className="alert">{notice}</p>}

      <h3>Enforcement</h3>
      {settings ? (
        <>
          <p>
            Verification is <strong>{settings.enforced ? "enforced" : "not enforced"}</strong>. When enforced,
            unverified members cannot like, message or book, and companions need a verified government ID
            (18+) before approval, listings, availability and accepting bookings.
          </p>
          <p>
            Companion Premium rule is <strong>{settings.premium_rule_enabled ? "on" : "off"}</strong>
            {settings.premium_rule_approval ? ` (approval: ${settings.premium_rule_approval})` : ""}. Female
            first-month exemption: {settings.female_grace_days} days, KYC-verified gender only.
          </p>
          <label>
            Reason (recorded in the audit log)
            <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
          </label>
          <div className="row">
            <button
              className="btn small"
              onClick={() =>
                void run("Enforcement updated.", () =>
                  rpc("admin_set_verification_enforced", { p_enabled: !settings.enforced, p_reason: reason }),
                )
              }
            >
              {settings.enforced ? "Stop enforcing" : "Enforce verification"}
            </button>
          </div>
          <label>
            Legal approval reference (F-12, needed to switch the Premium rule on)
            <input value={approval} onChange={(e) => setApproval(e.target.value)} maxLength={300} />
          </label>
          <div className="row">
            <button
              className="btn small"
              onClick={() =>
                void run("Premium rule updated.", () =>
                  rpc("admin_set_premium_rule", {
                    p_enabled: !settings.premium_rule_enabled,
                    p_approval: approval || null,
                  }),
                )
              }
            >
              {settings.premium_rule_enabled ? "Switch Premium rule off" : "Switch Premium rule on"}
            </button>
          </div>
          <p className="muted small">Only super admins can change these switches.</p>
        </>
      ) : (
        !error && <div className="spinner" aria-hidden="true" />
      )}

      <h3>Member checks</h3>
      <div className="row">
        <input
          aria-label="Member user ID"
          placeholder="Member user ID"
          value={user}
          onChange={(e) => setUser(e.target.value)}
        />
        <button className="btn small" onClick={() => void lookup()}>
          Look up
        </button>
      </div>
      {rows && (
        <table className="table">
          <thead>
            <tr>
              <th>Check</th>
              <th>Status</th>
              <th>Provider</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Phone / email</td>
              <td>
                {rows[0]?.phone ? "phone verified" : "phone not verified"} ·{" "}
                {rows[0]?.email ? "email verified" : "email not verified"}
              </td>
              <td>Supabase Auth</td>
              <td />
            </tr>
            {rows.map((r) => (
              <tr key={r.kind}>
                <td>{r.kind === "selfie" ? "Selfie" : "Government ID"}</td>
                <td>{r.status ?? "not started"}</td>
                <td>{r.provider ?? ""}</td>
                <td>
                  {r.kind === "government_id" && r.status
                    ? `18+: ${r.adult ? "yes" : "no"} · gender: ${r.verified_gender ?? "?"} · ID ends ${r.id_last4 ?? "?"}`
                    : ""}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h3>Record a manual document review</h3>
      <p className="muted small">
        Only after checking the original documents. RentMate stores the result, not the documents. Admins
        only.
      </p>
      <div className="row">
        <select
          aria-label="Check"
          value={review.kind}
          onChange={(e) => setReview({ ...review, kind: e.target.value })}
        >
          <option value="selfie">Selfie</option>
          <option value="government_id">Government ID</option>
        </select>
        <select
          aria-label="Result"
          value={review.status}
          onChange={(e) => setReview({ ...review, status: e.target.value })}
        >
          <option value="verified">Verified</option>
          <option value="failed">Failed</option>
          <option value="revoked">Revoked</option>
        </select>
        {review.kind === "government_id" && (
          <>
            <label>
              <input
                type="checkbox"
                checked={review.adult}
                onChange={(e) => setReview({ ...review, adult: e.target.checked })}
              />{" "}
              18 or older
            </label>
            <select
              aria-label="Gender on the ID"
              value={review.gender}
              onChange={(e) => setReview({ ...review, gender: e.target.value })}
            >
              <option value="">Gender on the ID</option>
              <option value="female">Female</option>
              <option value="male">Male</option>
              <option value="other">Other</option>
            </select>
            <input
              aria-label="Last 4 characters of the ID"
              placeholder="Last 4"
              maxLength={4}
              value={review.last4}
              onChange={(e) => setReview({ ...review, last4: e.target.value })}
            />
          </>
        )}
      </div>
      <label>
        What was checked
        <input
          value={review.note}
          onChange={(e) => setReview({ ...review, note: e.target.value })}
          maxLength={300}
        />
      </label>
      <button
        className="btn small"
        disabled={!UUID.test(user.trim())}
        onClick={() =>
          void run("Review recorded.", async () => {
            await rpc("admin_record_verification", {
              p_user: user.trim(),
              p_kind: review.kind,
              p_status: review.status,
              p_note: review.note,
              p_adult: review.kind === "government_id" ? review.adult : null,
              p_gender: review.kind === "government_id" ? review.gender || null : null,
              p_last4: review.kind === "government_id" ? review.last4 || null : null,
            });
            await lookup();
          })
        }
      >
        Record review for this member
      </button>
    </section>
  );
}
