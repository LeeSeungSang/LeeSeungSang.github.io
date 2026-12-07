import { buildPrintSheet, defaultPrintLabel, formatDateKey } from '../engine.js';
import { el, getSortedItems, getSortedMembers } from './common.js';

const PRINT_LABELS_KEY = 'gonggu_v1_print_labels';

function loadSavedLabels(groupId) {
  try {
    const raw = localStorage.getItem(PRINT_LABELS_KEY);
    const all = raw ? JSON.parse(raw) : {};
    return (all && all[groupId] && typeof all[groupId] === 'object') ? { ...all[groupId] } : {};
  } catch {
    return {};
  }
}

function saveLabel(groupId, itemId, value) {
  try {
    const raw = localStorage.getItem(PRINT_LABELS_KEY);
    const all = raw ? JSON.parse(raw) : {};
    if (!all[groupId] || typeof all[groupId] !== 'object') all[groupId] = {};
    const trimmed = String(value || '').trim();
    if (trimmed) {
      all[groupId][itemId] = Array.from(trimmed).slice(0, 4).join('');
    } else {
      delete all[groupId][itemId];
    }
    localStorage.setItem(PRINT_LABELS_KEY, JSON.stringify(all));
  } catch {
    // ignore storage errors
  }
}

function formatSummaryPart(s, basis) {
  if (basis === 'remaining' && s.over > 0) {
    return `${s.label} 초과 ${s.over}`;
  }
  return `${s.label} ${s.count}`;
}

function renderPaperNode({ group, items, ledger, printState, labels }) {
  const maxCells = printState.size === 'normal' ? 27 : 38;
  const sheet = buildPrintSheet(
    { group, items, ledger },
    {
      basis: printState.basis,
      memberIds: printState.memberIds,
      itemIds: printState.itemIds,
      labels,
      maxCellsPerColumn: maxCells,
    }
  );

  const todayStr = formatDateKey();
  const basisLabel = printState.basis === 'allocated' ? '배분 전체' : '남은 몫';

  const blockEls = sheet.blocks.map((block) => {
    const summaryText = block.summary
      .map((s) => formatSummaryPart(s, printState.basis))
      .join(' · ');

    const colEls = block.columns.map((col, idx) =>
      el(
        'div',
        { className: `print-col ${idx > 0 ? 'print-col-adjacent' : ''}` },
        el('div', { className: 'print-col-head' }, col.label),
        el(
          'div',
          { className: 'print-col-cells' },
          ...col.cells.map((cell) =>
            el(
              'div',
              { className: `print-cell ${cell.preStruck ? 'pre-struck' : ''}` },
              el('span', { className: 'print-cell-num' }, String(cell.index)),
              el('span', { className: 'print-cell-box', 'aria-hidden': 'true' }),
              el('span', { className: 'print-cell-label' }, col.label)
            )
          )
        )
      )
    );

    return el(
      'div',
      { className: 'print-block' },
      el(
        'div',
        { className: 'print-block-head' },
        block.color
          ? el('span', { className: 'print-member-dot', style: { background: block.color } })
          : null,
        el('span', { className: 'print-member-name' }, block.name),
        summaryText ? el('span', { className: 'print-member-summary' }, `(${summaryText})`) : null
      ),
      colEls.length > 0
        ? el('div', { className: 'print-cols' }, ...colEls)
        : el('div', { className: 'print-empty-block' }, '출력할 칸 없음')
    );
  });

  return el(
    'div',
    { className: `print-paper size-${printState.size}` },
    el(
      'div',
      { className: 'print-paper-header' },
      el(
        'div',
        { className: 'print-paper-title' },
        `${group.name || '공구 장부'} · 체크표 (${todayStr} 출력)`
      ),
      el('div', { className: 'print-paper-meta' }, basisLabel)
    ),
    blockEls.length > 0
      ? el('div', { className: 'print-blocks' }, ...blockEls)
      : el('div', { className: 'print-empty-sheet' }, '표시할 사람 또는 품목을 하나 이상 선택해 주세요.'),
    el('div', { className: 'print-paper-footer' }, '먹을 때마다 한 칸씩 지우세요')
  );
}

export function renderPrintTab({
  groupId,
  state,
  ledger,
  printState,
  onUpdatePrintState,
  onBack,
}) {
  const { group, items } = state;
  const activeMembers = getSortedMembers(group);
  const activeItems = getSortedItems(items);
  const isPooled = ledger.settings.ownershipMode === 'pooled';

  // Ensure selections default to all active members & items on first open
  const validMemberIds = activeMembers.map((m) => m.id);
  const validItemIds = activeItems.map((it) => it.id);

  const selectedMemberIds = Array.isArray(printState.memberIds)
    ? printState.memberIds.filter((id) => validMemberIds.includes(id))
    : validMemberIds;

  const selectedItemIds = Array.isArray(printState.itemIds)
    ? printState.itemIds.filter((id) => validItemIds.includes(id))
    : validItemIds;

  const effectiveState = {
    basis: printState.basis === 'allocated' ? 'allocated' : 'remaining',
    size: printState.size === 'normal' ? 'normal' : 'small',
    memberIds: selectedMemberIds,
    itemIds: selectedItemIds,
  };

  const labels = loadSavedLabels(groupId);
  const previewMount = el('div', { className: 'print-preview-inner' });

  const refreshPreview = () => {
    previewMount.replaceChildren(
      renderPaperNode({
        group,
        items,
        ledger,
        printState: effectiveState,
        labels,
      })
    );
  };

  refreshPreview();

  const segmented = (options, currentValue, onChange) =>
    el(
      'div',
      { className: 'segmented', role: 'radiogroup' },
      ...options.map((opt) =>
        el(
          'button',
          {
            type: 'button',
            className: `segmented-btn ${opt.value === currentValue ? 'active' : ''}`,
            'aria-pressed': opt.value === currentValue ? 'true' : 'false',
            onClick: () => {
              if (opt.value !== currentValue) onChange(opt.value);
            },
          },
          opt.label
        )
      )
    );

  // Top bar (screen-only)
  const topBar = el(
    'header',
    { className: 'print-topbar no-print' },
    el(
      'button',
      { type: 'button', className: 'btn btn-sm', onClick: onBack },
      '← 돌아가기'
    ),
    el('h1', { className: 'print-topbar-title' }, '인쇄용 체크표'),
    el(
      'button',
      {
        type: 'button',
        className: 'btn btn-primary btn-sm',
        onClick: () => window.print(),
      },
      '🖨 인쇄'
    )
  );

  // Member selector section (allocated only)
  const membersSection = !isPooled
    ? el(
        'div',
        { className: 'setting-row' },
        el('div', { className: 'setting-title' }, '사람'),
        el(
          'div',
          { className: 'print-check-grid' },
          ...activeMembers.map((m) => {
            const checked = selectedMemberIds.includes(m.id);
            return el(
              'label',
              { className: `print-check-pill ${checked ? 'checked' : ''}` },
              el('input', {
                type: 'checkbox',
                checked,
                onChange: (e) => {
                  const next = e.target.checked
                    ? [...selectedMemberIds, m.id]
                    : selectedMemberIds.filter((id) => id !== m.id);
                  onUpdatePrintState({ memberIds: next });
                },
              }),
              el('span', { className: 'member-dot', style: { background: m.color } }),
              el('span', null, m.name)
            );
          })
        )
      )
    : null;

  // Items + custom short label inputs (persisted to localStorage only)
  const itemsSection = el(
    'div',
    { className: 'setting-row' },
    el('div', { className: 'setting-title' }, '품목 및 칸 짧은 이름 (최대 4자)'),
    el(
      'div',
      { className: 'print-item-options' },
      ...activeItems.map((it) => {
        const checked = selectedItemIds.includes(it.id);
        const placeholder = defaultPrintLabel(it.name);
        const curLabel = labels[it.id] || '';
        return el(
          'div',
          { className: 'print-item-opt-row' },
          el(
            'label',
            { className: 'print-item-opt-check' },
            el('input', {
              type: 'checkbox',
              checked,
              onChange: (e) => {
                const next = e.target.checked
                  ? [...selectedItemIds, it.id]
                  : selectedItemIds.filter((id) => id !== it.id);
                onUpdatePrintState({ itemIds: next });
              },
            }),
            el('span', null, `${it.emoji || '📦'} ${it.name}`)
          ),
          el('input', {
            className: 'input print-short-input',
            type: 'text',
            maxlength: '4',
            placeholder,
            value: curLabel,
            'aria-label': `${it.name} 칸 짧은 이름`,
            onInput: (e) => {
              const val = e.target.value;
              labels[it.id] = val;
              saveLabel(groupId, it.id, val);
              refreshPreview();
            },
          })
        );
      })
    )
  );

  // Options panel card (screen-only)
  const optionsPanel = el(
    'aside',
    { className: 'card print-options no-print' },
    isPooled
      ? el(
          'div',
          { className: 'print-pooled-note' },
          '같이 먹기 모드라 사람별로 나누지 않고 공동 칸으로 찍어요.'
        )
      : null,
    el(
      'div',
      { className: 'setting-row' },
      el('div', { className: 'setting-title' }, '기준'),
      el(
        'div',
        { className: 'setting-desc' },
        effectiveState.basis === 'remaining'
          ? '지금 남아 있는 개수만큼만 깔끔하게 칸을 만듭니다.'
          : '전체 배분 칸을 만들고, 이미 먹은 앞 칸은 회색 사선으로 미리 지워 둡니다.'
      ),
      segmented(
        [
          { value: 'remaining', label: '남은 몫' },
          { value: 'allocated', label: '배분 전체' },
        ],
        effectiveState.basis,
        (val) => onUpdatePrintState({ basis: val })
      )
    ),
    membersSection,
    itemsSection,
    el(
      'div',
      { className: 'setting-row' },
      el('div', { className: 'setting-title' }, '칸 크기'),
      segmented(
        [
          { value: 'small', label: '작게 (6.5mm)' },
          { value: 'normal', label: '보통 (9mm)' },
        ],
        effectiveState.size,
        (val) => onUpdatePrintState({ size: val })
      )
    ),
    el(
      'div',
      { className: 'setting-row' },
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn-primary btn-block',
          onClick: () => window.print(),
        },
        '🖨 인쇄하기'
      ),
      el(
        'p',
        { className: 'field-hint', style: { marginTop: '4px' } },
        '카카오톡 안 브라우저에서는 인쇄가 안 될 수 있어요. Chrome/Safari로 여세요. PC에서 인쇄하는 것이 가장 정확해요.'
      )
    )
  );

  // Preview section
  const previewSection = el(
    'section',
    { className: 'print-preview-area', 'aria-label': '인쇄 미리보기' },
    el('div', { className: 'section-label no-print' }, '인쇄 미리보기 (A4 기준)'),
    el('div', { className: 'print-preview-scroll' }, previewMount)
  );

  return el(
    'div',
    { className: 'print-page' },
    topBar,
    el('div', { className: 'print-workspace' }, optionsPanel, previewSection)
  );
}
