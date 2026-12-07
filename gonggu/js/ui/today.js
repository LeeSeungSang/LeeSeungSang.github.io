import { formatDateKey, formatTimeHM, inferMeal } from '../engine.js';
import {
  el,
  showToast,
  openConfirmSheet,
  getMember,
  getSortedMembers,
  getSortedItems,
} from './common.js';
import { openItemEditorSheet } from './item-editor.js';

export function renderTodayTab({
  state,
  ledger,
  myMemberId,
  actorMemberId,
  onChangeActor,
  onAddLog,
  onDeleteLog,
  onUpsertItem,
  onGoToPurchases,
}) {
  const { group, items, logs } = state;
  const settings = ledger.settings;
  const todayKey = formatDateKey();
  const activeMembers = getSortedMembers(group);
  const activeItems = getSortedItems(items);

  const effectiveActorId =
    (group.members && group.members[actorMemberId] && actorMemberId) ||
    myMemberId ||
    (activeMembers[0] && activeMembers[0].id) ||
    '';

  const actorMember = getMember(group, effectiveActorId);
  const isProxy = Boolean(myMemberId && effectiveActorId && effectiveActorId !== myMemberId);

  const todayLogs = (logs || [])
    .filter((l) => l.date === todayKey)
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));

  // Member selector bar: only shown when 2+ active members (F.1)
  const actorBar =
    activeMembers.length >= 2
      ? el(
          'div',
          { className: 'actor-bar' },
          el('span', { className: 'actor-label' }, '누구 기록?'),
          el(
            'div',
            { className: 'chip-row' },
            ...activeMembers.map((m) =>
              el(
                'button',
                {
                  type: 'button',
                  className: `chip ${m.id === effectiveActorId ? 'active' : ''}`,
                  onClick: () => onChangeActor(m.id),
                },
                el('span', { className: 'member-dot', style: { background: m.color } }),
                m.id === myMemberId ? `${m.name} (나)` : m.name
              )
            )
          )
        )
      : null;

  // Item quick-log cards
  const itemCards = activeItems.map((item) => {
    const st = ledger.itemStats[item.id] || {
      totalPurchasedQty: 0,
      totalConsumedQty: 0,
      remainingQty: 0,
      consumedByMember: {},
      allocatedByMember: {},
      remainingByMember: {},
      overQuotaByMember: {},
      hasUnknownPrice: false,
    };
    const unit = item.unit || '개';
    const actorConsumed = st.consumedByMember[effectiveActorId] || 0;
    const actorTodayLogs = todayLogs.filter(
      (l) => l.itemId === item.id && l.memberId === effectiveActorId
    );
    const actorTodayQty = actorTodayLogs.reduce((s, l) => s + (Number(l.qty) || 0), 0);
    const latestTodayLog = actorTodayLogs[0] || null;
    const threshold = Number(item.lowStockThreshold ?? 3);

    const actionRow = el(
      'div',
      { className: 'item-actions' },
      el(
        'div',
        { className: 'item-today-note' },
        actorTodayQty > 0
          ? `오늘 ${isProxy ? `${actorMember.name} ` : ''}${actorTodayQty}${unit} 먹음`
          : '오늘 아직 기록 없음'
      ),
      el(
        'div',
        { className: 'item-action-btns' },
        el(
          'button',
          {
            type: 'button',
            className: 'btn-minus',
            disabled: !latestTodayLog,
            'aria-label': `${item.name} 오늘 최근 기록 1건 취소`,
            onClick: async () => {
              if (!latestTodayLog) return;
              if (myMemberId && latestTodayLog.memberId !== myMemberId) {
                const ok = await openConfirmSheet({
                  title: '다른 멤버 기록 삭제',
                  message: `${actorMember.name}님의 오늘 ${item.name} 최근 기록 1건을 삭제할까요?`,
                  confirmLabel: '삭제',
                });
                if (!ok) return;
              }
              await onDeleteLog(latestTodayLog.id);
              showToast(`${item.emoji || ''} ${item.name} 최근 기록을 삭제했습니다.`);
            },
          },
          '−'
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'btn-plus',
            'aria-label': `${item.name} 1${unit} 기록`,
            onClick: async () => {
              if (!effectiveActorId) {
                showToast('먼저 멤버를 선택해 주세요.');
                return;
              }
              const meal = settings.showMealTag ? inferMeal() : null;
              const created = await onAddLog({
                itemId: item.id,
                memberId: effectiveActorId,
                qty: 1,
                date: todayKey,
                meal,
                note: '',
                createdBy: myMemberId || effectiveActorId,
              });
              const whoPrefix = isProxy ? `${actorMember.name} ` : '';
              showToast(`${whoPrefix}${item.emoji || ''} ${item.name} +1 기록됨`, {
                undoLabel: '실행 취소',
                onUndo: async () => {
                  if (created && created.logId) {
                    await onDeleteLog(created.logId);
                    showToast('방금 기록을 취소했습니다.');
                  }
                },
              });
            },
          },
          '+1'
        )
      )
    );

    // Allocated mode card: big personal remaining quota hero (Spec B)
    if (settings.ownershipMode === 'allocated') {
      const actorAlloc = st.allocatedByMember[effectiveActorId] || 0;
      const actorRem = st.remainingByMember[effectiveActorId] || 0;
      const isOver = actorRem < 0;
      const isLowQuota = !isOver && threshold > 0 && actorAlloc > 0 && actorRem <= threshold;
      const pct = actorAlloc > 0 ? Math.max(0, Math.min(100, (actorRem / actorAlloc) * 100)) : 0;

      const badges = [];
      if (isOver) {
        badges.push(
          el('span', { className: 'badge badge-danger tabular' }, `몫 초과 ${-actorRem}${unit}`)
        );
      } else if (isLowQuota) {
        badges.push(
          el(
            'span',
            { className: 'badge badge-warning tabular' },
            `⚠ ${isProxy ? `${actorMember.name} 몫` : '내 몫'} ${actorRem}${unit}`
          )
        );
      }
      if (st.hasUnknownPrice) {
        badges.push(el('span', { className: 'badge badge-warning' }, '단가 미정'));
      }

      const memberChips = activeMembers.map((m) => {
        const mAlloc = st.allocatedByMember[m.id] || 0;
        const mRem = st.remainingByMember[m.id] || 0;
        const chipCls = ['quota-member-chip'];
        if (mRem < 0) chipCls.push('over');
        else if (mAlloc === 0 && mRem === 0) chipCls.push('muted');
        return el(
          'span',
          { className: chipCls.join(' ') },
          el('span', { className: 'member-dot', style: { background: m.color } }),
          `${m.name} ${mRem}`
        );
      });

      return el(
        'article',
        { className: 'card item-card' },
        el(
          'div',
          { className: 'item-card-top' },
          el(
            'div',
            { className: 'item-card-title-wrap' },
            el('span', { className: 'item-emoji', 'aria-hidden': 'true' }, item.emoji || '📦'),
            el('h2', { className: 'item-name' }, item.name),
            onUpsertItem
              ? el(
                  'button',
                  {
                    type: 'button',
                    className: 'inline-edit-btn',
                    'aria-label': `${item.name} 메뉴 편집`,
                    dataset: { editItem: item.id },
                    onClick: () =>
                      openItemEditorSheet({
                        existing: item,
                        items,
                        onSave: onUpsertItem,
                      }),
                  },
                  '✏️'
                )
              : null
          ),
          badges.length > 0 ? el('div', { className: 'item-badges' }, ...badges) : null
        ),
        el(
          'div',
          { className: 'quota-block' },
          el('div', { className: 'quota-label' }, isProxy ? `${actorMember.name} 남은 몫` : '내 남은 몫'),
          el(
            'div',
            { className: 'quota-big-row' },
            el('span', { className: `quota-big-num ${isOver ? 'over' : ''}` }, String(actorRem)),
            el('span', { className: 'quota-unit' }, unit),
            el('span', { className: 'quota-denom' }, `/ ${actorAlloc}`)
          ),
          el(
            'div',
            { className: 'quota-bar-row' },
            el(
              'div',
              { className: 'quota-bar-track', role: 'progressbar', 'aria-valuenow': String(Math.round(pct)), 'aria-valuemin': '0', 'aria-valuemax': '100' },
              el('div', {
                className: 'quota-bar-fill',
                style: {
                  width: `${pct}%`,
                  background: isOver ? 'var(--danger)' : actorMember.color,
                },
              })
            ),
            el('span', { className: 'quota-eaten-text' }, `(먹음 ${actorConsumed})`)
          )
        ),
        el(
          'div',
          { className: 'quota-members-row' },
          ...memberChips,
          el('span', { className: 'quota-total-text' }, `· 전체 ${st.remainingQty}/${st.totalPurchasedQty}`)
        ),
        actionRow
      );
    }

    // Pooled mode card (existing design retained)
    const isLowStock =
      threshold > 0 && st.totalPurchasedQty > 0 && st.remainingQty <= threshold;
    const isNegativeStock = st.remainingQty < 0;

    const badges = [];
    if (st.hasUnknownPrice) {
      badges.push(el('span', { className: 'badge badge-warning' }, '단가 미정'));
    }
    if (isNegativeStock) {
      badges.push(
        el('span', { className: 'badge badge-danger tabular' }, `재고 부족 ${st.remainingQty}${unit}`)
      );
    } else if (isLowStock) {
      badges.push(
        el('span', { className: 'badge badge-warning tabular' }, `⚠ 남음 ${st.remainingQty}${unit} · 주문`)
      );
    } else {
      badges.push(
        el('span', { className: 'badge badge-neutral tabular' }, `남음 ${st.remainingQty}${unit}`)
      );
    }

    const metaText = `${isProxy ? actorMember.name : '내'} 소비 ${actorConsumed}${unit} · 전체 ${st.totalConsumedQty}/${st.totalPurchasedQty}${unit}`;

    return el(
      'article',
      { className: 'card item-card' },
      el(
        'div',
        { className: 'item-card-top' },
        el(
          'div',
          { className: 'item-card-title-wrap' },
          el('span', { className: 'item-emoji', 'aria-hidden': 'true' }, item.emoji || '📦'),
          el(
            'div',
            null,
            el(
              'div',
              { className: 'item-name-inline' },
              el('h2', { className: 'item-name' }, item.name),
              onUpsertItem
                ? el(
                    'button',
                    {
                      type: 'button',
                      className: 'inline-edit-btn',
                      'aria-label': `${item.name} 메뉴 편집`,
                      dataset: { editItem: item.id },
                      onClick: () =>
                        openItemEditorSheet({
                          existing: item,
                          items,
                          onSave: onUpsertItem,
                        }),
                    },
                    '✏️'
                  )
                : null
            ),
            el('div', { className: 'item-meta' }, metaText)
          )
        ),
        el('div', { className: 'item-badges' }, ...badges)
      ),
      actionRow
    );
  });

  const noPurchaseHint =
    (state.purchases || []).length === 0
      ? el(
          'div',
          { className: 'card', style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' } },
          el('span', { className: 'muted-text' }, '아직 등록된 공구 구매가 없습니다.'),
          el(
            'button',
            { type: 'button', className: 'btn btn-soft btn-sm', onClick: onGoToPurchases },
            '구매 추가'
          )
        )
      : null;

  // Today's compact log feed (F.2)
  const itemById = new Map((items || []).map((it) => [it.id, it]));
  const todayMonthDay = `${Number(todayKey.slice(5, 7))}/${Number(todayKey.slice(8, 10))}`;
  const todayTotalCount = todayLogs.reduce((sum, l) => sum + (Number(l.qty) || 0), 0);

  const feedCard = el(
    'section',
    { className: 'card' },
    el(
      'div',
      { className: 'card-header' },
      el('h2', { className: 'card-title' }, `오늘 기록 (${todayMonthDay})`),
      el('span', { className: 'badge badge-neutral tabular' }, `총 ${todayTotalCount}`)
    ),
    todayLogs.length === 0
      ? el('div', { className: 'empty-state' }, '오늘 먹은 기록이 아직 없습니다. 위 +1 버튼으로 바로 기록해 보세요.')
      : el(
          'div',
          { className: 'log-list' },
          ...todayLogs.map((log) => {
            const it = itemById.get(log.itemId) || { name: '삭제된 품목', emoji: '📦', unit: '개' };
            const m = getMember(group, log.memberId);
            const creator =
              log.createdBy && log.createdBy !== log.memberId
                ? getMember(group, log.createdBy)
                : null;

            const metaParts = [formatTimeHM(log.createdAt)];
            if (settings.showMealTag && log.meal) metaParts.push(log.meal);
            if (creator) metaParts.push(`입력: ${creator.name}`);
            if (log.note) metaParts.push(log.note);

            return el(
              'div',
              { className: 'log-row' },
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
                el('div', { className: 'log-line-2' }, metaParts.filter(Boolean).join(' · '))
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
                        message: `${m.name}님의 ${it.name} ×${log.qty} 기록을 삭제할까요?`,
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

  return el(
    'div',
    { className: 'form-stack' },
    actorBar,
    ...(itemCards.length > 0
      ? itemCards
      : [el('div', { className: 'card empty-state' }, '활성 품목이 없습니다. 그룹 탭에서 품목을 추가하세요.')]),
    noPurchaseHint,
    feedCard
  );
}
