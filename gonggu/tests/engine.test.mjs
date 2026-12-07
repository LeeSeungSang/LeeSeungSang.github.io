import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  DEFAULT_SETTINGS,
  QUICK_EMOJIS,
  normalizeSettings,
  normalizeItemEmoji,
  findDuplicateActiveItem,
  computeLedger,
  computeTransfers,
  computeMonthSummary,
  buildKakaoSummary,
  buildPrintSheet,
  defaultPrintLabel,
  distributeEvenly,
  findPurchasesMissingMembers,
  inferMeal,
} from '../js/engine.js';
import { STORE_METHODS } from '../js/store/interface.js';
import { createLocalStore } from '../js/store/local.js';

function sumValues(obj) {
  return Object.values(obj).reduce((acc, v) => acc + v, 0);
}

const baseMembers = {
  A: { name: '승상', color: '#2563EB', active: true, joinedAt: 1 },
  B: { name: '민수', color: '#EA580C', active: true, joinedAt: 2 },
};

const baseItems = [
  { id: 'rice', name: '밥', emoji: '🍚', unit: '개', sortOrder: 1, archived: false },
  { id: 'chicken', name: '닭가슴살', emoji: '🍗', unit: '개', sortOrder: 2, archived: false },
];

test('1. 02 문서 반례: 다중 결제자 공동 풀 + FIFO (A → B 4,000원, Σnet = 0)', () => {
  const ledger = computeLedger({
    group: {
      name: '반례 테스트',
      members: baseMembers,
      settings: { ownershipMode: 'pooled', pricingMethod: 'fifo', roundingUnit: 1 },
    },
    items: baseItems,
    purchases: [
      { id: 'p1', itemId: 'rice', totalQty: 30, totalPrice: 30000, paidBy: 'A', date: '2026-12-01', createdAt: 100 },
      { id: 'p2', itemId: 'chicken', totalQty: 20, totalPrice: 40000, paidBy: 'B', date: '2026-12-01', createdAt: 200 },
    ],
    logs: [
      // A: 밥 4개(4,000) + 닭 5개(10,000) = 14,000원 소비
      { id: 'l1', itemId: 'rice', memberId: 'A', qty: 4, date: '2026-12-02', createdAt: 300 },
      { id: 'l2', itemId: 'chicken', memberId: 'A', qty: 5, date: '2026-12-02', createdAt: 400 },
      // B: 밥 6개(6,000) + 닭 3개(6,000) = 12,000원 소비
      { id: 'l3', itemId: 'rice', memberId: 'B', qty: 6, date: '2026-12-03', createdAt: 500 },
      { id: 'l4', itemId: 'chicken', memberId: 'B', qty: 3, date: '2026-12-03', createdAt: 600 },
    ],
    settlements: [],
  });

  assert.ok(Math.abs(sumValues(ledger.memberStats.net)) < 1e-6, 'Σnet must equal 0');
  assert.equal(Math.round(ledger.memberStats.net.A), -4000);
  assert.equal(Math.round(ledger.memberStats.net.B), 4000);
  assert.deepEqual(
    ledger.transfers.map(({ from, to, amount }) => ({ from, to, amount })),
    [{ from: 'A', to: 'B', amount: 4000 }]
  );
  // 미소비 재고: 밥 20개(20,000원, A 선결제) + 닭 12개(24,000원, B 선결제) = 44,000원
  assert.equal(Math.round(ledger.totalUnconsumedValue), 44000);
  assert.equal(Math.round(ledger.memberStats.unconsumedPrepaid.A), 20000);
  assert.equal(Math.round(ledger.memberStats.unconsumedPrepaid.B), 24000);
});

test('2. FIFO: 1차 로트 소진 후 2차 단가 변경이 1차 소비 원가에 영향을 주지 않음', () => {
  const logs = [
    { id: 'l1', itemId: 'rice', memberId: 'A', qty: 6, date: '2026-12-02', createdAt: 10 },
    { id: 'l2', itemId: 'rice', memberId: 'B', qty: 4, date: '2026-12-03', createdAt: 20 },
  ];
  const lot1 = { id: 'p1', itemId: 'rice', totalQty: 10, totalPrice: 9000, paidBy: 'A', date: '2026-12-01', createdAt: 1 };
  const lot2 = { id: 'p2', itemId: 'rice', totalQty: 10, totalPrice: 15000, paidBy: 'B', date: '2026-12-05', createdAt: 30 };

  const before = computeLedger({
    group: { members: baseMembers, settings: { ownershipMode: 'pooled', pricingMethod: 'fifo' } },
    items: baseItems,
    purchases: [lot1],
    logs,
  });

  const after = computeLedger({
    group: { members: baseMembers, settings: { ownershipMode: 'pooled', pricingMethod: 'fifo' } },
    items: baseItems,
    purchases: [lot1, lot2],
    logs,
  });

  // 1차 로트(개당 900원)는 완전히 소진되었으므로 2차(개당 1,500원)가 추가되어도 1차 정산액(B → A 3,600원) 불변!
  assert.equal(before.logCosts.l1, 5400);
  assert.equal(before.logCosts.l2, 3600);
  assert.equal(after.logCosts.l1, 5400);
  assert.equal(after.logCosts.l2, 3600);
  assert.equal(after.memberStats.net.A, before.memberStats.net.A);
  assert.equal(after.memberStats.net.B, before.memberStats.net.B);
  assert.equal(after.transfers[0].amount, 3600);
  assert.equal(after.purchaseRemaining.p1, 0);
  assert.equal(after.purchaseRemaining.p2, 10);
});

test('3. 평균단가 / 배분형 / settlements 상계 후 모두 Σnet = 0', () => {
  const purchases = [
    {
      id: 'p1',
      itemId: 'rice',
      totalQty: 10,
      totalPrice: 10000,
      paidBy: 'A',
      allocations: { A: 6, B: 4 },
      date: '2026-12-01',
      createdAt: 1,
    },
    {
      id: 'p2',
      itemId: 'rice',
      totalQty: 10,
      totalPrice: 14000,
      paidBy: 'B',
      allocations: { A: 5, B: 5 },
      date: '2026-12-02',
      createdAt: 2,
    },
  ];
  const logs = [
    { id: 'l1', itemId: 'rice', memberId: 'A', qty: 7, date: '2026-12-03', createdAt: 3 },
    { id: 'l2', itemId: 'rice', memberId: 'B', qty: 3, date: '2026-12-04', createdAt: 4 },
  ];

  // (a) 평균단가 (총 20개 24,000원 -> 개당 1,200원, 총소비 10개 = 12,000원)
  const avg = computeLedger({
    group: { members: baseMembers, settings: { ownershipMode: 'pooled', pricingMethod: 'weighted_avg' } },
    items: baseItems,
    purchases,
    logs,
    settlements: [{ id: 's1', fromMemberId: 'A', toMemberId: 'B', amount: 2000, date: '2026-12-05', createdAt: 5 }],
  });
  assert.ok(Math.abs(sumValues(avg.memberStats.rawNet)) < 1e-6);
  assert.ok(Math.abs(sumValues(avg.memberStats.net)) < 1e-6);
  // A credit = 12000 * (10/24) = 5000, debit = 7 * 1200 = 8400 -> rawNet = -3400; after sending 2000 -> -1400
  assert.equal(Math.round(avg.memberStats.net.A), -1400);
  assert.equal(Math.round(avg.memberStats.net.B), 1400);

  // (b) 배분형 (A debit = 6000 + 7000 = 13000, credit = 10000 -> rawNet = -3000; B rawNet = +3000)
  const alloc = computeLedger({
    group: { members: baseMembers, settings: { ownershipMode: 'allocated', pricingMethod: 'fifo' } },
    items: baseItems,
    purchases,
    logs: [
      ...logs,
      // B가 자기 배분량 9개를 넘어 11개 먹은 경우 -> 초과 2개 배지 확인, 정산 금액 불변
      { id: 'l3', itemId: 'rice', memberId: 'B', qty: 8, date: '2026-12-05', createdAt: 5 },
    ],
    settlements: [{ id: 's1', fromMemberId: 'A', toMemberId: 'B', amount: 3000, date: '2026-12-06', createdAt: 6 }],
  });
  assert.ok(Math.abs(sumValues(alloc.memberStats.rawNet)) < 1e-6);
  assert.ok(Math.abs(sumValues(alloc.memberStats.net)) < 1e-6);
  assert.equal(Math.round(alloc.memberStats.rawNet.A), -3000);
  assert.equal(Math.round(alloc.memberStats.net.A), 0);
  assert.equal(alloc.transfers.length, 0);
  assert.equal(alloc.itemStats.rice.overQuotaByMember.B, 2);
});

test('4. 3인 이상 최소송금(Min-Cash-Flow) 건수 <= N - 1 및 합 보존', () => {
  const members4 = {
    A: { name: 'A', active: true },
    B: { name: 'B', active: true },
    C: { name: 'C', active: true },
    D: { name: 'D', active: true },
  };
  const ledger = computeLedger({
    group: { members: members4, settings: { ownershipMode: 'pooled', pricingMethod: 'fifo' } },
    items: baseItems,
    purchases: [
      { id: 'p1', itemId: 'rice', totalQty: 20, totalPrice: 20000, paidBy: 'A', date: '2026-12-01', createdAt: 1 },
      { id: 'p2', itemId: 'chicken', totalQty: 10, totalPrice: 30000, paidBy: 'B', date: '2026-12-01', createdAt: 2 },
    ],
    logs: [
      { id: 'l1', itemId: 'rice', memberId: 'C', qty: 8, date: '2026-12-02', createdAt: 3 },
      { id: 'l2', itemId: 'rice', memberId: 'D', qty: 6, date: '2026-12-02', createdAt: 4 },
      { id: 'l3', itemId: 'chicken', memberId: 'C', qty: 4, date: '2026-12-03', createdAt: 5 },
      { id: 'l4', itemId: 'chicken', memberId: 'D', qty: 3, date: '2026-12-03', createdAt: 6 },
      { id: 'l5', itemId: 'chicken', memberId: 'A', qty: 2, date: '2026-12-04', createdAt: 7 },
    ],
  });

  assert.ok(Math.abs(sumValues(ledger.memberStats.net)) < 1e-6);
  assert.ok(ledger.transfers.length <= 3, `Expected <= 3 transfers for 4 members, got ${ledger.transfers.length}`);

  // Verify applying transfers settles everyone to ~0
  const post = { ...ledger.memberStats.net };
  for (const t of ledger.transfers) {
    post[t.from] += t.amount;
    post[t.to] -= t.amount;
  }
  for (const v of Object.values(post)) {
    assert.ok(Math.abs(v) < 1e-6);
  }
});

test('5. 음수 재고 귀속: 최근 로트 단가·결제자 귀속 및 구매 0건 시 단가 미정', () => {
  // (a) 구매 1건(5개)보다 더 먹은 경우(8개) -> 초과 3개도 최근 로트(B, 개당 2,000원)로 귀속
  const over = computeLedger({
    group: { members: baseMembers, settings: { ownershipMode: 'pooled', pricingMethod: 'fifo' } },
    items: baseItems,
    purchases: [
      { id: 'p1', itemId: 'chicken', totalQty: 5, totalPrice: 10000, paidBy: 'B', date: '2026-12-01', createdAt: 1 },
    ],
    logs: [
      { id: 'l1', itemId: 'chicken', memberId: 'A', qty: 8, date: '2026-12-02', createdAt: 2 },
    ],
  });
  assert.equal(over.itemStats.chicken.remainingQty, -3);
  assert.equal(over.itemStats.chicken.hasUnknownPrice, false);
  assert.equal(Math.round(over.memberStats.net.A), -16000);
  assert.equal(Math.round(over.memberStats.net.B), 16000);
  assert.equal(over.transfers[0].amount, 16000);
  assert.equal(over.totalUnconsumedValue, 0);

  // (b) 구매 0건인데 소비 기록 존재 -> 원가 0, hasUnknownPrice = true
  const unknown = computeLedger({
    group: { members: baseMembers, settings: { ownershipMode: 'pooled', pricingMethod: 'fifo' } },
    items: baseItems,
    purchases: [],
    logs: [{ id: 'l1', itemId: 'rice', memberId: 'A', qty: 2, date: '2026-12-02', createdAt: 2 }],
  });
  assert.equal(unknown.itemStats.rice.hasUnknownPrice, true);
  assert.equal(unknown.itemStats.rice.remainingQty, -2);
  assert.equal(unknown.transfers.length, 0);
});

test('6. 반올림 단위 10원일 때 끝전 처리 (10원 미만 잔차 무시 및 근사 반올림)', () => {
  // 10,000원 / 3개 = 3,333.333...원
  const ledger = computeLedger({
    group: {
      members: baseMembers,
      settings: { ownershipMode: 'pooled', pricingMethod: 'fifo', roundingUnit: 10 },
    },
    items: baseItems,
    purchases: [
      { id: 'p1', itemId: 'rice', totalQty: 3, totalPrice: 10000, paidBy: 'A', date: '2026-12-01', createdAt: 1 },
    ],
    logs: [{ id: 'l1', itemId: 'rice', memberId: 'B', qty: 1, date: '2026-12-02', createdAt: 2 }],
  });

  // 3,333.33 -> 10원 단위 반올림 시 3,330원
  assert.equal(ledger.transfers.length, 1);
  assert.equal(ledger.transfers[0].amount, 3330);

  // 3,330원을 송금 완료하면 남은 3.33원은 10원 반올림 시 0원(끝전)으로 무시되어 송금 목록 비어야 함
  const afterSettle = computeLedger({
    group: {
      members: baseMembers,
      settings: { ownershipMode: 'pooled', pricingMethod: 'fifo', roundingUnit: 10 },
    },
    items: baseItems,
    purchases: [
      { id: 'p1', itemId: 'rice', totalQty: 3, totalPrice: 10000, paidBy: 'A', date: '2026-12-01', createdAt: 1 },
    ],
    logs: [{ id: 'l1', itemId: 'rice', memberId: 'B', qty: 1, date: '2026-12-02', createdAt: 2 }],
    settlements: [{ id: 's1', fromMemberId: 'B', toMemberId: 'A', amount: 3330, date: '2026-12-03', createdAt: 3 }],
  });
  assert.equal(afterSettle.transfers.length, 0);

  // 직접 computeTransfers 테스트: 4원은 끝전 무시, 6원은 10원으로 반올림
  assert.equal(computeTransfers({ A: 4, B: -4 }, 10).length, 0);
  assert.equal(computeTransfers({ A: 6, B: -6 }, 10)[0].amount, 10);
});

test('7. 보조 유틸: 끼니 추정, 월간 요약, 카톡 공유 텍스트 생성', () => {
  assert.equal(inferMeal(new Date(2026, 11, 7, 8, 0)), '아침');
  assert.equal(inferMeal(new Date(2026, 11, 7, 12, 30)), '점심');
  assert.equal(inferMeal(new Date(2026, 11, 7, 19, 0)), '저녁');
  assert.equal(inferMeal(new Date(2026, 11, 7, 23, 0)), '간식');

  const monthData = computeMonthSummary({
    logs: [
      { id: 'l1', itemId: 'rice', memberId: 'A', qty: 2, date: '2026-12-07', createdAt: 10 },
      { id: 'l2', itemId: 'chicken', memberId: 'B', qty: 1, date: '2026-12-07', createdAt: 20 },
      { id: 'l3', itemId: 'rice', memberId: 'A', qty: 1, date: '2026-11-30', createdAt: 5 },
    ],
    year: 2026,
    month: 12,
    itemFilterId: 'all',
  });
  assert.equal(monthData.byDay['2026-12-07'].totalQty, 3);
  assert.equal(monthData.memberItemTotals.A.rice, 2);
  assert.equal(monthData.memberItemTotals.B.chicken, 1);

  const ledger = computeLedger({
    group: {
      name: '자취방 공구',
      members: baseMembers,
      settings: { ownershipMode: 'pooled', pricingMethod: 'fifo' },
    },
    items: baseItems,
    purchases: [{ id: 'p1', itemId: 'rice', totalQty: 10, totalPrice: 10000, paidBy: 'A', date: '2026-12-01', createdAt: 1 }],
    logs: [{ id: 'l1', itemId: 'rice', memberId: 'B', qty: 3, date: '2026-12-02', createdAt: 2 }],
  });
  const text = buildKakaoSummary({ group: { name: '자취방 공구', members: baseMembers }, items: baseItems, ledger });
  assert.match(text, /자취방 공구/);
  assert.match(text, /민수 → 승상 : 3,000원/);
});

test('8. 저장소 어댑터 공통 인터페이스 일치 검증 (local.js & firestore.js)', () => {
  // Mock minimal localStorage for Node
  const mem = new Map();
  globalThis.localStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };

  const localStore = createLocalStore();
  assert.equal(localStore.mode, 'local');
  for (const method of STORE_METHODS) {
    assert.equal(typeof localStore[method], 'function', `localStore missing ${method}`);
  }

  // Verify firestore.js implements every method in STORE_METHODS and calls assertStoreAdapter
  const fsSource = fs.readFileSync(new URL('../js/store/firestore.js', import.meta.url), 'utf8');
  assert.match(fsSource, /assertStoreAdapter\(adapter\)/);
  for (const method of STORE_METHODS) {
    const re = new RegExp(`\\b(async\\s+)?${method}\\s*\\(`);
    assert.match(fsSource, re, `firestore.js missing method definition: ${method}`);
  }
});

test('9. 균등 분배 헬퍼 distributeEvenly (24/2, 25/2, 30/3)', () => {
  assert.deepEqual(distributeEvenly(24, ['A', 'B']), { A: 12, B: 12 });
  assert.deepEqual(distributeEvenly(25, ['A', 'B']), { A: 13, B: 12 });
  assert.deepEqual(distributeEvenly(30, ['A', 'B', 'C']), { A: 10, B: 10, C: 10 });
  assert.deepEqual(distributeEvenly(10, ['A', 'B', 'C']), { A: 4, B: 3, C: 3 });
  assert.deepEqual(distributeEvenly(0, ['A', 'B']), { A: 0, B: 0 });
  assert.deepEqual(distributeEvenly(10, []), {});
});

test('10. 몫 없는 활성 멤버가 있는 구매 탐지 (findPurchasesMissingMembers)', () => {
  const purchases = [
    // 승상 혼자 있을 때 등록 (민수 누락)
    { id: 'p1', itemId: 'rice', totalQty: 24, allocations: { A: 24 } },
    // 민수 몫이 0인 구매
    { id: 'p2', itemId: 'chicken', totalQty: 30, allocations: { A: 30, B: 0 } },
    // 둘 다 배분된 정상 구매
    { id: 'p3', itemId: 'rice', totalQty: 20, allocations: { A: 10, B: 10 } },
  ];

  const res = findPurchasesMissingMembers(purchases, ['A', 'B']);
  assert.deepEqual(res.purchases.map((p) => p.id), ['p1', 'p2']);
  assert.deepEqual(res.missingMemberIds, ['B']);
  assert.deepEqual(res.missingByPurchase.p1, ['B']);
  assert.deepEqual(res.missingByPurchase.p2, ['B']);

  // 재분배 후에는 0건
  const after = purchases.map((p) => ({
    ...p,
    allocations: distributeEvenly(p.totalQty, ['A', 'B']),
  }));
  const resAfter = findPurchasesMissingMembers(after, ['A', 'B']);
  assert.equal(resAfter.purchases.length, 0);
  assert.deepEqual(resAfter.missingMemberIds, []);
});

test('11. 사용자 시나리오(기본 allocated): 햇반 24·닭 30, 2명, 승상 햇반 3개 먹음 -> 남은 몫 햇반 9, 닭 15', () => {
  assert.equal(DEFAULT_SETTINGS.ownershipMode, 'allocated');
  assert.equal(normalizeSettings({}).ownershipMode, 'allocated');
  assert.equal(normalizeSettings({ ownershipMode: 'pooled' }).ownershipMode, 'pooled');

  const ledger = computeLedger({
    group: {
      name: '자취방 공구',
      members: baseMembers, // A=승상, B=민수
    },
    items: baseItems,
    purchases: [
      {
        id: 'p_rice',
        itemId: 'rice',
        totalQty: 24,
        totalPrice: 24000,
        paidBy: 'A',
        allocations: distributeEvenly(24, ['A', 'B']),
        date: '2026-12-01',
        createdAt: 1,
      },
      {
        id: 'p_chicken',
        itemId: 'chicken',
        totalQty: 30,
        totalPrice: 60000,
        paidBy: 'B',
        allocations: distributeEvenly(30, ['A', 'B']),
        date: '2026-12-01',
        createdAt: 2,
      },
    ],
    logs: [
      { id: 'l1', itemId: 'rice', memberId: 'A', qty: 3, date: '2026-12-07', createdAt: 10 },
    ],
  });

  assert.equal(ledger.settings.ownershipMode, 'allocated');
  assert.equal(ledger.itemStats.rice.allocatedByMember.A, 12);
  assert.equal(ledger.itemStats.rice.remainingByMember.A, 9);
  assert.equal(ledger.itemStats.rice.remainingByMember.B, 12);
  assert.equal(ledger.itemStats.rice.remainingQty, 21);

  assert.equal(ledger.itemStats.chicken.allocatedByMember.A, 15);
  assert.equal(ledger.itemStats.chicken.remainingByMember.A, 15);
  assert.equal(ledger.itemStats.chicken.remainingByMember.B, 15);
  assert.equal(ledger.itemStats.chicken.remainingQty, 30);

  // 정산: A 결제 24,000 / 부담 12,000 + 30,000 = 42,000 -> A → B 18,000원, Σnet = 0
  assert.ok(Math.abs(sumValues(ledger.memberStats.net)) < 1e-6);
  assert.equal(ledger.transfers[0].from, 'A');
  assert.equal(ledger.transfers[0].to, 'B');
  assert.equal(ledger.transfers[0].amount, 18000);
});

test('12. 인쇄용 체크표: 사용자 예시 (remaining vs allocated + preStruck)', () => {
  const members2 = {
    A: { name: '승상', color: '#2563EB', active: true, joinedAt: 1 },
    B: { name: '진석', color: '#EA580C', active: true, joinedAt: 2 },
  };
  const group = { name: '자취방 공구', members: members2, settings: { ownershipMode: 'allocated' } };
  const purchases = [
    { id: 'p1', itemId: 'rice', totalQty: 24, totalPrice: 24000, paidBy: 'A', allocations: { A: 12, B: 12 }, date: '2026-12-01', createdAt: 1 },
    { id: 'p2', itemId: 'chicken', totalQty: 30, totalPrice: 60000, paidBy: 'B', allocations: { A: 15, B: 15 }, date: '2026-12-01', createdAt: 2 },
  ];
  const logs = [
    { id: 'l1', itemId: 'rice', memberId: 'A', qty: 3, date: '2026-12-07', createdAt: 10 },
  ];
  const ledger = computeLedger({ group, items: baseItems, purchases, logs });

  assert.equal(defaultPrintLabel('밥'), '밥');
  assert.equal(defaultPrintLabel('닭가슴살'), '닭가');

  // remaining 기준: 승상 밥 9칸·닭 15칸, 진석 밥 12칸·닭 15칸
  const remSheet = buildPrintSheet(
    { group, items: baseItems, ledger },
    { basis: 'remaining', labels: { chicken: '닭찌' } }
  );
  assert.equal(remSheet.mode, 'allocated');
  assert.equal(remSheet.blocks.length, 2);
  const [bA, bB] = remSheet.blocks;
  assert.equal(bA.name, '승상');
  assert.equal(bA.columns.find((c) => c.itemId === 'rice').cells.length, 9);
  assert.equal(bA.columns.find((c) => c.itemId === 'chicken').cells.length, 15);
  assert.equal(bA.columns.find((c) => c.itemId === 'chicken').label, '닭찌');
  assert.equal(bA.columns.find((c) => c.itemId === 'rice').cells.every((c) => !c.preStruck), true);

  assert.equal(bB.name, '진석');
  assert.equal(bB.columns.find((c) => c.itemId === 'rice').cells.length, 12);
  assert.equal(bB.columns.find((c) => c.itemId === 'chicken').cells.length, 15);

  // allocated 기준: 승상 밥 12칸 중 앞 3칸 preStruck
  const allocSheet = buildPrintSheet(
    { group, items: baseItems, ledger },
    { basis: 'allocated' }
  );
  const aRiceCells = allocSheet.blocks[0].columns.find((c) => c.itemId === 'rice').cells;
  assert.equal(aRiceCells.length, 12);
  assert.equal(aRiceCells.filter((c) => c.preStruck).length, 3);
  assert.deepEqual(
    aRiceCells.slice(0, 4).map((c) => ({ index: c.index, preStruck: c.preStruck })),
    [
      { index: 1, preStruck: true },
      { index: 2, preStruck: true },
      { index: 3, preStruck: true },
      { index: 4, preStruck: false },
    ]
  );
});

test('13. 인쇄용 체크표: 50칸 열 접기 (25+25), 0개·초과 처리, pooled 공동 블록', () => {
  // (a) 50칸 열 접기 (기본 maxCellsPerColumn=38 -> 25 + 25)
  const group50 = {
    name: '대용량',
    members: { A: { name: '승상', color: '#2563EB', active: true, joinedAt: 1 } },
    settings: { ownershipMode: 'allocated' },
  };
  const ledger50 = computeLedger({
    group: group50,
    items: [baseItems[0]],
    purchases: [
      { id: 'p1', itemId: 'rice', totalQty: 50, totalPrice: 50000, paidBy: 'A', allocations: { A: 50 }, date: '2026-12-01', createdAt: 1 },
    ],
    logs: [],
  });
  const sheet50 = buildPrintSheet({ group: group50, items: [baseItems[0]], ledger: ledger50 });
  const cols50 = sheet50.blocks[0].columns;
  assert.equal(cols50.length, 2);
  assert.equal(cols50[0].segment, 0);
  assert.equal(cols50[1].segment, 1);
  assert.equal(cols50[0].cells.length, 25);
  assert.equal(cols50[1].cells.length, 25);
  assert.equal(cols50[0].cells[0].index, 1);
  assert.equal(cols50[0].cells[24].index, 25);
  assert.equal(cols50[1].cells[0].index, 26);
  assert.equal(cols50[1].cells[24].index, 50);

  // (b) 0개 및 초과 처리: 열 제외 + summary에 count=0 / over=2 기록
  const groupEdge = {
    name: '경계 테스트',
    members: { A: { name: '승상', color: '#2563EB', active: true, joinedAt: 1 } },
    settings: { ownershipMode: 'allocated' },
  };
  const ledgerEdge = computeLedger({
    group: groupEdge,
    items: baseItems,
    purchases: [
      { id: 'p1', itemId: 'rice', totalQty: 5, totalPrice: 5000, paidBy: 'A', allocations: { A: 5 }, date: '2026-12-01', createdAt: 1 },
      { id: 'p2', itemId: 'chicken', totalQty: 3, totalPrice: 6000, paidBy: 'A', allocations: { A: 3 }, date: '2026-12-01', createdAt: 2 },
    ],
    logs: [
      { id: 'l1', itemId: 'rice', memberId: 'A', qty: 5, date: '2026-12-02', createdAt: 3 }, // 남음 0
      { id: 'l2', itemId: 'chicken', memberId: 'A', qty: 5, date: '2026-12-02', createdAt: 4 }, // 초과 2
    ],
  });
  const sheetEdge = buildPrintSheet({ group: groupEdge, items: baseItems, ledger: ledgerEdge }, { basis: 'remaining' });
  assert.equal(sheetEdge.blocks[0].columns.length, 0);
  const riceSum = sheetEdge.blocks[0].summary.find((s) => s.itemId === 'rice');
  const chkSum = sheetEdge.blocks[0].summary.find((s) => s.itemId === 'chicken');
  assert.equal(riceSum.count, 0);
  assert.equal(riceSum.over, 0);
  assert.equal(chkSum.count, 0);
  assert.equal(chkSum.over, 2);

  // (c) pooled 모드: 공동 블록 1개에 전체 남은 수량만큼 칸 생성
  const groupPool = {
    name: '같이 먹기 방',
    members: baseMembers,
    settings: { ownershipMode: 'pooled', pricingMethod: 'fifo' },
  };
  const ledgerPool = computeLedger({
    group: groupPool,
    items: baseItems,
    purchases: [
      { id: 'p1', itemId: 'rice', totalQty: 20, totalPrice: 20000, paidBy: 'A', date: '2026-12-01', createdAt: 1 },
      { id: 'p2', itemId: 'chicken', totalQty: 10, totalPrice: 20000, paidBy: 'B', date: '2026-12-01', createdAt: 2 },
    ],
    logs: [
      { id: 'l1', itemId: 'rice', memberId: 'A', qty: 6, date: '2026-12-02', createdAt: 3 },
      { id: 'l2', itemId: 'chicken', memberId: 'B', qty: 4, date: '2026-12-02', createdAt: 4 },
    ],
  });
  const sheetPool = buildPrintSheet({ group: groupPool, items: baseItems, ledger: ledgerPool });
  assert.equal(sheetPool.mode, 'pooled');
  assert.equal(sheetPool.blocks.length, 1);
  assert.equal(sheetPool.blocks[0].memberId, null);
  assert.equal(sheetPool.blocks[0].name, '공동');
  assert.equal(sheetPool.blocks[0].columns.find((c) => c.itemId === 'rice').cells.length, 14);
  assert.equal(sheetPool.blocks[0].columns.find((c) => c.itemId === 'chicken').cells.length, 6);
});

test('14. 이모지 정규화 헬퍼: 복합 이모지(ZWJ·국기) 1개 유지 및 빈값 기본 📦', () => {
  assert.equal(QUICK_EMOJIS.length, 16);
  assert.equal(normalizeItemEmoji(''), '📦');
  assert.equal(normalizeItemEmoji('   '), '📦');
  assert.equal(normalizeItemEmoji(null), '📦');
  assert.equal(normalizeItemEmoji('🥚'), '🥚');
  assert.equal(normalizeItemEmoji('🥚🍜'), '🥚');
  assert.equal(normalizeItemEmoji('👨‍🍳'), '👨‍🍳');
  assert.equal(normalizeItemEmoji('👨‍🍳🍚'), '👨‍🍳');
  assert.equal(normalizeItemEmoji('🏳️‍🌈'), '🏳️‍🌈');
  assert.equal(normalizeItemEmoji('🇰🇷'), '🇰🇷');
  assert.equal(normalizeItemEmoji('  🇰🇷🇺🇸  '), '🇰🇷');
});

test('15. 메뉴 이름 중복 판정 헬퍼 (대소문자·공백 무시, 보관 품목 제외, 자기 자신 제외)', () => {
  const list = [
    { id: 'i1', name: '밥', archived: false },
    { id: 'i2', name: '닭 가슴살', archived: false },
    { id: 'i3', name: 'Protein Bar', archived: false },
    { id: 'i4', name: '계란', archived: true },
  ];

  // 공백·대소문자 무시 일치
  assert.equal(findDuplicateActiveItem(list, '닭가슴살')?.id, 'i2');
  assert.equal(findDuplicateActiveItem(list, '  닭   가슴살 ')?.id, 'i2');
  assert.equal(findDuplicateActiveItem(list, 'proteinbar')?.id, 'i3');

  // 보관된 품목은 중복으로 치지 않음
  assert.equal(findDuplicateActiveItem(list, '계란'), null);

  // 자기 자신 수정 시 제외
  assert.equal(findDuplicateActiveItem(list, '닭가슴살', 'i2'), null);
  assert.equal(findDuplicateActiveItem(list, '밥', 'i2')?.id, 'i1');

  // 빈 문자열
  assert.equal(findDuplicateActiveItem(list, '   '), null);
});
