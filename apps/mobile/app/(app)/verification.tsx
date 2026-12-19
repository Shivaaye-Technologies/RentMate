import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Animated, Pressable, Text, TextInput, View } from "react-native";
import { BackBar } from "../../src/components/kit";
import { companionBlockerText, type VerificationStatus } from "../../src/lib/shared";
import { supabase } from "../../src/lib/supabase";
import {
  STATE_LABEL,
  authErrorMessage,
  checkStates,
  isMissingRpc,
  normaliseIndianMobile,
  progress,
  statesFromBooleans,
  verificationKinds,
  type CheckKind,
  type CheckState,
} from "../../src/lib/verificationView";
import { Body, Button, Notice, Screen, Title, usePalette } from "../../src/ui";

type Eligibility = { bookable: boolean; blockers: string[]; exemption_ends_at: string | null };

const STEPS: Record<CheckKind, { icon: string; title: string; why: string }> = {
  phone: { icon: "📱", title: "Phone number", why: "A one-time code by SMS proves the number is yours." },
  email: {
    icon: "✉️",
    title: "Email address",
    why: "Confirms you can be reached about bookings and safety.",
  },
  selfie: {
    icon: "🤳",
    title: "Selfie with liveness",
    why: "A short live check by RentMate's verification partner shows a real person is behind the profile.",
  },
  government_id: {
    icon: "🪪",
    title: "Government ID and age (companions)",
    why: "Confirms companions are 18+ and who they say they are. Needed before taking bookings.",
  },
};

/**
 * Verification, as the database reports it. A check is shown as verified only when the server says so; phone and
 * email use Supabase Auth's own one-time codes; selfie and ID checks open only when the verification partner is
 * connected (no vendor is connected today, so those cards say so instead of pretending).
 */
export default function Verification() {
  const c = usePalette();
  const [states, setStates] = useState<Record<CheckKind, CheckState> | null>(null);
  const [status, setStatus] = useState<VerificationStatus | null>(null);
  const [companion, setCompanion] = useState<Eligibility | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!supabase) return setError("App configuration is missing.");
    setLoading(true);
    setError(null);
    const { data: auth } = await supabase.auth.getSession();
    const me = auth.session?.user.id;
    setEmail(auth.session?.user.email ?? null);
    const [p, s, cp, own] = await Promise.all([
      supabase.rpc("my_verification_progress"),
      supabase.rpc("my_verification_status"),
      supabase.rpc("my_companion_eligibility"),
      me
        ? supabase.from("companion_profiles").select("user_id").eq("user_id", me).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);
    setLoading(false);
    const row = (Array.isArray(cp.data) ? cp.data[0] : cp.data) as Eligibility | null;
    // The eligibility card needs the lookup; the list of checks does not (same rule as the website).
    setCompanion(!cp.error && own.data && row ? row : null);
    const kinds: CheckKind[] = verificationKinds(Boolean(own.data));
    const st = (Array.isArray(s.data) ? s.data[0] : s.data) as VerificationStatus | null;
    setStatus(s.error ? null : st);
    if (!p.error) return setStates(checkStates(p.data as { kind: string; state: string }[], kinds));
    if (!s.error) return setStates(statesFromBooleans(st, kinds));
    setStates(null);
    setError(
      isMissingRpc(s.error)
        ? "This RentMate server hasn't been updated with verification yet. Nothing is wrong with your account."
        : "Couldn't load your verification status. Check your connection and try again.",
    );
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const prog = states ? progress(states) : null;
  return (
    <Screen>
      <BackBar />
      <Title>Verification</Title>
      <Body muted>
        Verified members get more replies and companions can take bookings. Every tick here comes from
        RentMate&apos;s servers, never from this phone.
      </Body>

      {prog ? <ProgressCard done={prog.done} total={prog.total} ratio={prog.ratio} /> : null}
      {loading && !states ? <ActivityIndicator accessibilityLabel="Loading verification status" /> : null}
      {error ? (
        <View style={{ gap: 8 }}>
          <Notice kind="error">{error}</Notice>
          <Button label="Try again" kind="plain" onPress={() => void load()} busy={loading} />
        </View>
      ) : null}

      {states ? (
        <View style={{ gap: 12 }}>
          {(Object.keys(states) as CheckKind[]).map((kind, i) => (
            <StepCard key={kind} index={i + 1} kind={kind} state={states[kind]}>
              {kind === "phone" && states.phone !== "verified" ? (
                <PhoneFlow onDone={() => void load()} />
              ) : null}
              {kind === "email" && states.email !== "verified" ? <EmailFlow email={email} /> : null}
              {(kind === "selfie" || kind === "government_id") && states[kind] !== "verified" ? (
                <VendorPending state={states[kind]} />
              ) : null}
            </StepCard>
          ))}
        </View>
      ) : null}

      <View
        style={{
          backgroundColor: c.card,
          borderRadius: 18,
          borderWidth: 1,
          borderColor: c.border,
          padding: 16,
          gap: 6,
        }}
      >
        <Text style={{ color: c.text, fontWeight: "800" }}>🔒 What RentMate keeps</Text>
        <Body muted>Phone and email: only that they are confirmed.</Body>
        <Body muted>Selfie: the result of the live check, never the photo.</Body>
        <Body muted>
          Government ID: that you are 18+, the result, and the last 4 characters. Never a copy of the ID or a
          full Aadhaar number.
        </Body>
        <Body muted>
          Your 18+ date-of-birth declaration is a self-declaration; only a verified ID confirms age.
        </Body>
      </View>

      {status?.enforced && !status.member_ready ? (
        <Notice kind="info">Likes, messages and booking requests need these checks.</Notice>
      ) : null}

      {companion ? (
        <View style={{ gap: 6 }}>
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
        </View>
      ) : null}
    </Screen>
  );
}

function ProgressCard({ done, total, ratio }: { done: number; total: number; ratio: number }) {
  const c = usePalette();
  const width = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(width, { toValue: ratio, duration: 450, useNativeDriver: false }).start();
  }, [ratio, width]);
  return (
    <View
      accessible
      accessibilityLabel={`${done} of ${total} checks verified`}
      style={{ backgroundColor: c.chipActive, borderRadius: 22, padding: 16, gap: 10 }}
    >
      <Text style={{ color: c.onChipActive, fontWeight: "800", fontSize: 18 }}>
        {done === total ? "All checks verified" : `${done} of ${total} checks verified`}
      </Text>
      <View
        style={{ height: 10, borderRadius: 5, backgroundColor: "rgba(20,18,16,0.12)", overflow: "hidden" }}
      >
        <Animated.View
          style={{
            height: 10,
            borderRadius: 5,
            backgroundColor: c.accent,
            width: width.interpolate({ inputRange: [0, 1], outputRange: ["0%", "100%"] }),
          }}
        />
      </View>
    </View>
  );
}

function StepCard({
  index,
  kind,
  state,
  children,
}: {
  index: number;
  kind: CheckKind;
  state: CheckState;
  children?: React.ReactNode;
}) {
  const c = usePalette();
  const step = STEPS[kind];
  const tone =
    state === "verified"
      ? { bg: "#DCF2E3", fg: "#14532D" }
      : state === "pending"
        ? { bg: "#FDF1D6", fg: "#7A4B00" }
        : state === "failed" || state === "expired" || state === "revoked"
          ? { bg: "#FBE1DE", fg: c.danger }
          : { bg: c.chip, fg: c.muted };
  return (
    <View
      accessible={!children}
      accessibilityLabel={`Step ${index}, ${step.title}: ${STATE_LABEL[state]}`}
      style={{
        backgroundColor: c.card,
        borderRadius: 18,
        borderWidth: 1,
        borderColor: c.border,
        padding: 16,
        gap: 8,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <View
          style={{
            width: 40,
            height: 40,
            borderRadius: 20,
            backgroundColor: c.chip,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text style={{ fontSize: 20 }}>{state === "verified" ? "✓" : step.icon}</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ color: c.muted, fontSize: 12, fontWeight: "700" }}>STEP {index}</Text>
          <Text style={{ color: c.text, fontWeight: "800", fontSize: 16 }}>{step.title}</Text>
        </View>
        <View
          style={{ backgroundColor: tone.bg, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4 }}
        >
          <Text style={{ color: tone.fg, fontWeight: "700", fontSize: 12 }}>{STATE_LABEL[state]}</Text>
        </View>
      </View>
      <Text style={{ color: c.muted }}>{step.why}</Text>
      {children}
    </View>
  );
}

/** Real Supabase Auth phone confirmation. If SMS is not set up on the server, the member is told so. */
function PhoneFlow({ onDone }: { onDone: () => void }) {
  const c = usePalette();
  const [phone, setPhone] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "error" | "info"; text: string } | null>(null);
  const input = {
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: 12,
    padding: 12,
    color: c.text,
    backgroundColor: c.bg,
  };

  async function send() {
    const e164 = normaliseIndianMobile(phone);
    if (!e164) return setMsg({ kind: "error", text: "Enter a 10-digit Indian mobile number." });
    if (!supabase) return;
    setBusy(true);
    setMsg(null);
    const { error } = await supabase.auth.updateUser({ phone: e164 });
    setBusy(false);
    if (error) return setMsg({ kind: "error", text: authErrorMessage(error) });
    setSentTo(e164);
    setMsg({ kind: "info", text: `Code sent to ${e164}. It expires in a few minutes.` });
  }
  async function verify() {
    if (!supabase || !sentTo || !/^\d{6}$/.test(code))
      return setMsg({ kind: "error", text: "Enter the 6-digit code." });
    setBusy(true);
    const { error } = await supabase.auth.verifyOtp({ phone: sentTo, token: code, type: "phone_change" });
    setBusy(false);
    if (error) return setMsg({ kind: "error", text: authErrorMessage(error) });
    setMsg({ kind: "info", text: "Phone number confirmed." });
    onDone();
  }
  return (
    <View style={{ gap: 8 }}>
      {!sentTo ? (
        <>
          <TextInput
            accessibilityLabel="Mobile number"
            placeholder="Mobile number, e.g. 98765 43210"
            placeholderTextColor={c.muted}
            keyboardType="phone-pad"
            autoComplete="tel"
            maxLength={16}
            value={phone}
            onChangeText={setPhone}
            style={input}
          />
          <Button label="Send code" onPress={() => void send()} busy={busy} />
        </>
      ) : (
        <>
          <TextInput
            accessibilityLabel="6-digit code"
            placeholder="6-digit code"
            placeholderTextColor={c.muted}
            keyboardType="number-pad"
            autoComplete="sms-otp"
            textContentType="oneTimeCode"
            maxLength={6}
            value={code}
            onChangeText={setCode}
            style={input}
          />
          <Button label="Confirm number" onPress={() => void verify()} busy={busy} />
          <Pressable accessibilityRole="button" onPress={() => (setSentTo(null), setCode(""), setMsg(null))}>
            <Text style={{ color: c.text, textDecorationLine: "underline" }}>Use a different number</Text>
          </Pressable>
        </>
      )}
      {msg ? <Notice kind={msg.kind}>{msg.text}</Notice> : null}
    </View>
  );
}

/** Re-sends Supabase Auth's own confirmation email. */
function EmailFlow({ email }: { email: string | null }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "error" | "info"; text: string } | null>(null);
  if (!email) return <Body muted>Add an email address to your account to confirm it.</Body>;
  async function resend() {
    if (!supabase || !email) return;
    setBusy(true);
    const { error } = await supabase.auth.resend({ type: "signup", email });
    setBusy(false);
    setMsg(
      error
        ? { kind: "error", text: authErrorMessage(error) }
        : { kind: "info", text: `Sent to ${email}. Open the link or enter the code, then come back here.` },
    );
  }
  return (
    <View style={{ gap: 8 }}>
      <Button label="Send confirmation email" kind="plain" onPress={() => void resend()} busy={busy} />
      {msg ? <Notice kind={msg.kind}>{msg.text}</Notice> : null}
    </View>
  );
}

function VendorPending({ state }: { state: CheckState }) {
  if (state === "pending")
    return (
      <Body muted>
        Our verification partner is reviewing this. You&apos;ll get a notification when it&apos;s done.
      </Body>
    );
  return (
    <View style={{ gap: 6 }}>
      <Button
        label={state === "failed" || state === "expired" ? "Try again" : "Start"}
        kind="plain"
        disabled
        onPress={() => undefined}
      />
      <Body muted>
        This opens when RentMate&apos;s verification partner is connected. It isn&apos;t connected yet, so no
        check can run today and nothing here is marked verified.
      </Body>
    </View>
  );
}
