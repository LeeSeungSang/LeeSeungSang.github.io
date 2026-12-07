// Pure domain engine for 공구 장부 (no DOM, no Firebase dependencies)

export const DEFAULT_SETTINGS = Object.freeze({
  ownershipMode: 'allocated', // 'allocated' (각자 몫 나누기) | 'pooled' (같이 먹기)
  pricingMethod: 'fifo', // 'fifo' | 'weighted_avg'
  showMealTag: true,
  roundingUnit: 1, // 1 | 10 | 100
});

export const MEMBER_PALETTE = Object.freeze([
  '#2563EB',
  '#EA580C',
  '#16A34A',
  '#9333EA',
  '#DC2626',
  '#0891B2',
  '#CA8A04',
  '#DB2777',
]);

export const MEAL_OPTIONS = Object.freeze(['아침', '점심', '저녁', '간식']);

export const QUICK_EMOJIS = Object.freeze([
  '🍚', '🍗', '🥚', '🍜', '🥛', '🍌', '🍎', '🥗',
  '🍞', '🥩', '🐟', '🍠', '🧃', '☕', '🍫', '📦',
]);

/**
 * Normalize an item emoji string to its first grapheme cluster.
 * Preserves ZWJ sequences (👨‍🍳, 🏳️‍🌈) and regional indicator flags (🇰🇷).
 * Returns '📦' when empty.
 */
export function normalizeItemEmoji(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '📦';
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const seg = new Intl.Segmenter('ko', { granularity: 'grapheme' });
    for (const part of seg.segment(trimmed)) {
      if (part.segment) return part.segment;
    }
  }
  return Array.from(trimmed)[0] || '📦';
}

/**
 * Find an active (non-archived) item with the same name, ignoring whitespace and case.
 */
export function findDuplicateActiveItem(items = [], name = '', excludeItemId = null) {
  const key = String(name || '').replace(/\s+/g, '').toLowerCase();
  if (!key) return null;
  for (const it of items || []) {
    if (!it || it.archived) continue;
    if (excludeItemId && it.id === excludeItemId) continue;
    const itKey = String(it.name || '').replace(/\s+/g, '').toLowerCase();
    if (itKey === key) return it;
  }
  return null;
}

/**
 * Format Date or epoch ms to local YYYY-MM-DD.
 */
export function formatDateKey(input = new Date()) {
  const d = input instanceof Date ? input : new Date(input);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Format epoch ms to local HH:MM.
 */
export function formatTimeHM(epochMs) {
  const d = new Date(epochMs);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * Infer Korean meal tag from local hour.
 * 05~10: 아침, 11~15: 점심, 16~21: 저녁, else: 간식
 */
export function inferMeal(input = new Date()) {
  const d = input instanceof Date ? input : new Date(input);
  const h = d.getHours();
  if (h >= 5 && h <= 10) return '아침';
  if (h >= 11 && h <= 15) return '점심';
  if (h >= 16 && h <= 21) return '저녁';
  return '간식';
}

/**
 * Format KRW integer with thousands separator.
 */
export function formatKRW(amount) {
  const n = Math.round(Number(amount) || 0);
  return `${n.toLocaleString('ko-KR')}원`;
}

/**
 * Normalize settings with defaults.
 * Preserves existing saved 'pooled' groups; defaults new/unspecified groups to 'allocated'.
 */
export function normalizeSettings(raw = {}) {
  const ownershipMode = raw.ownershipMode === 'pooled' ? 'pooled' : 'allocated';
  const pricingMethod = raw.pricingMethod === 'weighted_avg' ? 'weighted_avg' : 'fifo';
  const showMealTag = raw.showMealTag !== false;
  const roundingUnit = [1, 10, 100].includes(Number(raw.roundingUnit))
    ? Number(raw.roundingUnit)
    : 1;
  return { ownershipMode, pricingMethod, showMealTag, roundingUnit };
}

/**
 * Distribute totalQty evenly across memberIds.
 * Any remainder is given +1 starting from the first member (e.g., 25 / 2 -> 13, 12).
 */
export function distributeEvenly(totalQty, memberIds = []) {
  const result = {};
  const ids = Array.isArray(memberIds) ? memberIds.filter(Boolean) : [];
  if (ids.length === 0) return result;
  const qty = Math.max(0, Math.round(Number(totalQty) || 0));
  const base = Math.floor(qty / ids.length);
  const rem = qty % ids.length;
  ids.forEach((id, idx) => {
    result[id] = base + (idx < rem ? 1 : 0);
  });
  return result;
}

/**
 * Detect purchases where at least one active member is missing or has 0 allocation.
 * Used in allocated mode to prompt redistribution when a new friend joins.
 */
export function findPurchasesMissingMembers(purchases = [], activeMemberIds = []) {
  const active = Array.isArray(activeMemberIds) ? activeMemberIds.filter(Boolean) : [];
  const affectedPurchases = [];
  const missingByPurchase = {};
  const missingMemberSet = new Set();

  if (active.length === 0) {
    return { purchases: [], missingByPurchase: {}, missingMemberIds: [] };
  }

  for (const p of purchases || []) {
    const allocs = (p && p.allocations && typeof p.allocations === 'object') ? p.allocations : {};
    const missingForThis = active.filter((mId) => (Number(allocs[mId]) || 0) <= 0);
    if (missingForThis.length > 0) {
      affectedPurchases.push(p);
      missingByPurchase[p.id] = missingForThis;
      for (const mId of missingForThis) missingMemberSet.add(mId);
    }
  }

  return {
    purchases: affectedPurchases,
    missingByPurchase,
    missingMemberIds: active.filter((mId) => missingMemberSet.has(mId)),
  };
}

function compareByDateCreated(a, b) {
  const da = String(a.date || '');
  const db = String(b.date || '');
  if (da !== db) return da < db ? -1 : 1;
  const ca = Number(a.createdAt || 0);
  const cb = Number(b.createdAt || 0);
  if (ca !== cb) return ca - cb;
  const ia = String(a.id || '');
  const ib = String(b.id || '');
  return ia < ib ? -1 : ia > ib ? 1 : 0;
}

/**
 * Round transfer amounts and compute greedy min-cash-flow transfers (<= N - 1).
 * Residual amounts that round to 0 (below half a unit) are dropped as 끝전.
 */
export function computeTransfers(netByMember, roundingUnit = 1) {
  const unit = [1, 10, 100].includes(Number(roundingUnit)) ? Number(roundingUnit) : 1;
  const EPS = 1e-6;

  const creditors = [];
  const debtors = [];

  for (const [id, rawVal] of Object.entries(netByMember)) {
    const val = Number(rawVal) || 0;
    if (val > EPS) {
      creditors.push({ id, amt: val });
    } else if (val < -EPS) {
      debtors.push({ id, amt: -val });
    }
  }

  creditors.sort((a, b) => (b.amt - a.amt) || (a.id < b.id ? -1 : 1));
  debtors.sort((a, b) => (b.amt - a.amt) || (a.id < b.id ? -1 : 1));

  const transfers = [];
  let di = 0;
  let ci = 0;

  while (di < debtors.length && ci < creditors.length) {
    const d = debtors[di];
    const c = creditors[ci];
    const exactAmount = Math.min(d.amt, c.amt);

    const rounded = Math.round(exactAmount / unit) * unit;
    if (rounded >= unit) {
      transfers.push({
        from: d.id,
        to: c.id,
        amount: rounded,
        exactAmount,
      });
    }

    d.amt -= exactAmount;
    c.amt -= exactAmount;
    if (d.amt <= EPS) di += 1;
    if (c.amt <= EPS) ci += 1;
  }

  return transfers;
}

/**
 * Core ledger engine: computes per-item inventory, per-purchase remaining qty,
 * per-member credit/debit/net (exact float), unconsumed inventory value,
 * and minimum transfers.
 */
export function computeLedger({
  group = {},
  items = [],
  purchases = [],
  logs = [],
  settlements = [],
} = {}) {
  const settings = normalizeSettings(group.settings);
  const membersMap = group.members || {};

  // Collect all member IDs referenced anywhere
  const memberIdSet = new Set(Object.keys(membersMap));
  for (const p of purchases) {
    if (p.paidBy) memberIdSet.add(p.paidBy);
    if (p.allocations && typeof p.allocations === 'object') {
      for (const mId of Object.keys(p.allocations)) memberIdSet.add(mId);
    }
  }
  for (const l of logs) {
    if (l.memberId) memberIdSet.add(l.memberId);
  }
  for (const s of settlements) {
    if (s.fromMemberId) memberIdSet.add(s.fromMemberId);
    if (s.toMemberId) memberIdSet.add(s.toMemberId);
  }

  const activeMemberIds = Object.entries(membersMap)
    .filter(([, m]) => m && m.active !== false)
    .map(([id]) => id);

  const credit = {};
  const debit = {};
  const paidTotal = {};
  const unconsumedPrepaid = {};
  for (const mId of memberIdSet) {
    credit[mId] = 0;
    debit[mId] = 0;
    paidTotal[mId] = 0;
    unconsumedPrepaid[mId] = 0;
  }

  const sortedPurchases = [...purchases].sort(compareByDateCreated);
  const sortedLogs = [...logs].sort(compareByDateCreated);

  // Collect all item IDs
  const itemIdSet = new Set(items.map((it) => it.id));
  for (const p of sortedPurchases) if (p.itemId) itemIdSet.add(p.itemId);
  for (const l of sortedLogs) if (l.itemId) itemIdSet.add(l.itemId);

  const purchasesByItem = new Map();
  const logsByItem = new Map();
  for (const itemId of itemIdSet) {
    purchasesByItem.set(itemId, []);
    logsByItem.set(itemId, []);
  }
  for (const p of sortedPurchases) {
    if (!purchasesByItem.has(p.itemId)) purchasesByItem.set(p.itemId, []);
    purchasesByItem.get(p.itemId).push(p);
    if (p.paidBy) {
      paidTotal[p.paidBy] = (paidTotal[p.paidBy] || 0) + (Number(p.totalPrice) || 0);
    }
  }
  for (const l of sortedLogs) {
    if (!logsByItem.has(l.itemId)) logsByItem.set(l.itemId, []);
    logsByItem.get(l.itemId).push(l);
  }

  const itemStats = {};
  const purchaseRemaining = {};
  const logCosts = {};
  let totalUnconsumedValue = 0;
  let unallocatedPurchaseCount = 0;

  for (const itemId of itemIdSet) {
    const itemPurchases = purchasesByItem.get(itemId) || [];
    const itemLogs = logsByItem.get(itemId) || [];

    let totalPurchasedQty = 0;
    let totalPurchasedPrice = 0;
    const allocatedByMember = {};

    const lots = itemPurchases.map((p) => {
      const qty = Number(p.totalQty) || 0;
      const price = Number(p.totalPrice) || 0;
      totalPurchasedQty += qty;
      totalPurchasedPrice += price;

      if (p.allocations && typeof p.allocations === 'object') {
        for (const [mId, aQty] of Object.entries(p.allocations)) {
          const n = Number(aQty) || 0;
          if (n > 0) {
            allocatedByMember[mId] = (allocatedByMember[mId] || 0) + n;
          }
        }
      }

      return {
        id: p.id,
        paidBy: p.paidBy,
        totalQty: qty,
        totalPrice: price,
        unitPrice: qty > 0 ? price / qty : 0,
        remaining: qty,
      };
    });

    let totalConsumedQty = 0;
    const consumedByMember = {};
    for (const l of itemLogs) {
      const q = Number(l.qty) || 0;
      totalConsumedQty += q;
      consumedByMember[l.memberId] = (consumedByMember[l.memberId] || 0) + q;
    }

    const remainingQty = totalPurchasedQty - totalConsumedQty;
    let hasUnknownPrice = false;

    // Always run FIFO lot depletion to calculate per-purchase remaining qty
    // and (when pooled + fifo) accumulate credit/debit accurately.
    const usePooledFifo =
      settings.ownershipMode === 'pooled' && settings.pricingMethod === 'fifo';

    let lotIdx = 0;
    for (const l of itemLogs) {
      let need = Number(l.qty) || 0;
      let logCost = 0;

      while (need > 0 && lotIdx < lots.length) {
        const lot = lots[lotIdx];
        if (lot.remaining <= 0) {
          lotIdx += 1;
          continue;
        }
        const take = Math.min(need, lot.remaining);
        const sliceCost = take * lot.unitPrice;
        logCost += sliceCost;

        if (usePooledFifo) {
          debit[l.memberId] = (debit[l.memberId] || 0) + sliceCost;
          if (lot.paidBy) {
            credit[lot.paidBy] = (credit[lot.paidBy] || 0) + sliceCost;
          }
        }

        lot.remaining -= take;
        need -= take;
        if (lot.remaining <= 1e-9) {
          lot.remaining = 0;
          lotIdx += 1;
        }
      }

      if (need > 0) {
        // Consumed beyond available stock: attribute to most recent lot
        if (lots.length > 0) {
          const lastLot = lots[lots.length - 1];
          const sliceCost = need * lastLot.unitPrice;
          logCost += sliceCost;
          if (usePooledFifo) {
            debit[l.memberId] = (debit[l.memberId] || 0) + sliceCost;
            if (lastLot.paidBy) {
              credit[lastLot.paidBy] = (credit[lastLot.paidBy] || 0) + sliceCost;
            }
          }
          lastLot.remaining -= need;
        } else {
          hasUnknownPrice = true;
        }
      }

      if (usePooledFifo && l.id) {
        logCosts[l.id] = logCost;
      }
    }

    for (const lot of lots) {
      purchaseRemaining[lot.id] = lot.remaining;
    }

    // Ownership/pricing calculations for non-FIFO modes
    if (usePooledFifo) {
      for (const lot of lots) {
        if (lot.remaining > 0) {
          const val = lot.remaining * lot.unitPrice;
          totalUnconsumedValue += val;
          if (lot.paidBy) {
            unconsumedPrepaid[lot.paidBy] = (unconsumedPrepaid[lot.paidBy] || 0) + val;
          }
        }
      }
    } else if (
      settings.ownershipMode === 'pooled' &&
      settings.pricingMethod === 'weighted_avg'
    ) {
      if (totalConsumedQty > 0 && totalPurchasedQty <= 0) {
        hasUnknownPrice = true;
      } else if (totalPurchasedQty > 0) {
        const avgUnitPrice = totalPurchasedPrice / totalPurchasedQty;
        const paidByItemPayer = {};
        for (const p of itemPurchases) {
          if (p.paidBy) {
            paidByItemPayer[p.paidBy] =
              (paidByItemPayer[p.paidBy] || 0) + (Number(p.totalPrice) || 0);
          }
        }

        for (const l of itemLogs) {
          const c = (Number(l.qty) || 0) * avgUnitPrice;
          if (l.id) logCosts[l.id] = c;
        }

        for (const [mId, q] of Object.entries(consumedByMember)) {
          debit[mId] = (debit[mId] || 0) + q * avgUnitPrice;
        }

        const totalConsumedVal = totalConsumedQty * avgUnitPrice;
        if (totalPurchasedPrice > 0) {
          for (const [payerId, pPaid] of Object.entries(paidByItemPayer)) {
            const share = pPaid / totalPurchasedPrice;
            credit[payerId] = (credit[payerId] || 0) + totalConsumedVal * share;
          }
          if (remainingQty > 0) {
            const remVal = remainingQty * avgUnitPrice;
            totalUnconsumedValue += remVal;
            for (const [payerId, pPaid] of Object.entries(paidByItemPayer)) {
              const share = pPaid / totalPurchasedPrice;
              unconsumedPrepaid[payerId] =
                (unconsumedPrepaid[payerId] || 0) + remVal * share;
            }
          }
        }
      }
    } else if (settings.ownershipMode === 'allocated') {
      if (totalConsumedQty > 0 && totalPurchasedQty <= 0) {
        hasUnknownPrice = true;
      }
      for (const p of itemPurchases) {
        const price = Number(p.totalPrice) || 0;
        if (p.paidBy) {
          credit[p.paidBy] = (credit[p.paidBy] || 0) + price;
        }
        const entries = Object.entries(p.allocations || {}).filter(
          ([, q]) => (Number(q) || 0) > 0
        );
        const allocSum = entries.reduce((sum, [, q]) => sum + Number(q), 0);
        if (allocSum > 0) {
          for (const [mId, q] of entries) {
            debit[mId] = (debit[mId] || 0) + price * (Number(q) / allocSum);
          }
        } else {
          // Fallback when switching from pooled to allocated with unallocated purchases
          unallocatedPurchaseCount += 1;
          const splitTargets =
            activeMemberIds.length > 0 ? activeMemberIds : p.paidBy ? [p.paidBy] : [];
          if (splitTargets.length > 0) {
            const per = price / splitTargets.length;
            for (const mId of splitTargets) {
              debit[mId] = (debit[mId] || 0) + per;
            }
          }
        }
      }
    }

    const remainingByMember = {};
    const overQuotaByMember = {};
    for (const mId of memberIdSet) {
      const alloc = allocatedByMember[mId] || 0;
      const cons = consumedByMember[mId] || 0;
      const rem = alloc - cons;
      remainingByMember[mId] = rem;
      overQuotaByMember[mId] = rem < 0 ? -rem : 0;
    }

    itemStats[itemId] = {
      itemId,
      totalPurchasedQty,
      totalPurchasedPrice,
      totalConsumedQty,
      remainingQty,
      avgUnitPrice: totalPurchasedQty > 0 ? totalPurchasedPrice / totalPurchasedQty : 0,
      consumedByMember,
      allocatedByMember,
      remainingByMember,
      overQuotaByMember,
      hasUnknownPrice,
    };
  }

  // Raw net before settlements
  const rawNet = {};
  const net = {};
  const settledSent = {};
  const settledReceived = {};
  for (const mId of memberIdSet) {
    rawNet[mId] = (credit[mId] || 0) - (debit[mId] || 0);
    net[mId] = rawNet[mId];
    settledSent[mId] = 0;
    settledReceived[mId] = 0;
  }

  // Apply completed settlements
  for (const s of settlements) {
    const amt = Number(s.amount) || 0;
    if (amt <= 0) continue;
    if (s.fromMemberId) {
      net[s.fromMemberId] = (net[s.fromMemberId] || 0) + amt;
      settledSent[s.fromMemberId] = (settledSent[s.fromMemberId] || 0) + amt;
    }
    if (s.toMemberId) {
      net[s.toMemberId] = (net[s.toMemberId] || 0) - amt;
      settledReceived[s.toMemberId] = (settledReceived[s.toMemberId] || 0) + amt;
    }
  }

  const transfers = computeTransfers(net, settings.roundingUnit);

  return {
    settings,
    itemStats,
    purchaseRemaining,
    logCosts,
    memberStats: {
      credit,
      debit,
      paidTotal,
      rawNet,
      net,
      settledSent,
      settledReceived,
      unconsumedPrepaid,
    },
    totalUnconsumedValue,
    unallocatedPurchaseCount,
    transfers,
  };
}

/**
 * Compute calendar data and monthly per-member per-item summary for YYYY-MM.
 */
export function computeMonthSummary({ logs = [], year, month, itemFilterId = 'all' }) {
  const prefix = `${year}-${String(month).padStart(2, '0')}-`;
  const byDay = {};
  const memberItemTotals = {}; // { [memberId]: { [itemId]: qty } }

  const monthLogs = logs
    .filter((l) => typeof l.date === 'string' && l.date.startsWith(prefix))
    .sort((a, b) => (Number(b.createdAt || 0) - Number(a.createdAt || 0)));

  for (const l of monthLogs) {
    const q = Number(l.qty) || 0;
    // Monthly summary always aggregates all items for the month
    if (!memberItemTotals[l.memberId]) memberItemTotals[l.memberId] = {};
    memberItemTotals[l.memberId][l.itemId] =
      (memberItemTotals[l.memberId][l.itemId] || 0) + q;

    if (itemFilterId !== 'all' && l.itemId !== itemFilterId) continue;

    if (!byDay[l.date]) {
      byDay[l.date] = { totalQty: 0, memberIds: [], logs: [] };
    }
    byDay[l.date].totalQty += q;
    byDay[l.date].logs.push(l);
    if (!byDay[l.date].memberIds.includes(l.memberId)) {
      byDay[l.date].memberIds.push(l.memberId);
    }
  }

  return { byDay, memberItemTotals };
}

/**
 * Build KakaoTalk-friendly plain-text settlement summary.
 */
export function buildKakaoSummary({ group = {}, items = [], ledger }) {
  const settings = ledger.settings;
  const membersMap = group.members || {};
  const memberName = (id) => (membersMap[id] && membersMap[id].name) || '알 수 없음';
  const modeLabel =
    settings.ownershipMode === 'allocated'
      ? '각자 몫 나누기'
      : `같이 먹기 · ${settings.pricingMethod === 'fifo' ? 'FIFO' : '평균단가'}`;

  const lines = [];
  lines.push(`[${group.name || '공구 장부'}] 정산 요약 (${formatDateKey()})`);
  lines.push(`기준: ${modeLabel}`);
  lines.push('');

  const visibleItems = [...items]
    .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0))
    .filter((it) => {
      const st = ledger.itemStats[it.id];
      return !it.archived || (st && (st.totalPurchasedQty > 0 || st.totalConsumedQty > 0));
    });

  if (visibleItems.length > 0) {
    lines.push('📦 품목별 현황');
    const memberIds = Object.keys(membersMap).filter(
      (id) => membersMap[id] && membersMap[id].active !== false
    );
    for (const it of visibleItems) {
      const st = ledger.itemStats[it.id] || {
        totalPurchasedQty: 0,
        totalConsumedQty: 0,
        remainingQty: 0,
        consumedByMember: {},
      };
      const breakdown = memberIds
        .map((mId) => `${memberName(mId)} ${st.consumedByMember[mId] || 0}`)
        .join(' / ');
      lines.push(
        `${it.emoji || '•'} ${it.name}: 구매 ${st.totalPurchasedQty}${it.unit || '개'} · 남음 ${st.remainingQty}${it.unit || '개'}${breakdown ? ` (${breakdown})` : ''}`
      );
    }
    lines.push('');
  }

  lines.push('💸 정산 송금');
  if (ledger.transfers.length === 0) {
    lines.push('- 정산할 금액이 없습니다.');
  } else {
    for (const t of ledger.transfers) {
      lines.push(`- ${memberName(t.from)} → ${memberName(t.to)} : ${formatKRW(t.amount)}`);
    }
  }

  if (settings.ownershipMode === 'pooled' && ledger.totalUnconsumedValue > 0.5) {
    lines.push('');
    lines.push(`🧊 미소비 공동 재고: ${formatKRW(ledger.totalUnconsumedValue)}`);
  }

  return lines.join('\n');
}

/**
 * Default short label for printable wall check sheet cells (<=3 chars kept, else first 2 chars).
 */
export function defaultPrintLabel(itemName) {
  const chars = Array.from(String(itemName || '').trim());
  if (chars.length === 0) return '품목';
  if (chars.length <= 3) return chars.join('');
  return chars.slice(0, 2).join('');
}

function splitPrintColumn(itemId, label, totalCells, preStruckCount, maxPerCol) {
  if (totalCells <= 0) return [];
  const limit = Math.max(1, Math.round(Number(maxPerCol) || 38));
  const allCells = [];
  for (let i = 1; i <= totalCells; i += 1) {
    allCells.push({
      index: i,
      preStruck: i <= preStruckCount,
    });
  }

  if (totalCells <= limit) {
    return [{ itemId, label, cells: allCells, segment: 0 }];
  }

  const segCount = Math.ceil(totalCells / limit);
  const base = Math.floor(totalCells / segCount);
  const rem = totalCells % segCount;
  const cols = [];
  let cursor = 0;

  for (let s = 0; s < segCount; s += 1) {
    const segLen = base + (s < rem ? 1 : 0);
    cols.push({
      itemId,
      label,
      cells: allCells.slice(cursor, cursor + segLen),
      segment: s,
    });
    cursor += segLen;
  }

  return cols;
}

/**
 * Build pure data model for the printable wall check sheet (no DOM / Firebase dependencies).
 */
export function buildPrintSheet(
  { group = {}, items = [], ledger } = {},
  {
    basis = 'remaining',
    memberIds = null,
    itemIds = null,
    labels = {},
    maxCellsPerColumn = 38,
  } = {}
) {
  const effectiveLedger = ledger || computeLedger({ group, items });
  const mode = effectiveLedger.settings.ownershipMode === 'pooled' ? 'pooled' : 'allocated';
  const effectiveBasis = basis === 'allocated' ? 'allocated' : 'remaining';
  const membersMap = group.members || {};

  const sortedItems = [...(items || [])].sort(
    (a, b) =>
      Number(a.sortOrder || 0) - Number(b.sortOrder || 0) ||
      Number(a.createdAt || 0) - Number(b.createdAt || 0)
  );
  const itemById = new Map(sortedItems.map((it) => [it.id, it]));

  const selectedItems = Array.isArray(itemIds)
    ? itemIds.map((id) => itemById.get(id)).filter(Boolean)
    : sortedItems.filter((it) => !it.archived);

  const labelFor = (item) => {
    const custom = labels && typeof labels[item.id] === 'string' ? labels[item.id].trim() : '';
    if (custom) return Array.from(custom).slice(0, 4).join('');
    return defaultPrintLabel(item.name);
  };

  if (mode === 'pooled') {
    const summary = [];
    const columns = [];

    for (const item of selectedItems) {
      const st = effectiveLedger.itemStats[item.id] || {
        totalPurchasedQty: 0,
        totalConsumedQty: 0,
        remainingQty: 0,
      };
      const label = labelFor(item);
      const purchased = Math.max(0, Math.round(Number(st.totalPurchasedQty) || 0));
      const consumed = Math.max(0, Math.round(Number(st.totalConsumedQty) || 0));
      const rem = Math.round(Number(st.remainingQty ?? purchased - consumed));
      const over = rem < 0 ? -rem : 0;

      if (effectiveBasis === 'allocated') {
        const preStruck = Math.min(purchased, consumed);
        summary.push({ itemId: item.id, label, count: purchased, consumed, over });
        columns.push(...splitPrintColumn(item.id, label, purchased, preStruck, maxCellsPerColumn));
      } else {
        const count = Math.max(0, rem);
        summary.push({ itemId: item.id, label, count, consumed, over });
        columns.push(...splitPrintColumn(item.id, label, count, 0, maxCellsPerColumn));
      }
    }

    return {
      mode: 'pooled',
      blocks: [
        {
          memberId: null,
          name: '공동',
          color: null,
          summary,
          columns,
        },
      ],
    };
  }

  // Allocated mode: one block per selected member
  const sortedActiveMemberIds = Object.entries(membersMap)
    .filter(([, m]) => m && m.active !== false)
    .sort(([, a], [, b]) => Number(a.joinedAt || 0) - Number(b.joinedAt || 0))
    .map(([id]) => id);

  const selectedMemberIds = Array.isArray(memberIds)
    ? memberIds.filter((id) => Boolean(membersMap[id]))
    : sortedActiveMemberIds;

  const blocks = selectedMemberIds.map((mId) => {
    const m = membersMap[mId] || { name: '알 수 없음', color: '#64748B' };
    const summary = [];
    const columns = [];

    for (const item of selectedItems) {
      const st = effectiveLedger.itemStats[item.id] || {
        allocatedByMember: {},
        consumedByMember: {},
        remainingByMember: {},
      };
      const label = labelFor(item);
      const alloc = Math.max(0, Math.round(Number(st.allocatedByMember?.[mId]) || 0));
      const consumed = Math.max(0, Math.round(Number(st.consumedByMember?.[mId]) || 0));
      const rem = Math.round(
        st.remainingByMember && mId in st.remainingByMember
          ? Number(st.remainingByMember[mId])
          : alloc - consumed
      );
      const over = rem < 0 ? -rem : 0;

      if (effectiveBasis === 'allocated') {
        const preStruck = Math.min(alloc, consumed);
        summary.push({ itemId: item.id, label, count: alloc, consumed, over });
        columns.push(...splitPrintColumn(item.id, label, alloc, preStruck, maxCellsPerColumn));
      } else {
        const count = Math.max(0, rem);
        summary.push({ itemId: item.id, label, count, consumed, over });
        columns.push(...splitPrintColumn(item.id, label, count, 0, maxCellsPerColumn));
      }
    }

    return {
      memberId: mId,
      name: m.name || '알 수 없음',
      color: m.color || null,
      summary,
      columns,
    };
  });

  return {
    mode: 'allocated',
    blocks,
  };
}
