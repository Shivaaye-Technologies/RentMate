import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { BackBar } from "../../src/components/kit";
import { companionBlockerText, verificationSteps, type VerificationStatus } from "../../src/lib/shared";
import { supabase } from "../../src/lib/supabase";
import { Body, Notice, Screen, Title, usePalette } from "../../src/ui";

type Eligibility = { bookable: boolean; blockers: string[]; exemption_ends_at: string | null };

/**
 * Verification status, as the database reports it (my_verification_status); a check is shown as done only when the
 * server says so. Companions also see what stands between them and bookings (my_companion_eligibility). Selfie and
 * ID checks run with RentMate's verification partner once it is connected; the app never marks them itself.
 */
export default function Verification() {
  const c = usePalette();
  const [status, setStatus] = useState<VerificationStatus | null>(null);
  const [companion, setCompanion] = useState<Eligibility | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!supabase) return setError("App configuration is missing.");
    setLoading(true);
    setError(null);
    const { data: auth } = await supabase.auth.getSession();
    const me = auth.session?.user.id;
    const [s, cp, own] = await Promise.all([
      supabase.rpc("my_verification_status"),
      supabase.rpc("my_companion_eligibility"),
      me
        ? supabase.from("companion_profiles").select("user_id").eq("user_id", me).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);
    setLoading(false);
    if (s.error) return setError("Couldn't load your verification status. Try again later.");
    setStatus(((Array.isArray(s.data) ? s.data[0] : s.data) as VerificationStatus | null) ?? null);
    const row = (Array.isArray(cp.data) ? cp.data[0] : cp.data) as Eligibility | null;
    // Only people with a companion profile see the companion section.
    setCompanion(!cp.error && own.data && row ? row : null);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const steps = verificationSteps(status, companion !== null);
  return (
    <Screen>
      <BackBar />
      <Title>Verification</Title>
      <Body muted>These checks are confirmed by RentMate&apos;s servers, never by this phone.</Body>
      {error ? <Notice kind="error">{error}</Notice> : null}
      {loading && !status ? <ActivityIndicator /> : null}
      <View style={{ gap: 12 }}>
        {steps.map((s) => (
          <View
            key={s.kind}
            accessible
            accessibilityLabel={`${s.label}: ${s.done ? "verified" : "not verified yet"}`}
            style={{ flexDirection: "row", gap: 12, alignItems: "flex-start" }}
          >
            <Text style={{ fontSize: 18, color: s.done ? c.text : c.muted }}>{s.done ? "✓" : "○"}</Text>
            <View style={{ flex: 1 }}>
              <Text style={{ color: c.text, fontWeight: "600" }}>{s.label}</Text>
              <Text style={{ color: c.muted }}>{s.done ? "Verified" : s.hint}</Text>
            </View>
          </View>
        ))}
      </View>
      {status && !status.selfie ? (
        <Body muted>
          Selfie and ID checks open here once RentMate&apos;s verification partner is connected.
        </Body>
      ) : null}
      {status?.enforced && !status.member_ready ? (
        <Notice kind="info">Likes, messages and booking requests need these checks.</Notice>
      ) : null}
      {companion ? (
        <>
          <Title>Taking bookings</Title>
          {companion.bookable ? (
            <Body>You can take bookings.</Body>
          ) : (
            companionBlockerText(companion.blockers).map((t) => <Body key={t}>{t}</Body>)
          )}
          {companion.exemption_ends_at ? (
            <Body muted>
              First-month exemption ends {new Date(companion.exemption_ends_at).toLocaleDateString("en-IN")}.
            </Body>
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}
