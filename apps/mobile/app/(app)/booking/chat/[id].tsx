import { useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { bookingErrorMessage } from "../../../../src/lib/bookings";
import { supabase } from "../../../../src/lib/supabase";
import { Button, Notice, usePalette } from "../../../../src/ui";
import { dbFailure } from "../../../../src/lib/diagnostics";
import {
  CHAT_COLUMNS,
  CONTACT_MESSAGES,
  chatSendErrorMessage,
  contactProblem,
  findSplitContactInfo,
  loadChatPage,
  mergeMessages,
  olderCursor,
  type ChatMessage,
} from "../../../../src/lib/shared";

/**
 * Chat for one booking. Only its two participants can read or write (enforced by the database). Same history pages,
 * order and duplicate handling as the website (apps/web/src/market/bookingChatHistory.ts): it opens on the newest
 * messages and loads older ones as the member scrolls up.
 */
export default function BookingChat() {
  const c = usePalette();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [me, setMe] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<ChatMessage[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const current = useRef(id);
  current.current = id;

  const merge = useCallback(
    (incoming: ChatMessage[]) => setMsgs((m) => mergeMessages(m ?? [], incoming)),
    [],
  );

  useEffect(() => {
    const client = supabase;
    if (!client || !id) return;
    setMsgs(null);
    setHasMore(false);
    // Subscribe before loading, so a message sent meanwhile is not missed; merging by id removes any overlap.
    const channel = client
      .channel(`booking-chat-${id}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "booking_messages", filter: `booking_id=eq.${id}` },
        (p) => merge([p.new as ChatMessage]),
      )
      .subscribe();
    // Any failure (offline, timeout, permission) ends the spinner with a message; it never spins forever.
    void (async () => {
      try {
        const { data: auth } = await client.auth.getUser();
        setMe(auth.user?.id ?? null);
        const page = await loadChatPage(client, id, null);
        if (current.current !== id) return;
        merge(page.messages);
        setHasMore(page.hasMore);
      } catch (e) {
        dbFailure("booking_messages_page", e as { code?: string; message?: string });
        setMsgs((m) => m ?? []);
        setError(bookingErrorMessage(e as { code?: string; message?: string }));
      }
    })();
    return () => {
      void client.removeChannel(channel);
    };
  }, [id, merge]);

  async function loadOlder() {
    if (!supabase || !id || loadingOlder || !hasMore || !msgs) return;
    setLoadingOlder(true);
    try {
      const page = await loadChatPage(supabase, id, olderCursor(msgs));
      if (current.current !== id) return;
      merge(page.messages);
      setHasMore(page.hasMore);
    } catch {
      setError("Couldn't load older messages. Try again.");
    } finally {
      setLoadingOlder(false);
    }
  }

  async function send() {
    const body = text.trim();
    if (!supabase || !id || !body || busy) return;
    const own = (msgs ?? []).filter((m) => m.sender_id === me && m.kind === "text");
    const split = findSplitContactInfo(own, body);
    const local = contactProblem(body) ?? (split ? CONTACT_MESSAGES[split] : null);
    if (local) {
      setError(local);
      return;
    }
    setBusy(true);
    setError(null);
    const { data, error: e } = await supabase
      .from("booking_messages")
      .insert({ booking_id: id, body })
      .select(CHAT_COLUMNS)
      .single();
    setBusy(false);
    if (e) return setError(chatSendErrorMessage(e));
    setText("");
    merge([data as unknown as ChatMessage]);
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
          onEndReached={() => void loadOlder()}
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
        {error ? (
          <View style={{ paddingHorizontal: 16 }}>
            <Notice kind="error">{error}</Notice>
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
