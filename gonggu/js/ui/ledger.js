import {
  buildKakaoSummary,
  distributeEvenly,
  findDuplicateActiveItem,
  findPurchasesMissingMembers,
  formatDateKey,
  formatKRW,
  normalizeItemEmoji,
} from '../engine.js';
import {
  el,
  openSheet,
  openConfirmSheet,
  showToast,
  copyToClipboard,
  getMember,
  getSortedMembers,
  getSortedItems,
} from './common.js';
import { buildQuickEmojiStrip, openItemEditorSheet } from './item-editor.js';

function openPurchaseSheet({
  group,
  items,
  myMemberId,
  settings,
  existing = null,
  onUpsertItem = null,
  onSave,
}) {
  const activeMembers = getSortedMembers(group);
  const activeMemberIds = activeMembers.map((m) => m.id);
  if (activeMembers.length === 0) {
    showToast('멤버를 먼저 추가해 주세요.');
    return;
  }

  // Mutable local copy of selectable items so in-sheet menu edits reflect immediately
  const selectableItems = getSortedItems(items, { includeArchived: Boolean(existing) }).map((it) => ({ ...it }));
  let selectedItemId =
    (existing && selectableItems.find((it) => it.id === existing.itemId)?.id) ||
    (selectableItems[0] && selectableItems[0].id) ||
    null;
  let isNewItemMode = selectableItems.length === 0;

  const getSelectedItem = () => selectableItems.find((it) => it.id === selectedItemId) || null;

  const defaultItem = getSelectedItem();

  const qtyInput = el('input', {
    className: 'input tabular',
    type: 'number',
    min: '1',
    max: '10000',
    step: '1',
    value: String(existing ? existing.totalQty : (defaultItem && defaultItem.defaultPackQty) || 10),
  });

  const priceInput = el('input', {
    className: 'input tabular',
    type: 'number',
    min: '0',
    max: '100000000',
    step: '100',
    placeholder: '예: 30000',
    value: existing ? String(existing.totalPrice) : '',
  });

  const unitPricePreview = el('p', { className: 'field-hint tabular' }, '');
  const refreshUnitPrice = () => {
    const q = Number(qtyInput.value);
    const p = Number(priceInput.value);
    if (q > 0 && p >= 0 && priceInput.value !== '') {
      unitPricePreview.textContent = `개당 단가: ${formatKRW(p / q)}`;
    } else {
      unitPricePreview.textContent = '수량과 총 금액을 입력하면 개당 단가가 표시됩니다.';
    }
  };
  qtyInput.addEventListener('input', refreshUnitPrice);
  priceInput.addEventListener('input', refreshUnitPrice);

  const paidBySelect = el(
    'select',
    { className: 'select' },
    ...activeMembers.map((m) =>
      el(
        'option',
        { value: m.id, selected: existing ? m.id === existing.paidBy : m.id === myMemberId },
        m.name
      )
    )
  );

  const dateInput = el('input', {
    className: 'input',
    type: 'date',
    value: existing ? existing.date : formatDateKey(),
  });

  const noteInput = el('input', {
    className: 'input',
    type: 'text',
    placeholder: '예: 쿠팡 즉석밥 24개입 (선택)',
    maxlength: '120',
    value: existing ? existing.note || '' : '',
  });

  // Allocation inputs (auto-recalculated on qty change until manually edited — Spec C)
  const hasExistingAlloc = Boolean(
    existing && existing.allocations && Object.keys(existing.allocations).length > 0
  );
  const showAlloc = settings.ownershipMode === 'allocated' || hasExistingAlloc;

  const allocInputs = new Map();
  const allocSumHint = el('p', { className: 'field-hint tabular' }, '');
  let allocDirty = hasExistingAlloc;

  const updateAllocHint = () => {
    let sum = 0;
    for (const inp of allocInputs.values()) sum += Math.max(0, Math.round(Number(inp.value) || 0));
    const total = Math.max(0, Math.round(Number(qtyInput.value) || 0));
    if (sum === total) {
      allocSumHint.textContent = `배분 ${sum} / ${total} ✓`;
      allocSumHint.className = 'field-hint tabular text-success';
    } else {
      allocSumHint.textContent = `배분 ${sum} / ${total}`;
      allocSumHint.className = 'field-hint tabular text-danger';
    }
  };

  const applyEvenSplit = () => {
    const total = Math.max(0, Math.round(Number(qtyInput.value) || 0));
    const even = distributeEvenly(total, activeMemberIds);
    for (const [mId, inp] of allocInputs.entries()) {
      inp.value = String(even[mId] ?? 0);
    }
    updateAllocHint();
  };

  // Menu chip selector + inline "+ 새 메뉴" creator (R5 Spec A)
  const newEmojiInput = el('input', {
    className: 'input emoji-input',
    type: 'text',
    placeholder: '📦',
    value: '📦',
    'aria-label': '새 메뉴 이모지',
  });
  const newNameInput = el('input', {
    className: 'input',
    type: 'text',
    maxlength: '20',
    placeholder: '예: 계란, 라면',
    'aria-label': '새 메뉴 이름',
  });
  const newUnitInput = el('input', {
    className: 'input unit-input',
    type: 'text',
    maxlength: '8',
    placeholder: '개',
    value: '개',
    'aria-label': '새 메뉴 단위',
  });
  const { row: newEmojiStrip } = buildQuickEmojiStrip(newEmojiInput);

  const newItemBox = el(
    'div',
    { className: 'new-menu-box' },
    el(
      'div',
      { className: 'menu-input-row' },
      newEmojiInput,
      newNameInput,
      newUnitInput
    ),
    newEmojiStrip
  );

  const menuChipsWrap = el('div', { className: 'menu-chip-wrap' });

  const renderMenuPicker = () => {
    const chipNodes = selectableItems.map((it) => {
      const isSelected = !isNewItemMode && it.id === selectedItemId;
      const chipBtn = el(
        'button',
        {
          type: 'button',
          className: `chip menu-chip ${isSelected ? 'active' : ''}`,
          dataset: { menuId: it.id },
          onClick: () => {
            isNewItemMode = false;
            selectedItemId = it.id;
            if (!existing && it.defaultPackQty > 0) {
              qtyInput.value = String(it.defaultPackQty);
              refreshUnitPrice();
              if (showAlloc && !allocDirty) applyEvenSplit();
              else if (showAlloc) updateAllocHint();
            }
            renderMenuPicker();
          },
        },
        `${it.emoji || '📦'} ${it.name}`
      );

      if (isSelected && onUpsertItem) {
        return el(
          'div',
          { className: 'menu-chip-selected-group' },
          chipBtn,
          el(
            'button',
            {
              type: 'button',
              className: 'menu-chip-edit-btn',
              'aria-label': `${it.name} 메뉴 편집`,
              dataset: { action: 'edit-selected-menu' },
              onClick: () => {
                openItemEditorSheet({
                  existing: it,
                  items: selectableItems,
                  onSave: onUpsertItem,
                  onAfterSave: (updated) => {
                    const idx = selectableItems.findIndex((x) => x.id === updated.id);
                    if (idx >= 0) {
                      selectableItems[idx] = { ...selectableItems[idx], ...updated };
                    }
                    renderMenuPicker();
                  },
                });
              },
            },
            '✏️'
          )
        );
      }

      return chipBtn;
    });

    if (onUpsertItem) {
      chipNodes.push(
        el(
          'button',
          {
            type: 'button',
            className: `chip menu-chip-add ${isNewItemMode ? 'active' : ''}`,
            dataset: { action: 'toggle-new-menu' },
            onClick: () => {
              isNewItemMode = true;
              renderMenuPicker();
              setTimeout(() => newNameInput.focus(), 30);
            },
          },
          '＋ 새 메뉴'
        )
      );
    }

    menuChipsWrap.replaceChildren(...chipNodes);
    newItemBox.style.display = isNewItemMode ? 'flex' : 'none';
  };

  renderMenuPicker();

  let allocSection = null;
  if (showAlloc) {
    const initialQty = Math.max(0, Math.round(Number(qtyInput.value) || 0));
    const initialEven = distributeEvenly(initialQty, activeMemberIds);

    const rows = activeMembers.map((m) => {
      const val = hasExistingAlloc
        ? Number(existing.allocations[m.id] || 0)
        : initialEven[m.id] ?? 0;

      const inp = el('input', {
        className: 'alloc-step-input',
        type: 'number',
        min: '0',
        max: '10000',
        step: '1',
        'aria-label': `${m.name} 배분 수량`,
        value: String(val),
        onInput: () => {
          allocDirty = true;
          updateAllocHint();
        },
      });
      allocInputs.set(m.id, inp);

      const stepBy = (delta) => {
        const next = Math.max(0, Math.round(Number(inp.value) || 0) + delta);
        inp.value = String(next);
        allocDirty = true;
        updateAllocHint();
      };

      return el(
        'div',
        { className: 'alloc-row' },
        el(
          'div',
          { className: 'alloc-member' },
          el('span', { className: 'member-dot', style: { background: m.color } }),
          el('span', null, m.name)
        ),
        el(
          'div',
          { className: 'alloc-stepper' },
          el(
            'button',
            {
              type: 'button',
              className: 'alloc-step-btn',
              'aria-label': `${m.name} 몫 1 줄이기`,
              onClick: () => stepBy(-1),
            },
            '−'
          ),
          inp,
          el(
            'button',
            {
              type: 'button',
              className: 'alloc-step-btn',
              'aria-label': `${m.name} 몫 1 늘리기`,
              onClick: () => stepBy(1),
            },
            '+'
          )
        )
      );
    });

    const evenBtn = el(
      'button',
      {
        type: 'button',
        className: 'btn btn-soft btn-sm',
        onClick: () => {
          allocDirty = false;
          applyEvenSplit();
        },
      },
      '균등 배분'
    );

    qtyInput.addEventListener('input', () => {
      if (!allocDirty) {
        applyEvenSplit();
      } else {
        updateAllocHint();
      }
    });
    updateAllocHint();

    const soloNotice =
      activeMembers.length <= 1
        ? el(
            'p',
            { className: 'field-hint', style: { marginTop: '6px', color: 'var(--warning)' } },
            '아직 혼자예요. 친구가 들어오면 장부 탭에서 다시 나눌 수 있어요.'
          )
        : null;

    allocSection = el(
      'div',
      { className: 'card', style: { padding: '10px', background: 'var(--surface-alt)' } },
      el(
        'div',
        { className: 'card-header', style: { marginBottom: '8px' } },
        el('span', { className: 'field-label' }, '멤버별 몫 나누기'),
        evenBtn
      ),
      el('div', { className: 'alloc-list' }, ...rows),
      el('div', { style: { marginTop: '8px' } }, allocSumHint),
      soloNotice
    );
  }

  refreshUnitPrice();

  let sheetRef = null;
  let submitting = false;
  const submit = async () => {
    if (submitting) return;
    const totalQty = Number(qtyInput.value);
    const totalPrice = Number(priceInput.value);
    if (!Number.isFinite(totalQty) || totalQty <= 0) {
      showToast('수량은 1 이상이어야 합니다.');
      return;
    }
    if (!Number.isFinite(totalPrice) || totalPrice < 0 || priceInput.value === '') {
      showToast('총 금액을 올바르게 입력해 주세요.');
      return;
    }

    const allocations = {};
    if (showAlloc) {
      let sum = 0;
      for (const [mId, inp] of allocInputs.entries()) {
        const v = Math.max(0, Math.round(Number(inp.value) || 0));
        allocations[mId] = v;
        sum += v;
      }
      if (settings.ownershipMode === 'allocated' && sum !== Math.round(totalQty)) {
        showToast(`배분 합계(${sum})가 구매 수량(${Math.round(totalQty)})과 일치해야 합니다.`);
        return;
      }
    }

    let finalItemId = selectedItemId;
    let matchedExistingItem = false;

    if (isNewItemMode) {
      const cleanName = newNameInput.value.trim().slice(0, 20);
      if (!cleanName) {
        showToast('새 메뉴 이름을 입력해 주세요.');
        newNameInput.focus();
        return;
      }
      const dup = findDuplicateActiveItem(items, cleanName);
      if (dup) {
        finalItemId = dup.id;
        selectedItemId = dup.id;
        isNewItemMode = false;
        matchedExistingItem = true;
        renderMenuPicker();
        showToast('이미 있는 메뉴를 선택했어요');
      } else {
        if (!onUpsertItem) {
          showToast('메뉴를 생성할 수 없습니다.');
          return;
        }
        submitting = true;
        try {
          const created = await onUpsertItem({
            emoji: normalizeItemEmoji(newEmojiInput.value),
            name: cleanName,
            unit: newUnitInput.value.trim().slice(0, 8) || '개',
            lowStockThreshold: 3,
            defaultPackQty: Math.round(totalQty),
          });
          if (!created || !created.itemId) {
            throw new Error('메뉴 ID를 받지 못했습니다.');
          }
          finalItemId = created.itemId;
        } catch {
          submitting = false;
          showToast('메뉴 생성에 실패했습니다. 구매를 등록하지 않았습니다.');
          return;
        }
      }
    } else if (!finalItemId) {
      showToast('메뉴를 선택하거나 새 메뉴를 입력해 주세요.');
      return;
    }

    submitting = true;
    try {
      await onSave(
        {
          itemId: finalItemId,
          totalQty: Math.round(totalQty),
          totalPrice: Math.round(totalPrice),
          paidBy: paidBySelect.value,
          allocations,
          date: dateInput.value || formatDateKey(),
          note: noteInput.value.trim(),
          createdBy: myMemberId || paidBySelect.value,
        },
        { matchedExistingItem }
      );
      if (sheetRef) sheetRef.close();
    } catch {
      showToast('구매 저장에 실패했습니다.');
    } finally {
      submitting = false;
    }
  };

  const body = el(
    'form',
    {
      className: 'form-stack',
      onSubmit: (e) => {
        e.preventDefault();
        submit();
      },
    },
    el(
      'div',
      { className: 'field' },
      el('label', { className: 'field-label' }, '메뉴'),
      menuChipsWrap,
      newItemBox
    ),
    el(
      'div',
      { className: 'form-grid-2' },
      el('div', { className: 'field' }, el('label', { className: 'field-label' }, '구매 수량'), qtyInput),
      el('div', { className: 'field' }, el('label', { className: 'field-label' }, '총 금액 (원)'), priceInput)
    ),
    unitPricePreview,
    allocSection,
    el(
      'div',
      { className: 'form-grid-2' },
      el('div', { className: 'field' }, el('label', { className: 'field-label' }, '결제한 사람'), paidBySelect),
      el('div', { className: 'field' }, el('label', { className: 'field-label' }, '구매 날짜'), dateInput)
    ),
    el(
      'p',
      { className: 'field-hint' },
      '둘이 나눠 냈다면 각자 결제한 금액·수량만큼 구매를 두 건으로 등록해 주세요.'
    ),
    el('div', { className: 'field' }, el('label', { className: 'field-label' }, '메모'), noteInput)
  );

  sheetRef = openSheet({
    title: existing ? '공구 구매 수정' : '공구 구매 추가',
    bodyEl: body,
    footerEl: [
      el('button', { type: 'button', className: 'btn', onClick: () => sheetRef && sheetRef.close() }, '취소'),
      el('button', { type: 'button', className: 'btn btn-primary', onClick: submit }, existing ? '수정 저장' : '등록'),
    ],
  });
}

function openRedistributeSheet({ group, items, affectedPurchases, activeMembers, onConfirm }) {
  const itemById = new Map((items || []).map((it) => [it.id, it]));
  const activeIds = activeMembers.map((m) => m.id);

  const listEl = el(
    'div',
    { className: 'log-list' },
    ...affectedPurchases.map((p) => {
      const it = itemById.get(p.itemId) || { name: '품목', emoji: '📦', unit: '개' };
      const preview = distributeEvenly(p.totalQty, activeIds);
      const previewText = activeMembers
        .map((m) => `${m.name} ${preview[m.id] || 0}`)
        .join(' · ');
      return el(
        'div',
        { className: 'log-row' },
        el(
          'div',
          { className: 'log-info' },
          el('div', { className: 'log-line-1' }, `${it.emoji || '📦'} ${it.name} ${p.totalQty}${it.unit || '개'} (${p.date})`),
          el('div', { className: 'log-line-2' }, `변경 후: ${previewText}`)
        )
      );
    })
  );

  let sheetRef = null;
  const body = el(
    'div',
    { className: 'form-stack' },
    el(
      'p',
      { style: { margin: 0, fontSize: '14px' } },
      `각 구매를 현재 멤버 ${activeMembers.length}명에게 균등 분배합니다. 이미 먹은 기록은 그대로 둡니다.`
    ),
    el('div', { className: 'card', style: { padding: '10px', background: 'var(--surface-alt)' } }, listEl)
  );

  sheetRef = openSheet({
    title: '공구 몫 균등하게 다시 나누기',
    bodyEl: body,
    footerEl: [
      el('button', { type: 'button', className: 'btn', onClick: () => sheetRef && sheetRef.close() }, '취소'),
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn-primary',
          onClick: async () => {
            if (sheetRef) sheetRef.close();
            await onConfirm();
          },
        },
        '균등하게 나누기'
      ),
    ],
  });
}

function openSettlementSheet({ group, myMemberId, suggestedTransfer, onAddSettlement }) {
  const members = getSortedMembers(group, { includeInactive: true });
  if (members.length < 2) {
    showToast('정산 기록을 남기려면 멤버가 2명 이상 필요합니다.');
    return;
  }

  const defaultFrom = suggestedTransfer ? suggestedTransfer.from : myMemberId || members[0].id;
  const defaultTo = suggestedTransfer
    ? suggestedTransfer.to
    : (members.find((m) => m.id !== defaultFrom) || members[0]).id;

  const fromSelect = el(
    'select',
    { className: 'select' },
    ...members.map((m) => el('option', { value: m.id, selected: m.id === defaultFrom }, m.name))
  );
  const toSelect = el(
    'select',
    { className: 'select' },
    ...members.map((m) => el('option', { value: m.id, selected: m.id === defaultTo }, m.name))
  );
  const amountInput = el('input', {
    className: 'input tabular',
    type: 'number',
    min: '1',
    max: '100000000',
    step: '10',
    placeholder: '송금액 (원)',
    value: suggestedTransfer ? String(suggestedTransfer.amount) : '',
  });
  const dateInput = el('input', {
    className: 'input',
    type: 'date',
    value: formatDateKey(),
  });
  const noteInput = el('input', {
    className: 'input',
    type: 'text',
    placeholder: '예: 카카오페이 송금 (선택)',
    maxlength: '120',
  });

  let sheetRef = null;
  const submit = async () => {
    const amount = Math.round(Number(amountInput.value));
    if (fromSelect.value === toSelect.value) {
      showToast('보낸 사람과 받은 사람은 달라야 합니다.');
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      showToast('송금액은 1원 이상이어야 합니다.');
      return;
    }
    await onAddSettlement({
      fromMemberId: fromSelect.value,
      toMemberId: toSelect.value,
      amount,
      date: dateInput.value || formatDateKey(),
      note: noteInput.value.trim(),
      createdBy: myMemberId || fromSelect.value,
    });
    if (sheetRef) sheetRef.close();
    showToast(`${formatKRW(amount)} 정산 완료를 기록했습니다.`);
  };

  const body = el(
    'form',
    {
      className: 'form-stack',
      onSubmit: (e) => {
        e.preventDefault();
        submit();
      },
    },
    el(
      'div',
      { className: 'form-grid-2' },
      el('div', { className: 'field' }, el('label', { className: 'field-label' }, '보낸 사람'), fromSelect),
      el('div', { className: 'field' }, el('label', { className: 'field-label' }, '받은 사람'), toSelect)
    ),
    el(
      'div',
      { className: 'form-grid-2' },
      el('div', { className: 'field' }, el('label', { className: 'field-label' }, '송금액 (원)'), amountInput),
      el('div', { className: 'field' }, el('label', { className: 'field-label' }, '송금 날짜'), dateInput)
    ),
    el('div', { className: 'field' }, el('label', { className: 'field-label' }, '메모'), noteInput)
  );

  sheetRef = openSheet({
    title: '송금(정산 완료) 기록',
    bodyEl: body,
    footerEl: [
      el('button', { type: 'button', className: 'btn', onClick: () => sheetRef && sheetRef.close() }, '취소'),
      el('button', { type: 'button', className: 'btn btn-primary', onClick: submit }, '완료 기록'),
    ],
  });
}

export function renderLedgerTab({
  state,
  ledger,
  myMemberId,
  onAddPurchase,
  onUpdatePurchase,
  onDeletePurchase,
  onAddSettlement,
  onDeleteSettlement,
  onUpsertItem,
  onOpenPrint,
}) {
  const { group, items, purchases, settlements } = state;
  const settings = ledger.settings;
  const activeMembers = getSortedMembers(group);
  const activeMemberIds = activeMembers.map((m) => m.id);

  const members = getSortedMembers(group, { includeInactive: true }).filter(
    (m) =>
      m.active !== false ||
      Math.abs(ledger.memberStats.net[m.id] || 0) > 0.5 ||
      (ledger.memberStats.paidTotal[m.id] || 0) > 0
  );
  const allItems = getSortedItems(items, { includeArchived: true });
  const visibleItems = allItems.filter((it) => {
    const st = ledger.itemStats[it.id];
    return !it.archived || (st && (st.totalPurchasedQty > 0 || st.totalConsumedQty > 0));
  });
  const itemById = new Map(allItems.map((it) => [it.id, it]));

  const modeBadgeText =
    settings.ownershipMode === 'allocated'
      ? '각자 몫 나누기'
      : `같이 먹기 · ${settings.pricingMethod === 'fifo' ? 'FIFO' : '평균단가'}`;

  // 0) Redistribution Banner Card when new active member has no share (Spec D)
  let redistCard = null;
  if (settings.ownershipMode === 'allocated' && activeMemberIds.length >= 2) {
    const missing = findPurchasesMissingMembers(purchases, activeMemberIds);
    if (missing.purchases.length > 0) {
      const missingNames = missing.missingMemberIds
        .map((id) => getMember(group, id).name)
        .join(', ');
      redistCard = el(
        'section',
        { className: 'card redist-card' },
        el(
          'h2',
          { className: 'redist-title' },
          `${missingNames}님 몫이 아직 없는 공구가 ${missing.purchases.length}건 있어요`
        ),
        el(
          'p',
          { className: 'redist-desc' },
          `새 멤버가 합류했거나 배분이 비어 있는 공구입니다. 지금 멤버 ${activeMembers.length}명에게 균등하게 다시 나눌 수 있어요.`
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'btn btn-primary btn-block',
            onClick: () =>
              openRedistributeSheet({
                group,
                items,
                affectedPurchases: missing.purchases,
                activeMembers,
                onConfirm: async () => {
                  for (const p of missing.purchases) {
                    const even = distributeEvenly(p.totalQty, activeMemberIds);
                    await onUpdatePurchase(p.id, { allocations: even });
                  }
                  showToast(`공구 ${missing.purchases.length}건을 ${activeMembers.length}명에게 균등 분배했습니다.`);
                },
              }),
          },
          '균등하게 다시 나누기'
        )
      );
    }
  }

  // 1) Settlement Hero Card
  const prepaidEntries = Object.entries(ledger.memberStats.unconsumedPrepaid || {})
    .filter(([, val]) => val > 0.5)
    .map(([mId, val]) => `${getMember(group, mId).name} 선결제 ${formatKRW(val)}`);

  const settlementCard = el(
    'section',
    { className: 'card settlement-hero' },
    el(
      'div',
      { className: 'card-header' },
      el('h2', { className: 'card-title' }, '정산 요약'),
      el('span', { className: 'badge badge-primary' }, modeBadgeText)
    ),
    ledger.transfers.length === 0
      ? el(
          'div',
          { className: 'transfer-list' },
          el(
            'div',
            { className: 'transfer-row', style: { justifyContent: 'center', color: 'var(--success)' } },
            '✓ 현재 정산할 금액이 없습니다.'
          )
        )
      : el(
          'div',
          { className: 'transfer-list' },
          ...ledger.transfers.map((t) => {
            const fromM = getMember(group, t.from);
            const toM = getMember(group, t.to);
            return el(
              'div',
              { className: 'transfer-row' },
              el(
                'div',
                { className: 'transfer-who' },
                el('span', { className: 'member-dot', style: { background: fromM.color } }),
                fromM.name,
                el('span', { className: 'muted-text' }, '→'),
                el('span', { className: 'member-dot', style: { background: toM.color } }),
                toM.name
              ),
              el('span', { className: 'transfer-amount' }, formatKRW(t.amount))
            );
          })
        ),
    el(
      'div',
      { className: 'btn-row' },
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn-primary',
          onClick: () =>
            openSettlementSheet({
              group,
              myMemberId,
              suggestedTransfer: ledger.transfers[0] || null,
              onAddSettlement,
            }),
        },
        '송금 완료 기록'
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'btn',
          onClick: async () => {
            const summary = buildKakaoSummary({ group, items, ledger });
            const ok = await copyToClipboard(summary);
            showToast(ok ? '카톡 공유용 정산 요약을 복사했습니다.' : '복사에 실패했습니다.');
          },
        },
        '카톡 복사'
      )
    ),
    settings.ownershipMode === 'pooled' && ledger.totalUnconsumedValue > 0.5
      ? el(
          'div',
          { className: 'unconsumed-box tabular' },
          el('strong', null, `미소비 공동 재고: ${formatKRW(ledger.totalUnconsumedValue)}`),
          prepaidEntries.length > 0 ? el('div', null, `(${prepaidEntries.join(' · ')})`) : null
        )
      : null,
    settings.ownershipMode === 'allocated' && ledger.unallocatedPurchaseCount > 0
      ? el(
          'div',
          { className: 'unconsumed-box' },
          `배분 수량이 지정되지 않은 구매 ${ledger.unallocatedPurchaseCount}건은 활성 멤버 균등 분담으로 계산되었습니다.`
        )
      : null
  );

  // 2) Item Status Table Card (Spec E: allocated shows 남은 몫 / 배분 + R4 Print button)
  const statusCard = el(
    'section',
    { className: 'card' },
    el(
      'div',
      { className: 'card-header' },
      el(
        'div',
        null,
        el('h2', { className: 'card-title' }, '품목별 현황'),
        el(
          'div',
          { className: 'card-subtitle' },
          settings.ownershipMode === 'allocated' ? '남은 몫 / 배분' : '소비 수량'
        )
      ),
      onOpenPrint
        ? el(
            'button',
            { type: 'button', className: 'btn btn-soft btn-sm', onClick: onOpenPrint },
            '🖨 인쇄용 체크표'
          )
        : null
    ),
    visibleItems.length === 0
      ? el('div', { className: 'empty-state' }, '등록된 품목이 없습니다.')
      : el(
          'div',
          { className: 'table-wrap' },
          el(
            'table',
            { className: 'status-table' },
            el(
              'thead',
              null,
              el(
                'tr',
                null,
                el('th', null, '품목'),
                el('th', null, '구매'),
                ...members.map((m) => el('th', null, m.name)),
                el('th', null, '남음')
              )
            ),
            el(
              'tbody',
              null,
              ...visibleItems.map((it) => {
                const st = ledger.itemStats[it.id] || {
                  totalPurchasedQty: 0,
                  totalConsumedQty: 0,
                  remainingQty: 0,
                  consumedByMember: {},
                  allocatedByMember: {},
                  remainingByMember: {},
                  hasUnknownPrice: false,
                };
                const unit = it.unit || '개';
                return el(
                  'tr',
                  null,
                  el(
                    'td',
                    null,
                    `${it.emoji || '📦'} ${it.name}`,
                    st.hasUnknownPrice
                      ? el('span', { className: 'badge badge-warning', style: { marginLeft: '4px', fontSize: '10.5px' } }, '단가미정')
                      : null
                  ),
                  el('td', null, `${st.totalPurchasedQty}`),
                  ...members.map((m) => {
                    if (settings.ownershipMode === 'allocated') {
                      const a = st.allocatedByMember[m.id] || 0;
                      const r = st.remainingByMember[m.id] || 0;
                      return el(
                        'td',
                        { className: r < 0 ? 'text-danger' : '' },
                        `${r}/${a}`
                      );
                    }
                    const c = st.consumedByMember[m.id] || 0;
                    return el('td', null, `${c}`);
                  }),
                  el(
                    'td',
                    {
                      style: { fontWeight: '700' },
                      className: st.remainingQty <= (it.lowStockThreshold ?? 3) ? 'text-danger' : '',
                    },
                    `${st.remainingQty}${unit}`
                  )
                );
              })
            )
          )
        )
  );

  // 3) Purchases List + Add Purchase Button
  const sortedPurchases = [...(purchases || [])].sort(
    (a, b) =>
      String(b.date || '').localeCompare(String(a.date || '')) ||
      Number(b.createdAt || 0) - Number(a.createdAt || 0)
  );

  const purchasesCard = el(
    'section',
    { className: 'card' },
    el(
      'div',
      { className: 'card-header' },
      el('h2', { className: 'card-title' }, `구매 내역 (${sortedPurchases.length})`),
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn-primary btn-sm',
          dataset: { action: 'add-purchase' },
          onClick: () =>
            openPurchaseSheet({
              group,
              items,
              myMemberId,
              settings,
              onUpsertItem,
              onSave: async (data, meta = {}) => {
                await onAddPurchase(data);
                if (!meta.matchedExistingItem) {
                  showToast('공구 구매를 등록했습니다.');
                }
              },
            }),
        },
        '+ 구매 추가'
      )
    ),
    sortedPurchases.length === 0
      ? el('div', { className: 'empty-state' }, '아직 등록된 구매가 없습니다. 우측 상단에서 첫 공구 구매를 등록해 보세요.')
      : el(
          'div',
          null,
          ...sortedPurchases.map((p) => {
            const it = itemById.get(p.itemId) || { name: '품목', emoji: '📦', unit: '개' };
            const payer = getMember(group, p.paidBy);
            const unitPrice = p.totalQty > 0 ? p.totalPrice / p.totalQty : 0;
            const rem = ledger.purchaseRemaining[p.id];
            const remText =
              typeof rem === 'number'
                ? rem >= 0
                  ? `잔여 ${rem}${it.unit || '개'}`
                  : `초과 ${rem}${it.unit || '개'}`
                : '';

            const allocText =
              settings.ownershipMode === 'allocated' && p.allocations && Object.keys(p.allocations).length > 0
                ? Object.entries(p.allocations)
                    .filter(([, q]) => Number(q) > 0)
                    .map(([mId, q]) => `${getMember(group, mId).name} ${q}`)
                    .join(' · ')
                : '';

            return el(
              'div',
              { className: 'purchase-row' },
              el(
                'div',
                { className: 'purchase-top' },
                el(
                  'span',
                  { className: 'purchase-title tabular' },
                  `${it.emoji || '📦'} ${it.name} ${p.totalQty}${it.unit || '개'}`
                ),
                el('span', { className: 'purchase-price' }, formatKRW(p.totalPrice))
              ),
              el(
                'div',
                { className: 'purchase-sub tabular' },
                el(
                  'span',
                  null,
                  `${p.date} · 결제: ${payer.name} · 단가 ${formatKRW(unitPrice)}${remText ? ` · ${remText}` : ''}`
                )
              ),
              allocText ? el('div', { className: 'purchase-sub tabular' }, `배분: ${allocText}`) : null,
              p.note ? el('div', { className: 'purchase-sub' }, p.note) : null,
              el(
                'div',
                { className: 'purchase-actions' },
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'btn btn-sm',
                    onClick: () =>
                      openPurchaseSheet({
                        group,
                        items,
                        myMemberId,
                        settings,
                        existing: p,
                        onUpsertItem,
                        onSave: async (data, meta = {}) => {
                          await onUpdatePurchase(p.id, data);
                          if (!meta.matchedExistingItem) {
                            showToast('구매 내역을 수정했습니다.');
                          }
                        },
                      }),
                  },
                  '수정'
                ),
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'btn btn-danger-soft btn-sm',
                    onClick: async () => {
                      const ok = await openConfirmSheet({
                        title: '구매 내역 삭제',
                        message: `${p.date} ${it.name} ${p.totalQty}${it.unit || '개'} (${formatKRW(p.totalPrice)}) 구매 기록을 삭제할까요? 정산 금액이 다시 계산됩니다.`,
                        confirmLabel: '삭제',
                      });
                      if (!ok) return;
                      await onDeletePurchase(p.id);
                      showToast('구매 내역을 삭제했습니다.');
                    },
                  },
                  '삭제'
                )
              )
            );
          })
        )
  );

  // 4) Completed Settlements History
  const sortedSettlements = [...(settlements || [])].sort(
    (a, b) =>
      String(b.date || '').localeCompare(String(a.date || '')) ||
      Number(b.createdAt || 0) - Number(a.createdAt || 0)
  );

  const settlementsCard = el(
    'section',
    { className: 'card' },
    el(
      'div',
      { className: 'card-header' },
      el('h2', { className: 'card-title' }, `정산 완료 기록 (${sortedSettlements.length})`)
    ),
    sortedSettlements.length === 0
      ? el('div', { className: 'empty-state' }, '아직 완료된 송금 기록이 없습니다.')
      : el(
          'div',
          { className: 'log-list' },
          ...sortedSettlements.map((s) => {
            const fromM = getMember(group, s.fromMemberId);
            const toM = getMember(group, s.toMemberId);
            return el(
              'div',
              { className: 'log-row' },
              el(
                'div',
                { className: 'log-info' },
                el(
                  'div',
                  { className: 'log-line-1' },
                  `${fromM.name} → ${toM.name} ${formatKRW(s.amount)}`
                ),
                el(
                  'div',
                  { className: 'log-line-2' },
                  el('span', null, s.date),
                  s.note ? el('span', null, s.note) : null
                )
              ),
              el(
                'button',
                {
                  type: 'button',
                  className: 'icon-delete-btn',
                  'aria-label': '정산 기록 삭제',
                  onClick: async () => {
                    const ok = await openConfirmSheet({
                      title: '정산 완료 기록 삭제',
                      message: `${fromM.name} → ${toM.name} ${formatKRW(s.amount)} 송금 기록을 취소할까요?`,
                      confirmLabel: '삭제',
                    });
                    if (!ok) return;
                    await onDeleteSettlement(s.id);
                    showToast('정산 기록을 삭제했습니다.');
                  },
                },
                '×'
              )
            );
          })
        )
  );

  return el(
    'div',
    { className: 'form-stack' },
    redistCard,
    settlementCard,
    statusCard,
    purchasesCard,
    settlementsCard
  );
}
