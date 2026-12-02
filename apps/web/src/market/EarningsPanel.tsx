import { useEffect, useState } from "react";
import { clawbackNotice, earningsLines, type EarningsSummary } from "../gifts";
import { supabase } from "../supabase";
import { companionBlockerText } from "../verification";

interface Eligibility {
  bookable: boolean;
  blockers: string[];
  exemption_ends_at: string | null;
  premium_rule_enabled: boolean;
}

/**
 * Companion earnings (my_earnings_summary) and booking eligibility (my_companion_eligibility). Earnings are kept apart
 * from the token wallet: they cannot be spent or gifted.
 */
export function EarningsPanel({ children }: { children?: React.ReactNode }) {
  const [summary, setSummary] = useState<EarningsSummary | null>(null);
  const [elig, setElig] = useState<Eligibility | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void Promise.all([supabase.rpc("my_earnings_summary"), supabase.rpc("my_companion_eligibility")]).then(
      ([s, e]) => {
        if (!live) return;
        if (s.error) setError("Couldn't load your earnings. Try again later.");
        setSummary(((Array.isArray(s.data) ? s.data[0] : s.data) as EarningsSummary | null) ?? null);
        setElig(((Array.isArray(e.data) ? e.data[0] : e.data) as Eligibility | null) ?? null);
      },
    );
    return () => {
      live = false;
    };
  }, []);

  const notice = clawbackNotice(summary);
  return (
    <section className="panel earnings" aria-label="Earnings">
      <h3>Earnings</h3>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <dl className="earnings-grid">
        {earningsLines(summary).map((l) => (
          <div key={l.label}>
            <dt>{l.label}</dt>
            <dd>{l.value.toLocaleString("en-IN")}</dd>
            <small className="muted">{l.hint}</small>
          </div>
        ))}
      </dl>
      {notice && <p className="notice">{notice}</p>}
      <p className="muted small">
        Earnings are counted in tokens. They are separate from your wallet and can&apos;t be spent or gifted.
      </p>
      {elig && (
        <>
          <h3>Taking bookings</h3>
          {elig.bookable ? (
            <p>You can take bookings.</p>
          ) : (
            <ul>
              {companionBlockerText(elig.blockers).map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          )}
          {elig.exemption_ends_at && (
            <p className="muted small">
              First-month exemption ends {new Date(elig.exemption_ends_at).toLocaleDateString("en-IN")}.
            </p>
          )}
        </>
      )}
      {children}
    </section>
  );
}
