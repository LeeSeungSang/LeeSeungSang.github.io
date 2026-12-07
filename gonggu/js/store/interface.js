import { DEFAULT_SETTINGS, MEMBER_PALETTE, formatDateKey } from '../engine.js';

/**
 * Shared contract implemented by both js/store/local.js and js/store/firestore.js.
 * Any store adapter MUST expose every method listed here plus a `mode` property.
 */
export const STORE_METHODS = Object.freeze([
  'subscribeGroup',
  'createGroup',
  'updateGroupName',
  'updateSettings',
  'addMember',
  'updateMember',
  'upsertItem',
  'addPurchase',
  'updatePurchase',
  'deletePurchase',
  'addLog',
  'updateLog',
  'deleteLog',
  'addSettlement',
  'deleteSettlement',
]);

export function assertStoreAdapter(adapter) {
  if (!adapter || typeof adapter !== 'object') {
    throw new Error('Store adapter must be an object');
  }
  if (adapter.mode !== 'local' && adapter.mode !== 'firestore') {
    throw new Error(`Invalid store mode: ${adapter.mode}`);
  }
  for (const method of STORE_METHODS) {
    if (typeof adapter[method] !== 'function') {
      throw new Error(`Store adapter (${adapter.mode}) missing method: ${method}`);
    }
  }
  return adapter;
}

/**
 * Generate a 144-bit (24-char Base64URL) unguessable group ID.
 */
export function generateGroupId() {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/**
 * Generate a compact collision-resistant ID for members/items/purchases/logs/settlements.
 */
export function generateId(prefix = 'id') {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${hex}`;
}

export function pickNextMemberColor(existingMembers = {}) {
  const used = new Set(
    Object.values(existingMembers)
      .filter(Boolean)
      .map((m) => m.color)
  );
  for (const color of MEMBER_PALETTE) {
    if (!used.has(color)) return color;
  }
  const idx = Object.keys(existingMembers).length % MEMBER_PALETTE.length;
  return MEMBER_PALETTE[idx];
}

export function buildInitialMembers(creatorName, extraMemberNames = [], now = Date.now()) {
  const creatorMemberId = generateId('m');
  const cleanCreator = String(creatorName || '나').trim().slice(0, 20) || '나';
  const members = {
    [creatorMemberId]: {
      name: cleanCreator,
      color: pickNextMemberColor({}),
      active: true,
      joinedAt: now,
    },
  };
  const seenNames = new Set([cleanCreator]);
  let offset = 1;
  for (const rawName of extraMemberNames || []) {
    const clean = String(rawName || '').trim().slice(0, 20);
    if (!clean || seenNames.has(clean)) continue;
    seenNames.add(clean);
    const mid = generateId('m');
    members[mid] = {
      name: clean,
      color: pickNextMemberColor(members),
      active: true,
      joinedAt: now + offset,
    };
    offset += 1;
  }
  return { creatorMemberId, members };
}

export function createDefaultItems(now = Date.now()) {
  return [
    {
      id: 'item_rice',
      name: '밥',
      emoji: '🍚',
      unit: '개',
      lowStockThreshold: 3,
      defaultPackQty: 24,
      sortOrder: 1,
      archived: false,
      createdAt: now,
    },
    {
      id: 'item_chicken',
      name: '닭가슴살',
      emoji: '🍗',
      unit: '개',
      lowStockThreshold: 3,
      defaultPackQty: 20,
      sortOrder: 2,
      archived: false,
      createdAt: now + 1,
    },
  ];
}

/**
 * Build a rich, date-fresh local demo group (#demo) anchored to today's date
 * so Today, Calendar, Ledger, and Group tabs immediately showcase all features.
 */
export function createDemoGroupData(referenceDate = new Date()) {
  const now = referenceDate.getTime();
  const y = referenceDate.getFullYear();
  const m = referenceDate.getMonth();
  const todayDay = referenceDate.getDate();

  const dayStr = (d) => formatDateKey(new Date(y, m, Math.max(1, Math.min(d, todayDay))));
  const todayStr = formatDateKey(referenceDate);
  const d1 = dayStr(1);
  const d2 = dayStr(Math.max(1, todayDay - 4));
  const d3 = dayStr(Math.max(1, todayDay - 2));
  const d4 = dayStr(Math.max(1, todayDay - 1));

  const tsOf = (dayNum, hour, min) =>
    new Date(y, m, Math.max(1, Math.min(dayNum, todayDay)), hour, min).getTime();

  return {
    group: {
      id: 'demo',
      name: '자취방 공구방 (데모)',
      createdAt: tsOf(1, 9, 0),
      members: {
        m_me: {
          name: '승상',
          color: '#2563EB',
          active: true,
          joinedAt: tsOf(1, 9, 0),
        },
        m_friend: {
          name: '민수',
          color: '#EA580C',
          active: true,
          joinedAt: tsOf(1, 9, 5),
        },
      },
      settings: { ...DEFAULT_SETTINGS },
    },
    items: [
      {
        id: 'item_rice',
        name: '밥',
        emoji: '🍚',
        unit: '개',
        lowStockThreshold: 3,
        defaultPackQty: 24,
        sortOrder: 1,
        archived: false,
        createdAt: tsOf(1, 9, 0),
      },
      {
        id: 'item_chicken',
        name: '닭가슴살',
        emoji: '🍗',
        unit: '개',
        lowStockThreshold: 3,
        defaultPackQty: 20,
        sortOrder: 2,
        archived: false,
        createdAt: tsOf(1, 9, 1),
      },
    ],
    purchases: [
      {
        id: 'p_demo_rice',
        itemId: 'item_rice',
        totalQty: 24,
        totalPrice: 26400, // 개당 1,100원
        paidBy: 'm_me',
        allocations: { m_me: 12, m_friend: 12 },
        date: d1,
        note: '쿠팡 즉석밥 210g 24개입',
        createdBy: 'm_me',
        createdAt: tsOf(1, 10, 0),
      },
      {
        id: 'p_demo_chicken',
        itemId: 'item_chicken',
        totalQty: 12,
        totalPrice: 24000, // 개당 2,000원
        paidBy: 'm_friend',
        allocations: { m_me: 6, m_friend: 6 },
        date: d1,
        note: '닭가슴살 100g 12팩',
        createdBy: 'm_friend',
        createdAt: tsOf(1, 10, 15),
      },
    ],
    // 밥 10개 소비(남음 14개), 닭가슴살 10개 소비(남음 2개 -> 주문 필요 배지!)
    logs: [
      { id: 'l_d1', itemId: 'item_rice', memberId: 'm_me', qty: 2, date: d2, meal: '점심', note: '', createdBy: 'm_me', createdAt: tsOf(todayDay - 4, 12, 20) },
      { id: 'l_d2', itemId: 'item_chicken', memberId: 'm_me', qty: 2, date: d2, meal: '저녁', note: '', createdBy: 'm_me', createdAt: tsOf(todayDay - 4, 19, 10) },
      { id: 'l_d3', itemId: 'item_rice', memberId: 'm_friend', qty: 3, date: d2, meal: '저녁', note: '', createdBy: 'm_friend', createdAt: tsOf(todayDay - 4, 19, 40) },
      { id: 'l_d4', itemId: 'item_chicken', memberId: 'm_friend', qty: 2, date: d3, meal: '점심', note: '', createdBy: 'm_friend', createdAt: tsOf(todayDay - 2, 12, 10) },
      { id: 'l_d5', itemId: 'item_rice', memberId: 'm_friend', qty: 2, date: d3, meal: '점심', note: '', createdBy: 'm_friend', createdAt: tsOf(todayDay - 2, 12, 12) },
      { id: 'l_d6', itemId: 'item_chicken', memberId: 'm_me', qty: 2, date: d4, meal: '점심', note: '', createdBy: 'm_me', createdAt: tsOf(todayDay - 1, 13, 0) },
      { id: 'l_d7', itemId: 'item_rice', memberId: 'm_me', qty: 1, date: d4, meal: '저녁', note: '', createdBy: 'm_me', createdAt: tsOf(todayDay - 1, 18, 45) },
      { id: 'l_d8', itemId: 'item_chicken', memberId: 'm_friend', qty: 2, date: d4, meal: '저녁', note: '', createdBy: 'm_friend', createdAt: tsOf(todayDay - 1, 19, 30) },
      // 오늘 기록 3건
      { id: 'l_d9', itemId: 'item_chicken', memberId: 'm_friend', qty: 1, date: todayStr, meal: '아침', note: '', createdBy: 'm_friend', createdAt: tsOf(todayDay, 8, 15) },
      { id: 'l_d10', itemId: 'item_rice', memberId: 'm_me', qty: 1, date: todayStr, meal: '점심', note: '', createdBy: 'm_me', createdAt: tsOf(todayDay, 12, 30) },
      { id: 'l_d11', itemId: 'item_chicken', memberId: 'm_me', qty: 1, date: todayStr, meal: '점심', note: '', createdBy: 'm_me', createdAt: tsOf(todayDay, 12, 31) },
      { id: 'l_d12', itemId: 'item_rice', memberId: 'm_friend', qty: 1, date: todayStr, meal: '점심', note: '', createdBy: 'm_me', createdAt: tsOf(todayDay, 12, 32) },
    ],
    settlements: [],
    createdAt: now,
  };
}
