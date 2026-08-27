export {
  REVIEWED_NOTICE_LOCALES,
  SCOPE_NOTICES,
  isNoticeReviewed,
  preambleFor,
  residencySentence,
  scopeNoticeFor,
  scopeTextFor,
  type NoticeText,
  type ScopeNotice,
} from './notice'

export {
  __clearNoticeCacheForTests,
  renderNotice,
  sha256Hex,
  verifyNoticeHash,
  type RenderedNotice,
  type RenderedScope,
} from './render'

export {
  CONSENT_CHANNEL,
  currentGrants,
  hasAnyReceipt,
  hasConsent,
  missingRequiredScopes,
  receiptHistory,
  recordDecisions,
  requireConsent,
  type ConsentChannel,
  type GrantMap,
  type ReceiptHistoryRow,
  type RecordDecisionsInput,
  type ScopeDecision,
} from './receipts'
