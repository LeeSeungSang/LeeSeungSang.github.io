import { DEFAULT_SETTINGS, normalizeSettings } from '../engine.js';
import {
  assertStoreAdapter,
  buildInitialMembers,
  createDefaultItems,
  createDemoGroupData,
  generateGroupId,
  generateId,
  pickNextMemberColor,
} from './interface.js';

const STORAGE_PREFIX = 'gonggu_v1_group_';

function storageKey(groupId) {
  return `${STORAGE_PREFIX}${groupId}`;
}

function readRaw(groupId) {
  try {
    const text = localStorage.getItem(storageKey(groupId));
    if (!text) return null;
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function writeRaw(groupId, data) {
  localStorage.setItem(storageKey(groupId), JSON.stringify(data));
}

export function createLocalStore() {
  const listeners = new Map(); // groupId -> Set<callback>

  function emit(groupId) {
    const subs = listeners.get(groupId);
    if (!subs || subs.size === 0) return;
    const raw = readRaw(groupId);
    const payload = raw
      ? {
          exists: true,
          group: raw.group,
          items: raw.items || [],
          purchases: raw.purchases || [],
          logs: raw.logs || [],
          settlements: raw.settlements || [],
          fromCache: true,
        }
      : {
          exists: false,
          group: null,
          items: [],
          purchases: [],
          logs: [],
          settlements: [],
          fromCache: true,
        };
    for (const cb of subs) cb(payload);
  }

  // Sync across tabs in local mode
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('storage', (ev) => {
      if (!ev.key || !ev.key.startsWith(STORAGE_PREFIX)) return;
      const gId = ev.key.slice(STORAGE_PREFIX.length);
      emit(gId);
    });
  }

  function ensureDemoSeeded() {
    if (!readRaw('demo')) {
      const demo = createDemoGroupData();
      writeRaw('demo', {
        group: demo.group,
        items: demo.items,
        purchases: demo.purchases,
        logs: demo.logs,
        settlements: demo.settlements,
      });
    }
  }

  function mutate(groupId, fn) {
    const raw = readRaw(groupId);
    if (!raw) throw new Error(`Group not found: ${groupId}`);
    const result = fn(raw);
    writeRaw(groupId, raw);
    emit(groupId);
    return result;
  }

  const adapter = {
    mode: 'local',

    subscribeGroup(groupId, onUpdate, onError) {
      try {
        if (groupId === 'demo') ensureDemoSeeded();
        if (!listeners.has(groupId)) listeners.set(groupId, new Set());
        listeners.get(groupId).add(onUpdate);
        // Emit asynchronously on next microtask to match Firestore async subscription behavior
        Promise.resolve().then(() => emit(groupId));
        return () => {
          const set = listeners.get(groupId);
          if (set) {
            set.delete(onUpdate);
            if (set.size === 0) listeners.delete(groupId);
          }
        };
      } catch (err) {
        if (onError) onError(err);
        return () => {};
      }
    },

    async createGroup({ groupId, name, creatorName, extraMemberNames = [], initialItems } = {}) {
      const gid = groupId || generateGroupId();
      const now = Date.now();
      const { creatorMemberId, members } = buildInitialMembers(creatorName, extraMemberNames, now);
      const group = {
        id: gid,
        name: String(name || '우리 공구방').trim().slice(0, 50) || '우리 공구방',
        createdAt: now,
        members,
        settings: { ...DEFAULT_SETTINGS },
      };
      const items = Array.isArray(initialItems) && initialItems.length > 0
        ? initialItems
        : createDefaultItems(now);

      writeRaw(gid, {
        group,
        items,
        purchases: [],
        logs: [],
        settlements: [],
      });
      emit(gid);
      return { groupId: gid, creatorMemberId };
    },

    async updateGroupName(groupId, name) {
      const trimmed = String(name || '').trim().slice(0, 50);
      if (!trimmed) return;
      mutate(groupId, (raw) => {
        raw.group.name = trimmed;
      });
    },

    async updateSettings(groupId, settingsPatch) {
      mutate(groupId, (raw) => {
        raw.group.settings = normalizeSettings({
          ...(raw.group.settings || DEFAULT_SETTINGS),
          ...settingsPatch,
        });
      });
    },

    async addMember(groupId, { name, color } = {}) {
      const trimmed = String(name || '').trim().slice(0, 20);
      if (!trimmed) throw new Error('멤버 이름을 입력하세요.');
      const memberId = generateId('m');
      mutate(groupId, (raw) => {
        if (!raw.group.members) raw.group.members = {};
        raw.group.members[memberId] = {
          name: trimmed,
          color: color || pickNextMemberColor(raw.group.members),
          active: true,
          joinedAt: Date.now(),
        };
      });
      return { memberId };
    },

    async updateMember(groupId, memberId, patch) {
      mutate(groupId, (raw) => {
        const cur = raw.group.members && raw.group.members[memberId];
        if (!cur) return;
        raw.group.members[memberId] = { ...cur, ...patch };
      });
    },

    async upsertItem(groupId, item) {
      const itemId = item.id || generateId('item');
      mutate(groupId, (raw) => {
        const idx = raw.items.findIndex((it) => it.id === itemId);
        const now = Date.now();
        if (idx >= 0) {
          raw.items[idx] = { ...raw.items[idx], ...item, id: itemId };
        } else {
          const maxOrder = raw.items.reduce((mx, it) => Math.max(mx, it.sortOrder || 0), 0);
          raw.items.push({
            id: itemId,
            name: String(item.name || '').trim().slice(0, 40),
            emoji: item.emoji || '📦',
            unit: String(item.unit || '개').trim().slice(0, 8) || '개',
            lowStockThreshold: Number.isFinite(Number(item.lowStockThreshold))
              ? Math.max(0, Number(item.lowStockThreshold))
              : 3,
            defaultPackQty: Number(item.defaultPackQty) > 0 ? Number(item.defaultPackQty) : 10,
            sortOrder: item.sortOrder ?? maxOrder + 1,
            archived: Boolean(item.archived),
            createdAt: item.createdAt || now,
          });
        }
      });
      return { itemId };
    },

    async addPurchase(groupId, purchase) {
      const purchaseId = purchase.id || generateId('p');
      mutate(groupId, (raw) => {
        raw.purchases.push({
          id: purchaseId,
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
      });
      return { purchaseId };
    },

    async updatePurchase(groupId, purchaseId, patch) {
      mutate(groupId, (raw) => {
        const idx = raw.purchases.findIndex((p) => p.id === purchaseId);
        if (idx >= 0) {
          raw.purchases[idx] = { ...raw.purchases[idx], ...patch, id: purchaseId };
        }
      });
    },

    async deletePurchase(groupId, purchaseId) {
      mutate(groupId, (raw) => {
        raw.purchases = raw.purchases.filter((p) => p.id !== purchaseId);
      });
    },

    async addLog(groupId, log) {
      const logId = log.id || generateId('l');
      mutate(groupId, (raw) => {
        raw.logs.push({
          id: logId,
          itemId: log.itemId,
          memberId: log.memberId,
          qty: Number(log.qty) || 1,
          date: log.date,
          meal: log.meal || null,
          note: String(log.note || '').trim().slice(0, 120),
          createdBy: log.createdBy || log.memberId || '',
          createdAt: log.createdAt || Date.now(),
        });
      });
      return { logId };
    },

    async updateLog(groupId, logId, patch) {
      mutate(groupId, (raw) => {
        const idx = raw.logs.findIndex((l) => l.id === logId);
        if (idx >= 0) {
          raw.logs[idx] = { ...raw.logs[idx], ...patch, id: logId };
        }
      });
    },

    async deleteLog(groupId, logId) {
      mutate(groupId, (raw) => {
        raw.logs = raw.logs.filter((l) => l.id !== logId);
      });
    },

    async addSettlement(groupId, settlement) {
      const settlementId = settlement.id || generateId('s');
      mutate(groupId, (raw) => {
        raw.settlements.push({
          id: settlementId,
          fromMemberId: settlement.fromMemberId,
          toMemberId: settlement.toMemberId,
          amount: Math.round(Number(settlement.amount)),
          date: settlement.date,
          note: String(settlement.note || '').trim().slice(0, 120),
          createdBy: settlement.createdBy || settlement.fromMemberId || '',
          createdAt: settlement.createdAt || Date.now(),
        });
      });
      return { settlementId };
    },

    async deleteSettlement(groupId, settlementId) {
      mutate(groupId, (raw) => {
        raw.settlements = raw.settlements.filter((s) => s.id !== settlementId);
      });
    },
  };

  return assertStoreAdapter(adapter);
}
