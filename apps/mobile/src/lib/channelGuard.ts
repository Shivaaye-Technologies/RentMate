// The website's pre-send check for marketplace chat and reviews, shared with Android the way lib/shared.ts shares the
// contact guard (the same code), so both apps refuse exactly what the database refuses. Android's live-room chat was
// removed with live streaming (task 1b).
export { channelSendProblem, reviewCommentProblem, type ChannelMessage } from "../../../web/src/channelGuard";
