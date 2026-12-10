import './styles.css';
import QRCode from 'qrcode';
import {
  changeDisplayName,
  changeUsername,
  ensureUserProfile,
  fetchUserProfileByUid,
  formatAuthError,
  getDriveAccessToken,
  hasGoogleProviderLinked,
  linkGoogleForDrive,
  lookupUserForContact,
  sanitizeUsername,
  sendPhoneOtp,
  setInboxPin,
  signInWithEmail,
  signInWithGoogle,
  signOutUser,
  signUpWithEmail,
  subscribeAuthState,
  updatePresenceHeartbeat,
  verifyPhoneOtp,
  verifyPinAgainstHash,
} from './auth.js';
import { deriveConversationCrypto, formatSecurityCodes } from './crypto.js';
import {
  clearConversationMessages,
  deleteContact,
  deleteGroup,
  deleteScheduledMessage,
  getAllContacts,
  getAllGroups,
  getAllScheduledMessages,
  getContactByUid,
  getLastMessagesByConversation,
  getMessagesByConversation,
  purgeExpiredMessages,
  saveContact,
  saveGroup,
  saveScheduledMessage,
} from './db.js';
import { backupToDrive, restoreFromDrive } from './drive.js';
import { isFirebaseConfigured } from './firebase-config.js';
import { clearLogs, getLogsText, initLogger, log } from './logger.js';
import {
  applyLocalControlAction,
  createE2eeGroup,
  markConversationRead,
  rotateGroupKeyAndRemoveMember,
  sendEphemeralMessage,
  sendEphemeralPayload,
  sendGroupPayload,
  setTypingState,
  subscribeEphemeralMessages,
  subscribeEphemeralReceipts,
  subscribeTyping,
} from './messaging.js';
import { CUSTOM_THEMES, THEME_VAR_KEYS, getCustomThemeById } from './themes.js';
import { CallManager } from './webrtc.js';

const THEME_STORAGE_KEY = 'alchat_theme_prefs_v2';
const PREFS_KEY_PREFIX = 'alchat_user_prefs_';

const DEFAULT_PREFS = {
  theme: 'dark',
  customThemeId: '',
  density: 'default',
  fontSize: 14,
  saturation: 100,
  reducedMotion: false,
  sidebarWidth: 310,
  sent: '#ef4444',
  delivered: '#f8fafc',
  read: '#22c55e',
  bubble: '#242b38',
};

const el = {
  configWarning: document.getElementById('config-warning'),
  authView: document.getElementById('auth-view'),
  authError: document.getElementById('auth-error'),
  authTabs: document.querySelectorAll('[data-auth-tab]'),
  authPanels: document.querySelectorAll('[data-auth-panel]'),
  btnGoogleSignin: document.getElementById('btn-google-signin'),
  emailForm: document.getElementById('email-form'),
  emailDisplayName: document.getElementById('email-display-name'),
  emailUsernameInput: document.getElementById('email-username-input'),
  usernameIdPreview: document.getElementById('username-id-preview'),
  emailInput: document.getElementById('email-input'),
  passwordInput: document.getElementById('password-input'),
  btnEmailSignup: document.getElementById('btn-email-signup'),
  phoneDisplayName: document.getElementById('phone-display-name'),
  phoneUsernameInput: document.getElementById('phone-username-input'),
  phoneInput: document.getElementById('phone-input'),
  btnSendOtp: document.getElementById('btn-send-otp'),
  otpStep: document.getElementById('otp-step'),
  otpInput: document.getElementById('otp-input'),
  btnVerifyOtp: document.getElementById('btn-verify-otp'),

  appView: document.getElementById('app-view'),
  btnProfileMenu: document.getElementById('btn-profile-menu'),
  railUserInitials: document.getElementById('rail-user-initials'),
  btnFilterFavorites: document.getElementById('btn-filter-favorites'),
  btnNewGroupRail: document.getElementById('btn-new-group-rail'),
  btnExpandSidebar: document.getElementById('btn-expand-sidebar'),
  btnRailLogo: document.getElementById('btn-rail-logo'),
  btnOpenQr: document.getElementById('btn-open-qr'),
  btnOpenSettings: document.getElementById('btn-open-settings'),
  btnNewChat: document.getElementById('btn-new-chat'),

  profilePopover: document.getElementById('profile-popover'),
  userName: document.getElementById('user-name'),
  userAlchatId: document.getElementById('user-alchat-id'),
  userMeta: document.getElementById('user-meta'),
  driveStatusBadge: document.getElementById('drive-status-badge'),
  btnCopyId: document.getElementById('btn-copy-id'),
  btnProfileQr: document.getElementById('btn-profile-qr'),
  btnSignOut: document.getElementById('btn-sign-out'),

  chatSidebar: document.getElementById('chat-sidebar'),
  sidebarResizeHandle: document.getElementById('sidebar-resize-handle'),
  userSearchInput: document.getElementById('user-search-input'),
  btnSidebarAddContact: document.getElementById('btn-sidebar-add-contact'),
  myAlchatIdChip: document.getElementById('my-alchat-id-chip'),
  sidebarDriveDot: document.getElementById('sidebar-drive-dot'),
  filterPillsBar: document.getElementById('filter-pills-bar'),
  customListsPills: document.getElementById('custom-lists-pills'),
  btnAddCustomList: document.getElementById('btn-add-custom-list'),
  usersCount: document.getElementById('users-count'),
  usersList: document.getElementById('users-list'),
  btnCollapseSidebar: document.getElementById('btn-collapse-sidebar'),

  chatEmpty: document.getElementById('chat-empty'),
  btnEmptyAddContact: document.getElementById('btn-empty-add-contact'),
  btnEmptyNewGroup: document.getElementById('btn-empty-new-group'),
  chatActive: document.getElementById('chat-active'),
  peerAvatar: document.getElementById('peer-avatar'),
  peerName: document.getElementById('peer-name'),
  peerIdentifier: document.getElementById('peer-identifier'),
  peerPresenceText: document.getElementById('peer-presence-text'),
  convHashBadge: document.getElementById('conv-hash-badge'),
  btnChatSearchToggle: document.getElementById('btn-chat-search-toggle'),
  btnVoiceCall: document.getElementById('btn-voice-call'),
  btnVideoCall: document.getElementById('btn-video-call'),
  btnChatOptions: document.getElementById('btn-chat-options'),
  chatOptionsPopover: document.getElementById('chat-options-popover'),
  optPinChat: document.getElementById('opt-pin-chat'),
  optMuteChat: document.getElementById('opt-mute-chat'),
  optArchiveChat: document.getElementById('opt-archive-chat'),
  optAssignList: document.getElementById('opt-assign-list'),
  optDisappearingSelect: document.getElementById('opt-disappearing-select'),
  optManageGroup: document.getElementById('opt-manage-group'),
  optBlockPeer: document.getElementById('opt-block-peer'),
  optClearLocal: document.getElementById('opt-clear-local'),
  optRemoveContact: document.getElementById('opt-remove-contact'),

  chatSearchBar: document.getElementById('chat-search-bar'),
  chatSearchInput: document.getElementById('chat-search-input'),
  chatSearchCount: document.getElementById('chat-search-count'),
  btnChatSearchClose: document.getElementById('btn-chat-search-close'),

  pinnedMsgBanner: document.getElementById('pinned-msg-banner'),
  pinnedMsgText: document.getElementById('pinned-msg-text'),
  btnUnpinBanner: document.getElementById('btn-unpin-banner'),

  messagesList: document.getElementById('messages-list'),
  composerContextBar: document.getElementById('composer-context-bar'),
  composerContextTitle: document.getElementById('composer-context-title'),
  composerContextPreview: document.getElementById('composer-context-preview'),
  btnCancelContext: document.getElementById('btn-cancel-context'),

  messageForm: document.getElementById('message-form'),
  btnComposerPlus: document.getElementById('btn-composer-plus'),
  composerPlusMenu: document.getElementById('composer-plus-menu'),
  actSendImage: document.getElementById('act-send-image'),
  actCreatePoll: document.getElementById('act-create-poll'),
  actCreateGroup: document.getElementById('act-create-group'),
  actOpenDrive: document.getElementById('act-open-drive'),
  imageFileInput: document.getElementById('image-file-input'),
  btnEmojiPicker: document.getElementById('btn-emoji-picker'),
  emojiPopover: document.getElementById('emoji-popover'),
  messageInput: document.getElementById('message-input'),
  btnVoiceNote: document.getElementById('btn-voice-note'),

  addContactModal: document.getElementById('add-contact-modal'),
  btnCloseAddContact: document.getElementById('btn-close-add-contact'),
  contactError: document.getElementById('contact-error'),
  addContactForm: document.getElementById('add-contact-form'),
  contactQueryInput: document.getElementById('contact-query-input'),
  contactPinWrap: document.getElementById('contact-pin-wrap'),
  contactPinInput: document.getElementById('contact-pin-input'),
  btnSaveContact: document.getElementById('btn-save-contact'),

  qrModal: document.getElementById('qr-modal'),
  btnCloseQr: document.getElementById('btn-close-qr'),
  qrSvgContainer: document.getElementById('qr-svg-container'),
  qrAlchatId: document.getElementById('qr-alchat-id'),
  btnQrCopyId: document.getElementById('btn-qr-copy-id'),
  btnQrCopyLink: document.getElementById('btn-qr-copy-link'),

  securityModal: document.getElementById('security-modal'),
  btnCloseSecurity: document.getElementById('btn-close-security'),
  securityCode60: document.getElementById('security-code-60'),
  securityCode30: document.getElementById('security-code-30'),
  securityHashFull: document.getElementById('security-hash-full'),

  pollModal: document.getElementById('poll-modal'),
  btnClosePoll: document.getElementById('btn-close-poll'),
  pollForm: document.getElementById('poll-form'),
  pollQuestion: document.getElementById('poll-question'),
  pollOpt1: document.getElementById('poll-opt-1'),
  pollOpt2: document.getElementById('poll-opt-2'),
  pollOpt3: document.getElementById('poll-opt-3'),
  pollMulti: document.getElementById('poll-multi'),

  groupModal: document.getElementById('group-modal'),
  groupModalTitle: document.getElementById('group-modal-title'),
  btnCloseGroup: document.getElementById('btn-close-group'),
  groupForm: document.getElementById('group-form'),
  groupNameInput: document.getElementById('group-name-input'),
  groupMembersChecklist: document.getElementById('group-members-checklist'),

  settingsModal: document.getElementById('settings-modal'),
  btnCloseSettings: document.getElementById('btn-close-settings'),
  settingsTabs: document.querySelectorAll('[data-settings-tab]'),
  settingsPanels: document.querySelectorAll('[data-settings-panel]'),
  rangeFontSize: document.getElementById('range-font-size'),
  fontSizeVal: document.getElementById('font-size-val'),
  rangeSaturation: document.getElementById('range-saturation'),
  saturationVal: document.getElementById('saturation-val'),
  chkReducedMotion: document.getElementById('chk-reduced-motion'),
  colorSent: document.getElementById('color-sent'),
  colorDelivered: document.getElementById('color-delivered'),
  colorRead: document.getElementById('color-read'),
  colorBubble: document.getElementById('color-bubble'),
  btnResetTheme: document.getElementById('btn-reset-theme'),
  identityFeedback: document.getElementById('identity-feedback'),
  changeDisplayNameForm: document.getElementById('change-display-name-form'),
  settingsDisplayNameInput: document.getElementById('settings-display-name-input'),
  settingsAlchatId: document.getElementById('settings-alchat-id'),
  changeUsernameForm: document.getElementById('change-username-form'),
  settingsUsernameInput: document.getElementById('settings-username-input'),
  pinStatusPill: document.getElementById('pin-status-pill'),
  inboxPinForm: document.getElementById('inbox-pin-form'),
  inboxPinInput: document.getElementById('inbox-pin-input'),
  chkReadReceipts: document.getElementById('chk-read-receipts'),
  chkShowPresence: document.getElementById('chk-show-presence'),
  driveStatus: document.getElementById('drive-status'),
  drivePassphraseInput: document.getElementById('drive-passphrase-input'),
  btnLinkGoogle: document.getElementById('btn-link-google'),
  btnBackupDrive: document.getElementById('btn-backup-drive'),
  btnRestoreDrive: document.getElementById('btn-restore-drive'),
  btnModalToggleDebug: document.getElementById('btn-modal-toggle-debug'),

  incomingCallBar: document.getElementById('incoming-call-bar'),
  incomingCallerText: document.getElementById('incoming-caller-text'),
  btnAcceptCall: document.getElementById('btn-accept-call'),
  btnRejectCall: document.getElementById('btn-reject-call'),

  callOverlay: document.getElementById('call-overlay'),
  callPeerLabel: document.getElementById('call-peer-label'),
  callStatusBadge: document.getElementById('call-status-badge'),
  remoteVideo: document.getElementById('remote-video'),
  localVideo: document.getElementById('local-video'),
  btnToggleMute: document.getElementById('btn-toggle-mute'),
  btnToggleVideo: document.getElementById('btn-toggle-video'),
  btnScreenShare: document.getElementById('btn-screen-share'),
  btnHangup: document.getElementById('btn-hangup'),

  btnOpenScheduler: document.getElementById('btn-open-scheduler'),
  schedulerBadge: document.getElementById('scheduler-badge'),
  actScheduleMsg: document.getElementById('act-schedule-msg'),
  themeGalleryGrid: document.getElementById('theme-gallery-grid'),
  themeGalleryCount: document.getElementById('theme-gallery-count'),
  btnToggleThemes: document.getElementById('btn-toggle-themes'),
  themeToggleLabel: document.getElementById('theme-toggle-label'),
  schedulerModal: document.getElementById('scheduler-modal'),
  btnCloseScheduler: document.getElementById('btn-close-scheduler'),
  schedForm: document.getElementById('sched-form'),
  btnSchedSelectActive: document.getElementById('btn-sched-select-active'),
  schedTargetsList: document.getElementById('sched-targets-list'),
  schedDatetime: document.getElementById('sched-datetime'),
  schedMessage: document.getElementById('sched-message'),
  schedPendingSummary: document.getElementById('sched-pending-summary'),
  schedList: document.getElementById('sched-list'),

  debugPanel: document.getElementById('debug-panel'),
  debugLog: document.getElementById('debug-log'),
  btnCopyLogs: document.getElementById('btn-copy-logs'),
  btnClearLogs: document.getElementById('btn-clear-logs'),
  btnToggleLogs: document.getElementById('btn-toggle-logs'),
};

const state = {
  currentUser: null,
  currentProfile: null,
  contacts: [],
  groups: [],
  selectedChat: null, // { type: 'dm' | 'group', id, item, conversationHash }
  unreadByChat: new Map(),
  convHashesByPeer: new Map(),
  lastMessagesByHash: new Map(),
  userPrefs: {
    favorites: [],
    pinned: [],
    muted: [],
    archived: [],
    blocked: [],
    customLists: {}, // { listName: [chatId, ...] }
    disappearing: {}, // { chatId: seconds }
    drafts: {}, // { chatId: string }
    readReceiptsEnabled: true,
    showPresence: true,
  },
  activeFilter: 'all',
  searchQuery: '',
  inChatSearchQuery: '',
  composerReplyTo: null,
  composerEditMsg: null,
  pendingPinChallenge: null,
  incomingCall: null,
  peerIsTyping: false,
  mediaRecorder: null,
  voiceChunks: [],
  voiceStartMs: 0,
  unsubMessages: null,
  unsubReceipts: null,
  unsubTyping: null,
  typingTimer: null,
  presenceTimer: null,
  purgeTimer: null,
  schedulerTimer: null,
  themesExpanded: false,
  scheduledMessages: [],
  dispatchingScheduledIds: new Set(),
  themePrefs: { ...DEFAULT_PREFS },
};

initLogger(el.debugLog);
log('APP', 'AL-Chat Web initialized (Architecture & UX Edition)');

if (!isFirebaseConfigured()) {
  el.configWarning.classList.remove('hidden');
  log('ERROR', 'Firebase config contains placeholders in src/firebase-config.js');
}

function getInitials(label) {
  const clean = (label || '?').trim();
  const parts = clean.split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

function showAuthError(err) {
  const msg = formatAuthError(err);
  el.authError.textContent = msg;
  el.authError.classList.remove('hidden');
  log('ERROR', msg, err);
}

function clearAuthError() {
  el.authError.textContent = '';
  el.authError.classList.add('hidden');
}

function showContactError(err) {
  el.contactError.textContent = err instanceof Error ? err.message : String(err);
  el.contactError.classList.remove('hidden');
}

function clearContactError() {
  el.contactError.textContent = '';
  el.contactError.classList.add('hidden');
}

function updateUsernamePreview() {
  const clean = sanitizeUsername(el.emailUsernameInput?.value || '') || 'yigitozkan';
  el.usernameIdPreview.innerHTML = `Kullanıcı Adı: <span class="tag-highlight">@${clean}</span>`;
}

function resolveThemeName(themeChoice) {
  if (themeChoice === 'system') {
    return window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  return themeChoice || 'dark';
}

function syncThemeGalleryExpandState() {
  if (!el.themeGalleryGrid || !el.btnToggleThemes) return;
  const expanded = Boolean(state.themesExpanded);
  const total = CUSTOM_THEMES.length;
  const visible = expanded ? total : Math.min(10, total);
  el.themeGalleryGrid.classList.toggle('expanded', expanded);
  el.btnToggleThemes.classList.toggle('expanded', expanded);
  el.btnToggleThemes.setAttribute('aria-expanded', String(expanded));
  if (el.themeGalleryCount) {
    el.themeGalleryCount.textContent = `${visible} / ${total} gösteriliyor`;
  }
  if (el.themeToggleLabel) {
    el.themeToggleLabel.textContent = expanded
      ? '10 Temaya Daralt'
      : `Tüm ${total} Temayı Göster (${total - visible} daha)`;
  }
}

function renderThemeGallery(activeThemeId = '') {
  if (!el.themeGalleryGrid) return;
  if (el.themeGalleryGrid.childElementCount === 0) {
    const frag = document.createDocumentFragment();
    CUSTOM_THEMES.forEach((theme, index) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `theme-card${index >= 10 ? ' extra-theme' : ''}`;
      card.dataset.customThemeId = theme.id;
      card.title = `${theme.name} (${theme.mode === 'light' ? 'Açık' : 'Koyu'})`;

      const swatches = document.createElement('span');
      swatches.className = 'theme-swatches';
      for (const hex of theme.swatches) {
        const dot = document.createElement('span');
        dot.className = 'theme-swatch-dot';
        dot.style.background = hex;
        swatches.appendChild(dot);
      }

      const label = document.createElement('span');
      label.className = 'theme-card-name';
      label.textContent = theme.name;

      card.append(swatches, label);
      card.addEventListener('click', () => {
        saveAppearancePrefs({
          customThemeId: theme.id,
          theme: theme.mode,
          bubble: theme.vars['--bubble-sent'],
        });
      });
      frag.appendChild(card);
    });
    el.themeGalleryGrid.appendChild(frag);
  }

  for (const card of el.themeGalleryGrid.querySelectorAll('.theme-card')) {
    card.classList.toggle('active', card.dataset.customThemeId === activeThemeId);
  }
  syncThemeGalleryExpandState();
}

function applyAppearancePrefs(prefs) {
  const merged = { ...DEFAULT_PREFS, ...prefs };
  state.themePrefs = merged;
  const customTheme = getCustomThemeById(merged.customThemeId);
  const html = document.documentElement;
  html.dataset.theme = customTheme ? customTheme.mode : resolveThemeName(merged.theme);
  html.dataset.density = merged.density || 'default';
  html.dataset.reducedMotion = String(Boolean(merged.reducedMotion));

  const root = html.style;
  for (const key of THEME_VAR_KEYS) {
    if (customTheme && customTheme.vars[key]) {
      root.setProperty(key, customTheme.vars[key]);
    } else {
      root.removeProperty(key);
    }
  }

  root.setProperty('--base-font-size', `${merged.fontSize}px`);
  root.setProperty('--ui-saturation', `${merged.saturation}%`);
  root.setProperty('--sidebar-width', `${merged.sidebarWidth}px`);
  root.setProperty('--status-sent', merged.sent);
  root.setProperty('--status-delivered', merged.delivered);
  root.setProperty('--status-read', merged.read);
  if (customTheme) {
    root.setProperty('--bubble-sent', merged.bubble || customTheme.vars['--bubble-sent']);
  } else if (merged.bubble && merged.bubble !== DEFAULT_PREFS.bubble) {
    root.setProperty('--bubble-sent', merged.bubble);
  } else if (html.dataset.theme !== 'light') {
    root.setProperty('--bubble-sent', DEFAULT_PREFS.bubble);
  } else {
    root.removeProperty('--bubble-sent');
  }

  el.rangeFontSize.value = String(merged.fontSize);
  el.fontSizeVal.textContent = String(merged.fontSize);
  el.rangeSaturation.value = String(merged.saturation);
  el.saturationVal.textContent = String(merged.saturation);
  el.chkReducedMotion.checked = Boolean(merged.reducedMotion);
  el.colorSent.value = merged.sent;
  el.colorDelivered.value = merged.delivered;
  el.colorRead.value = merged.read;
  el.colorBubble.value = merged.bubble;

  for (const btn of document.querySelectorAll('[data-set-theme]')) {
    btn.classList.toggle('btn-brand', !customTheme && btn.dataset.setTheme === merged.theme);
  }
  for (const btn of document.querySelectorAll('[data-set-density]')) {
    btn.classList.toggle('btn-brand', btn.dataset.setDensity === merged.density);
  }
  renderThemeGallery(customTheme ? customTheme.id : '');
}

function loadAppearancePrefs() {
  try {
    const saved = JSON.parse(localStorage.getItem(THEME_STORAGE_KEY) || '{}');
    applyAppearancePrefs(saved);
  } catch {
    applyAppearancePrefs(DEFAULT_PREFS);
  }
}

function saveAppearancePrefs(patch) {
  const next = { ...state.themePrefs, ...patch };
  localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(next));
  applyAppearancePrefs(next);
}

loadAppearancePrefs();
updateUsernamePreview();

function loadUserPrefs(uid) {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY_PREFIX + uid) || '{}');
    state.userPrefs = {
      favorites: [],
      pinned: [],
      muted: [],
      archived: [],
      blocked: [],
      customLists: {},
      disappearing: {},
      drafts: {},
      readReceiptsEnabled: true,
      showPresence: true,
      ...saved,
    };
  } catch {
    // Keep defaults
  }
  el.chkReadReceipts.checked = state.userPrefs.readReceiptsEnabled;
  el.chkShowPresence.checked = state.userPrefs.showPresence;
}

function saveUserPrefs() {
  if (!state.currentUser) return;
  localStorage.setItem(
    PREFS_KEY_PREFIX + state.currentUser.uid,
    JSON.stringify(state.userPrefs)
  );
}

function toggleArrayPref(arrKey, id) {
  const set = new Set(state.userPrefs[arrKey] || []);
  if (set.has(id)) set.delete(id);
  else set.add(id);
  state.userPrefs[arrKey] = [...set];
  saveUserPrefs();
  return set.has(id);
}

function renderProfileIdentity() {
  const prof = state.currentProfile;
  const user = state.currentUser;
  if (!user) return;

  const displayName = prof?.displayName || user.displayName || 'Kullanıcı';
  const usernameHandle =
    prof?.alchatId || (prof?.username ? `@${prof.username}` : '...');

  el.userName.textContent = displayName;
  el.userAlchatId.textContent = usernameHandle;
  el.userMeta.textContent = user.phoneNumber
    ? `${user.phoneNumber} · ${user.uid.slice(0, 8)}`
    : `uid: ${user.uid.slice(0, 10)}`;
  el.railUserInitials.textContent = getInitials(displayName);
  el.myAlchatIdChip.textContent = usernameHandle;
  el.settingsAlchatId.textContent = usernameHandle;
  if (el.settingsDisplayNameInput) {
    el.settingsDisplayNameInput.value = displayName;
  }
  el.settingsUsernameInput.value = prof?.username || '';
  el.pinStatusPill.textContent = prof?.pinHash ? 'PIN Aktif' : 'Kapalı';
  el.pinStatusPill.className = `pill ${prof?.pinHash ? 'pill-success' : 'pill-muted'}`;
}

function renderCustomListPills() {
  el.customListsPills.innerHTML = '';
  for (const listName of Object.keys(state.userPrefs.customLists || {})) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `filter-pill ${
      state.activeFilter === `list:${listName}` ? 'active' : ''
    }`;
    btn.dataset.filter = `list:${listName}`;
    btn.textContent = listName;
    el.customListsPills.appendChild(btn);
  }
}

const callManager = new CallManager({
  onIncomingCall(callData) {
    state.incomingCall = callData;
    if (!callData) {
      el.incomingCallBar.classList.add('hidden');
      return;
    }
    const existingContact = state.contacts.find((c) => c.uid === callData.callerUid);
    const callerLabel =
      existingContact?.displayName ||
      existingContact?.username ||
      callData.callerName ||
      callData.callerUid;
    el.incomingCallerText.textContent = `${callerLabel} (${
      callData.mediaType === 'audio' ? 'Sesli' : 'Görüntülü'
    })`;
    el.incomingCallBar.classList.remove('hidden');
  },
  onCallStateChange({ state: callState, peerName, mediaType }) {
    el.callOverlay.classList.remove('hidden');
    if (peerName) {
      el.callPeerLabel.textContent = `${peerName} (${mediaType || 'arama'})`;
    }
    el.callStatusBadge.textContent = callState;
    el.callStatusBadge.className = `pill ${
      callState === 'connected' ? 'pill-success' : 'pill-warn'
    }`;
  },
  onLocalStream(stream) {
    el.localVideo.srcObject = stream;
  },
  onRemoteStream(stream) {
    el.remoteVideo.srcObject = stream;
  },
  onCallEnded() {
    el.callOverlay.classList.add('hidden');
    el.incomingCallBar.classList.add('hidden');
    el.localVideo.srcObject = null;
    el.remoteVideo.srcObject = null;
    el.btnToggleMute.textContent = 'Sessize Al';
    el.btnToggleMute.classList.remove('glow-red');
    el.btnToggleVideo.textContent = 'Kamerayı Duraklat';
    el.btnToggleVideo.classList.add('glow-green');
    el.btnScreenShare.textContent = 'Ekran Paylaş';
    el.btnScreenShare.classList.remove('glow-green');
    state.incomingCall = null;
  },
});

function updateDriveUi() {
  const token = getDriveAccessToken();
  const googleLinked = hasGoogleProviderLinked(state.currentUser);

  if (token) {
    el.driveStatus.textContent = 'Drive: Hazır';
    el.driveStatus.className = 'pill pill-success';
    el.driveStatusBadge.textContent = 'Drive: Hazır';
    el.driveStatusBadge.className = 'pill pill-success';
    el.sidebarDriveDot.textContent = 'Drive ✓';
    el.sidebarDriveDot.classList.add('ready');
    el.btnLinkGoogle.textContent = 'Drive Token Yenile';
  } else if (googleLinked) {
    el.driveStatus.textContent = 'Drive: Token Yenile';
    el.driveStatus.className = 'pill pill-warn';
    el.driveStatusBadge.textContent = 'Drive: Token Yenile';
    el.driveStatusBadge.className = 'pill pill-warn';
    el.sidebarDriveDot.textContent = 'Drive !';
    el.sidebarDriveDot.classList.remove('ready');
    el.btnLinkGoogle.textContent = 'Drive Token Yenile';
  } else {
    el.driveStatus.textContent = 'Drive: Bağlı Değil';
    el.driveStatus.className = 'pill pill-muted';
    el.driveStatusBadge.textContent = 'Drive: Bağlı Değil';
    el.driveStatusBadge.className = 'pill pill-muted';
    el.sidebarDriveDot.textContent = 'Drive ✕';
    el.sidebarDriveDot.classList.remove('ready');
    el.btnLinkGoogle.textContent = 'Google Hesabı Bağla';
  }

  el.btnBackupDrive.disabled = !token;
  el.btnRestoreDrive.disabled = !token;
}

async function refreshSidebarFromIdb() {
  if (!state.currentUser) return;
  await purgeExpiredMessages(state.currentUser.uid).catch(() => {});

  const [contacts, groups, lastMap] = await Promise.all([
    getAllContacts(state.currentUser.uid),
    getAllGroups(state.currentUser.uid),
    getLastMessagesByConversation(state.currentUser.uid),
  ]);

  state.contacts = contacts;
  state.groups = groups;
  state.lastMessagesByHash = lastMap;

  for (const contact of contacts) {
    if (!state.convHashesByPeer.has(contact.uid)) {
      const { conversationHash } = await deriveConversationCrypto(
        state.currentUser.uid,
        contact.uid
      );
      state.convHashesByPeer.set(contact.uid, conversationHash);
    }
  }

  renderCustomListPills();
  renderChatList();
}

function renderChatList() {
  const archivedSet = new Set(state.userPrefs.archived || []);
  const favSet = new Set(state.userPrefs.favorites || []);
  const pinnedSet = new Set(state.userPrefs.pinned || []);
  const mutedSet = new Set(state.userPrefs.muted || []);
  const blockedSet = new Set(state.userPrefs.blocked || []);

  const items = [
    ...state.contacts.map((c) => ({
      type: 'dm',
      id: c.uid,
      name: c.displayName || c.username || c.alchatId || c.uid,
      sub:
        c.alchatId ||
        (c.username ? `@${c.username}` : '') ||
        c.phoneNumber ||
        c.uid,
      hash: state.convHashesByPeer.get(c.uid),
      item: c,
    })),
    ...state.groups.map((g) => ({
      type: 'group',
      id: g.groupId,
      name: g.name,
      sub: `${g.members?.length || 1} üye · E2EE Grup`,
      hash: g.conversationHash,
      item: g,
    })),
  ];

  let filtered = items.filter((entry) => {
    const isArch = archivedSet.has(entry.id);
    if (state.activeFilter === 'archived') return isArch;
    if (isArch) return false;
    if (state.activeFilter === 'unread') {
      return (state.unreadByChat.get(entry.id) || 0) > 0;
    }
    if (state.activeFilter === 'favorites') {
      return favSet.has(entry.id);
    }
    if (state.activeFilter === 'groups') {
      return entry.type === 'group';
    }
    if (state.activeFilter.startsWith('list:')) {
      const listName = state.activeFilter.slice(5);
      const members = state.userPrefs.customLists?.[listName] || [];
      return members.includes(entry.id);
    }
    return true;
  });

  if (state.searchQuery) {
    const q = state.searchQuery.toLocaleLowerCase('tr-TR');
    filtered = filtered.filter(
      (entry) =>
        entry.name.toLocaleLowerCase('tr-TR').includes(q) ||
        entry.sub.toLocaleLowerCase('tr-TR').includes(q)
    );
  }

  filtered.sort((a, b) => {
    const aPin = pinnedSet.has(a.id) ? 1 : 0;
    const bPin = pinnedSet.has(b.id) ? 1 : 0;
    if (aPin !== bPin) return bPin - aPin;
    const aTime = state.lastMessagesByHash.get(a.hash)?.timestamp || 0;
    const bTime = state.lastMessagesByHash.get(b.hash)?.timestamp || 0;
    return bTime - aTime || a.name.localeCompare(b.name, 'tr');
  });

  el.usersCount.textContent = String(filtered.length);
  el.usersList.innerHTML = '';

  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'muted small';
    empty.style.padding = '12px';
    empty.textContent =
      state.contacts.length === 0 && state.groups.length === 0
        ? 'Rehberinizde henüz kişi yok. "+ Ekle" ile Kullanıcı Adı veya QR ile kişi ekleyin.'
        : 'Bu filtre veya aramada eşleşen sohbet yok.';
    el.usersList.appendChild(empty);
    return;
  }

  for (const entry of filtered) {
    const row = document.createElement('div');
    row.className = `user-row ${
      state.selectedChat?.id === entry.id ? 'active' : ''
    }`;
    row.setAttribute('role', 'button');
    row.tabIndex = 0;

    const avatar = document.createElement('div');
    avatar.className = `user-avatar ${entry.type === 'group' ? 'group-avatar' : ''}`;
    avatar.textContent = getInitials(entry.name);

    const body = document.createElement('div');
    body.className = 'user-row-body';

    const top = document.createElement('div');
    top.className = 'user-row-top';

    const name = document.createElement('div');
    name.className = 'user-row-name';
    const prefix = `${pinnedSet.has(entry.id) ? '📌 ' : ''}${
      favSet.has(entry.id) ? '★ ' : ''
    }${mutedSet.has(entry.id) ? '🔇 ' : ''}${blockedSet.has(entry.id) ? '🚫 ' : ''}`;
    name.textContent = `${prefix}${entry.name}`;

    const lastMsg = entry.hash ? state.lastMessagesByHash.get(entry.hash) : null;
    const timeEl = document.createElement('span');
    timeEl.className = 'user-row-time';
    timeEl.textContent = lastMsg
      ? new Date(lastMsg.timestamp).toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
        })
      : '';

    top.append(name, timeEl);

    const draft = state.userPrefs.drafts?.[entry.id];
    const preview = document.createElement('div');
    preview.className = `user-row-preview ${draft ? 'draft-preview' : ''}`;
    if (draft) {
      preview.textContent = `Taslak: ${draft}`;
    } else if (lastMsg) {
      preview.textContent = `${lastMsg.direction === 'sent' ? 'Sen: ' : ''}${
        lastMsg.text
      }`;
    } else {
      preview.textContent = entry.sub;
    }

    body.append(top, preview);

    const actions = document.createElement('div');
    actions.className = 'user-row-actions';

    const unread = state.unreadByChat.get(entry.id) || 0;
    if (unread > 0) {
      const badge = document.createElement('span');
      badge.className = 'unread-badge';
      badge.textContent = String(unread);
      actions.appendChild(badge);
    }

    const dotsBtn = document.createElement('button');
    dotsBtn.type = 'button';
    dotsBtn.className = 'row-dots-btn';
    dotsBtn.textContent = '⋮';
    dotsBtn.title = 'Favoriye ekle / çıkar';
    dotsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleArrayPref('favorites', entry.id);
      renderChatList();
    });
    actions.appendChild(dotsBtn);

    row.append(avatar, body, actions);
    row.addEventListener('click', () => openChat(entry));
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openChat(entry);
      }
    });

    el.usersList.appendChild(row);
  }
}

function appendFormattedText(container, text) {
  const str = String(text || '');
  const tokenRegex = /(\*\*[^*]+\*\*|\*[^*]+\*|~~[^~]+~~|`[^`]+`|https?:\/\/[^\s]+)/g;
  let lastIndex = 0;
  let match;

  while ((match = tokenRegex.exec(str)) !== null) {
    if (match.index > lastIndex) {
      container.appendChild(document.createTextNode(str.slice(lastIndex, match.index)));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      const elStrong = document.createElement('strong');
      elStrong.textContent = token.slice(2, -2);
      container.appendChild(elStrong);
    } else if (token.startsWith('*') && token.endsWith('*')) {
      const elEm = document.createElement('em');
      elEm.textContent = token.slice(1, -1);
      container.appendChild(elEm);
    } else if (token.startsWith('~~') && token.endsWith('~~')) {
      const elDel = document.createElement('del');
      elDel.textContent = token.slice(2, -2);
      container.appendChild(elDel);
    } else if (token.startsWith('`') && token.endsWith('`')) {
      const elCode = document.createElement('code');
      elCode.className = 'inline-code';
      elCode.textContent = token.slice(1, -1);
      container.appendChild(elCode);
    } else if (token.startsWith('http://') || token.startsWith('https://')) {
      const elLink = document.createElement('a');
      elLink.href = token;
      elLink.target = '_blank';
      elLink.rel = 'noopener noreferrer';
      elLink.style.color = '#60a5fa';
      elLink.textContent = token;
      container.appendChild(elLink);
    }
    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < str.length) {
    container.appendChild(document.createTextNode(str.slice(lastIndex)));
  }
}

function statusLabel(status) {
  if (status === 'read') return 'Okundu';
  if (status === 'delivered') return 'Alındı';
  return 'Gönderildi (okunmadı)';
}

async function renderMessages() {
  if (!state.currentUser || !state.selectedChat) return;

  await purgeExpiredMessages(state.currentUser.uid).catch(() => {});
  const messages = await getMessagesByConversation(
    state.currentUser.uid,
    state.selectedChat.conversationHash
  );

  // Update sticky pinned message banner
  const pinnedMsgs = messages.filter((m) => m.pinned && !m.deleted);
  const latestPinned = pinnedMsgs[pinnedMsgs.length - 1] || null;
  if (latestPinned) {
    el.pinnedMsgText.textContent = latestPinned.text;
    el.pinnedMsgBanner.dataset.msgId = latestPinned.id;
    el.pinnedMsgBanner.classList.remove('hidden');
  } else {
    el.pinnedMsgBanner.classList.add('hidden');
  }

  el.messagesList.innerHTML = '';

  if (messages.length === 0) {
    const note = document.createElement('div');
    note.className = 'muted small';
    note.textContent = 'Bu sohbet için yerel IndexedDB geçmişi boş. İlk mesajı gönderin.';
    el.messagesList.appendChild(note);
    return;
  }

  const searchQ = state.inChatSearchQuery.toLocaleLowerCase('tr-TR');
  let searchHits = 0;

  for (const msg of messages) {
    const bubble = document.createElement('div');
    const isSent = msg.senderUid === state.currentUser.uid;
    const isMatch =
      Boolean(searchQ) && (msg.text || '').toLocaleLowerCase('tr-TR').includes(searchQ);
    if (isMatch) searchHits += 1;

    bubble.className = `msg-bubble ${isSent ? 'msg-sent' : 'msg-received'} ${
      isMatch ? 'search-highlight' : ''
    }`;

    if (state.selectedChat.type === 'group' && !isSent) {
      const senderEl = document.createElement('div');
      senderEl.className = 'msg-sender-label';
      senderEl.textContent = msg.senderName || msg.senderUid.slice(0, 6);
      bubble.appendChild(senderEl);
    }

    if (msg.forwarded) {
      const fwdEl = document.createElement('div');
      fwdEl.className = 'small muted';
      fwdEl.textContent = '↗ İletildi';
      bubble.appendChild(fwdEl);
    }

    if (msg.replyTo) {
      const quote = document.createElement('div');
      quote.className = 'msg-quote';
      quote.textContent = `${msg.replyTo.senderName}: ${msg.replyTo.preview}`;
      bubble.appendChild(quote);
    }

    if (msg.deleted) {
      const delBody = document.createElement('div');
      delBody.className = 'msg-deleted';
      delBody.textContent = 'Bu mesaj silindi';
      bubble.appendChild(delBody);
    } else if (msg.kind === 'image' && msg.mediaDataUrl) {
      const img = document.createElement('img');
      img.className = 'msg-image';
      img.src = msg.mediaDataUrl;
      img.alt = msg.caption || 'Şifreli fotoğraf';
      bubble.appendChild(img);
      if (msg.caption) {
        const cap = document.createElement('div');
        appendFormattedText(cap, msg.caption);
        bubble.appendChild(cap);
      }
    } else if (msg.kind === 'voice' && msg.mediaDataUrl) {
      const audio = document.createElement('audio');
      audio.className = 'msg-audio';
      audio.controls = true;
      audio.src = msg.mediaDataUrl;
      bubble.appendChild(audio);
    } else if (msg.kind === 'poll' && msg.poll) {
      const pollBox = document.createElement('div');
      pollBox.className = 'poll-box';
      const qEl = document.createElement('strong');
      qEl.textContent = `📊 ${msg.poll.question}`;
      pollBox.appendChild(qEl);

      for (const opt of msg.poll.options) {
        const voters = opt.votes || [];
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `poll-option-btn ${
          voters.includes(state.currentUser.uid) ? 'voted' : ''
        }`;
        const labelSpan = document.createElement('span');
        labelSpan.textContent = opt.text;
        const countSpan = document.createElement('span');
        countSpan.className = 'mono';
        countSpan.textContent = `${voters.length} oy`;
        btn.append(labelSpan, countSpan);
        btn.addEventListener('click', () => handlePollVote(msg.id, opt.id));
        pollBox.appendChild(btn);
      }
      bubble.appendChild(pollBox);
    } else {
      const body = document.createElement('div');
      appendFormattedText(body, msg.text);
      bubble.appendChild(body);
    }

    // Reactions row
    const reactionEntries = Object.entries(msg.reactions || {});
    if (reactionEntries.length > 0 && !msg.deleted) {
      const reactRow = document.createElement('div');
      reactRow.className = 'msg-reactions';
      for (const [emoji, uids] of reactionEntries) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'reaction-chip';
        chip.textContent = `${emoji} ${uids.length}`;
        chip.addEventListener('click', () => handleReact(msg.id, emoji));
        reactRow.appendChild(chip);
      }
      bubble.appendChild(reactRow);
    }

    // Hover action toolbar
    if (!msg.deleted) {
      const actions = document.createElement('div');
      actions.className = 'msg-hover-actions';

      const makeAct = (label, title, onClick) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'msg-act-btn';
        b.textContent = label;
        b.title = title;
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          onClick();
        });
        return b;
      };

      actions.appendChild(
        makeAct('↩', 'Yanıtla', () => {
          state.composerEditMsg = null;
          state.composerReplyTo = {
            id: msg.id,
            senderName: isSent
              ? 'Sen'
              : msg.senderName || state.selectedChat.name,
            preview: (msg.text || '').slice(0, 60),
          };
          renderComposerContext();
        })
      );
      actions.appendChild(makeAct('👍', 'Beğen', () => handleReact(msg.id, '👍')));
      actions.appendChild(makeAct('❤️', 'Kalp', () => handleReact(msg.id, '❤️')));
      actions.appendChild(
        makeAct('📌', msg.pinned ? 'Sabitlemeyi Kaldır' : 'Sabitle', () =>
          handlePinMessage(msg.id, !msg.pinned)
        )
      );
      actions.appendChild(
        makeAct('↗', 'İlet', () => handleForwardMessage(msg))
      );
      if (isSent && msg.kind === 'text') {
        actions.appendChild(
          makeAct('✎', 'Düzenle', () => {
            state.composerReplyTo = null;
            state.composerEditMsg = msg;
            el.messageInput.value = msg.text;
            renderComposerContext();
            el.messageInput.focus();
          })
        );
      }
      if (isSent) {
        actions.appendChild(
          makeAct('🗑', 'Herkesten Sil', () => handleDeleteForEveryone(msg.id))
        );
      }
      bubble.appendChild(actions);
    }

    // Meta row (edited, disappearing timer, time, receipt dot)
    const meta = document.createElement('div');
    meta.className = 'msg-meta';
    const parts = [];
    if (msg.pinned) parts.push('📌');
    if (msg.expiresAt) parts.push('⏱');
    if (msg.edited) parts.push('(düzenlendi)');
    parts.push(
      new Date(msg.timestamp).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      })
    );

    const timeSpan = document.createElement('span');
    timeSpan.textContent = parts.join(' ');
    meta.appendChild(timeSpan);

    if (isSent) {
      const st = msg.status || 'sent';
      const dot = document.createElement('span');
      dot.className = `receipt-dot status-${st}`;
      dot.title = statusLabel(st);
      dot.dataset.status = st;
      meta.appendChild(dot);
    }

    bubble.appendChild(meta);
    el.messagesList.appendChild(bubble);
  }

  if (searchQ) {
    el.chatSearchCount.textContent = `${searchHits} sonuç`;
  }
  el.messagesList.scrollTop = el.messagesList.scrollHeight;
}

function renderComposerContext() {
  if (state.composerEditMsg) {
    el.composerContextTitle.textContent = 'Mesaj Düzenleniyor';
    el.composerContextPreview.textContent = state.composerEditMsg.text;
    el.composerContextBar.classList.remove('hidden');
  } else if (state.composerReplyTo) {
    el.composerContextTitle.textContent = `Yanıt: ${state.composerReplyTo.senderName}`;
    el.composerContextPreview.textContent = state.composerReplyTo.preview;
    el.composerContextBar.classList.remove('hidden');
  } else {
    el.composerContextBar.classList.add('hidden');
  }
}

async function refreshPresenceLabel() {
  if (!state.selectedChat) return;
  if (state.peerIsTyping) {
    el.peerPresenceText.textContent = 'yazıyor...';
    el.peerPresenceText.className = 'presence-text';
    return;
  }
  if (state.selectedChat.type === 'group') {
    const count = state.selectedChat.item.members?.length || 1;
    el.peerPresenceText.textContent = `${count} üyeli E2EE grup`;
    el.peerPresenceText.className = 'presence-text offline';
    return;
  }

  // Lazy fetch presence only for the currently open chat peer
  const peerProf = await fetchUserProfileByUid(state.selectedChat.id).catch(() => null);

  if (peerProf && state.currentUser) {
    const existingContact = state.contacts.find(
      (c) => c.uid === state.selectedChat?.id
    );
    if (
      existingContact &&
      ((peerProf.displayName &&
        existingContact.displayName !== peerProf.displayName) ||
        (peerProf.username && existingContact.username !== peerProf.username) ||
        (peerProf.alchatId && existingContact.alchatId !== peerProf.alchatId))
    ) {
      const updatedContact = {
        ...existingContact,
        displayName: peerProf.displayName || existingContact.displayName,
        username: peerProf.username || existingContact.username,
        alchatId: peerProf.alchatId || existingContact.alchatId,
      };
      await saveContact(state.currentUser.uid, updatedContact).catch(() => {});
      if (state.selectedChat?.id === updatedContact.uid) {
        const nextName =
          updatedContact.displayName ||
          updatedContact.username ||
          updatedContact.uid;
        const nextSub =
          updatedContact.alchatId ||
          (updatedContact.username ? `@${updatedContact.username}` : '') ||
          updatedContact.phoneNumber ||
          '';
        state.selectedChat.item = updatedContact;
        state.selectedChat.name = nextName;
        el.peerName.textContent = nextName;
        el.peerIdentifier.textContent = nextSub;
        el.peerAvatar.textContent = getInitials(nextName);
      }
      await refreshSidebarFromIdb();
    }
  }

  if (!peerProf || peerProf.showPresence === false || !peerProf.lastActiveAt) {
    el.peerPresenceText.textContent = 'E2EE oturum hazır';
    el.peerPresenceText.className = 'presence-text offline';
    return;
  }

  const deltaSec = Math.floor((Date.now() - peerProf.lastActiveAt) / 1000);
  if (deltaSec < 45) {
    el.peerPresenceText.textContent = '● Çevrimiçi';
    el.peerPresenceText.className = 'presence-text';
  } else {
    const t = new Date(peerProf.lastActiveAt).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
    el.peerPresenceText.textContent = `Son görülme ${t}`;
    el.peerPresenceText.className = 'presence-text offline';
  }
}

async function openChat(entry) {
  if (state.unsubTyping) {
    state.unsubTyping();
    state.unsubTyping = null;
  }

  let conversationHash = entry.hash;
  if (!conversationHash && entry.type === 'dm') {
    const res = await deriveConversationCrypto(state.currentUser.uid, entry.id);
    conversationHash = res.conversationHash;
    state.convHashesByPeer.set(entry.id, conversationHash);
  }

  state.selectedChat = {
    type: entry.type,
    id: entry.id,
    name: entry.name,
    item: entry.item,
    conversationHash,
  };
  state.unreadByChat.delete(entry.id);
  state.peerIsTyping = false;
  state.composerReplyTo = null;
  state.composerEditMsg = null;
  renderComposerContext();

  el.chatEmpty.classList.add('hidden');
  el.chatActive.classList.remove('hidden');
  el.peerAvatar.textContent = getInitials(entry.name);
  el.peerAvatar.className = `peer-avatar ${entry.type === 'group' ? 'group-avatar' : ''}`;
  el.peerName.textContent = entry.name;
  el.peerIdentifier.textContent = entry.sub;

  const isGroup = entry.type === 'group';
  el.btnVoiceCall.classList.toggle('hidden', isGroup);
  el.btnVideoCall.classList.toggle('hidden', isGroup);
  el.optManageGroup.classList.toggle('hidden', !isGroup);
  el.optBlockPeer.classList.toggle('hidden', isGroup);
  el.optDisappearingSelect.value = String(
    state.userPrefs.disappearing?.[entry.id] || 0
  );

  // Restore saved draft
  el.messageInput.value = state.userPrefs.drafts?.[entry.id] || '';

  if (!isGroup) {
    await markConversationRead(
      state.currentUser,
      entry.id,
      conversationHash,
      state.userPrefs.readReceiptsEnabled
    );
    state.unsubTyping = subscribeTyping(
      state.currentUser,
      conversationHash,
      (typing) => {
        state.peerIsTyping = typing;
        refreshPresenceLabel();
      }
    );
  }

  await refreshPresenceLabel();
  await refreshSidebarFromIdb();
  await renderMessages();
  el.messageInput.focus();
}

async function sendControl(envelope) {
  if (!state.currentUser || !state.selectedChat) return;
  await applyLocalControlAction({
    currentUser: state.currentUser,
    peerOrGroup: state.selectedChat.item,
    isGroup: state.selectedChat.type === 'group',
    currentProfile: state.currentProfile,
    envelope,
  });
  await refreshSidebarFromIdb();
  await renderMessages();
}

async function handleReact(targetId, emoji) {
  await sendControl({ kind: 'react', targetId, emoji });
}

async function handlePinMessage(targetId, pinned) {
  await sendControl({ kind: 'pin', targetId, pinned });
}

async function handleDeleteForEveryone(targetId) {
  await sendControl({ kind: 'delete', targetId });
}

async function handlePollVote(targetId, optionId) {
  await sendControl({ kind: 'poll_vote', targetId, optionId });
}

async function handleForwardMessage(msg) {
  const candidates = [
    ...state.contacts.map((c) => ({
      type: 'dm',
      id: c.uid,
      name: c.displayName || c.username || c.alchatId,
      item: c,
    })),
    ...state.groups.map((g) => ({
      type: 'group',
      id: g.groupId,
      name: g.name,
      item: g,
    })),
  ].filter((x) => x.id !== state.selectedChat?.id);

  if (candidates.length === 0) {
    log('APP', 'İletilecek başka kişi veya grup yok');
    return;
  }

  const targetList = candidates.map((c, idx) => `${idx + 1}. ${c.name}`).join('\n');
  const choice = window.prompt(`Hangi sohbete iletilsin? Numara girin:\n${targetList}`);
  const idx = Number(choice) - 1;
  const target = candidates[idx];
  if (!target) return;

  if (target.type === 'group') {
    await sendGroupPayload({
      currentUser: state.currentUser,
      currentProfile: state.currentProfile,
      group: target.item,
      innerEnvelope: {
        kind: msg.kind || 'text',
        text: msg.text,
        mediaDataUrl: msg.mediaDataUrl || null,
        caption: msg.caption || '',
        forwarded: true,
      },
    });
  } else {
    await sendEphemeralPayload({
      currentUser: state.currentUser,
      peerUser: target.item,
      envelope: {
        kind: msg.kind || 'text',
        text: msg.text,
        mediaDataUrl: msg.mediaDataUrl || null,
        caption: msg.caption || '',
        forwarded: true,
      },
    });
  }
  log('APP', `Mesaj "${target.name}" sohbetine iletildi`);
  await refreshSidebarFromIdb();
}

function setSidebarCollapsed(collapsed) {
  el.chatSidebar.classList.toggle('collapsed', collapsed);
  el.btnExpandSidebar.classList.toggle('hidden', !collapsed);
}

function toggleDebugDrawer(forceState) {
  const shouldCollapse =
    typeof forceState === 'boolean'
      ? forceState
      : !el.debugPanel.classList.contains('collapsed');
  el.debugPanel.classList.toggle('collapsed', shouldCollapse);
  el.btnToggleLogs.textContent = shouldCollapse ? 'Genişlet' : 'Daralt';
}

function openAddContactModal(prefillId = '') {
  clearContactError();
  state.pendingPinChallenge = null;
  el.contactPinWrap.classList.add('hidden');
  el.contactPinInput.value = '';
  el.contactQueryInput.value = prefillId;
  el.addContactModal.classList.remove('hidden');
  el.contactQueryInput.focus();
}

async function openQrModal() {
  const handle =
    state.currentProfile?.alchatId ||
    (state.currentProfile?.username ? `@${state.currentProfile.username}` : '');
  const addParam = state.currentProfile?.username || handle;
  if (!addParam) return;
  const inviteUrl = `${window.location.origin}/?add=${encodeURIComponent(addParam)}`;
  el.qrAlchatId.textContent = handle;
  el.qrSvgContainer.innerHTML = await QRCode.toString(inviteUrl, {
    type: 'svg',
    margin: 1,
    color: { dark: '#0c0e13', light: '#ffffff' },
  });
  el.qrModal.classList.remove('hidden');
}

function compressImageFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxSide = 640;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.68);
        resolve(dataUrl);
      };
      img.onerror = reject;
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function formatLocalDatetimeInput(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function getNextTimeForHHMM(hours, minutes) {
  const now = new Date();
  const target = new Date(now);
  target.setHours(hours, minutes, 0, 0);
  if (target.getTime() <= now.getTime() + 10000) {
    target.setDate(target.getDate() + 1);
  }
  return target.getTime();
}

function formatCountdownMs(diffMs) {
  if (diffMs <= 0) return 'Gönderiliyor...';
  const totalSec = Math.ceil(diffMs / 1000);
  if (totalSec < 60) return `${totalSec} sn kaldı`;
  const totalMin = Math.floor(totalSec / 60);
  const remSec = totalSec % 60;
  if (totalMin < 60) return `${totalMin} dk ${remSec} sn kaldı`;
  const hours = Math.floor(totalMin / 60);
  const remMin = totalMin % 60;
  if (hours < 24) return `${hours} sa ${remMin} dk kaldı`;
  const days = Math.floor(hours / 24);
  return `${days} gün ${hours % 24} sa kaldı`;
}

function updateSchedulerBadge() {
  if (!el.schedulerBadge || !el.schedPendingSummary) return;
  const pendingCount = state.scheduledMessages.filter((m) => m.status === 'pending').length;
  el.schedulerBadge.textContent = String(pendingCount);
  el.schedulerBadge.classList.toggle('hidden', pendingCount === 0);
  el.schedPendingSummary.textContent = `${pendingCount} bekliyor`;
}

function renderSchedulerTargets(preselectedIds = null) {
  if (!el.schedTargetsList) return;
  const prevChecked = new Set(
    preselectedIds ||
      Array.from(el.schedTargetsList.querySelectorAll('input:checked')).map((i) => i.value)
  );
  if (prevChecked.size === 0 && state.selectedChat) {
    prevChecked.add(`${state.selectedChat.type}:${state.selectedChat.id}`);
  }

  const options = [
    ...state.contacts.map((c) => ({
      key: `dm:${c.uid}`,
      type: 'dm',
      id: c.uid,
      label: c.displayName || c.username || c.alchatId || c.uid.slice(0, 8),
    })),
    ...state.groups.map((g) => ({
      key: `group:${g.groupId}`,
      type: 'group',
      id: g.groupId,
      label: `👥 ${g.name}`,
    })),
  ];

  el.schedTargetsList.innerHTML = '';
  if (options.length === 0) {
    const empty = document.createElement('span');
    empty.className = 'muted small';
    empty.textContent = 'Önce rehbere kişi ekleyin veya grup oluşturun.';
    el.schedTargetsList.appendChild(empty);
    return;
  }

  for (const opt of options) {
    const chip = document.createElement('label');
    chip.className = 'sched-target-chip';

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.value = opt.key;
    cb.dataset.targetType = opt.type;
    cb.dataset.targetId = opt.id;
    cb.dataset.targetLabel = opt.label;
    cb.checked = prevChecked.has(opt.key);

    const span = document.createElement('span');
    span.textContent = opt.label;

    chip.append(cb, span);
    el.schedTargetsList.appendChild(chip);
  }
}

function renderScheduledMessagesList() {
  updateSchedulerBadge();
  if (!el.schedList) return;
  el.schedList.innerHTML = '';
  if (state.scheduledMessages.length === 0) {
    const empty = document.createElement('span');
    empty.className = 'muted small';
    empty.textContent = 'Henüz zamanlanmış mesaj yok.';
    el.schedList.appendChild(empty);
    return;
  }

  const now = Date.now();
  const statusLabels = {
    pending: 'Bekliyor',
    sent: 'Gönderildi',
    partial: 'Kısmi Gönderildi',
    failed: 'Hata',
  };

  const ordered = [...state.scheduledMessages].sort((a, b) => {
    if (a.status === 'pending' && b.status !== 'pending') return -1;
    if (a.status !== 'pending' && b.status === 'pending') return 1;
    return (a.scheduledAt || 0) - (b.scheduledAt || 0);
  });

  for (const item of ordered) {
    const card = document.createElement('div');
    card.className = 'sched-item';

    const top = document.createElement('div');
    top.className = 'sched-item-top';

    const targets = document.createElement('span');
    targets.className = 'sched-item-targets';
    targets.textContent = (item.targets || []).map((t) => t.name).join(', ') || 'Hedef yok';

    const badge = document.createElement('span');
    badge.className = `sched-status-badge ${item.status || 'pending'}`;
    badge.textContent = statusLabels[item.status] || item.status;

    top.append(targets, badge);

    const msg = document.createElement('div');
    msg.className = 'sched-item-msg';
    msg.textContent = item.text;

    const meta = document.createElement('div');
    meta.className = 'row-between';

    const timeInfo = document.createElement('span');
    timeInfo.className = 'muted small';
    const whenStr = new Date(item.scheduledAt).toLocaleString('tr-TR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    timeInfo.textContent =
      item.status === 'pending'
        ? `${whenStr} • ${formatCountdownMs(item.scheduledAt - now)}`
        : `${whenStr} • ${
            item.sentAt
              ? `İletildi (${new Date(item.sentAt).toLocaleTimeString('tr-TR')})`
              : 'Tamamlandı'
          }`;

    const actions = document.createElement('div');
    actions.className = 'row-gap';

    if (item.status === 'pending') {
      const sendNowBtn = document.createElement('button');
      sendNowBtn.type = 'button';
      sendNowBtn.className = 'btn btn-xs btn-secondary';
      sendNowBtn.textContent = 'Şimdi Gönder';
      sendNowBtn.addEventListener('click', () => dispatchScheduledItem(item));
      actions.appendChild(sendNowBtn);
    }

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-xs btn-danger';
    delBtn.textContent = item.status === 'pending' ? 'İptal' : 'Sil';
    delBtn.addEventListener('click', async () => {
      if (!state.currentUser) return;
      await deleteScheduledMessage(state.currentUser.uid, item.id);
      await refreshScheduledMessagesFromIdb();
    });
    actions.appendChild(delBtn);

    meta.append(timeInfo, actions);
    card.append(top, msg, meta);
    el.schedList.appendChild(card);
  }
}

async function refreshScheduledMessagesFromIdb() {
  if (!state.currentUser) {
    state.scheduledMessages = [];
    renderScheduledMessagesList();
    return;
  }
  state.scheduledMessages = await getAllScheduledMessages(state.currentUser.uid).catch(() => []);
  renderScheduledMessagesList();
}

async function dispatchScheduledItem(item) {
  if (!state.currentUser || !item || state.dispatchingScheduledIds.has(item.id)) return;
  state.dispatchingScheduledIds.add(item.id);
  let sentCount = 0;
  let failCount = 0;
  let needsUiRefresh = false;

  try {
    for (const target of item.targets || []) {
      try {
        if (target.type === 'dm') {
          let peer = state.contacts.find((c) => c.uid === target.id);
          if (!peer) {
            peer = await fetchUserProfileByUid(target.id);
          }
          if (!peer) {
            failCount += 1;
            continue;
          }
          await sendEphemeralMessage({
            currentUser: state.currentUser,
            peerUser: peer,
            text: item.text,
          });
          sentCount += 1;
          needsUiRefresh = true;
        } else if (target.type === 'group') {
          const group = state.groups.find((g) => g.groupId === target.id);
          if (!group) {
            failCount += 1;
            continue;
          }
          await sendGroupPayload({
            currentUser: state.currentUser,
            currentProfile: state.currentProfile,
            group,
            innerEnvelope: { kind: 'text', text: item.text },
            saveLocally: true,
          });
          sentCount += 1;
          needsUiRefresh = true;
        }
      } catch (err) {
        failCount += 1;
        log('ERROR', `Scheduled delivery failed for ${target.name}`, err);
      }
    }

    const updated = {
      ...item,
      status: failCount === 0 ? 'sent' : sentCount > 0 ? 'partial' : 'failed',
      sentAt: Date.now(),
      sentCount,
      failCount,
    };
    await saveScheduledMessage(state.currentUser.uid, updated);
    log('MSG', 'Zamanlı mesaj işlendi', {
      id: item.id,
      status: updated.status,
      sentCount,
      failCount,
    });
    if (needsUiRefresh) {
      await refreshSidebarFromIdb();
      if (state.selectedChat) {
        await renderMessages();
      }
    }
    await refreshScheduledMessagesFromIdb();
  } finally {
    state.dispatchingScheduledIds.delete(item.id);
  }
}

async function processDueScheduledMessages() {
  if (!state.currentUser) return;
  const now = Date.now();
  const dueItems = state.scheduledMessages.filter(
    (item) =>
      item.status === 'pending' &&
      (item.scheduledAt || 0) <= now &&
      !state.dispatchingScheduledIds.has(item.id)
  );
  for (const item of dueItems) {
    await dispatchScheduledItem(item);
  }
  if (el.schedulerModal && !el.schedulerModal.classList.contains('hidden')) {
    renderScheduledMessagesList();
  }
}

function openSchedulerModal(prefillAtMs = null) {
  if (!el.schedulerModal) return;
  renderSchedulerTargets(
    state.selectedChat ? [`${state.selectedChat.type}:${state.selectedChat.id}`] : null
  );
  if (el.schedDatetime) {
    el.schedDatetime.value = formatLocalDatetimeInput(prefillAtMs || Date.now() + 10 * 60 * 1000);
    delete el.schedDatetime.dataset.exactTargetMs;
  }
  renderScheduledMessagesList();
  el.schedulerModal.classList.remove('hidden');
}

function cleanupSessionSubscriptions() {
  state.unsubMessages?.();
  state.unsubMessages = null;
  state.unsubReceipts?.();
  state.unsubReceipts = null;
  state.unsubTyping?.();
  state.unsubTyping = null;
  clearInterval(state.presenceTimer);
  clearInterval(state.purgeTimer);
  clearInterval(state.schedulerTimer);
  callManager.stopListening();
}

subscribeAuthState(async (user) => {
  cleanupSessionSubscriptions();
  state.currentUser = user;
  state.currentProfile = null;
  state.contacts = [];
  state.groups = [];
  state.scheduledMessages = [];
  state.selectedChat = null;
  state.unreadByChat.clear();
  state.convHashesByPeer.clear();
  state.lastMessagesByHash.clear();
  el.profilePopover.classList.add('hidden');
  updateSchedulerBadge();

  if (!user) {
    el.appView.classList.add('hidden');
    el.authView.classList.remove('hidden');
    el.chatActive.classList.add('hidden');
    el.chatEmpty.classList.remove('hidden');
    return;
  }

  clearAuthError();
  el.authView.classList.add('hidden');
  el.appView.classList.remove('hidden');

  loadUserPrefs(user.uid);
  try {
    state.currentProfile = await ensureUserProfile(user);
  } catch (err) {
    log('ERROR', 'Failed loading user profile & AL-Chat ID', err);
  }

  renderProfileIdentity();
  updateDriveUi();
  await refreshSidebarFromIdb();
  await refreshScheduledMessagesFromIdb();
  await processDueScheduledMessages();

  // Check ?add=... invite link query param
  const urlParams = new URLSearchParams(window.location.search);
  const addHandle = urlParams.get('add');
  if (addHandle) {
    window.history.replaceState({}, '', window.location.pathname);
    openAddContactModal(addHandle);
  }

  // Lazy presence heartbeat & expired disappearing message cleanup
  updatePresenceHeartbeat(user, state.userPrefs.showPresence);
  state.presenceTimer = setInterval(() => {
    if (document.visibilityState === 'visible') {
      updatePresenceHeartbeat(user, state.userPrefs.showPresence);
      refreshPresenceLabel().catch(() => {});
    }
  }, 25000);

  state.purgeTimer = setInterval(async () => {
    const purged = await purgeExpiredMessages(user.uid).catch(() => 0);
    if (purged > 0) {
      await refreshSidebarFromIdb();
      await renderMessages();
    }
  }, 10000);

  state.schedulerTimer = setInterval(() => {
    processDueScheduledMessages().catch(() => {});
  }, 1000);

  state.unsubMessages = subscribeEphemeralMessages(user, {
    isSenderBlocked: (senderUid) => (state.userPrefs.blocked || []).includes(senderUid),
    shouldSendReadReceipts: () => state.userPrefs.readReceiptsEnabled,
    isConversationOpen: (senderUid) =>
      state.selectedChat?.type === 'dm' && state.selectedChat?.id === senderUid,
    onGroupUpdated: async () => {
      await refreshSidebarFromIdb();
    },
    onMutation: async (convHash) => {
      await refreshSidebarFromIdb();
      if (state.selectedChat?.conversationHash === convHash) {
        await renderMessages();
      }
    },
    onMessageReceived: async (msg, info) => {
      if (!info?.isGroup) {
        const existing = await getContactByUid(user.uid, msg.senderUid);
        if (!existing) {
          const senderProfile = await fetchUserProfileByUid(msg.senderUid).catch(() => null);
          await saveContact(user.uid, {
            uid: msg.senderUid,
            displayName:
              senderProfile?.displayName ||
              senderProfile?.username ||
              `Kişi (${msg.senderUid.slice(0, 6)})`,
            username: senderProfile?.username || '',
            alchatId: senderProfile?.alchatId || '',
            phoneNumber: senderProfile?.phoneNumber || null,
            addedVia: 'incoming',
            addedAt: Date.now(),
          });
        }
      }

      const chatKey = info?.isGroup ? msg.groupId : msg.senderUid;
      await refreshSidebarFromIdb();
      if (state.selectedChat?.id === chatKey) {
        await renderMessages();
      } else {
        state.unreadByChat.set(chatKey, (state.unreadByChat.get(chatKey) || 0) + 1);
        renderChatList();
      }
    },
  });

  state.unsubReceipts = subscribeEphemeralReceipts(user, async () => {
    if (state.selectedChat) {
      await renderMessages();
    }
  });

  callManager.startListening(user);
});

// ===============================================================
// Event Listeners
// ===============================================================

for (const tabBtn of el.authTabs) {
  tabBtn.addEventListener('click', () => {
    const target = tabBtn.dataset.authTab;
    clearAuthError();
    for (const btn of el.authTabs) btn.classList.toggle('active', btn === tabBtn);
    for (const panel of el.authPanels) {
      panel.classList.toggle('hidden', panel.dataset.authPanel !== target);
    }
  });
}

el.emailUsernameInput?.addEventListener('input', updateUsernamePreview);

el.btnGoogleSignin.addEventListener('click', async () => {
  clearAuthError();
  try {
    await signInWithGoogle();
    updateDriveUi();
  } catch (err) {
    showAuthError(err);
  }
});

el.emailForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearAuthError();
  try {
    await signInWithEmail(el.emailInput.value.trim(), el.passwordInput.value);
  } catch (err) {
    showAuthError(err);
  }
});

el.btnEmailSignup.addEventListener('click', async () => {
  clearAuthError();
  const email = el.emailInput.value.trim();
  const password = el.passwordInput.value;
  if (!email || !password) {
    showAuthError(new Error('Kayıt olmak için e-posta ve şifre girin.'));
    return;
  }
  try {
    await signUpWithEmail(
      email,
      password,
      el.emailDisplayName.value.trim(),
      el.emailUsernameInput?.value.trim() || ''
    );
  } catch (err) {
    showAuthError(err);
  }
});

el.btnSendOtp.addEventListener('click', async () => {
  clearAuthError();
  const phone = el.phoneInput.value.trim();
  if (!phone) {
    showAuthError(new Error('E.164 formatında telefon numarası girin (ör. +905551234567).'));
    return;
  }
  try {
    await sendPhoneOtp(phone, 'recaptcha-container');
    el.otpStep.classList.remove('hidden');
    el.otpInput.focus();
  } catch (err) {
    showAuthError(err);
  }
});

el.btnVerifyOtp.addEventListener('click', async () => {
  clearAuthError();
  const code = el.otpInput.value.trim();
  if (!code) {
    showAuthError(new Error('6 haneli doğrulama kodunu girin.'));
    return;
  }
  try {
    await verifyPhoneOtp(
      code,
      el.phoneDisplayName.value.trim(),
      el.phoneUsernameInput?.value.trim() || ''
    );
    el.otpStep.classList.add('hidden');
    el.otpInput.value = '';
  } catch (err) {
    showAuthError(err);
  }
});

// Rail & Profile
el.btnProfileMenu.addEventListener('click', () => {
  el.profilePopover.classList.toggle('hidden');
});

async function copyMyAlchatId() {
  const id =
    state.currentProfile?.alchatId ||
    (state.currentProfile?.username ? `@${state.currentProfile.username}` : '');
  if (!id) return;
  await navigator.clipboard?.writeText(id).catch(() => {});
  log('APP', 'Copied own username to clipboard', { username: id });
}

el.btnCopyId.addEventListener('click', async () => {
  await copyMyAlchatId();
  el.profilePopover.classList.add('hidden');
});

el.btnProfileQr.addEventListener('click', () => {
  el.profilePopover.classList.add('hidden');
  openQrModal();
});

el.btnOpenQr.addEventListener('click', openQrModal);
el.myAlchatIdChip.addEventListener('click', openQrModal);
el.btnCloseQr.addEventListener('click', () => el.qrModal.classList.add('hidden'));
el.btnQrCopyId.addEventListener('click', copyMyAlchatId);
el.btnQrCopyLink.addEventListener('click', async () => {
  const addParam =
    state.currentProfile?.username || state.currentProfile?.alchatId;
  if (!addParam) return;
  const url = `${window.location.origin}/?add=${encodeURIComponent(addParam)}`;
  await navigator.clipboard?.writeText(url).catch(() => {});
  log('APP', 'Copied invite link', { url });
});

el.btnSignOut.addEventListener('click', async () => {
  try {
    await callManager.hangUp(true, 'Oturum kapatıldı');
    await signOutUser();
  } catch (err) {
    log('ERROR', 'Sign out failed', err);
  }
});

el.btnFilterFavorites.addEventListener('click', () => {
  state.activeFilter = state.activeFilter === 'favorites' ? 'all' : 'favorites';
  el.btnFilterFavorites.classList.toggle('active', state.activeFilter === 'favorites');
  for (const p of el.filterPillsBar.querySelectorAll('.filter-pill')) {
    p.classList.toggle('active', p.dataset.filter === state.activeFilter);
  }
  setSidebarCollapsed(false);
  renderChatList();
});

el.filterPillsBar.addEventListener('click', (e) => {
  const pill = e.target.closest('.filter-pill');
  if (!pill || pill.id === 'btn-add-custom-list') return;
  state.activeFilter = pill.dataset.filter || 'all';
  el.btnFilterFavorites.classList.toggle('active', state.activeFilter === 'favorites');
  for (const p of el.filterPillsBar.querySelectorAll('.filter-pill')) {
    p.classList.toggle('active', p === pill);
  }
  renderChatList();
});

el.btnAddCustomList.addEventListener('click', () => {
  const name = window.prompt('Yeni özel liste adı (ör. Ekip, Aile, Müşteriler):');
  if (!name || !name.trim()) return;
  const clean = name.trim().slice(0, 24);
  if (!state.userPrefs.customLists[clean]) {
    state.userPrefs.customLists[clean] = [];
    saveUserPrefs();
    renderCustomListPills();
  }
});

el.userSearchInput.addEventListener('input', (e) => {
  state.searchQuery = e.target.value.trim();
  renderChatList();
});

el.btnCollapseSidebar.addEventListener('click', () => setSidebarCollapsed(true));
el.btnExpandSidebar.addEventListener('click', () => setSidebarCollapsed(false));
el.btnRailLogo.addEventListener('click', () => {
  if (el.chatSidebar.classList.contains('collapsed')) {
    setSidebarCollapsed(false);
  }
});

// Resizable Sidebar drag
el.sidebarResizeHandle.addEventListener('mousedown', (e) => {
  e.preventDefault();
  const onMove = (ev) => {
    const width = Math.min(420, Math.max(240, ev.clientX - 64));
    saveAppearancePrefs({ sidebarWidth: width });
  };
  const onUp = () => {
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
  };
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
});

// Add Contact Modal (with optional 4-digit PIN gate)
el.btnNewChat.addEventListener('click', () => openAddContactModal());
el.btnSidebarAddContact.addEventListener('click', () => openAddContactModal());
el.btnEmptyAddContact.addEventListener('click', () => openAddContactModal());
el.btnCloseAddContact.addEventListener('click', () =>
  el.addContactModal.classList.add('hidden')
);

el.addContactForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearContactError();
  if (!state.currentUser) return;

  const queryInput = el.contactQueryInput.value.trim();

  el.btnSaveContact.disabled = true;
  try {
    let found = state.pendingPinChallenge;
    if (!found || found.queryInput !== queryInput) {
      found = await lookupUserForContact(queryInput);
      found.queryInput = queryInput;
    }

    if (found.uid === state.currentUser.uid) {
      throw new Error('Kendi hesabınızı rehbere ekleyemezsiniz.');
    }

    if (found.pinHash) {
      el.contactPinWrap.classList.remove('hidden');
      const pinVal = el.contactPinInput.value.trim();
      if (!pinVal) {
        state.pendingPinChallenge = found;
        el.contactPinInput.focus();
        throw new Error('Bu kullanıcı 4–6 haneli Kapı Anahtarı (PIN) istiyor.');
      }
      const valid = await verifyPinAgainstHash(pinVal, found.pinHash);
      if (!valid) {
        throw new Error('Girilen Kapı Anahtarı (PIN) hatalı.');
      }
    }

    const contactRecord = {
      uid: found.uid,
      displayName: found.displayName || found.username,
      username: found.username,
      alchatId: found.alchatId,
      phoneNumber: found.phoneNumber,
      addedVia: found.addedVia,
      addedAt: Date.now(),
    };

    await saveContact(state.currentUser.uid, contactRecord);
    el.addContactModal.classList.add('hidden');
    await refreshSidebarFromIdb();
    await openChat({
      type: 'dm',
      id: contactRecord.uid,
      name: contactRecord.displayName,
      sub:
        contactRecord.alchatId ||
        (contactRecord.username ? `@${contactRecord.username}` : '') ||
        contactRecord.phoneNumber,
      item: contactRecord,
    });
  } catch (err) {
    showContactError(err);
  } finally {
    el.btnSaveContact.disabled = false;
  }
});

// Group Modal
function openCreateGroupModal() {
  el.groupModalTitle.textContent = 'Yeni E2EE Grup Oluştur';
  el.groupNameInput.value = '';
  el.groupMembersChecklist.innerHTML = '';

  if (state.contacts.length === 0) {
    const p = document.createElement('div');
    p.className = 'muted small';
    p.textContent = 'Grup kurmak için önce rehberinize en az 1 kişi ekleyin.';
    el.groupMembersChecklist.appendChild(p);
  } else {
    for (const c of state.contacts) {
      const lbl = document.createElement('label');
      lbl.className = 'checkbox-row';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = c.uid;
      const span = document.createElement('span');
      span.className = 'small';
      span.textContent = `${c.displayName || c.username} (${
        c.alchatId || (c.username ? `@${c.username}` : '') || c.phoneNumber
      })`;
      lbl.append(cb, span);
      el.groupMembersChecklist.appendChild(lbl);
    }
  }
  el.groupModal.classList.remove('hidden');
}

el.btnNewGroupRail.addEventListener('click', openCreateGroupModal);
el.btnEmptyNewGroup.addEventListener('click', openCreateGroupModal);
el.actCreateGroup.addEventListener('click', () => {
  el.composerPlusMenu.classList.add('hidden');
  openCreateGroupModal();
});
el.btnCloseGroup.addEventListener('click', () => el.groupModal.classList.add('hidden'));

el.groupForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!state.currentUser) return;
  const checkedUids = new Set(
    [...el.groupMembersChecklist.querySelectorAll('input:checked')].map((i) => i.value)
  );
  const members = state.contacts.filter((c) => checkedUids.has(c.uid));
  if (members.length === 0) {
    log('ERROR', 'Gruba en az 1 üye seçin');
    return;
  }

  const group = await createE2eeGroup({
    currentUser: state.currentUser,
    currentProfile: state.currentProfile,
    name: el.groupNameInput.value.trim(),
    members,
  });
  el.groupModal.classList.add('hidden');
  await refreshSidebarFromIdb();
  await openChat({
    type: 'group',
    id: group.groupId,
    name: group.name,
    sub: `${group.members.length} üye · E2EE Grup`,
    hash: group.conversationHash,
    item: group,
  });
});

// Security Code Verification Modal
el.convHashBadge.addEventListener('click', () => {
  if (!state.selectedChat) return;
  const hash = state.selectedChat.conversationHash;
  const { securityCode60, callCode30 } = formatSecurityCodes(hash);
  el.securityCode60.textContent = securityCode60;
  el.securityCode30.textContent = callCode30;
  el.securityHashFull.textContent = hash;
  el.securityModal.classList.remove('hidden');
});
el.btnCloseSecurity.addEventListener('click', () =>
  el.securityModal.classList.add('hidden')
);

// Chat Options Popover & In-Chat Search
el.btnChatOptions.addEventListener('click', () => {
  el.chatOptionsPopover.classList.toggle('hidden');
});

el.optPinChat.addEventListener('click', () => {
  if (!state.selectedChat) return;
  toggleArrayPref('pinned', state.selectedChat.id);
  el.chatOptionsPopover.classList.add('hidden');
  renderChatList();
});

el.optMuteChat.addEventListener('click', () => {
  if (!state.selectedChat) return;
  toggleArrayPref('muted', state.selectedChat.id);
  el.chatOptionsPopover.classList.add('hidden');
  renderChatList();
});

el.optArchiveChat.addEventListener('click', () => {
  if (!state.selectedChat) return;
  toggleArrayPref('archived', state.selectedChat.id);
  el.chatOptionsPopover.classList.add('hidden');
  renderChatList();
});

el.optAssignList.addEventListener('click', () => {
  if (!state.selectedChat) return;
  el.chatOptionsPopover.classList.add('hidden');
  const existingLists = Object.keys(state.userPrefs.customLists || {});
  const name = window.prompt(
    `Hangi özel listeye eklensin/çıkarılsın?\nMevcut listeler: ${
      existingLists.join(', ') || '(yok)'
    }`
  );
  if (!name || !name.trim()) return;
  const clean = name.trim().slice(0, 24);
  const arr = new Set(state.userPrefs.customLists[clean] || []);
  if (arr.has(state.selectedChat.id)) arr.delete(state.selectedChat.id);
  else arr.add(state.selectedChat.id);
  state.userPrefs.customLists[clean] = [...arr];
  saveUserPrefs();
  renderCustomListPills();
});

el.optDisappearingSelect.addEventListener('change', () => {
  if (!state.selectedChat) return;
  const sec = Number(el.optDisappearingSelect.value || 0);
  state.userPrefs.disappearing[state.selectedChat.id] = sec;
  saveUserPrefs();
  log('APP', sec > 0 ? `Kaybolan mesaj süresi: ${sec}s` : 'Kaybolan mesaj kapatıldı');
});

el.optBlockPeer.addEventListener('click', () => {
  if (!state.selectedChat || state.selectedChat.type !== 'dm') return;
  const blocked = toggleArrayPref('blocked', state.selectedChat.id);
  log('APP', blocked ? 'Kullanıcı engellendi' : 'Engel kaldırıldı');
  el.chatOptionsPopover.classList.add('hidden');
  renderChatList();
});

el.optManageGroup.addEventListener('click', async () => {
  el.chatOptionsPopover.classList.add('hidden');
  if (state.selectedChat?.type !== 'group') return;
  const group = state.selectedChat.item;
  const listText = group.members
    .filter((m) => m.uid !== state.currentUser.uid)
    .map((m, i) => `${i + 1}. ${m.name} (${m.alchatId || m.uid.slice(0, 6)})`)
    .join('\n');
  if (!listText) return;
  const num = window.prompt(
    `Çıkarmak istediğiniz üyenin numarasını girin (çıkarılınca grup anahtarı yenilenir):\n${listText}`
  );
  const idx = Number(num) - 1;
  const target = group.members.filter((m) => m.uid !== state.currentUser.uid)[idx];
  if (!target) return;
  const updated = await rotateGroupKeyAndRemoveMember({
    currentUser: state.currentUser,
    group,
    removeUid: target.uid,
  });
  state.selectedChat.item = updated;
  await refreshSidebarFromIdb();
  await refreshPresenceLabel();
});

el.optClearLocal.addEventListener('click', async () => {
  if (!state.currentUser || !state.selectedChat) return;
  await clearConversationMessages(
    state.currentUser.uid,
    state.selectedChat.conversationHash
  );
  el.chatOptionsPopover.classList.add('hidden');
  await refreshSidebarFromIdb();
  await renderMessages();
});

el.optRemoveContact.addEventListener('click', async () => {
  if (!state.currentUser || !state.selectedChat) return;
  if (state.selectedChat.type === 'group') {
    await deleteGroup(state.currentUser.uid, state.selectedChat.id);
  } else {
    await deleteContact(state.currentUser.uid, state.selectedChat.id);
  }
  state.selectedChat = null;
  el.chatOptionsPopover.classList.add('hidden');
  el.chatActive.classList.add('hidden');
  el.chatEmpty.classList.remove('hidden');
  await refreshSidebarFromIdb();
});

el.btnChatSearchToggle.addEventListener('click', () => {
  el.chatSearchBar.classList.toggle('hidden');
  if (!el.chatSearchBar.classList.contains('hidden')) {
    el.chatSearchInput.focus();
  } else {
    state.inChatSearchQuery = '';
    renderMessages();
  }
});

el.chatSearchInput.addEventListener('input', (e) => {
  state.inChatSearchQuery = e.target.value.trim();
  renderMessages();
});

el.btnChatSearchClose.addEventListener('click', () => {
  el.chatSearchBar.classList.add('hidden');
  el.chatSearchInput.value = '';
  state.inChatSearchQuery = '';
  renderMessages();
});

el.btnUnpinBanner.addEventListener('click', async () => {
  const id = el.pinnedMsgBanner.dataset.msgId;
  if (id) await handlePinMessage(id, false);
});

// Composer, Drafts, Typing, Image, Voice Note & Poll
el.messageInput.addEventListener('input', () => {
  if (!state.selectedChat || !state.currentUser) return;
  const val = el.messageInput.value;
  if (val) state.userPrefs.drafts[state.selectedChat.id] = val;
  else delete state.userPrefs.drafts[state.selectedChat.id];
  saveUserPrefs();

  if (state.selectedChat.type === 'dm') {
    setTypingState({
      currentUser: state.currentUser,
      peerUid: state.selectedChat.id,
      conversationHash: state.selectedChat.conversationHash,
      typing: val.length > 0,
    });
    clearTimeout(state.typingTimer);
    if (val.length > 0) {
      state.typingTimer = setTimeout(() => {
        setTypingState({
          currentUser: state.currentUser,
          peerUid: state.selectedChat?.id,
          conversationHash: state.selectedChat?.conversationHash,
          typing: false,
        });
      }, 3000);
    }
  }
});

el.btnCancelContext.addEventListener('click', () => {
  state.composerReplyTo = null;
  state.composerEditMsg = null;
  el.messageInput.value = '';
  renderComposerContext();
});

el.messageForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = el.messageInput.value.trim();
  if (!text || !state.currentUser || !state.selectedChat) return;

  el.messageInput.value = '';
  delete state.userPrefs.drafts[state.selectedChat.id];
  saveUserPrefs();
  el.emojiPopover.classList.add('hidden');

  if (state.selectedChat.type === 'dm') {
    setTypingState({
      currentUser: state.currentUser,
      peerUid: state.selectedChat.id,
      conversationHash: state.selectedChat.conversationHash,
      typing: false,
    });
  }

  if (state.composerEditMsg) {
    const targetId = state.composerEditMsg.id;
    state.composerEditMsg = null;
    renderComposerContext();
    await sendControl({ kind: 'edit', targetId, newText: text, editedAt: Date.now() });
    return;
  }

  const replyTo = state.composerReplyTo;
  state.composerReplyTo = null;
  renderComposerContext();

  const ttlSec = state.userPrefs.disappearing?.[state.selectedChat.id] || 0;
  const expiresAt = ttlSec > 0 ? Date.now() + ttlSec * 1000 : null;

  if (state.selectedChat.type === 'group') {
    await sendGroupPayload({
      currentUser: state.currentUser,
      currentProfile: state.currentProfile,
      group: state.selectedChat.item,
      innerEnvelope: { kind: 'text', text, replyTo, expiresAt },
    });
  } else {
    await sendEphemeralMessage({
      currentUser: state.currentUser,
      peerUser: state.selectedChat.item,
      text,
      replyTo,
      expiresAt,
    });
  }

  await refreshSidebarFromIdb();
  await renderMessages();
});

el.btnComposerPlus.addEventListener('click', () => {
  el.composerPlusMenu.classList.toggle('hidden');
});

el.actOpenDrive.addEventListener('click', () => {
  el.composerPlusMenu.classList.add('hidden');
  updateDriveUi();
  el.settingsModal.classList.remove('hidden');
});

el.actSendImage.addEventListener('click', () => {
  el.composerPlusMenu.classList.add('hidden');
  el.imageFileInput.click();
});

el.imageFileInput.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file || !state.currentUser || !state.selectedChat) return;
  try {
    const mediaDataUrl = await compressImageFile(file);
    const envelope = { kind: 'image', mediaDataUrl, caption: '' };
    if (state.selectedChat.type === 'group') {
      await sendGroupPayload({
        currentUser: state.currentUser,
        currentProfile: state.currentProfile,
        group: state.selectedChat.item,
        innerEnvelope: envelope,
      });
    } else {
      await sendEphemeralPayload({
        currentUser: state.currentUser,
        peerUser: state.selectedChat.item,
        envelope,
      });
    }
    await refreshSidebarFromIdb();
    await renderMessages();
  } catch (err) {
    log('ERROR', 'Fotoğraf gönderilemedi', err);
  }
});

// Poll Modal
el.actCreatePoll.addEventListener('click', () => {
  el.composerPlusMenu.classList.add('hidden');
  el.pollModal.classList.remove('hidden');
  el.pollQuestion.focus();
});
el.btnClosePoll.addEventListener('click', () => el.pollModal.classList.add('hidden'));

el.pollForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!state.currentUser || !state.selectedChat) return;
  const optsRaw = [
    el.pollOpt1.value.trim(),
    el.pollOpt2.value.trim(),
    el.pollOpt3.value.trim(),
  ].filter(Boolean);

  const poll = {
    question: el.pollQuestion.value.trim(),
    multiSelect: el.pollMulti.checked,
    options: optsRaw.map((text, idx) => ({
      id: `opt_${idx + 1}`,
      text,
      votes: [],
    })),
  };

  const envelope = { kind: 'poll', question: poll.question, poll };
  if (state.selectedChat.type === 'group') {
    await sendGroupPayload({
      currentUser: state.currentUser,
      currentProfile: state.currentProfile,
      group: state.selectedChat.item,
      innerEnvelope: envelope,
    });
  } else {
    await sendEphemeralPayload({
      currentUser: state.currentUser,
      peerUser: state.selectedChat.item,
      envelope,
    });
  }
  el.pollForm.reset();
  el.pollModal.classList.add('hidden');
  await refreshSidebarFromIdb();
  await renderMessages();
});

// Voice Note recording
el.btnVoiceNote.addEventListener('click', async () => {
  if (!state.currentUser || !state.selectedChat) return;

  if (state.mediaRecorder && state.mediaRecorder.state === 'recording') {
    state.mediaRecorder.stop();
    el.btnVoiceNote.classList.remove('recording');
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    state.voiceChunks = [];
    state.voiceStartMs = Date.now();
    const rec = new MediaRecorder(stream, { audioBitsPerSecond: 16000 });
    state.mediaRecorder = rec;
    el.btnVoiceNote.classList.add('recording');

    rec.ondataavailable = (ev) => {
      if (ev.data.size > 0) state.voiceChunks.push(ev.data);
    };

    rec.onstop = async () => {
      for (const t of stream.getTracks()) t.stop();
      const blob = new Blob(state.voiceChunks, { type: rec.mimeType || 'audio/webm' });
      const durationSec = Math.max(
        1,
        Math.round((Date.now() - state.voiceStartMs) / 1000)
      );
      const reader = new FileReader();
      reader.onload = async () => {
        const envelope = {
          kind: 'voice',
          mediaDataUrl: reader.result,
          durationSec,
        };
        if (state.selectedChat.type === 'group') {
          await sendGroupPayload({
            currentUser: state.currentUser,
            currentProfile: state.currentProfile,
            group: state.selectedChat.item,
            innerEnvelope: envelope,
          });
        } else {
          await sendEphemeralPayload({
            currentUser: state.currentUser,
            peerUser: state.selectedChat.item,
            envelope,
          });
        }
        await refreshSidebarFromIdb();
        await renderMessages();
      };
      reader.readAsDataURL(blob);
    };

    rec.start();
    log('WEBRTC', 'Sesli not kaydı başladı (düşük bit hızı)');
  } catch (err) {
    log('ERROR', 'Mikrofon erişilemedi', err);
  }
});

// Emoji picker
el.btnEmojiPicker.addEventListener('click', () => {
  el.emojiPopover.classList.toggle('hidden');
});
for (const item of el.emojiPopover.querySelectorAll('.emoji-item')) {
  item.addEventListener('click', () => {
    el.messageInput.value += item.textContent;
    el.emojiPopover.classList.add('hidden');
    el.messageInput.focus();
  });
}

// Settings Modal & Tabs
el.btnOpenSettings.addEventListener('click', () => {
  updateDriveUi();
  renderProfileIdentity();
  state.themesExpanded = false;
  renderThemeGallery(state.themePrefs.customThemeId);
  el.settingsModal.classList.remove('hidden');
});
el.btnCloseSettings.addEventListener('click', () =>
  el.settingsModal.classList.add('hidden')
);

if (el.btnToggleThemes) {
  el.btnToggleThemes.addEventListener('click', () => {
    state.themesExpanded = !state.themesExpanded;
    syncThemeGalleryExpandState();
  });
}

for (const tabBtn of el.settingsTabs) {
  tabBtn.addEventListener('click', () => {
    const target = tabBtn.dataset.settingsTab;
    for (const b of el.settingsTabs) b.classList.toggle('active', b === tabBtn);
    for (const p of el.settingsPanels) {
      p.classList.toggle('hidden', p.dataset.settingsPanel !== target);
    }
  });
}

for (const btn of document.querySelectorAll('[data-set-theme]')) {
  btn.addEventListener('click', () =>
    saveAppearancePrefs({
      theme: btn.dataset.setTheme,
      customThemeId: '',
      bubble: DEFAULT_PREFS.bubble,
    })
  );
}
for (const btn of document.querySelectorAll('[data-set-density]')) {
  btn.addEventListener('click', () =>
    saveAppearancePrefs({ density: btn.dataset.setDensity })
  );
}

el.rangeFontSize.addEventListener('input', () =>
  saveAppearancePrefs({ fontSize: Number(el.rangeFontSize.value) })
);
el.rangeSaturation.addEventListener('input', () =>
  saveAppearancePrefs({ saturation: Number(el.rangeSaturation.value) })
);
el.chkReducedMotion.addEventListener('change', () =>
  saveAppearancePrefs({ reducedMotion: el.chkReducedMotion.checked })
);

for (const input of [el.colorSent, el.colorDelivered, el.colorRead, el.colorBubble]) {
  input.addEventListener('input', () =>
    saveAppearancePrefs({
      sent: el.colorSent.value,
      delivered: el.colorDelivered.value,
      read: el.colorRead.value,
      bubble: el.colorBubble.value,
    })
  );
}

el.btnResetTheme.addEventListener('click', () => {
  localStorage.removeItem(THEME_STORAGE_KEY);
  applyAppearancePrefs(DEFAULT_PREFS);
});

function showIdentityFeedback(message, isError = false) {
  if (!el.identityFeedback) return;
  el.identityFeedback.textContent = message;
  el.identityFeedback.classList.remove('hidden');
  if (isError) {
    el.identityFeedback.style.cssText = '';
  } else {
    el.identityFeedback.style.background = 'rgba(34, 197, 94, 0.14)';
    el.identityFeedback.style.borderColor = 'rgba(34, 197, 94, 0.5)';
    el.identityFeedback.style.color = '#bbf7d0';
  }
}

el.changeDisplayNameForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!state.currentUser) return;
  const nextDisplayName = el.settingsDisplayNameInput.value.trim();
  if (!nextDisplayName) {
    showIdentityFeedback('Görünen ad boş bırakılamaz.', true);
    return;
  }
  try {
    state.currentProfile = await changeDisplayName(
      state.currentUser,
      nextDisplayName
    );
    renderProfileIdentity();
    showIdentityFeedback('Görünen adınız güncellendi.');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    showIdentityFeedback(msg, true);
    log('ERROR', 'Görünen ad güncellenemedi', err);
  }
});

el.changeUsernameForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!state.currentUser) return;
  const nextName = el.settingsUsernameInput.value.trim();
  if (!nextName) {
    showIdentityFeedback('Lütfen yeni kullanıcı adınızı girin.', true);
    return;
  }
  try {
    state.currentProfile = await changeUsername(state.currentUser, nextName);
    renderProfileIdentity();
    showIdentityFeedback(
      `Kullanıcı adınız ${state.currentProfile.alchatId} olarak güncellendi.`
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    showIdentityFeedback(msg, true);
    log('ERROR', 'Kullanıcı adı güncellenemedi', err);
  }
});

el.inboxPinForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!state.currentUser || !state.currentProfile?.alchatId) return;
  try {
    const pinHash = await setInboxPin(
      state.currentUser,
      state.currentProfile.alchatId,
      el.inboxPinInput.value
    );
    state.currentProfile.pinHash = pinHash;
    el.inboxPinInput.value = '';
    renderProfileIdentity();
  } catch (err) {
    log('ERROR', err instanceof Error ? err.message : String(err));
  }
});

el.chkReadReceipts.addEventListener('change', () => {
  state.userPrefs.readReceiptsEnabled = el.chkReadReceipts.checked;
  saveUserPrefs();
});

el.chkShowPresence.addEventListener('change', () => {
  state.userPrefs.showPresence = el.chkShowPresence.checked;
  saveUserPrefs();
  updatePresenceHeartbeat(state.currentUser, state.userPrefs.showPresence);
});

el.btnModalToggleDebug.addEventListener('click', () => {
  toggleDebugDrawer();
  el.settingsModal.classList.add('hidden');
});

// Drive Handlers
el.btnLinkGoogle.addEventListener('click', async () => {
  try {
    await linkGoogleForDrive();
    updateDriveUi();
  } catch (err) {
    log('ERROR', 'Link Google for Drive failed', err);
  }
});

el.btnBackupDrive.addEventListener('click', async () => {
  if (!state.currentUser) return;
  try {
    await backupToDrive(
      state.currentUser.uid,
      getDriveAccessToken(),
      el.drivePassphraseInput.value
    );
  } catch (err) {
    log('ERROR', 'Drive backup failed', err);
  }
});

el.btnRestoreDrive.addEventListener('click', async () => {
  if (!state.currentUser) return;
  try {
    await restoreFromDrive(
      state.currentUser.uid,
      getDriveAccessToken(),
      el.drivePassphraseInput.value
    );
    await refreshSidebarFromIdb();
    await renderMessages();
  } catch (err) {
    log('ERROR', 'Drive restore failed', err);
  }
});

// WebRTC Call Handlers
async function triggerCall(mediaType) {
  if (!state.currentUser || state.selectedChat?.type !== 'dm') return;
  try {
    await callManager.startCall(
      state.currentUser,
      state.selectedChat.item,
      mediaType,
      state.currentProfile?.displayName || state.currentProfile?.alchatId
    );
  } catch (err) {
    log('ERROR', `${mediaType} call failed`, err);
  }
}

el.btnVoiceCall.addEventListener('click', () => triggerCall('audio'));
el.btnVideoCall.addEventListener('click', () => triggerCall('video'));

el.btnAcceptCall.addEventListener('click', async () => {
  if (!state.incomingCall) return;
  try {
    await callManager.acceptCall(state.incomingCall);
  } catch (err) {
    log('ERROR', 'Accept call failed', err);
  }
});

el.btnRejectCall.addEventListener('click', async () => {
  if (!state.incomingCall) return;
  await callManager.rejectCall(state.incomingCall.id);
  state.incomingCall = null;
});

el.btnHangup.addEventListener('click', () => {
  callManager.hangUp(true, 'Kullanıcı aramayı sonlandırdı');
});

el.btnToggleMute.addEventListener('click', () => {
  const muted = callManager.toggleMute();
  el.btnToggleMute.textContent = muted ? 'Sesi Aç' : 'Sessize Al';
  el.btnToggleMute.classList.toggle('glow-red', muted);
});

el.btnToggleVideo.addEventListener('click', () => {
  const off = callManager.toggleVideo();
  el.btnToggleVideo.textContent = off ? 'Kamerayı Aç' : 'Kamerayı Duraklat';
  el.btnToggleVideo.classList.toggle('glow-green', !off);
  el.btnToggleVideo.classList.toggle('glow-red', off);
});

el.btnScreenShare.addEventListener('click', async () => {
  try {
    const sharing = await callManager.toggleScreenShare();
    el.btnScreenShare.textContent = sharing ? 'Paylaşımı Durdur' : 'Ekran Paylaş';
    el.btnScreenShare.classList.toggle('glow-green', sharing);
  } catch (err) {
    log('ERROR', 'Ekran paylaşımı başlatılamadı', err);
  }
});

// Zamanlı Mesajlar (Scheduled Messages) Handlers
if (el.btnOpenScheduler) {
  el.btnOpenScheduler.addEventListener('click', () => openSchedulerModal());
}
if (el.actScheduleMsg) {
  el.actScheduleMsg.addEventListener('click', () => {
    el.composerPlusMenu?.classList.add('hidden');
    openSchedulerModal();
  });
}
if (el.btnCloseScheduler) {
  el.btnCloseScheduler.addEventListener('click', () =>
    el.schedulerModal.classList.add('hidden')
  );
}
if (el.btnSchedSelectActive) {
  el.btnSchedSelectActive.addEventListener('click', () => {
    if (!state.selectedChat) return;
    renderSchedulerTargets([`${state.selectedChat.type}:${state.selectedChat.id}`]);
  });
}
if (el.schedDatetime) {
  el.schedDatetime.addEventListener('input', () => {
    delete el.schedDatetime.dataset.exactTargetMs;
  });
}
for (const presetBtn of document.querySelectorAll('[data-sched-preset]')) {
  presetBtn.addEventListener('click', () => {
    if (!el.schedDatetime) return;
    const preset = presetBtn.dataset.schedPreset;
    let targetMs = Date.now() + 60 * 1000;
    if (preset === 'plus10s') {
      targetMs = Date.now() + 10 * 1000;
      el.schedDatetime.dataset.exactTargetMs = String(targetMs);
    } else if (preset === 'plus1m') {
      targetMs = Date.now() + 60 * 1000;
      el.schedDatetime.dataset.exactTargetMs = String(targetMs);
    } else if (preset === '13:00') {
      targetMs = getNextTimeForHHMM(13, 0);
      delete el.schedDatetime.dataset.exactTargetMs;
    } else if (preset === '18:00') {
      targetMs = getNextTimeForHHMM(18, 0);
      delete el.schedDatetime.dataset.exactTargetMs;
    }
    el.schedDatetime.value = formatLocalDatetimeInput(targetMs);
  });
}
if (el.schedForm) {
  el.schedForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.currentUser) return;
    const checked = Array.from(
      el.schedTargetsList.querySelectorAll('input[type="checkbox"]:checked')
    );
    if (checked.length === 0) {
      log('ERROR', 'Lütfen en az bir kişi veya grup seçin.');
      return;
    }
    const text = el.schedMessage.value.trim();
    if (!text) return;

    const exactStr = el.schedDatetime.dataset.exactTargetMs;
    const parsedMs = exactStr
      ? Number(exactStr)
      : new Date(el.schedDatetime.value).getTime();
    if (!Number.isFinite(parsedMs)) {
      log('ERROR', 'Geçerli bir tarih ve saat seçin.');
      return;
    }

    const record = {
      id: crypto.randomUUID(),
      text,
      scheduledAt: parsedMs,
      createdAt: Date.now(),
      status: 'pending',
      targets: checked.map((cb) => ({
        type: cb.dataset.targetType,
        id: cb.dataset.targetId,
        name: cb.dataset.targetLabel,
      })),
    };

    await saveScheduledMessage(state.currentUser.uid, record);
    el.schedMessage.value = '';
    delete el.schedDatetime.dataset.exactTargetMs;
    log('MSG', 'Zamanlı mesaj planlandı', {
      id: record.id,
      scheduledAt: new Date(record.scheduledAt).toLocaleString('tr-TR'),
      targets: record.targets.map((t) => t.name),
    });
    await refreshScheduledMessagesFromIdb();
    await processDueScheduledMessages();
  });
}

// Keyboard Shortcuts (Ctrl/Cmd+K -> Search, Esc -> Close modals)
window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    setSidebarCollapsed(false);
    el.userSearchInput.focus();
  }
  if (e.key === 'Escape') {
    for (const m of [
      el.addContactModal,
      el.qrModal,
      el.securityModal,
      el.pollModal,
      el.groupModal,
      el.schedulerModal,
      el.settingsModal,
      el.profilePopover,
      el.chatOptionsPopover,
      el.composerPlusMenu,
      el.emojiPopover,
    ]) {
      m?.classList.add('hidden');
    }
  }
});

// Debug Panel Handlers
el.btnClearLogs.addEventListener('click', () => clearLogs());

el.btnCopyLogs.addEventListener('click', async () => {
  const text = getLogsText();
  await navigator.clipboard?.writeText(text).catch(() => {});
  log('APP', 'Copied debug logs to clipboard');
});

el.btnToggleLogs.addEventListener('click', () => toggleDebugDrawer());
