/**
 * Rules shared with the web app, imported in place from apps/web/src (pure modules: no browser, Vite or Supabase
 * imports). Keep business rules there, not here, so web and Android never disagree.
 */
export { ADULT_AGE, ageOn, birthDateError, latestAdultBirthDate } from "../../../web/src/age";
export {
  ATTESTATION_FAILED,
  ATTESTATION_SIGN_IN,
  ATTESTATION_UNAVAILABLE,
  attestationErrorMessage,
} from "../../../web/src/attestation";
export {
  AccountDeletionError,
  DELETION_RETRY_MESSAGE,
  deleteAccountViaServer,
} from "../../../web/src/accountDeletion";
export { DELETE_CONFIRM_WORD, isDeleteConfirmed } from "../../../web/src/safety";
export {
  classifyAuthError,
  emailProblem,
  looksLikeExistingAccount,
  passwordProblem,
} from "../../../web/src/auth";
export {
  attestAdult,
  attestThenCreateProfile,
  DECLARATION_CHECK_FAILED,
  declarationStatus,
  isMissingColumn,
  saveErrorMessage,
  saveProfileFields,
  supabaseProfileDb,
  type DeclarationStatus,
  type ProfileDb,
} from "../../../web/src/shared/profileData";
export { formatIndianNumber } from "../../../web/src/market/marketText";
// Verification wording and rules (the database is the authority; these only explain what it says).
export {
  companionBlockerText,
  verificationErrorMessage,
  verificationSteps,
  type VerificationStatus,
} from "../../../web/src/verification";
// Gifts and companion earnings (the database is the authority).
export {
  clawbackNotice,
  earningsLines,
  newGiftRequestKey,
  type EarningsSummary,
  type GiftItem,
} from "../../../web/src/gifts";
// Withdrawals from earnings (sandbox only; the database decides eligibility).
export {
  WITHDRAWAL_STATUS,
  canCancelWithdrawal,
  newWithdrawalRequestKey,
  rupeesFromPaise,
  withdrawalAmount,
  withdrawalBlockerText,
  type Withdrawal,
  type WithdrawalStatus,
} from "../../../web/src/withdrawals";
export {
  CHILDREN_LABELS,
  detailsFromRow,
  EDUCATION_LABELS,
  EXERCISE_LABELS,
  GENDER_LABELS,
  heightLabel,
  MAX_NEIGHBOURHOODS,
  MAX_PLACES,
  MAX_PROMPTS,
  PLACE_CATEGORIES,
  PROMPT_ANSWER_MAX,
  PROMPT_CATEGORIES,
  searchCities,
  SHOW_ME_LABELS,
  SMOKING_LABELS,
  validateDetails,
  type DetailFields,
  type Prompt,
} from "../../../web/src/details";
export {
  allPhotos,
  isNew,
  LOOKING_FOR_LABELS,
  MAX_INTERESTS,
  profileStrength,
  type LookingFor,
  type PersonRow,
  type ProfileRow,
  type StrengthItem,
} from "../../../web/src/profile";
export { INTEREST_CATEGORIES, interestKey, STANDARD_INTERESTS } from "../../../web/src/interests";
export {
  ADULT_CONTENT_MESSAGE,
  CONTACT_BLOCKED_MESSAGE,
  CONTACT_MESSAGES,
  SPLIT_WINDOW,
  chatSendErrorMessage,
  contactProblem,
  findContactInfo,
  findSplitContactInfo,
  type ContactKind,
} from "../../../web/src/contactGuard";
export {
  CHAT_AFTER_RPC,
  CHAT_COLUMNS,
  CHAT_PAGE_RPC,
  CHAT_PAGE_SIZE,
  compareMessages,
  createChatSync,
  loadChatPage,
  loadNewerPage,
  mergeMessages,
  olderCursor,
  type ChatCursor,
  type ChatMessage,
  type ChatPage,
  type ChatSync,
  type ChatSyncState,
} from "../../../web/src/market/bookingChatHistory";
// One booking contract for both platforms: the same columns, server functions and status words.
export {
  BOOKING_COLUMNS,
  BOOKING_LIST_LIMIT,
  BOOKING_RPC,
  BOOKING_SELECT,
  BOOKING_STATUS_LABEL,
  bookingRole,
  canConfirmMeetup,
  meetingDirectionsUrl,
  meetingPlaceView,
  placeAnswerOptions,
  type MeetingPlaceFields,
  type BookingStatus,
} from "../../../web/src/market/bookingContract";
// Companion profile and services: the same validation and the same rows as the website writes.
export {
  COMPANION_STATUS,
  companionRow,
  marketError,
  serviceRow,
  validateCompanion,
  validateService,
  type CompanionDraft,
  type ServiceDraft,
} from "../../../web/src/market/marketText";
