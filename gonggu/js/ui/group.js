import {
  el,
  openSheet,
  openConfirmSheet,
  showToast,
  copyToClipboard,
  getSortedMembers,
  getSortedItems,
} from './common.js';

const QR_CDN_URL = 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/+esm';

function buildShareUrl(groupId) {
  const base = `${window.location.origin}${window.location.pathname}`;
  return groupId === 'demo' ? `${base}#demo` : `${base}#g=${groupId}`;
}

async function openQrSheet(url) {
  const qrBox = el(
    'div',
    { className: 'qr-box' },
    el('p', { className: 'muted-text', style: { margin: 0 } }, 'QR 코드를 불러오는 중…')
  );

  const sheet = openSheet({
    title: '공구방 QR 초대',
    bodyEl: el(
      'div',
      { className: 'form-stack' },
      qrBox,
      el('div', { className: 'url-box' }, url)
    ),
    footerEl: [
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn-primary',
          onClick: async () => {
            const ok = await copyToClipboard(url);
            showToast(ok ? '초대 링크를 복사했습니다.' : '복사에 실패했습니다.');
          },
        },
        '링크 복사'
      ),
      el('button', { type: 'button', className: 'btn', onClick: () => sheet.close() }, '닫기'),
    ],
  });

  // Lazy-load qrcode-generator ONLY when QR button is clicked
  try {
    const mod = await import(QR_CDN_URL);
    const qrcode = mod.default || mod;
    const qr = qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    const svgMarkup = qr.createSvgTag({ cellSize: 5, margin: 2, scalable: true });
    const wrap = el('div', { className: 'qr-svg-wrap' });
    wrap.innerHTML = svgMarkup;
    qrBox.replaceChildren(
      wrap,
      el('p', { className: 'muted-text', style: { margin: 0, textAlign: 'center' } }, '친구가 카메라로 스캔하면 바로 입장할 수 있습니다.')
    );
  } catch {
    qrBox.replaceChildren(
      el(
        'p',
        { className: 'muted-text', style: { margin: '12px 0', textAlign: 'center' } },
        'QR 생성기를 불러오지 못했습니다. 아래 링크 복사를 사용하세요.'
      )
    );
  }
}

function openMemberEditSheet({ member, activeCount, onUpdateMember }) {
  const nameInput = el('input', {
    className: 'input',
    type: 'text',
    maxlength: '20',
    placeholder: member.name,
    value: member.name,
  });

  let sheetRef = null;
  const saveName = async () => {
    const val = nameInput.value.trim();
    if (!val) {
      showToast('이름을 입력해 주세요.');
      return;
    }
    await onUpdateMember(member.id, { name: val });
    if (sheetRef) sheetRef.close();
    showToast('이름을 변경했습니다.');
  };

  const toggleActive = async () => {
    const nextActive = member.active === false;
    if (!nextActive && activeCount <= 1) {
      showToast('최소 1명의 활성 멤버가 필요합니다.');
      return;
    }
    await onUpdateMember(member.id, { active: nextActive });
    if (sheetRef) sheetRef.close();
    showToast(nextActive ? `${member.name}님을 다시 활성화했습니다.` : `${member.name}님을 숨겼습니다.`);
  };

  const body = el(
    'form',
    {
      className: 'form-stack',
      onSubmit: (e) => {
        e.preventDefault();
        saveName();
      },
    },
    el('div', { className: 'field' }, el('label', { className: 'field-label' }, '멤버 이름'), nameInput),
    el('hr', { style: { border: 'none', borderTop: '1px solid var(--border)', margin: '2px 0' } }),
    el(
      'button',
      {
        type: 'button',
        className: `btn btn-block ${member.active === false ? 'btn-soft' : 'btn-danger-soft'}`,
        onClick: toggleActive,
      },
      member.active === false ? '이 멤버 다시 활성화하기' : '이 멤버 숨기기 (과거 기록은 유지)'
    )
  );

  sheetRef = openSheet({
    title: '멤버 편집',
    bodyEl: body,
    footerEl: [
      el('button', { type: 'button', className: 'btn', onClick: () => sheetRef && sheetRef.close() }, '취소'),
      el('button', { type: 'button', className: 'btn btn-primary', onClick: saveName }, '저장'),
    ],
  });
}

function openItemSheet({ existing = null, onSave }) {
  const emojiInput = el('input', {
    className: 'input',
    type: 'text',
    maxlength: '4',
    placeholder: '🍚',
    value: existing ? existing.emoji || '📦' : '📦',
  });
  const nameInput = el('input', {
    className: 'input',
    type: 'text',
    maxlength: '40',
    placeholder: '예: 계란, 단백질 셰이크',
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

  let sheetRef = null;
  const submit = async () => {
    const name = nameInput.value.trim();
    if (!name) {
      showToast('품목 이름을 입력해 주세요.');
      return;
    }
    await onSave({
      ...(existing
        ? {
            id: existing.id,
            sortOrder: existing.sortOrder,
            archived: existing.archived,
            createdAt: existing.createdAt,
          }
        : {}),
      emoji: emojiInput.value.trim() || '📦',
      name,
      unit: unitInput.value.trim() || '개',
      lowStockThreshold: Math.max(0, Math.round(Number(thresholdInput.value) || 0)),
      defaultPackQty: Math.max(1, Math.round(Number(packQtyInput.value) || 10)),
    });
    if (sheetRef) sheetRef.close();
    showToast(existing ? '품목을 수정했습니다.' : '품목을 추가했습니다.');
  };

  const archiveBtn = existing
    ? el(
        'button',
        {
          type: 'button',
          className: `btn btn-block ${existing.archived ? 'btn-soft' : 'btn-danger-soft'}`,
          onClick: async () => {
            await onSave({ ...existing, archived: !existing.archived });
            if (sheetRef) sheetRef.close();
            showToast(existing.archived ? `${existing.name}을(를) 복구했습니다.` : `${existing.name}을(를) 보관했습니다.`);
          },
        },
        existing.archived ? '품목 복구하기' : '품목 보관하기 (오늘 탭에서 숨김)'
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
      { className: 'form-grid-2' },
      el('div', { className: 'field' }, el('label', { className: 'field-label' }, '이모지'), emojiInput),
      el('div', { className: 'field' }, el('label', { className: 'field-label' }, '단위'), unitInput)
    ),
    el('div', { className: 'field' }, el('label', { className: 'field-label' }, '품목 이름'), nameInput),
    el(
      'div',
      { className: 'form-grid-2' },
      el('div', { className: 'field' }, el('label', { className: 'field-label' }, '부족 알림 기준'), thresholdInput),
      el('div', { className: 'field' }, el('label', { className: 'field-label' }, '기본 구매 묶음 수량'), packQtyInput)
    ),
    el('p', { className: 'field-hint' }, '부족 알림 기준을 0으로 설정하면 경고 배지를 끕니다.'),
    archiveBtn ? el('hr', { style: { border: 'none', borderTop: '1px solid var(--border)', margin: '2px 0' } }) : null,
    archiveBtn
  );

  sheetRef = openSheet({
    title: existing ? '품목 편집' : '품목 추가',
    bodyEl: body,
    footerEl: [
      el('button', { type: 'button', className: 'btn', onClick: () => sheetRef && sheetRef.close() }, '취소'),
      el('button', { type: 'button', className: 'btn btn-primary', onClick: submit }, '저장'),
    ],
  });
}

function openTextPromptSheet({ title, label, placeholder, initialValue = '', maxLength = 40, onSubmit }) {
  const input = el('input', {
    className: 'input',
    type: 'text',
    maxlength: String(maxLength),
    placeholder,
    value: initialValue,
  });

  let sheetRef = null;
  const submit = async () => {
    const val = input.value.trim();
    if (!val) {
      showToast('내용을 입력해 주세요.');
      return;
    }
    await onSubmit(val);
    if (sheetRef) sheetRef.close();
  };

  sheetRef = openSheet({
    title,
    bodyEl: el(
      'form',
      {
        className: 'form-stack',
        onSubmit: (e) => {
          e.preventDefault();
          submit();
        },
      },
      el('div', { className: 'field' }, el('label', { className: 'field-label' }, label), input)
    ),
    footerEl: [
      el('button', { type: 'button', className: 'btn', onClick: () => sheetRef && sheetRef.close() }, '취소'),
      el('button', { type: 'button', className: 'btn btn-primary', onClick: submit }, '저장'),
    ],
  });
  setTimeout(() => input.focus(), 50);
}

export function renderGroupTab({
  groupId,
  state,
  ledger,
  storeMode,
  myMemberId,
  onUpdateGroupName,
  onAddMember,
  onUpdateMember,
  onOpenIdentitySheet,
  onUpsertItem,
  onUpdateSettings,
  onOpenPrint,
  onResetDemo,
  onLeaveRoom,
}) {
  const { group, items } = state;
  const settings = ledger.settings;
  const members = getSortedMembers(group, { includeInactive: true });
  const activeMemberCount = members.filter((m) => m.active !== false).length;
  const allItems = getSortedItems(items, { includeArchived: true });
  const shareUrl = buildShareUrl(groupId);

  // 1) Invite & Share Card
  const shareCard = el(
    'section',
    { className: 'card' },
    el(
      'div',
      { className: 'card-header' },
      el('h2', { className: 'card-title' }, '초대 및 공유'),
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn-sm',
          onClick: () =>
            openTextPromptSheet({
              title: '공구방 이름 변경',
              label: '공구방 이름',
              placeholder: '예: 자취방 공구방',
              initialValue: group.name || '',
              maxLength: 50,
              onSubmit: async (val) => {
                await onUpdateGroupName(val);
                showToast('공구방 이름을 변경했습니다.');
              },
            }),
        },
        '방 이름 변경'
      )
    ),
    el(
      'div',
      { className: 'btn-row' },
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn-primary',
          onClick: async () => {
            if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
              try {
                await navigator.share({
                  title: `${group.name || '공구 장부'} 초대`,
                  text: `${group.name || '공구 장부'}에서 같이 먹은 기록을 남겨요!`,
                  url: shareUrl,
                });
                return;
              } catch (err) {
                if (err && err.name === 'AbortError') return;
              }
            }
            const ok = await copyToClipboard(shareUrl);
            showToast(ok ? '초대 링크를 복사했습니다.' : '복사에 실패했습니다.');
          },
        },
        '초대 공유'
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'btn',
          onClick: async () => {
            const ok = await copyToClipboard(shareUrl);
            showToast(ok ? '초대 링크를 복사했습니다.' : '복사에 실패했습니다.');
          },
        },
        '링크 복사'
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'btn',
          onClick: () => openQrSheet(shareUrl),
        },
        'QR 보기'
      )
    ),
    el(
      'p',
      { className: 'field-hint', style: { marginTop: '8px' } },
      storeMode === 'local'
        ? '현재 로컬(이 기기 전용) 모드입니다. 친구와 실시간 공유하려면 README.md 안내대로 Firebase를 연결하세요.'
        : '링크의 #g=... 코드가 열쇠 역할을 합니다. 아는 친구에게만 공유하세요.'
    )
  );

  // 2) Members Card — lightweight clickable rows opening edit sheet (Spec F.3)
  const membersCard = el(
    'section',
    { className: 'card' },
    el(
      'div',
      { className: 'card-header' },
      el('h2', { className: 'card-title' }, `멤버 (${activeMemberCount}명)`),
      el(
        'div',
        { style: { display: 'flex', gap: '6px' } },
        el('button', { type: 'button', className: 'btn btn-sm', onClick: onOpenIdentitySheet }, '나 바꾸기'),
        el(
          'button',
          {
            type: 'button',
            className: 'btn btn-soft btn-sm',
            onClick: () =>
              openTextPromptSheet({
                title: '멤버 추가',
                label: '새 멤버 이름',
                placeholder: '예: 지훈',
                maxLength: 20,
                onSubmit: async (name) => {
                  await onAddMember(name);
                  showToast(`${name}님을 추가했습니다.`);
                },
              }),
          },
          '+ 추가'
        )
      )
    ),
    el(
      'div',
      null,
      ...members.map((m) =>
        el(
          'button',
          {
            type: 'button',
            className: 'list-row-btn',
            onClick: () =>
              openMemberEditSheet({
                member: m,
                activeCount: activeMemberCount,
                onUpdateMember,
              }),
          },
          el(
            'div',
            { className: 'list-item-left' },
            el('span', { className: 'member-dot', style: { background: m.color } }),
            el(
              'span',
              {
                className: 'list-item-name',
                style: m.active === false ? { opacity: '0.5', textDecoration: 'line-through' } : null,
              },
              m.name
            ),
            m.id === myMemberId ? el('span', { className: 'badge badge-primary' }, '나') : null,
            m.active === false ? el('span', { className: 'badge badge-neutral' }, '숨김') : null
          ),
          el('span', { className: 'list-row-chevron', 'aria-hidden': 'true' }, '›')
        )
      )
    )
  );

  // 3) Items Card — lightweight clickable rows opening edit sheet (Spec F.3)
  const itemsCard = el(
    'section',
    { className: 'card' },
    el(
      'div',
      { className: 'card-header' },
      el('h2', { className: 'card-title' }, '품목 관리'),
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn-soft btn-sm',
          onClick: () => openItemSheet({ onSave: onUpsertItem }),
        },
        '+ 품목 추가'
      )
    ),
    el(
      'div',
      null,
      ...allItems.map((it) =>
        el(
          'button',
          {
            type: 'button',
            className: 'list-row-btn',
            onClick: () => openItemSheet({ existing: it, onSave: onUpsertItem }),
          },
          el(
            'div',
            { className: 'list-item-left' },
            el('span', { style: { fontSize: '20px' } }, it.emoji || '📦'),
            el(
              'div',
              { style: { minWidth: 0 } },
              el(
                'div',
                {
                  className: 'list-item-name',
                  style: it.archived ? { opacity: '0.5', textDecoration: 'line-through' } : null,
                },
                `${it.name} (${it.unit || '개'})`
              ),
              el(
                'div',
                { className: 'setting-desc tabular' },
                it.archived
                  ? '보관됨 (기록에서만 표시)'
                  : `부족 알림 ${it.lowStockThreshold ?? 3}${it.unit || '개'} 이하`
              )
            )
          ),
          el('span', { className: 'list-row-chevron', 'aria-hidden': 'true' }, '›')
        )
      )
    )
  );

  // 4) Settings Options Card (Spec A: "각자 몫 나누기" first, "같이 먹기" second)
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

  const optionsCard = el(
    'section',
    { className: 'card' },
    el('div', { className: 'card-header' }, el('h2', { className: 'card-title' }, '정산 및 동작 옵션')),
    el(
      'div',
      { className: 'setting-row' },
      el('div', { className: 'setting-title' }, '공구 방식'),
      el(
        'div',
        { className: 'setting-desc' },
        settings.ownershipMode === 'allocated'
          ? '살 때 사람별로 나누고, 먹으면 내 몫에서 빠집니다.'
          : '나누지 않고 같이 먹은 만큼 결제자에게 정산합니다.'
      ),
      segmented(
        [
          { value: 'allocated', label: '각자 몫 나누기' },
          { value: 'pooled', label: '같이 먹기' },
        ],
        settings.ownershipMode,
        async (val) => {
          await onUpdateSettings({ ownershipMode: val });
          showToast(val === 'allocated' ? '각자 몫 나누기로 전환했습니다.' : '같이 먹기 모드로 전환했습니다.');
        }
      )
    ),
    settings.ownershipMode === 'pooled'
      ? el(
          'div',
          { className: 'setting-row' },
          el('div', { className: 'setting-title' }, '단가 계산 방식'),
          el(
            'div',
            { className: 'setting-desc' },
            settings.pricingMethod === 'fifo'
              ? '선입선출(FIFO): 먼저 산 묶음부터 차감해 과거 정산액이 변하지 않습니다.'
              : '전체 평균단가: 품목의 전체 구매 총액 ÷ 총 수량으로 일괄 계산합니다.'
          ),
          segmented(
            [
              { value: 'fifo', label: '선입선출 FIFO' },
              { value: 'weighted_avg', label: '전체 평균단가' },
            ],
            settings.pricingMethod,
            async (val) => {
              await onUpdateSettings({ pricingMethod: val });
              showToast(val === 'fifo' ? 'FIFO 단가로 전환했습니다.' : '전체 평균단가로 전환했습니다.');
            }
          )
        )
      : null,
    el(
      'div',
      { className: 'setting-row' },
      el('div', { className: 'setting-title' }, '끼니 태그 (아침·점심·저녁·간식)'),
      el('div', { className: 'setting-desc' }, '+1 기록 시 현재 시간대에 맞춰 자동으로 끼니를 붙입니다.'),
      segmented(
        [
          { value: true, label: '자동 표시' },
          { value: false, label: '끄기' },
        ],
        settings.showMealTag,
        async (val) => {
          await onUpdateSettings({ showMealTag: val });
          showToast(val ? '끼니 태그를 켰습니다.' : '끼니 태그를 껐습니다.');
        }
      )
    ),
    el(
      'div',
      { className: 'setting-row' },
      el('div', { className: 'setting-title' }, '송금 반올림 단위'),
      el('div', { className: 'setting-desc' }, '반올림 후 1단위 미만 끝전은 자동으로 생략합니다.'),
      segmented(
        [
          { value: 1, label: '1원 (기본)' },
          { value: 10, label: '10원' },
          { value: 100, label: '100원' },
        ],
        settings.roundingUnit,
        async (val) => {
          await onUpdateSettings({ roundingUnit: val });
          showToast(`송금 단위를 ${val}원으로 변경했습니다.`);
        }
      )
    )
  );

  // 5) Data & Room Actions Card
  const dataCard = el(
    'section',
    { className: 'card' },
    el('div', { className: 'card-header' }, el('h2', { className: 'card-title' }, '데이터 및 공구방')),
    el(
      'div',
      { className: 'btn-row' },
      el(
        'button',
        {
          type: 'button',
          className: 'btn',
          onClick: () => {
            const payload = JSON.stringify(
              {
                exportedAt: new Date().toISOString(),
                group: state.group,
                items: state.items,
                purchases: state.purchases,
                logs: state.logs,
                settlements: state.settlements,
              },
              null,
              2
            );
            const blob = new Blob([payload], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `gonggu-${groupId}.json`;
            a.click();
            URL.revokeObjectURL(url);
            showToast('JSON 백업 파일을 다운로드했습니다.');
          },
        },
        'JSON 백업'
      ),
      groupId === 'demo'
        ? el(
            'button',
            {
              type: 'button',
              className: 'btn btn-danger-soft',
              onClick: async () => {
                const ok = await openConfirmSheet({
                  title: '데모 데이터 초기화',
                  message: '데모 방의 변경 내역을 초기 샘플 상태로 되돌릴까요?',
                  confirmLabel: '초기화',
                });
                if (!ok) return;
                onResetDemo();
              },
            },
            '데모 초기화'
          )
        : null,
      el(
        'button',
        {
          type: 'button',
          className: 'btn',
          onClick: onLeaveRoom,
        },
        '다른 방 보기'
      )
    )
  );

  const printEntryBtn = onOpenPrint
    ? el(
        'button',
        { type: 'button', className: 'btn btn-soft btn-block', onClick: onOpenPrint },
        '🖨 인쇄용 체크표 열기'
      )
    : null;

  return el('div', { className: 'form-stack' }, shareCard, printEntryBtn, membersCard, itemsCard, optionsCard, dataCard);
}
