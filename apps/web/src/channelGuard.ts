// The apps' pre-send check for marketplace chat, reviews and live-room chat. It mirrors the database checks added by
// migration 20261212090000 (private.reject_channel_contact and private.reject_channel_split_contact), using the
// contact guard's own rules, so people see the problem before sending. The database always decides.
import { CONTACT_MESSAGES, contactProblem, findSplitContactInfo } from "./contactGuard";

export interface ChannelMessage {
  sender_id: string;
  body: string;
  created_at: string;
}

/**
 * Why `body` cannot be sent in a marketplace or live-room chat, or null when it is fine. `history` is the chat as the
 * sender sees it: their own recent messages are read together with the new one (contact details split across
 * messages), and anyone else's message in between ends their turn, exactly as the database checks it.
 */
export function channelSendProblem(
  history: readonly ChannelMessage[],
  me: string,
  body: string,
  now: number = Date.now(),
): string | null {
  const single = contactProblem(body);
  if (single) return single;
  const own = history.filter((m) => m.sender_id === me);
  const others = history.filter((m) => m.sender_id !== me);
  const split = findSplitContactInfo(own, body, now, others);
  return split ? CONTACT_MESSAGES[split] : null;
}

/** Why a review comment cannot be posted, or null when it is fine (the whole comment is checked). */
export function reviewCommentProblem(comment: string): string | null {
  return contactProblem(comment);
}
