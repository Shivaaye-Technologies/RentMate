import { useEffect, useState } from "react";
import { supabase } from "../supabase";
import { verificationSteps, type VerificationStatus } from "../verification";
import { Icon } from "./Icon";

/**
 * Profile → Verification. Shows only what the database confirms (my_verification_status). Selfie and ID checks are
 * done with RentMate's verification partner; until one is connected, those rows say so instead of offering a fake
 * button.
 */
export function VerificationPanel({ me, companion: forced }: { me?: string; companion?: boolean }) {
  const [status, setStatus] = useState<VerificationStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  // People with a companion profile also see the government ID and age check.
  const [hasCompanionProfile, setHasCompanionProfile] = useState(false);
  const companion = forced ?? hasCompanionProfile;

  useEffect(() => {
    let live = true;
    void (async () => {
      const [{ data, error }, own] = await Promise.all([
        supabase.rpc("my_verification_status"),
        me
          ? supabase.from("companion_profiles").select("user_id").eq("user_id", me).maybeSingle()
          : Promise.resolve({ data: null }),
      ]);
      if (!live) return;
      setHasCompanionProfile(!!own.data);
      if (error) {
        setError("Couldn't load your verification status. Try again later.");
        return;
      }
      setStatus(((Array.isArray(data) ? data[0] : data) as VerificationStatus | null) ?? null);
    })();
    return () => {
      live = false;
    };
  }, [me]);

  const steps = verificationSteps(status, companion);
  return (
    <div className="panel verification">
      <p className="muted">
        Verified members help keep RentMate safe. These checks are confirmed by RentMate&apos;s servers, never
        by this device.
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <ul className="verify-list" aria-label="Verification checks">
        {steps.map((s) => (
          <li key={s.kind} className={s.done ? "done" : ""}>
            <span className="verify-mark" aria-hidden="true">
              {s.done ? <Icon name="check" size={18} /> : <Icon name="shield" size={18} />}
            </span>
            <span>
              <strong>{s.label}</strong>
              <small className="muted">{s.done ? "Verified" : status ? s.hint : "Checking…"}</small>
            </span>
            <span className="verify-state">{s.done ? "Done" : "Not yet"}</span>
          </li>
        ))}
      </ul>
      {status && !status.selfie && (
        <p className="muted small">
          Selfie and ID checks open here once RentMate&apos;s verification partner is connected.
        </p>
      )}
      {status?.enforced && !status.member_ready && (
        <p className="notice" role="status">
          Likes, messages and booking requests need these checks.
        </p>
      )}
    </div>
  );
}
