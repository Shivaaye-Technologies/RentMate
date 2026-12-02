import type { Session } from "@supabase/supabase-js";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { supabase } from "./lib/supabase";
import { record } from "./lib/diagnostics";
import { registerPushDevice, stopPushTokenListener, unregisterPushDevice } from "./lib/pushRegistration";

type SessionState = { ready: boolean; session: Session | null };

const SessionContext = createContext<SessionState>({ ready: false, session: null });

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SessionState>({ ready: !supabase, session: null });
  const previousSession = useRef<Session | null>(null);

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    let revision = 0;
    let authEventReceived = false;

    const applySession = async (event: string, session: Session | null) => {
      if (!active) return;
      const currentRevision = ++revision;

      const previous = previousSession.current;

      if (event === "SIGNED_OUT") {
        previousSession.current = null;
        if (active) setState({ ready: true, session: null });
        if (previous) {
          // Settings removes the device before signOut() while the session is valid. This is the fallback (for
          // example a revoked session): cached token only, never a fresh token for a session that may be invalid.
          stopPushTokenListener(previous);
          await unregisterPushDevice(previous, true);
        }
        return;
      }

      previousSession.current = session;
      setState({ ready: true, session });

      if (!session) return;

      // Remove the old account's device ownership before registering it to the new account.
      if (previous && previous.user.id !== session.user.id) {
        stopPushTokenListener(previous);
        await unregisterPushDevice(previous);
      }

      // Ignore stale asynchronous work if another auth event arrived meanwhile.
      if (active && revision === currentRevision && previousSession.current?.user.id === session.user.id) {
        await registerPushDevice(session);
      }
    };

    void supabase.auth
      .getSession()
      .then(({ data }) => {
        const session = data.session;
        record("auth", session ? "session restored" : "no stored session", {
          expiresInMin: session?.expires_at
            ? Math.round((session.expires_at * 1000 - Date.now()) / 60_000)
            : 0,
        });
        if (active && !authEventReceived) {
          void applySession("INITIAL_SESSION", session);
        }
      })
      .catch(() => {
        record("auth", "session restore failed");
        if (active && !authEventReceived) {
          setState({ ready: true, session: null });
        }
      });

    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      authEventReceived = true;
      record("auth", event);
      void applySession(event, session);
    });

    return () => {
      active = false;
      revision += 1;
      data.subscription.unsubscribe();
      const previous = previousSession.current;
      if (previous) stopPushTokenListener(previous);
    };
  }, []);

  return <SessionContext.Provider value={state}>{children}</SessionContext.Provider>;
}

export const useSession = () => useContext(SessionContext);
