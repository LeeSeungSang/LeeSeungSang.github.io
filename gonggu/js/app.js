import { firebaseConfig } from '../firebase-config.js';
import { computeLedger, formatDateKey } from './engine.js';
import { createLocalStore } from './store/local.js';
import { createFirestoreStore } from './store/firestore.js';
import {
  el,
  showToast,
  detectInAppBrowser,
  getMember,
  getSortedMembers,
} from './ui/common.js';
import { renderOnboarding, openMemberIdentitySheet } from './ui/onboarding.js';
import { renderTodayTab } from './ui/today.js';
import { renderCalendarTab } from './ui/calendar.js';
import { renderLedgerTab } from './ui/ledger.js';
import { renderGroupTab } from './ui/group.js';
import { renderPrintTab } from './ui/print.js';

const IDENTITY_KEY = 'gonggu_v1_identities';
const RECENT_KEY = 'gonggu_v1_recent_groups';
const INAPP_DISMISSED_KEY = 'gonggu_v1_inapp_dismissed';
const VALID_TABS = new Set(['today', 'calendar', 'ledger', 'group', 'print']);

function readJsonStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJsonStorage(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // ignore quota / private mode errors
  }
}

function getSavedIdentity(groupId) {
  const map = readJsonStorage(IDENTITY_KEY, {});
  return map[groupId] || null;
}

function saveIdentity(groupId, memberId) {
  const map = readJsonStorage(IDENTITY_KEY, {});
  map[groupId] = memberId;
  writeJsonStorage(IDENTITY_KEY, map);
}

function getRecentGroups() {
  const list = readJsonStorage(RECENT_KEY, []);
  return Array.isArray(list) ? list : [];
}

function recordRecentGroup(id, name) {
  if (!id) return;
  const list = getRecentGroups().filter((g) => g.id !== id);
  list.unshift({ id, name: name || id, lastVisited: Date.now() });
  writeJsonStorage(RECENT_KEY, list.slice(0, 8));
}

function removeRecentGroup(id) {
  const list = getRecentGroups().filter((g) => g.id !== id);
  writeJsonStorage(RECENT_KEY, list);
}

/**
 * Parse hash route:
 *  - #demo, #demo&tab=calendar
 *  - #g=<groupId>, #g=<groupId>&tab=ledger
 *  - empty -> onboarding
 */
function parseRoute() {
  // Migrate legacy ?g=<id> to #g=<id> immediately so group key does not leak in query params
  const url = new URL(window.location.href);
  const queryG = url.searchParams.get('g');
  if (queryG && !window.location.hash) {
    url.searchParams.delete('g');
    const cleanHash = `#g=${encodeURIComponent(queryG)}`;
    window.history.replaceState(null, '', `${url.pathname}${url.search}${cleanHash}`);
  }

  const rawHash = (window.location.hash || '').replace(/^#/, '');
  if (!rawHash) return { groupId: null, tab: 'today', basis: null, size: null };

  const parts = rawHash.split('&').filter(Boolean);
  let groupId = null;
  let tab = 'today';
  let basis = null;
  let size = null;

  for (const part of parts) {
    if (part === 'demo') {
      groupId = 'demo';
    } else if (part.startsWith('g=')) {
      groupId = decodeURIComponent(part.slice(2)).trim() || null;
    } else if (part.startsWith('tab=')) {
      const t = decodeURIComponent(part.slice(4)).trim();
      if (VALID_TABS.has(t)) tab = t;
    } else if (part.startsWith('basis=')) {
      const b = decodeURIComponent(part.slice(6)).trim();
      if (b === 'remaining' || b === 'allocated') basis = b;
    } else if (part.startsWith('size=')) {
      const s = decodeURIComponent(part.slice(5)).trim();
      if (s === 'small' || s === 'normal') size = s;
    }
  }

  return { groupId, tab, basis, size };
}

function buildHash(groupId, tab = 'today') {
  if (!groupId) return '';
  const base = groupId === 'demo' ? '#demo' : `#g=${encodeURIComponent(groupId)}`;
  return tab && tab !== 'today' ? `${base}&tab=${tab}` : base;
}

class GongguApp {
  constructor() {
    this.rootEl = document.getElementById('app');
    this.localStore = createLocalStore();
    this.remoteStore = null;
    this.remoteInitError = null;

    this.currentGroupId = null;
    this.currentTab = 'today';
    this.unsubscribe = null;

    this.groupState = null; // { exists, group, items, purchases, logs, settlements, fromCache }
    this.loadError = null;
    this.myMemberId = null;
    this.actorMemberId = null;
    this.identityPromptShownFor = null;
    this.isOnline = typeof navigator !== 'undefined' ? navigator.onLine !== false : true;

    const todayKey = formatDateKey();
    this.calState = {
      year: Number(todayKey.slice(0, 4)),
      month: Number(todayKey.slice(5, 7)),
      selectedDate: todayKey,
      itemFilterId: 'all',
    };
    this.lastNonPrintTab = 'ledger';
    this.printState = {
      basis: 'remaining',
      size: 'small',
      memberIds: null,
      itemIds: null,
    };

    this.inAppInfo = detectInAppBrowser();
    this.inAppDismissed = Boolean(readJsonStorage(INAPP_DISMISSED_KEY, false));
  }

  hasValidFirebaseConfig() {
    return Boolean(
      firebaseConfig &&
        typeof firebaseConfig === 'object' &&
        firebaseConfig.apiKey &&
        firebaseConfig.projectId
    );
  }

  activeStoreFor(groupId) {
    if (groupId === 'demo') return this.localStore;
    return this.remoteStore || this.localStore;
  }

  async ensureRemoteStore() {
    if (this.remoteStore || this.remoteInitError || !this.hasValidFirebaseConfig()) {
      return this.remoteStore;
    }
    try {
      this.remoteStore = await createFirestoreStore(firebaseConfig);
    } catch (err) {
      this.remoteInitError = err;
      showToast('Firebase 연결에 실패해 로컬 모드로 전환했습니다.');
    }
    return this.remoteStore;
  }

  async init() {
    window.addEventListener('hashchange', () => this.syncRoute());
    window.addEventListener('online', () => {
      this.isOnline = true;
      this.render();
    });
    window.addEventListener('offline', () => {
      this.isOnline = false;
      this.render();
    });

    // On the onboarding screen (no room in the URL) syncRoute never loads Firebase,
    // so start it here and re-render so the storage badge shows the real mode.
    if (!parseRoute().groupId && this.hasValidFirebaseConfig()) {
      this.ensureRemoteStore().then(() => {
        if (!this.currentGroupId) this.render();
      });
    }

    await this.syncRoute();
  }

  navigate(groupId, tab = 'today', { replace = false } = {}) {
    const nextHash = buildHash(groupId, tab);
    if (replace) {
      window.history.replaceState(null, '', `${window.location.pathname}${nextHash}`);
      this.syncRoute();
    } else if (window.location.hash !== nextHash) {
      window.location.hash = nextHash;
    } else {
      this.syncRoute();
    }
  }

  async syncRoute() {
    const { groupId, tab, basis, size } = parseRoute();
    const groupChanged = groupId !== this.currentGroupId;
    if (tab !== 'print') this.lastNonPrintTab = tab;
    this.currentTab = tab;
    if (basis) this.printState = { ...this.printState, basis };
    if (size) this.printState = { ...this.printState, size };

    if (!groupChanged) {
      this.render();
      return;
    }

    // Teardown previous subscription only when switching rooms
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }

    this.currentGroupId = groupId;
    this.groupState = null;
    this.loadError = null;
    this.identityPromptShownFor = null;
    this.printState = {
      basis: basis || 'remaining',
      size: size || 'small',
      memberIds: null,
      itemIds: null,
    };

    if (groupId !== 'demo' && this.hasValidFirebaseConfig() && !this.remoteStore && !this.remoteInitError) {
      this.render();
      await this.ensureRemoteStore();
      if (this.currentGroupId !== groupId) return;
    }

    if (!groupId) {
      this.myMemberId = null;
      this.actorMemberId = null;
      document.title = '공구 장부';
      this.render();
      return;
    }

    this.myMemberId = getSavedIdentity(groupId);
    this.actorMemberId = this.myMemberId;
    this.render(); // show loading while initial snapshot arrives

    const store = this.activeStoreFor(groupId);
    this.unsubscribe = store.subscribeGroup(
      groupId,
      (payload) => {
        this.loadError = null;
        this.groupState = payload;

        if (payload.exists && payload.group) {
          recordRecentGroup(groupId, payload.group.name);
          document.title = `${payload.group.name} — 공구 장부`;
          this.reconcileIdentity(groupId, payload.group);
        }
        this.render();
      },
      (err) => {
        this.loadError = err;
        this.render();
      }
    );
  }

  reconcileIdentity(groupId, group) {
    const members = group.members || {};
    if (this.myMemberId && members[this.myMemberId]) {
      if (!this.actorMemberId || !members[this.actorMemberId]) {
        this.actorMemberId = this.myMemberId;
      }
      return;
    }

    // In #demo, auto-select default member 'm_me' so demo opens directly without modal friction
    if (groupId === 'demo') {
      const fallbackId = members.m_me ? 'm_me' : Object.keys(members)[0] || null;
      if (fallbackId) {
        this.myMemberId = fallbackId;
        this.actorMemberId = fallbackId;
        saveIdentity(groupId, fallbackId);
      }
      return;
    }

    // For real groups on a new device, prompt "Who am I?" once
    if (this.identityPromptShownFor !== groupId && getSortedMembers(group).length > 0) {
      this.identityPromptShownFor = groupId;
      setTimeout(() => this.openIdentityPicker(false), 30);
    }
  }

  openIdentityPicker(dismissible = true) {
    if (!this.groupState || !this.groupState.group) return;
    const gid = this.currentGroupId;
    const store = this.activeStoreFor(gid);

    openMemberIdentitySheet({
      group: this.groupState.group,
      currentMemberId: this.myMemberId,
      dismissible,
      onSelectMember: (memberId) => {
        this.myMemberId = memberId;
        this.actorMemberId = memberId;
        saveIdentity(gid, memberId);
        showToast(`${getMember(this.groupState.group, memberId).name}(으)로 선택되었습니다.`);
        this.render();
      },
      onAddNewMember: async (name) => {
        const { memberId } = await store.addMember(gid, { name });
        this.myMemberId = memberId;
        this.actorMemberId = memberId;
        saveIdentity(gid, memberId);
        showToast(`${name}님으로 참여했습니다.`);
        this.render();
      },
    });
  }

  renderInAppBanner() {
    if (!this.inAppInfo.isInApp || this.inAppDismissed) return null;
    const currentUrl = window.location.href;
    const androidIntent = this.inAppInfo.isAndroid
      ? `intent://${currentUrl.replace(/^https?:\/\//, '')}#Intent;scheme=https;package=com.android.chrome;end`
      : null;

    return el(
      'div',
      { className: 'inapp-banner', role: 'region', 'aria-label': '외부 브라우저 안내' },
      el(
        'span',
        { className: 'inapp-banner-text' },
        `${this.inAppInfo.label} 브라우저에서는 내 이름 설정이 유지되지 않을 수 있어요. Safari·Chrome으로 열어 보세요.`
      ),
      el(
        'div',
        { className: 'inapp-banner-actions' },
        androidIntent
          ? el('a', { className: 'inapp-open-link', href: androidIntent }, 'Chrome 열기')
          : null,
        el(
          'button',
          {
            type: 'button',
            className: 'inapp-close-btn',
            'aria-label': '안내 닫기',
            onClick: () => {
              this.inAppDismissed = true;
              writeJsonStorage(INAPP_DISMISSED_KEY, true);
              this.render();
            },
          },
          '×'
        )
      )
    );
  }

  renderHeader(group, storeMode) {
    const myMember = this.myMemberId ? getMember(group, this.myMemberId) : null;
    let statusDotClass = 'local';
    let statusText = '⚪ 이 기기에만 저장됨';

    if (storeMode === 'firestore') {
      if (!this.isOnline || (this.groupState && this.groupState.fromCache && !this.isOnline)) {
        statusDotClass = 'offline';
        statusText = '오프라인 (캐시)';
      } else {
        statusDotClass = 'live';
        statusText = '실시간 동기화';
      }
    }

    return el(
      'header',
      { className: 'app-header' },
      el(
        'div',
        { className: 'header-left' },
        el('div', { className: 'header-title-row' }, el('h1', { className: 'header-title' }, group.name || '공구 장부')),
        el(
          'div',
          { className: 'status-pill' },
          storeMode === 'firestore' ? el('span', { className: `status-dot ${statusDotClass}` }) : null,
          statusText
        )
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'profile-btn',
          'aria-label': '내 프로필 선택',
          onClick: () => this.openIdentityPicker(true),
        },
        myMember
          ? el('span', { className: 'member-dot', style: { background: myMember.color } })
          : null,
        el('span', { className: 'profile-btn-name' }, myMember ? myMember.name : '나 선택'),
        el('span', { 'aria-hidden': 'true' }, '▾')
      )
    );
  }

  renderBottomNav() {
    const tabs = [
      { id: 'today', label: '오늘', icon: '⚡' },
      { id: 'calendar', label: '달력', icon: '📅' },
      { id: 'ledger', label: '장부·정산', icon: '🧾' },
      { id: 'group', label: '그룹', icon: '⚙️' },
    ];

    return el(
      'nav',
      { className: 'bottom-nav', 'aria-label': '주요 탭' },
      ...tabs.map((t) =>
        el(
          'button',
          {
            type: 'button',
            className: `nav-item ${this.currentTab === t.id ? 'active' : ''}`,
            'aria-current': this.currentTab === t.id ? 'page' : null,
            onClick: () => this.navigate(this.currentGroupId, t.id),
          },
          el('span', { className: 'nav-item-icon', 'aria-hidden': 'true' }, t.icon),
          el('span', null, t.label)
        )
      )
    );
  }

  render() {
    const banner = this.renderInAppBanner();
    this.rootEl.classList.toggle('print-mode', Boolean(this.currentGroupId && this.currentTab === 'print'));

    // 1) No room selected -> Onboarding
    if (!this.currentGroupId) {
      const store = this.remoteStore || this.localStore;
      const view = renderOnboarding({
        storeMode: store.mode,
        recentGroups: getRecentGroups(),
        onCreateGroup: async ({ name, creatorName, extraMemberNames }) => {
          // Rooms must be created in Firebase when it is configured; the remote store is
          // loaded lazily, so make sure it is ready instead of falling back to localStorage.
          const createStore = (await this.ensureRemoteStore()) || this.localStore;
          const { groupId, creatorMemberId } = await createStore.createGroup({
            name,
            creatorName,
            extraMemberNames,
          });
          saveIdentity(groupId, creatorMemberId);
          recordRecentGroup(groupId, name);
          this.navigate(groupId, 'today');
          showToast('새 공구방을 만들었습니다!');
        },
        onOpenGroup: (gid) => this.navigate(gid, 'today'),
        onRemoveRecent: (gid) => {
          removeRecentGroup(gid);
          this.render();
        },
        onOpenDemo: () => this.navigate('demo', 'today'),
      });
      this.rootEl.replaceChildren(...[banner, view].filter(Boolean));
      return;
    }

    // 2) Error state
    if (this.loadError) {
      const errView = el(
        'div',
        { className: 'onboarding-wrap' },
        el(
          'section',
          { className: 'card' },
          el('h2', { className: 'card-title' }, '공구방을 불러오지 못했습니다'),
          el(
            'p',
            { className: 'muted-text' },
            String(this.loadError.message || '네트워크 또는 Firebase 권한 설정을 확인해 주세요.')
          ),
          el(
            'div',
            { className: 'btn-row' },
            el('button', { type: 'button', className: 'btn btn-primary', onClick: () => window.location.reload() }, '다시 시도'),
            el('button', { type: 'button', className: 'btn', onClick: () => this.navigate(null) }, '홈으로')
          )
        )
      );
      this.rootEl.replaceChildren(...[banner, errView].filter(Boolean));
      return;
    }

    // 3) Loading initial snapshot
    if (!this.groupState) {
      this.rootEl.replaceChildren(
        ...[
          banner,
          el(
            'div',
            { className: 'loading-screen' },
            el('div', { className: 'loading-spinner', 'aria-hidden': 'true' }),
            el('p', null, '데이터를 불러오는 중…')
          ),
        ].filter(Boolean)
      );
      return;
    }

    // 4) Non-existent group
    if (!this.groupState.exists || !this.groupState.group) {
      const missingView = el(
        'div',
        { className: 'onboarding-wrap' },
        el(
          'section',
          { className: 'card' },
          el('h2', { className: 'card-title' }, '공구방을 찾을 수 없습니다'),
          el(
            'p',
            { className: 'muted-text' },
            '초대 링크가 잘못되었거나, 현재 이 기기 전용(로컬) 모드에서 다른 기기의 링크를 열었을 수 있습니다.'
          ),
          el(
            'div',
            { className: 'btn-row' },
            el('button', { type: 'button', className: 'btn btn-primary', onClick: () => this.navigate(null) }, '새 방 만들기 / 홈'),
            el('button', { type: 'button', className: 'btn btn-soft', onClick: () => this.navigate('demo', 'today') }, '데모 열기')
          )
        )
      );
      this.rootEl.replaceChildren(...[banner, missingView].filter(Boolean));
      return;
    }

    // 5) Active Group View
    const gid = this.currentGroupId;
    const store = this.activeStoreFor(gid);
    const ledger = computeLedger(this.groupState);

    // Dedicated Print Sheet View (hides standard app header and bottom nav)
    if (this.currentTab === 'print') {
      const printView = renderPrintTab({
        groupId: gid,
        state: this.groupState,
        ledger,
        printState: this.printState,
        onUpdatePrintState: (patch) => {
          this.printState = { ...this.printState, ...patch };
          this.render();
        },
        onBack: () => this.navigate(gid, this.lastNonPrintTab || 'ledger'),
      });
      this.rootEl.replaceChildren(...[banner, printView].filter(Boolean));
      return;
    }

    let tabContent;
    if (this.currentTab === 'today') {
      tabContent = renderTodayTab({
        state: this.groupState,
        ledger,
        myMemberId: this.myMemberId,
        actorMemberId: this.actorMemberId,
        onChangeActor: (mId) => {
          this.actorMemberId = mId;
          this.render();
        },
        onAddLog: (log) => store.addLog(gid, log),
        onDeleteLog: (logId) => store.deleteLog(gid, logId),
        onUpsertItem: (item) => store.upsertItem(gid, item),
        onGoToPurchases: () => this.navigate(gid, 'ledger'),
      });
    } else if (this.currentTab === 'calendar') {
      tabContent = renderCalendarTab({
        state: this.groupState,
        ledger,
        myMemberId: this.myMemberId,
        calState: this.calState,
        onUpdateCalState: (patch) => {
          this.calState = { ...this.calState, ...patch };
          this.render();
        },
        onAddLog: (log) => store.addLog(gid, log),
        onDeleteLog: (logId) => store.deleteLog(gid, logId),
      });
    } else if (this.currentTab === 'ledger') {
      tabContent = renderLedgerTab({
        state: this.groupState,
        ledger,
        myMemberId: this.myMemberId,
        onAddPurchase: (p) => store.addPurchase(gid, p),
        onUpdatePurchase: (pid, patch) => store.updatePurchase(gid, pid, patch),
        onDeletePurchase: (pid) => store.deletePurchase(gid, pid),
        onAddSettlement: (s) => store.addSettlement(gid, s),
        onDeleteSettlement: (sid) => store.deleteSettlement(gid, sid),
        onUpsertItem: (item) => store.upsertItem(gid, item),
        onOpenPrint: () => this.navigate(gid, 'print'),
      });
    } else {
      tabContent = renderGroupTab({
        groupId: gid,
        state: this.groupState,
        ledger,
        storeMode: store.mode,
        myMemberId: this.myMemberId,
        onUpdateGroupName: (name) => store.updateGroupName(gid, name),
        onAddMember: (name) => store.addMember(gid, { name }),
        onUpdateMember: (mId, patch) => store.updateMember(gid, mId, patch),
        onOpenIdentitySheet: () => this.openIdentityPicker(true),
        onUpsertItem: (item) => store.upsertItem(gid, item),
        onUpdateSettings: (patch) => store.updateSettings(gid, patch),
        onOpenPrint: () => this.navigate(gid, 'print'),
        onResetDemo: () => {
          localStorage.removeItem('gonggu_v1_group_demo');
          this.currentGroupId = null; // force fresh resubscribe
          this.syncRoute();
          showToast('데모 데이터를 초기화했습니다.');
        },
        onLeaveRoom: () => this.navigate(null),
      });
    }

    this.rootEl.replaceChildren(
      ...[
        banner,
        this.renderHeader(this.groupState.group, store.mode),
        el('main', { className: 'app-main' }, tabContent),
        this.renderBottomNav(),
      ].filter(Boolean)
    );
  }
}

const app = new GongguApp();
app.init();
