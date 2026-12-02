import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { clawbackNotice, earningsLines, formatIndianNumber, type EarningsSummary } from "../lib/shared";
import { supabase } from "../lib/supabase";
import { Body, Notice, Title, usePalette } from "../ui";
import { Panel } from "./kit";
import { WithdrawalSection } from "./WithdrawalSection";

/**
 * Companion earnings (my_earnings_summary), shown only to people with a companion profile. Earnings are separate from
 * the token wallet: they cannot be spent or gifted.
 */
export function EarningsCard({ refresh }: { refresh?: number }) {
  const c = usePalette();
  const [summary, setSummary] = useState<EarningsSummary | null>(null);
  const [isCompanion, setIsCompanion] = useState(false);

  useEffect(() => {
    let live = true;
    void (async () => {
      if (!supabase) return;
      const { data: auth } = await supabase.auth.getUser();
      const me = auth.user?.id;
      if (!me) return;
      const [own, s] = await Promise.all([
        supabase.from("companion_profiles").select("user_id").eq("user_id", me).maybeSingle(),
        supabase.rpc("my_earnings_summary"),
      ]);
      if (!live) return;
      setIsCompanion(!!own.data);
      setSummary(((Array.isArray(s.data) ? s.data[0] : s.data) as EarningsSummary | null) ?? null);
    })();
    return () => {
      live = false;
    };
  }, [refresh]);

  if (!isCompanion) return null;
  const notice = clawbackNotice(summary);
  return (
    <Panel>
      <Title>Earnings</Title>
      {earningsLines(summary).map((l) => (
        <View key={l.label} style={{ flexDirection: "row", justifyContent: "space-between" }}>
          <Text style={{ color: c.muted }}>{l.label}</Text>
          <Text style={{ color: c.text, fontWeight: "600" }}>{formatIndianNumber(l.value)}</Text>
        </View>
      ))}
      {notice ? <Notice kind="info">{notice}</Notice> : null}
      <Body muted>Earnings are separate from your wallet and can&apos;t be spent or gifted.</Body>
      <Title>Withdraw</Title>
      <WithdrawalSection />
    </Panel>
  );
}
