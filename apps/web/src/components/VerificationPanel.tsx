import { useEffect, useState } from "react";
import { supabase } from "../supabase";
import { verificationSteps, type VerificationStatus } from "../verification";
import {
  STATE_LABEL,
  checkStates,
  isMissingRpc,
  progress,
  statesFromBooleans,
  verificationKinds,
  type CheckKind,
  type CheckState,
} from "../verificationStates";
import { Icon } from "./Icon";
import {
  RESEND_SECONDS,
  confirmPhoneCode,
  maskedPhone,
  sendPhoneCode,
  type PhoneAuth,
} from "../phoneVerification";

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
  // Bumped after a confirmed phone code so the checks are read again from the server.
  const [reload, setReload] = useState(0);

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
      const kinds: CheckKind[] = verificationKinds(forced ?? !!own.data);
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
  }, [me, forced, reload]);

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
      {states && states.phone !== "verified" && <PhoneCodeForm onVerified={() => setReload((n) => n + 1)} />}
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

/**
 * Phone check: Supabase Auth texts a 6-digit code (through RentMate's SMS hook, which enforces the limits) and confirms
 * it. Until an SMS provider is switched on, sending answers with a clear message and the number is not changed.
 */
function PhoneCodeForm({ onVerified }: { onVerified: () => void }) {
  const auth = supabase.auth as unknown as PhoneAuth;
  const [typed, setTyped] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const [msg, setMsg] = useState<{ kind: "error" | "info"; text: string } | null>(null);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  async function send(number: string) {
    setBusy(true);
    setMsg(null);
    const r = await sendPhoneCode(auth, number);
    setBusy(false);
    if (!r.ok) return setMsg({ kind: "error", text: r.message });
    setSentTo(r.phone);
    setCode("");
    setWait(RESEND_SECONDS);
    setMsg({ kind: "info", text: `Code sent to ${maskedPhone(r.phone)}. It expires in a few minutes.` });
  }
  async function confirm() {
    if (!sentTo) return;
    setBusy(true);
    const r = await confirmPhoneCode(auth, sentTo, code);
    setBusy(false);
    if (!r.ok) return setMsg({ kind: "error", text: r.message });
    setMsg({ kind: "info", text: "Phone number confirmed." });
    onVerified();
  }

  return (
    <form
      className="phone-verify"
      aria-label="Verify your phone number"
      onSubmit={(e) => {
        e.preventDefault();
        void (sentTo ? confirm() : send(typed));
      }}
    >
      {!sentTo ? (
        <label className="field">
          <span>Mobile number</span>
          <input
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="98765 43210"
            maxLength={16}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
        </label>
      ) : (
        <label className="field">
          <span>6-digit code</span>
          <input
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
          />
        </label>
      )}
      <button className="btn" type="submit" disabled={busy}>
        {busy ? "Please wait…" : sentTo ? "Confirm number" : "Send code"}
      </button>
      {sentTo && (
        <p className="small">
          <button
            type="button"
            className="btn link"
            disabled={busy || wait > 0}
            onClick={() => void send(sentTo)}
          >
            {wait > 0 ? `Send a new code in ${wait}s` : "Send a new code"}
          </button>{" "}
          ·{" "}
          <button
            type="button"
            className="btn link"
            disabled={busy}
            onClick={() => {
              setSentTo(null);
              setCode("");
              setMsg(null);
              setWait(0);
            }}
          >
            Use a different number
          </button>
        </p>
      )}
      {msg && (
        <p
          className={msg.kind === "error" ? "error" : "muted small"}
          role={msg.kind === "error" ? "alert" : "status"}
        >
          {msg.text}
        </p>
      )}
    </form>
  );
}
