import { useEffect, useState } from "react";
import { supabase } from "../supabase";
import { verificationSteps, type VerificationStatus } from "../verification";
import {
  STATE_LABEL,
  checkStates,
  isMissingRpc,
  progress,
  statesFromBooleans,
  type CheckKind,
  type CheckState,
} from "../verificationStates";
import { Icon } from "./Icon";

/**
 * Profile → Verification. Shows only what the database confirms: per-check states from my_verification_progress (the
 * same as the Android app), falling back to my_verification_status booleans on older servers. Selfie and ID checks are
 * done with RentMate's verification partner; until one is connected, those rows say so instead of offering a fake
 * button.
 */
export function VerificationPanel({ me, companion: forced }: { me?: string; companion?: boolean }) {
  const [status, setStatus] = useState<VerificationStatus | null>(null);
  const [states, setStates] = useState<Record<CheckKind, CheckState> | null>(null);
  const [error, setError] = useState<string | null>(null);
  // People with a companion profile also see the government ID and age check.
  const [hasCompanionProfile, setHasCompanionProfile] = useState(false);
  const companion = forced ?? hasCompanionProfile;

  useEffect(() => {
    let live = true;
    void (async () => {
      const [p, { data, error }, own] = await Promise.all([
        supabase.rpc("my_verification_progress"),
        supabase.rpc("my_verification_status"),
        me
          ? supabase.from("companion_profiles").select("user_id").eq("user_id", me).maybeSingle()
          : Promise.resolve({ data: null }),
      ]);
      if (!live) return;
      setHasCompanionProfile(!!own.data);
      const kinds: CheckKind[] =
        (forced ?? !!own.data) ? ["phone", "email", "selfie", "government_id"] : ["phone", "email", "selfie"];
      const st = error
        ? null
        : (((Array.isArray(data) ? data[0] : data) as VerificationStatus | null) ?? null);
      setStatus(st);
      if (!p.error) return setStates(checkStates(p.data as { kind: string; state: string }[], kinds));
      if (!error) return setStates(statesFromBooleans(st, kinds));
      setStates(null);
      setError(
        isMissingRpc(error)
          ? "This RentMate server hasn't been updated with verification yet. Nothing is wrong with your account."
          : "Couldn't load your verification status. Try again later.",
      );
    })();
    return () => {
      live = false;
    };
  }, [me, forced]);

  const steps = verificationSteps(status, companion);
  const prog = states ? progress(states) : null;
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
      {prog ? (
        <p className="small" aria-live="polite">
          <strong>
            {prog.done} of {prog.total}
          </strong>{" "}
          checks verified
        </p>
      ) : null}
      <ul className="verify-list" aria-label="Verification checks">
        {steps.map((s) => {
          const state: CheckState | null = states?.[s.kind as CheckKind] ?? null;
          const done = state === "verified";
          return (
            <li key={s.kind} className={done ? "done" : state ? `state-${state}` : ""}>
              <span className="verify-mark" aria-hidden="true">
                {done ? <Icon name="check" size={18} /> : <Icon name="shield" size={18} />}
              </span>
              <span>
                <strong>{s.label}</strong>
                <small className="muted">
                  {done
                    ? "Verified"
                    : state && state !== "not_started"
                      ? STATE_LABEL[state]
                      : states
                        ? s.hint
                        : "Checking…"}
                </small>
              </span>
              <span className="verify-state">{state ? STATE_LABEL[state] : "…"}</span>
            </li>
          );
        })}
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
