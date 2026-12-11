// Android uses the website's pre-send check for live-room chat (and marketplace chat and reviews), the same code,
// imported the way lib/shared.ts imports the contact guard, so both apps refuse exactly what the database refuses.
export { channelSendProblem, reviewCommentProblem, type ChannelMessage } from "../../../web/src/channelGuard";
