import {
  MEAL_OPTIONS,
  computeMonthSummary,
  formatDateKey,
  formatTimeHM,
  inferMeal,
} from '../engine.js';
import {
  el,
  openSheet,
  openConfirmSheet,
  showToast,
  getMember,
  getSortedMembers,
  getSortedItems,
} from './common.js';

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

function formatKoreanDayHeader(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const wd = WEEKDAYS[dt.getDay()] || '';
  return `${m}월 ${d}일 (${wd}) 기록`;
}

function openRetroactiveLogSheet({
  dateStr,
  group,
  items,
  myMemberId,
  defaultItemId,
  showMealTag,
  onAddLog,
}) {
  const activeMembers = getSortedMembers(group);
  const activeItems = getSortedItems(items);
  if (activeItems.length === 0 || activeMembers.length === 0) {
    showToast('품목과 멤버가 먼저 필요합니다.');
    return;
  }

  const itemSelect = el(
    'select',
    { className: 'select' },
    ...activeItems.map((it) =>
      el(
        'option',
        { value: it.id, selected: it.id === defaultItemId },
        `${it.emoji || '📦'} ${it.name} (${it.unit || '개'})`
      )
    )
  );

  const memberSelect = el(
    'select',
    { className: 'select' },
    ...activeMembers.map((m) =>
      el('option', { value: m.id, selected: m.id === myMemberId }, m.name)
    )
  );

  const qtyInput = el('input', {
    className: 'input',
    type: 'number',
    min: '1',
    max: '99',
    step: '1',
    value: '1',
  });

  const mealSelect = el(
    'select',
    { className: 'select' },
    el('option', { value: '' }, '선택 안 함'),
    ...MEAL_OPTIONS.map((ml) =>
      el('option', { value: ml, selected: showMealTag && ml === inferMeal() }, ml)
    )
  );

  const noteInput = el('input', {
    className: 'input',
    type: 'text',
    placeholder: '메모 (선택)',
    maxlength: '100',
  });

  let sheetRef = null;

  const submitForm = async () => {
    const qty = Number(qtyInput.value);
    if (!Number.isFinite(qty) || qty <= 0) {
      showToast('수량은 1 이상이어야 합니다.');
      return;
    }
    const chosenMember = memberSelect.value;
    await onAddLog({
      itemId: itemSelect.value,
      memberId: chosenMember,
      qty: Math.round(qty),
      date: dateStr,
      meal: showMealTag ? mealSelect.value || null : null,
      note: noteInput.value.trim(),
      createdBy: myMemberId || chosenMember,
    });
    if (sheetRef) sheetRef.close();
    showToast(`${dateStr} 기록을 추가했습니다.`);
  };

  const body = el(
    'form',
    {
      className: 'form-stack',
      onSubmit: (e) => {
        e.preventDefault();
        submitForm();
      },
    },
    el('div', { className: 'field' }, el('label', { className: 'field-label' }, '품목'), itemSelect),
    el(
      'div',
      { className: 'form-grid-2' },
      el('div', { className: 'field' }, el('label', { className: 'field-label' }, '먹은 사람'), memberSelect),
      el('div', { className: 'field' }, el('label', { className: 'field-label' }, '수량'), qtyInput)
    ),
    showMealTag
      ? el('div', { className: 'field' }, el('label', { className: 'field-label' }, '끼니'), mealSelect)
      : null,
    el('div', { className: 'field' }, el('label', { className: 'field-label' }, '메모'), noteInput)
  );

  sheetRef = openSheet({
    title: `${dateStr} 기록 추가`,
    bodyEl: body,
    footerEl: [
      el('button', { type: 'button', className: 'btn', onClick: () => sheetRef && sheetRef.close() }, '취소'),
      el('button', { type: 'button', className: 'btn btn-primary', onClick: submitForm }, '저장'),
    ],
  });
}

export function renderCalendarTab({
  state,
  ledger,
  myMemberId,
  calState,
  onUpdateCalState,
  onAddLog,
  onDeleteLog,
}) {
  const { group, items, logs } = state;
  const settings = ledger.settings;
  const todayKey = formatDateKey();

  const { year, month, selectedDate, itemFilterId } = calState;
  const { byDay, memberItemTotals } = computeMonthSummary({
    logs,
    year,
    month,
    itemFilterId,
  });

  const activeItems = getSortedItems(items);
  const allItems = getSortedItems(items, { includeArchived: true });
  const itemById = new Map(allItems.map((it) => [it.id, it]));

  const shiftMonth = (delta) => {
    const dt = new Date(year, month - 1 + delta, 1);
    const ny = dt.getFullYear();
    const nm = dt.getMonth() + 1;
    const firstKey = `${ny}-${String(nm).padStart(2, '0')}-01`;
    const isCurrentMonth =
      ny === Number(todayKey.slice(0, 4)) && nm === Number(todayKey.slice(5, 7));
    onUpdateCalState({
      year: ny,
      month: nm,
      selectedDate: isCurrentMonth ? todayKey : firstKey,
    });
  };

  // Month header
  const headerBar = el(
    'div',
    { className: 'cal-header' },
    el(
      'div',
      { className: 'cal-nav' },
      el(
        'button',
        { type: 'button', className: 'btn btn-sm', 'aria-label': '이전 달', onClick: () => shiftMonth(-1) },
        '‹'
      ),
      el('h2', { className: 'cal-month-title' }, `${year}년 ${month}월`),
      el(
        'button',
        { type: 'button', className: 'btn btn-sm', 'aria-label': '다음 달', onClick: () => shiftMonth(1) },
        '›'
      )
    ),
    el(
      'button',
      {
        type: 'button',
        className: 'btn btn-soft btn-sm',
        onClick: () =>
          onUpdateCalState({
            year: Number(todayKey.slice(0, 4)),
            month: Number(todayKey.slice(5, 7)),
            selectedDate: todayKey,
          }),
      },
      '오늘'
    )
  );

  // Item filter chips
  const filterRow = el(
    'div',
    { className: 'chip-row', style: { marginTop: '8px' } },
    el(
      'button',
      {
        type: 'button',
        className: `chip ${itemFilterId === 'all' ? 'active' : ''}`,
        onClick: () => onUpdateCalState({ itemFilterId: 'all' }),
      },
      '전체'
    ),
    ...activeItems.map((it) =>
      el(
        'button',
        {
          type: 'button',
          className: `chip ${itemFilterId === it.id ? 'active' : ''}`,
          onClick: () => onUpdateCalState({ itemFilterId: it.id }),
        },
        `${it.emoji || '📦'} ${it.name}`
      )
    )
  );

  // Calendar grid cells
  const firstDow = new Date(year, month - 1, 1).getDay();
  const daysInMonth = new Date(year, month, 0).getDate();
  const cells = [];

  for (let i = 0; i < firstDow; i++) {
    cells.push(el('div', { className: 'cal-cell empty', 'aria-hidden': 'true' }));
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const dateKey = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const dow = (firstDow + day - 1) % 7;
    const info = byDay[dateKey];
    const classes = ['cal-cell'];
    if (dow === 0) classes.push('sun');
    if (dow === 6) classes.push('sat');
    if (dateKey === todayKey) classes.push('today');
    if (dateKey === selectedDate) classes.push('selected');

    const dots = info
      ? info.memberIds.slice(0, 4).map((mId) => {
          const m = getMember(group, mId);
          return el('span', { className: 'cal-dot', style: { background: m.color } });
        })
      : [];

    cells.push(
      el(
        'button',
        {
          type: 'button',
          className: classes.join(' '),
          'aria-pressed': dateKey === selectedDate ? 'true' : 'false',
          onClick: () => onUpdateCalState({ selectedDate: dateKey }),
        },
        el('span', { className: 'cal-day-num' }, String(day)),
        dots.length > 0 ? el('span', { className: 'cal-dots' }, ...dots) : null,
        info && info.totalQty > 0 ? el('span', { className: 'cal-count' }, String(info.totalQty)) : null
      )
    );
  }

  // Bottom one-line monthly per-member per-item summary (Spec Section 2)
  const membersForSummary = getSortedMembers(group, { includeInactive: true }).filter(
    (m) => m.active !== false || memberItemTotals[m.id]
  );
  const memberParts = membersForSummary
    .map((m) => {
      const mTotals = memberItemTotals[m.id] || {};
      const itemParts = allItems
        .map((it) => {
          const cnt = mTotals[it.id] || 0;
          return cnt > 0 ? `${it.emoji || it.name}${cnt}` : null;
        })
        .filter(Boolean);
      if (itemParts.length === 0) return null;
      return `${m.name} ${itemParts.join(' ')}`;
    })
    .filter(Boolean);

  const summaryText =
    memberParts.length > 0
      ? `${month}월 · ${memberParts.join(' · ')}`
      : `${month}월 소비 기록이 아직 없습니다.`;

  const summaryBar = el('div', { className: 'month-summary-bar', style: { marginTop: '10px' } }, summaryText);

  const calendarCard = el(
    'section',
    { className: 'card' },
    headerBar,
    filterRow,
    el(
      'div',
      { className: 'cal-weekdays' },
      ...WEEKDAYS.map((w, idx) =>
        el('div', { className: idx === 0 ? 'sun' : idx === 6 ? 'sat' : '' }, w)
      )
    ),
    el('div', { className: 'cal-grid' }, ...cells),
    summaryBar
  );

  // Selected day inline detail panel
  const selectedLogs = (byDay[selectedDate] && byDay[selectedDate].logs) || [];

  const detailCard = el(
    'section',
    { className: 'card' },
    el(
      'div',
      { className: 'card-header' },
      el('h3', { className: 'card-title' }, formatKoreanDayHeader(selectedDate)),
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn-soft btn-sm',
          onClick: () =>
            openRetroactiveLogSheet({
              dateStr: selectedDate,
              group,
              items,
              myMemberId,
              defaultItemId: itemFilterId !== 'all' ? itemFilterId : activeItems[0] && activeItems[0].id,
              showMealTag: settings.showMealTag,
              onAddLog,
            }),
        },
        '+ 기록 추가'
      )
    ),
    selectedLogs.length === 0
      ? el('div', { className: 'empty-state' }, '이 날짜에 기록이 없습니다.')
      : el(
          'div',
          { className: 'log-list' },
          ...selectedLogs.map((log) => {
            const it = itemById.get(log.itemId) || { name: '삭제된 품목', emoji: '📦', unit: '개' };
            const m = getMember(group, log.memberId);
            const creator =
              log.createdBy && log.createdBy !== log.memberId
                ? getMember(group, log.createdBy)
                : null;
            return el(
              'div',
              { className: 'log-row' },
              el(
                'div',
                { className: 'log-main' },
                el('span', { className: 'log-time' }, formatTimeHM(log.createdAt)),
                el(
                  'div',
                  { className: 'log-info' },
                  el(
                    'div',
                    { className: 'log-line-1' },
                    `${it.emoji || '📦'} ${it.name} ×${log.qty}`,
                    el('span', { className: 'member-dot', style: { background: m.color } }),
                    el('span', null, m.name)
                  ),
                  el(
                    'div',
                    { className: 'log-line-2' },
                    settings.showMealTag && log.meal ? el('span', null, log.meal) : null,
                    creator ? el('span', null, `입력: ${creator.name}`) : null,
                    log.note ? el('span', null, log.note) : null
                  )
                )
              ),
              el(
                'button',
                {
                  type: 'button',
                  className: 'icon-delete-btn',
                  'aria-label': '기록 삭제',
                  onClick: async () => {
                    if (myMemberId && log.memberId !== myMemberId) {
                      const ok = await openConfirmSheet({
                        title: '다른 멤버 기록 삭제',
                        message: `${m.name}님의 ${log.date} ${it.name} ×${log.qty} 기록을 삭제할까요?`,
                        confirmLabel: '삭제',
                      });
                      if (!ok) return;
                    }
                    await onDeleteLog(log.id);
                    showToast('기록을 삭제했습니다.');
                  },
                },
                '×'
              )
            );
          })
        )
  );

  return el('div', { className: 'form-stack' }, calendarCard, detailCard);
}
