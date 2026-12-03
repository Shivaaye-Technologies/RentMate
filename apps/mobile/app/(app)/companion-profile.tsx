import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Switch, Text, View } from "react-native";
import { Chip, ChipRow, BackBar } from "../../src/components/kit";
import { Card } from "../../src/components/Card";
import { bookingErrorMessage } from "../../src/lib/bookings";
import {
  COMPANION_STATUS,
  companionRow,
  serviceRow,
  validateCompanion,
  validateService,
  type CompanionDraft,
  type ServiceDraft,
} from "../../src/lib/shared";
import { supabase } from "../../src/lib/supabase";
import { Body, Button, Field, Notice, Screen, Title, usePalette } from "../../src/ui";

type Profile = {
  headline: string;
  about: string;
  city: string;
  area: string;
  languages: string[];
  interests: string[];
  status: string;
  status_reason: string | null;
};
type Service = {
  id: string;
  category: string;
  title: string;
  pricing: "hourly" | "session";
  price_inr: number;
  price_tokens: number | null;
  min_minutes: number;
  max_minutes: number;
  active: boolean;
};
type Category = { key: string; label: string };

const EMPTY: CompanionDraft = { headline: "", about: "", city: "", area: "", languages: "", interests: "" };
const EMPTY_SERVICE: ServiceDraft = {
  category: "",
  title: "",
  description: "",
  pricing: "hourly",
  price: "",
  priceTokens: "",
  minMinutes: "60",
  maxMinutes: "180",
};

/**
 * Companion profile and activities on Android: the same companion_profiles and companion_services rows, the same
 * validation (shared with the website) and the same moderation flow. Approval, verification and listing are decided
 * by the server; this screen never marks anyone approved.
 */
export default function CompanionProfileScreen() {
  const c = usePalette();
  const [me, setMe] = useState<string | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [d, setD] = useState<CompanionDraft>(EMPTY);
  const [errs, setErrs] = useState<Partial<Record<keyof CompanionDraft, string>>>({});
  const [services, setServices] = useState<Service[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [s, setS] = useState<ServiceDraft>(EMPTY_SERVICE);
  const [sErrs, setSErrs] = useState<Partial<Record<keyof ServiceDraft, string>>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: "error" | "info"; text: string } | null>(null);

  const load = useCallback(async () => {
    if (!supabase) return setMsg({ kind: "error", text: "App configuration is missing." });
    setLoading(true);
    const { data: auth } = await supabase.auth.getUser();
    const uid = auth.user?.id ?? null;
    setMe(uid);
    if (!uid) {
      setLoading(false);
      return setMsg({ kind: "error", text: "Please sign in again." });
    }
    const [p, sv, cats] = await Promise.all([
      supabase
        .from("companion_profiles")
        .select("headline, about, city, area, languages, interests, status, status_reason")
        .eq("user_id", uid)
        .maybeSingle(),
      supabase
        .from("companion_services")
        .select("id, category, title, pricing, price_inr, price_tokens, min_minutes, max_minutes, active")
        .eq("companion_id", uid)
        .order("created_at"),
      supabase.from("activity_categories").select("key, label").eq("active", true).order("sort"),
    ]);
    setLoading(false);
    if (p.error || sv.error)
      return setMsg({ kind: "error", text: "Couldn't load your companion profile. Try again." });
    const row = p.data as Profile | null;
    setProfile(row);
    if (row)
      setD({
        headline: row.headline,
        about: row.about ?? "",
        city: row.city,
        area: row.area ?? "",
        languages: (row.languages ?? []).join(", "),
        interests: (row.interests ?? []).join(", "),
      });
    setServices((sv.data as Service[] | null) ?? []);
    setCategories((cats.data as Category[] | null) ?? []);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  async function save() {
    const e = validateCompanion(d);
    setErrs(e);
    if (Object.keys(e).length || !supabase || !me) return;
    setBusy("profile");
    setMsg(null);
    const row = companionRow(d);
    const { error } = profile
      ? await supabase.from("companion_profiles").update(row).eq("user_id", me)
      : await supabase.from("companion_profiles").insert({ user_id: me, ...row });
    setBusy(null);
    if (error) return setMsg({ kind: "error", text: bookingErrorMessage(error) });
    setMsg({
      kind: "info",
      text: profile ? "Profile saved." : "Application sent. A moderator will review it.",
    });
    await load();
  }

  async function addService() {
    const e = validateService(s);
    setSErrs(e);
    if (Object.keys(e).length || !supabase || !me) return;
    setBusy("service");
    setMsg(null);
    const { error } = await supabase
      .from("companion_services")
      .insert({ companion_id: me, ...serviceRow(s), active: true });
    setBusy(null);
    if (error) return setMsg({ kind: "error", text: bookingErrorMessage(error) });
    setS(EMPTY_SERVICE);
    setMsg({ kind: "info", text: "Activity added." });
    await load();
  }

  async function setActive(id: string, active: boolean) {
    if (!supabase) return;
    const { error } = await supabase.from("companion_services").update({ active }).eq("id", id);
    if (error) return setMsg({ kind: "error", text: bookingErrorMessage(error) });
    setServices((list) => list.map((x) => (x.id === id ? { ...x, active } : x)));
  }

  const set = (k: keyof CompanionDraft) => (v: string) => setD((x) => ({ ...x, [k]: v }));
  const setSv = (k: keyof ServiceDraft) => (v: string) => setS((x) => ({ ...x, [k]: v }));
  if (loading && !me) {
    return (
      <Screen>
        <BackBar />
        <ActivityIndicator accessibilityLabel="Loading companion profile" />
      </Screen>
    );
  }
  return (
    <Screen>
      <BackBar />
      <Title>{profile ? "Your companion profile" : "Become a RentMate companion"}</Title>
      {profile ? (
        <Body>
          Status: {COMPANION_STATUS[profile.status] ?? profile.status}
          {profile.status_reason ? ` (${profile.status_reason})` : ""}
        </Body>
      ) : (
        <Body muted>
          Offer friendly company for public activities: coffee, meals, events, city walks. You must be 18 or
          older and pass identity and age verification before taking bookings.
        </Body>
      )}
      {msg ? <Notice kind={msg.kind}>{msg.text}</Notice> : null}
      <Field
        label="Headline"
        value={d.headline}
        onChangeText={set("headline")}
        maxLength={80}
        error={errs.headline}
      />
      <Field
        label="About you"
        value={d.about}
        onChangeText={set("about")}
        maxLength={1500}
        multiline
        error={errs.about}
      />
      <Field label="City" value={d.city} onChangeText={set("city")} maxLength={60} error={errs.city} />
      <Field
        label="Neighbourhood (never a home address)"
        value={d.area}
        onChangeText={set("area")}
        maxLength={80}
        error={errs.area}
      />
      <Field
        label="Languages (comma-separated)"
        value={d.languages}
        onChangeText={set("languages")}
        error={errs.languages}
      />
      <Field
        label="Interests (comma-separated)"
        value={d.interests}
        onChangeText={set("interests")}
        error={errs.interests}
      />
      <Button
        label={profile ? "Save profile" : "Apply to be a companion"}
        busy={busy === "profile"}
        onPress={() => void save()}
      />

      {profile ? (
        <>
          <Title>Your activities</Title>
          {services.length === 0 ? <Body muted>No activities yet. Add one below.</Body> : null}
          {services.map((x) => (
            <Card key={x.id}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: c.text, fontWeight: "700" }}>{x.title}</Text>
                  <Text style={{ color: c.muted }}>
                    ₹{x.price_inr.toLocaleString("en-IN")}{" "}
                    {x.pricing === "hourly" ? "per hour" : "per session"}
                    {x.price_tokens ? ` · ${x.price_tokens} tokens` : ""} · {x.min_minutes}–{x.max_minutes}{" "}
                    min
                  </Text>
                </View>
                <Switch
                  accessibilityLabel={`${x.title} ${x.active ? "active" : "paused"}`}
                  value={x.active}
                  onValueChange={(v) => void setActive(x.id, v)}
                />
              </View>
            </Card>
          ))}
          <Card>
            <Text style={{ color: c.text, fontWeight: "700" }}>Add an activity</Text>
            <ChipRow>
              {categories.map((k) => (
                <Chip
                  key={k.key}
                  label={k.label}
                  selected={s.category === k.key}
                  onPress={() => setSv("category")(k.key)}
                />
              ))}
            </ChipRow>
            {sErrs.category ? <Notice kind="error">{sErrs.category}</Notice> : null}
            <Field
              label="Title"
              value={s.title}
              onChangeText={setSv("title")}
              maxLength={80}
              error={sErrs.title}
            />
            <Field
              label="Description"
              value={s.description}
              onChangeText={setSv("description")}
              maxLength={800}
              multiline
              error={sErrs.description}
            />
            <ChipRow>
              <Chip
                label="Per hour"
                selected={s.pricing === "hourly"}
                onPress={() => setSv("pricing")("hourly")}
              />
              <Chip
                label="Per session"
                selected={s.pricing === "session"}
                onPress={() => setSv("pricing")("session")}
              />
            </ChipRow>
            <Field
              label="Price (₹)"
              value={s.price}
              onChangeText={setSv("price")}
              keyboardType="number-pad"
              error={sErrs.price}
            />
            <Field
              label="Price in tokens (optional)"
              value={s.priceTokens}
              onChangeText={setSv("priceTokens")}
              keyboardType="number-pad"
              error={sErrs.priceTokens}
            />
            <Field
              label="Minimum minutes"
              value={s.minMinutes}
              onChangeText={setSv("minMinutes")}
              keyboardType="number-pad"
              error={sErrs.minMinutes}
            />
            <Field
              label="Maximum minutes"
              value={s.maxMinutes}
              onChangeText={setSv("maxMinutes")}
              keyboardType="number-pad"
              error={sErrs.maxMinutes}
            />
            <Button label="Add activity" busy={busy === "service"} onPress={() => void addService()} />
          </Card>
        </>
      ) : null}
    </Screen>
  );
}
