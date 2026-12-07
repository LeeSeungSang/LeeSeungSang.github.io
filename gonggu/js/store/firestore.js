import { DEFAULT_SETTINGS, normalizeSettings } from '../engine.js';
import {
  assertStoreAdapter,
  buildInitialMembers,
  createDefaultItems,
  generateGroupId,
  generateId,
  pickNextMemberColor,
} from './interface.js';

// Verified stable Firebase JS SDK version on gstatic CDN (HTTP 200 confirmed)
export const FIREBASE_SDK_VERSION = '11.6.0';
const CDN_BASE = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}`;

function toEpochMs(val) {
  if (typeof val === 'number') return val;
  if (val && typeof val.toMillis === 'function') return val.toMillis();
  if (val && typeof val.seconds === 'number') return val.seconds * 1000;
  return Date.now();
}

function normalizeDoc(snap) {
  const data = snap.data() || {};
  const out = { id: snap.id, ...data };
  if ('createdAt' in out) out.createdAt = toEpochMs(out.createdAt);
  if (out.members && typeof out.members === 'object') {
    const normalizedMembers = {};
    for (const [mId, m] of Object.entries(out.members)) {
      if (!m) continue;
      normalizedMembers[mId] = {
        ...m,
        joinedAt: toEpochMs(m.joinedAt),
      };
    }
    out.members = normalizedMembers;
  }
  return out;
}

/**
 * Create a Firestore-backed StoreAdapter.
 * Dynamically imports gstatic CDN ES modules only when firebaseConfig is configured.
 */
export async function createFirestoreStore(firebaseConfig) {
  const [appMod, authMod, fsMod] = await Promise.all([
    import(`${CDN_BASE}/firebase-app.js`),
    import(`${CDN_BASE}/firebase-auth.js`),
    import(`${CDN_BASE}/firebase-firestore.js`),
  ]);

  const { initializeApp, getApps } = appMod;
  const { getAuth, signInAnonymously, onAuthStateChanged } = authMod;
  const {
    initializeFirestore,
    getFirestore,
    persistentLocalCache,
    persistentMultipleTabManager,
    memoryLocalCache,
    doc,
    collection,
    onSnapshot,
    setDoc,
    updateDoc,
    deleteDoc,
    getDoc,
    writeBatch,
  } = fsMod;

  const existingApps = getApps();
  const app = existingApps.length > 0 ? existingApps[0] : initializeApp(firebaseConfig);

  let db;
  try {
    db = initializeFirestore(app, {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      }),
    });
  } catch {
    try {
      db = initializeFirestore(app, { localCache: memoryLocalCache() });
    } catch {
      db = getFirestore(app);
    }
  }

  const auth = getAuth(app);

  // Ensure anonymous auth finishes before any Firestore query/listener starts
  let authReadyPromise = null;
  function ensureAuth() {
    if (auth.currentUser) return Promise.resolve(auth.currentUser);
    if (!authReadyPromise) {
      authReadyPromise = new Promise((resolve, reject) => {
        const unsub = onAuthStateChanged(auth, async (user) => {
          if (user) {
            unsub();
            resolve(user);
            return;
          }
          try {
            const cred = await signInAnonymously(auth);
            unsub();
            resolve(cred.user);
          } catch (err) {
            unsub();
            authReadyPromise = null;
            reject(err);
          }
        });
      });
    }
    return authReadyPromise;
  }

  const groupRef = (gid) => doc(db, 'groups', gid);
  const subCol = (gid, sub) => collection(db, 'groups', gid, sub);
  const subDoc = (gid, sub, id) => doc(db, 'groups', gid, sub, id);

  const adapter = {
    mode: 'firestore',

    subscribeGroup(groupId, onUpdate, onError) {
      let stopped = false;
      const unsubs = [];

      const state = {
        exists: null, // null until first group doc snapshot
        group: null,
        items: [],
        purchases: [],
        logs: [],
        settlements: [],
        fromCache: false,
      };

      const readyFlags = {
        group: false,
        items: false,
        purchases: false,
        logs: false,
        settlements: false,
      };

      function tryEmit() {
        if (stopped || !readyFlags.group) return;
        if (!state.exists) {
          onUpdate({ ...state });
          return;
        }
        if (readyFlags.items && readyFlags.purchases && readyFlags.logs && readyFlags.settlements) {
          onUpdate({
            exists: true,
            group: state.group,
            items: state.items,
            purchases: state.purchases,
            logs: state.logs,
            settlements: state.settlements,
            fromCache: state.fromCache,
          });
        }
      }

      ensureAuth()
        .then(() => {
          if (stopped) return;

          unsubs.push(
            onSnapshot(
              groupRef(groupId),
              (snap) => {
                readyFlags.group = true;
                state.fromCache = Boolean(snap.metadata && snap.metadata.fromCache);
                if (!snap.exists()) {
                  state.exists = false;
                  state.group = null;
                } else {
                  state.exists = true;
                  const normalized = normalizeDoc(snap);
                  normalized.settings = normalizeSettings(normalized.settings);
                  state.group = normalized;
                }
                tryEmit();
              },
              (err) => {
                if (onError) onError(err);
              }
            )
          );

          const attachSub = (subName) => {
            unsubs.push(
              onSnapshot(
                subCol(groupId, subName),
                (snap) => {
                  readyFlags[subName] = true;
                  state[subName] = snap.docs.map(normalizeDoc);
                  tryEmit();
                },
                (err) => {
                  if (onError) onError(err);
                }
              )
            );
          };

          attachSub('items');
          attachSub('purchases');
          attachSub('logs');
          attachSub('settlements');
        })
        .catch((err) => {
          if (!stopped && onError) onError(err);
        });

      return () => {
        stopped = true;
        for (const u of unsubs) {
          try {
            u();
          } catch {
            // ignore cleanup errors
          }
        }
      };
    },

    async createGroup({ groupId, name, creatorName, extraMemberNames = [], initialItems } = {}) {
      await ensureAuth();
      const gid = groupId || generateGroupId();
      const now = Date.now();
      const { creatorMemberId, members } = buildInitialMembers(creatorName, extraMemberNames, now);
      const items =
        Array.isArray(initialItems) && initialItems.length > 0
          ? initialItems
          : createDefaultItems(now);

      const batch = writeBatch(db);
      batch.set(groupRef(gid), {
        name: String(name || '우리 공구방').trim().slice(0, 50) || '우리 공구방',
        createdAt: now,
        members,
        settings: { ...DEFAULT_SETTINGS },
      });

      for (const item of items) {
        const itemId = item.id || generateId('item');
        const { id: _ignored, ...rest } = item;
        batch.set(subDoc(gid, 'items', itemId), { ...rest, createdAt: rest.createdAt || now });
      }

      await batch.commit();
      return { groupId: gid, creatorMemberId };
    },

    async updateGroupName(groupId, name) {
      await ensureAuth();
      const trimmed = String(name || '').trim().slice(0, 50);
      if (!trimmed) return;
      await updateDoc(groupRef(groupId), { name: trimmed });
    },

    async updateSettings(groupId, settingsPatch) {
      await ensureAuth();
      const updates = {};
      for (const [k, v] of Object.entries(settingsPatch || {})) {
        updates[`settings.${k}`] = v;
      }
      if (Object.keys(updates).length > 0) {
        await updateDoc(groupRef(groupId), updates);
      }
    },

    async addMember(groupId, { name, color } = {}) {
      await ensureAuth();
      const trimmed = String(name || '').trim().slice(0, 20);
      if (!trimmed) throw new Error('멤버 이름을 입력하세요.');
      const memberId = generateId('m');
      let chosenColor = color;
      if (!chosenColor) {
        const snap = await getDoc(groupRef(groupId));
        const existing = (snap.exists() && snap.data().members) || {};
        chosenColor = pickNextMemberColor(existing);
      }
      await updateDoc(groupRef(groupId), {
        [`members.${memberId}`]: {
          name: trimmed,
          color: chosenColor,
          active: true,
          joinedAt: Date.now(),
        },
      });
      return { memberId };
    },

    async updateMember(groupId, memberId, patch) {
      await ensureAuth();
      const updates = {};
      for (const [k, v] of Object.entries(patch || {})) {
        updates[`members.${memberId}.${k}`] = v;
      }
      if (Object.keys(updates).length > 0) {
        await updateDoc(groupRef(groupId), updates);
      }
    },

    async upsertItem(groupId, item) {
      await ensureAuth();
      const itemId = item.id || generateId('item');
      const { id: _ignored, ...rest } = item;
      const payload = {
        name: String(rest.name || '').trim().slice(0, 40),
        emoji: rest.emoji || '📦',
        unit: String(rest.unit || '개').trim().slice(0, 8) || '개',
        lowStockThreshold: Number.isFinite(Number(rest.lowStockThreshold))
          ? Math.max(0, Number(rest.lowStockThreshold))
          : 3,
        defaultPackQty: Number(rest.defaultPackQty) > 0 ? Number(rest.defaultPackQty) : 10,
        sortOrder: Number.isFinite(Number(rest.sortOrder)) ? Number(rest.sortOrder) : 99,
        archived: Boolean(rest.archived),
        createdAt: rest.createdAt || Date.now(),
      };
      await setDoc(subDoc(groupId, 'items', itemId), payload, { merge: true });
      return { itemId };
    },

    async addPurchase(groupId, purchase) {
      await ensureAuth();
      const purchaseId = purchase.id || generateId('p');
      await setDoc(subDoc(groupId, 'purchases', purchaseId), {
        itemId: purchase.itemId,
        totalQty: Number(purchase.totalQty),
        totalPrice: Math.round(Number(purchase.totalPrice)),
        paidBy: purchase.paidBy,
        allocations: purchase.allocations || {},
        date: purchase.date,
        note: String(purchase.note || '').trim().slice(0, 120),
        createdBy: purchase.createdBy || purchase.paidBy || '',
        createdAt: purchase.createdAt || Date.now(),
      });
      return { purchaseId };
    },

    async updatePurchase(groupId, purchaseId, patch) {
      await ensureAuth();
      const { id: _ignored, ...rest } = patch;
      await updateDoc(subDoc(groupId, 'purchases', purchaseId), rest);
    },

    async deletePurchase(groupId, purchaseId) {
      await ensureAuth();
      await deleteDoc(subDoc(groupId, 'purchases', purchaseId));
    },

    async addLog(groupId, log) {
      await ensureAuth();
      const logId = log.id || generateId('l');
      await setDoc(subDoc(groupId, 'logs', logId), {
        itemId: log.itemId,
        memberId: log.memberId,
        qty: Number(log.qty) || 1,
        date: log.date,
        meal: log.meal || null,
        note: String(log.note || '').trim().slice(0, 120),
        createdBy: log.createdBy || log.memberId || '',
        createdAt: log.createdAt || Date.now(),
      });
      return { logId };
    },

    async updateLog(groupId, logId, patch) {
      await ensureAuth();
      const { id: _ignored, ...rest } = patch;
      await updateDoc(subDoc(groupId, 'logs', logId), rest);
    },

    async deleteLog(groupId, logId) {
      await ensureAuth();
      await deleteDoc(subDoc(groupId, 'logs', logId));
    },

    async addSettlement(groupId, settlement) {
      await ensureAuth();
      const settlementId = settlement.id || generateId('s');
      await setDoc(subDoc(groupId, 'settlements', settlementId), {
        fromMemberId: settlement.fromMemberId,
        toMemberId: settlement.toMemberId,
        amount: Math.round(Number(settlement.amount)),
        date: settlement.date,
        note: String(settlement.note || '').trim().slice(0, 120),
        createdBy: settlement.createdBy || settlement.fromMemberId || '',
        createdAt: settlement.createdAt || Date.now(),
      });
      return { settlementId };
    },

    async deleteSettlement(groupId, settlementId) {
      await ensureAuth();
      await deleteDoc(subDoc(groupId, 'settlements', settlementId));
    },
  };

  return assertStoreAdapter(adapter);
}
