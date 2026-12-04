import { useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { supabase } from "../../../../src/lib/supabase";
import { Button, Notice, usePalette } from "../../../../src/ui";
import {
  CHAT_COLUMNS,
  CONTACT_MESSAGES,
  chatSendErrorMessage,
  contactProblem,
  createChatSync,
  findSplitContactInfo,
  type ChatMessage,
  type ChatSync,
  type ChatSyncState,
} from "../../../../src/lib/shared";

/** If realtime has not joined by then, the chat loads anyway (and catches up when realtime arrives). */
const REALTIME_FALLBACK_MS = 4000;

/**
 * Chat for one booking. Only its two participants can read or write (enforced by the database). Same history pages,
 * order, catch-up and duplicate handling as the website (createChatSync in apps/web/src/market/bookingChatHistory.ts):
 * it opens on the newest messages, loads older ones as the member scrolls up, and catches up after a dropped
 * connection or when the app returns to the foreground.
 */
export default function BookingChat() {
  const c = usePalette();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [me, setMe] = useState<string | null>(null);
  const [view, setView] = useState<ChatSyncState | null>(null);
  const [text, setText] = useState("");
  const [sendError, setSendError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sync = useRef<ChatSync | null>(null);

  useEffect(() => {
    const client = supabase;
    if (!client || !id) return;
    setView(null);
    void client.auth.getUser().then(({ data }) => setMe(data.user?.id ?? null));
    const s = createChatSync({ client, bookingId: id, onState: setView });
    sync.current = s;
    // The subscription comes first: the controller loads history only once it is joined (or after the fallback).
    const channel = client
      .channel(`booking-chat-${id}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "booking_messages", filter: `booking_id=eq.${id}` },
        (p) => s.insert(p.new as ChatMessage),
      )
      .subscribe((status) => s.status(status));
    const fallback = setTimeout(() => {
      if (!s.state().ready) void s.resume();
    }, REALTIME_FALLBACK_MS);
    // Back in the foreground: Android may have paused the socket without a status change, so catch up.
    const appState = AppState.addEventListener("change", (next) => {
      if (next === "active") void s.resume();
    });
    return () => {
      clearTimeout(fallback);
      appState.remove();
      s.dispose();
      sync.current = null;
      void client.removeChannel(channel);
    };
  }, [id]);

  const msgs = view?.ready || (view?.messages.length ?? 0) > 0 ? (view?.messages ?? []) : null;
  const error = sendError ?? view?.error ?? null;
  const loadingOlder = view?.loadingOlder ?? false;

  async function send() {
    const body = text.trim();
    if (!supabase || !id || !body || busy) return;
    const own = (view?.messages ?? []).filter((m) => m.sender_id === me && m.kind === "text");
    // A reply from the other person ends the member's turn (contact guard v8, as the database checks it).
    const others = (view?.messages ?? []).filter((m) => m.sender_id !== me && m.kind === "text");
    const split = findSplitContactInfo(own, body, Date.now(), others);
    const local = contactProblem(body) ?? (split ? CONTACT_MESSAGES[split] : null);
    if (local) {
      setSendError(local);
      return;
    }
    setBusy(true);
    setSendError(null);
    const { data, error: e } = await supabase
      .from("booking_messages")
      .insert({ booking_id: id, body })
      .select(CHAT_COLUMNS)
      .single();
    setBusy(false);
    if (e) return setSendError(chatSendErrorMessage(e));
    setText("");
    sync.current?.sent(data as unknown as ChatMessage);
  }

  // Inverted list: index 0 is the newest message, drawn at the bottom; reaching the "end" means the top.
  const newestFirst = (msgs ?? []).slice().reverse();

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={["bottom", "left", "right"]}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
        {!msgs && !error ? <ActivityIndicator style={{ marginTop: 24 }} color={c.accent} /> : null}
        <FlatList
          inverted
          data={newestFirst}
          keyExtractor={(m) => m.id}
          contentContainerStyle={{ padding: 16, gap: 8 }}
          onEndReached={() => void sync.current?.loadOlder()}
          onEndReachedThreshold={0.3}
          ListFooterComponent={
            loadingOlder ? <ActivityIndicator style={{ marginVertical: 8 }} color={c.accent} /> : undefined
          }
          renderItem={({ item }) =>
            item.kind === "system" ? (
              <Text style={{ color: c.muted, textAlign: "center", fontSize: 13 }}>{item.body}</Text>
            ) : (
              <View
                style={{
                  alignSelf: item.sender_id === me ? "flex-end" : "flex-start",
                  maxWidth: "80%",
                  backgroundColor: item.sender_id === me ? c.accent : c.card,
                  borderRadius: 14,
                  padding: 10,
                }}
              >
                <Text style={{ color: item.sender_id === me ? c.onAccent : c.text }}>{item.body}</Text>
              </View>
            )
          }
        />
        {view && view.ready && !view.live ? (
          <View style={{ paddingHorizontal: 16 }}>
            <Text style={{ color: c.muted, fontSize: 13 }} accessibilityRole="text">
              Reconnecting… new messages will appear when the connection is back.
            </Text>
          </View>
        ) : null}
        {error ? (
          <View style={{ paddingHorizontal: 16, gap: 6 }}>
            <Notice kind="error">{error}</Notice>
            {view?.error && !sendError ? (
              <Button label="Try again" kind="plain" onPress={() => void sync.current?.resume()} />
            ) : null}
          </View>
        ) : null}
        <View
          style={{ flexDirection: "row", gap: 8, padding: 12, borderTopColor: c.border, borderTopWidth: 1 }}
        >
          <TextInput
            accessibilityLabel="Message"
            value={text}
            onChangeText={setText}
            placeholder="Message about this booking"
            placeholderTextColor={c.muted}
            maxLength={1000}
            style={{
              flex: 1,
              color: c.text,
              borderColor: c.border,
              borderWidth: 1,
              borderRadius: 12,
              padding: 10,
            }}
          />
          <Button label="Send" onPress={() => void send()} busy={busy} disabled={!text.trim()} />
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
