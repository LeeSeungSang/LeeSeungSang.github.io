import {
  QUICK_EMOJIS,
  findDuplicateActiveItem,
  normalizeItemEmoji,
} from '../engine.js';
import { el, openSheet, showToast } from './common.js';

/**
 * Horizontal scrollable quick-emoji chip strip bound to an emoji text input.
 * Shared between Purchase Form ("+ 새 메뉴") and the Menu Editor Sheet.
 */
export function buildQuickEmojiStrip(emojiInput, onPick = null) {
  const buttons = [];

  const syncActive = () => {
    const cur = normalizeItemEmoji(emojiInput.value);
    for (const { emoji, btn } of buttons) {
      btn.classList.toggle('active', Boolean(emojiInput.value.trim()) && cur === emoji);
    }
  };

  const row = el(
    'div',
    { className: 'emoji-chip-row', role: 'group', 'aria-label': '빠른 이모지 선택' },
    ...QUICK_EMOJIS.map((emoji) => {
      const btn = el(
        'button',
        {
          type: 'button',
          className: 'emoji-chip',
          'aria-label': `이모지 ${emoji}`,
          onClick: () => {
            emojiInput.value = emoji;
            syncActive();
            if (onPick) onPick(emoji);
          },
        },
        emoji
      );
      buttons.push({ emoji, btn });
      return btn;
    })
  );

  emojiInput.addEventListener('input', syncActive);
  syncActive();

  return { row, syncActive };
}

/**
 * Shared Menu(Item) Editor Sheet used in Today tab, Purchase Form, and Group tab.
 */
export function openItemEditorSheet({
  existing = null,
  items = [],
  onSave,
  onAfterSave = null,
}) {
  const emojiInput = el('input', {
    className: 'input emoji-input',
    type: 'text',
    placeholder: '📦',
    value: existing ? existing.emoji || '📦' : '📦',
    'aria-label': '메뉴 이모지',
  });
  const nameInput = el('input', {
    className: 'input',
    type: 'text',
    maxlength: '20',
    placeholder: '예: 햇반, 계란, 라면',
    value: existing ? existing.name : '',
  });
  const unitInput = el('input', {
    className: 'input',
    type: 'text',
    maxlength: '8',
    placeholder: '개',
    value: existing ? existing.unit || '개' : '개',
  });
  const thresholdInput = el('input', {
    className: 'input tabular',
    type: 'number',
    min: '0',
    max: '999',
    value: String(existing ? existing.lowStockThreshold ?? 3 : 3),
  });
  const packQtyInput = el('input', {
    className: 'input tabular',
    type: 'number',
    min: '1',
    max: '1000',
    value: String(existing ? existing.defaultPackQty || 10 : 10),
  });

  const { row: emojiRow } = buildQuickEmojiStrip(emojiInput);

  let sheetRef = null;
  const submit = async () => {
    const cleanName = nameInput.value.trim().slice(0, 20);
    if (!cleanName) {
      showToast('메뉴 이름을 입력해 주세요.');
      nameInput.focus();
      return;
    }

    const dup = findDuplicateActiveItem(items, cleanName, existing ? existing.id : null);
    if (dup) {
      showToast(`'${dup.name}' 메뉴가 이미 있어요.`);
      nameInput.focus();
      return;
    }

    const payload = {
      ...(existing
        ? {
            id: existing.id,
            sortOrder: existing.sortOrder,
            archived: existing.archived,
            createdAt: existing.createdAt,
          }
        : {}),
      emoji: normalizeItemEmoji(emojiInput.value),
      name: cleanName,
      unit: unitInput.value.trim().slice(0, 8) || '개',
      lowStockThreshold: Math.max(0, Math.round(Number(thresholdInput.value) || 0)),
      defaultPackQty: Math.max(1, Math.round(Number(packQtyInput.value) || 10)),
    };

    try {
      const res = await onSave(payload);
      if (sheetRef) sheetRef.close();
      showToast(existing ? '메뉴를 수정했습니다.' : '메뉴를 추가했습니다.');
      if (onAfterSave) onAfterSave({ ...payload, id: (res && res.itemId) || payload.id });
    } catch {
      showToast('메뉴 저장에 실패했습니다. 다시 시도해 주세요.');
    }
  };

  const archiveBtn = existing
    ? el(
        'button',
        {
          type: 'button',
          className: `btn btn-block ${existing.archived ? 'btn-soft' : 'btn-danger-soft'}`,
          onClick: async () => {
            try {
              const updated = { ...existing, archived: !existing.archived };
              await onSave(updated);
              if (sheetRef) sheetRef.close();
              showToast(
                existing.archived
                  ? `${existing.name} 메뉴를 복구했습니다.`
                  : `${existing.name} 메뉴를 보관했습니다.`
              );
              if (onAfterSave) onAfterSave(updated);
            } catch {
              showToast('처리에 실패했습니다. 다시 시도해 주세요.');
            }
          },
        },
        existing.archived ? '메뉴 복구하기' : '메뉴 보관하기 (오늘 탭에서 숨김)'
      )
    : null;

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
      el('label', { className: 'field-label' }, '메뉴 이름 및 이모지'),
      el(
        'div',
        { className: 'menu-input-row' },
        emojiInput,
        nameInput,
        unitInput
      ),
      emojiRow
    ),
    el(
      'div',
      { className: 'form-grid-2' },
      el('div', { className: 'field' }, el('label', { className: 'field-label' }, '부족 알림 기준'), thresholdInput),
      el('div', { className: 'field' }, el('label', { className: 'field-label' }, '기본 구매 수량'), packQtyInput)
    ),
    el('p', { className: 'field-hint' }, '부족 알림 기준을 0으로 설정하면 경고 배지를 끕니다.'),
    existing
      ? el('p', { className: 'field-hint' }, '이름을 바꿔도 지난 기록은 그대로 유지돼요.')
      : null,
    archiveBtn ? el('hr', { style: { border: 'none', borderTop: '1px solid var(--border)', margin: '2px 0' } }) : null,
    archiveBtn
  );

  sheetRef = openSheet({
    title: existing ? '메뉴 편집' : '새 메뉴 추가',
    bodyEl: body,
    footerEl: [
      el('button', { type: 'button', className: 'btn', onClick: () => sheetRef && sheetRef.close() }, '취소'),
      el('button', { type: 'button', className: 'btn btn-primary', onClick: submit }, '저장'),
    ],
  });
}
