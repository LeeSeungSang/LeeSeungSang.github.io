import { el, openSheet, showToast, getSortedMembers } from './common.js';

/**
 * Extract a groupId from either a pasted invite URL (#g=... or ?g=...) or raw ID.
 */
function parseInviteInput(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  if (text === 'demo' || text === '#demo') return 'demo';
  const hashMatch = text.match(/[#&?]g=([A-Za-z0-9_-]+)/);
  if (hashMatch) return hashMatch[1];
  if (/^[A-Za-z0-9_-]{4,64}$/.test(text)) return text;
  return null;
}

export function renderOnboarding({
  storeMode,
  recentGroups,
  onCreateGroup,
  onOpenGroup,
  onRemoveRecent,
  onOpenDemo,
}) {
  const groupNameInput = el('input', {
    className: 'input',
    type: 'text',
    placeholder: '예: 자취방 공구방',
    maxlength: '50',
  });
  const myNameInput = el('input', {
    className: 'input',
    type: 'text',
    placeholder: '예: 승상',
    maxlength: '20',
  });
  const extraMembersInput = el('input', {
    className: 'input',
    type: 'text',
    placeholder: '예: 민수 (여러 명은 쉼표로 구분)',
    maxlength: '100',
  });
  const inviteInput = el('input', {
    className: 'input',
    type: 'text',
    placeholder: '초대 링크(#g=...) 또는 그룹 코드 붙여넣기',
  });

  const createBtn = el(
    'button',
    {
      type: 'submit',
      className: 'btn btn-primary btn-block',
    },
    '새 공구방 만들기'
  );

  const createForm = el(
    'form',
    {
      className: 'form-stack',
      onSubmit: async (e) => {
        e.preventDefault();
        const gName = groupNameInput.value.trim();
        const mName = myNameInput.value.trim();
        if (!gName) {
          showToast('공구방 이름을 입력해 주세요.');
          groupNameInput.focus();
          return;
        }
        if (!mName) {
          showToast('내 이름을 입력해 주세요.');
          myNameInput.focus();
          return;
        }
        const extraMemberNames = extraMembersInput.value
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        createBtn.disabled = true;
        try {
          await onCreateGroup({ name: gName, creatorName: mName, extraMemberNames });
        } finally {
          createBtn.disabled = false;
        }
      },
    },
    el('div', { className: 'field' }, el('label', { className: 'field-label' }, '공구방 이름'), groupNameInput),
    el('div', { className: 'field' }, el('label', { className: 'field-label' }, '내 이름'), myNameInput),
    el(
      'div',
      { className: 'field' },
      el('label', { className: 'field-label' }, '같이 먹을 사람 (선택)'),
      extraMembersInput,
      el('p', { className: 'field-hint' }, '미리 적어두면 첫 공구부터 각자 몫으로 바로 나눌 수 있어요.')
    ),
    createBtn
  );

  const joinForm = el(
    'form',
    {
      className: 'form-stack',
      onSubmit: (e) => {
        e.preventDefault();
        const gid = parseInviteInput(inviteInput.value);
        if (!gid) {
          showToast('올바른 초대 링크나 코드를 입력해 주세요.');
          return;
        }
        if (gid === 'demo') {
          onOpenDemo();
        } else {
          onOpenGroup(gid);
        }
      },
    },
    inviteInput,
    el('button', { type: 'submit', className: 'btn btn-block' }, '초대 링크로 들어가기')
  );

  const recentCard =
    recentGroups.length > 0
      ? el(
          'section',
          { className: 'card' },
          el('div', { className: 'card-header' }, el('h2', { className: 'card-title' }, '최근 방문한 공구방')),
          el(
            'div',
            null,
            ...recentGroups.map((rg) =>
              el(
                'div',
                { className: 'list-item-row' },
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'btn btn-soft',
                    style: { flex: '1', justifyContent: 'flex-start' },
                    onClick: () => (rg.id === 'demo' ? onOpenDemo() : onOpenGroup(rg.id)),
                  },
                  rg.name || rg.id
                ),
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'icon-delete-btn',
                    'aria-label': '목록에서 제거',
                    onClick: () => onRemoveRecent(rg.id),
                  },
                  '×'
                )
              )
            )
          )
        )
      : null;

  return el(
    'div',
    { className: 'onboarding-wrap' },
    el(
      'header',
      { className: 'onboarding-hero' },
      el('div', { className: 'onboarding-hero-icon', 'aria-hidden': 'true' }, '🍚'),
      el('h1', null, '공구 장부'),
      el('p', null, '친구와 같이 산 밥·닭가슴살, 누가 언제 먹었는지 간편하게 기록하고 정산하세요.'),
      storeMode === 'local'
        ? el(
            'div',
            { style: { marginTop: '10px' } },
            el('span', { className: 'badge badge-neutral' }, '⚪ 이 기기에만 저장됨 (Firebase 미연결)')
          )
        : null
    ),
    recentCard,
    el(
      'section',
      { className: 'card' },
      el('div', { className: 'card-header' }, el('h2', { className: 'card-title' }, '새 공구방 만들기')),
      createForm
    ),
    el(
      'section',
      { className: 'card' },
      el('div', { className: 'card-header' }, el('h2', { className: 'card-title' }, '친구가 보낸 링크가 있나요?')),
      joinForm
    ),
    el(
      'section',
      { className: 'card' },
      el(
        'div',
        { className: 'card-header' },
        el('h2', { className: 'card-title' }, '먼저 구경해보기'),
        el('span', { className: 'badge badge-primary' }, '샘플 데이터')
      ),
      el(
        'p',
        { className: 'card-subtitle', style: { marginBottom: '10px' } },
        '밥과 닭가슴살 샘플 데이터가 들어 있는 데모 방에서 기능을 체험할 수 있습니다.'
      ),
      el(
        'button',
        { type: 'button', className: 'btn btn-soft btn-block', onClick: onOpenDemo },
        '데모 공구방 열어보기'
      )
    )
  );
}

/**
 * Bottom sheet to choose "Who am I?" or join as a new member when opening an invite link.
 */
export function openMemberIdentitySheet({ group, currentMemberId, onSelectMember, onAddNewMember, dismissible = true }) {
  const members = getSortedMembers(group);
  const newNameInput = el('input', {
    className: 'input',
    type: 'text',
    placeholder: '새 멤버 이름 입력',
    maxlength: '20',
  });

  let sheetRef = null;

  const body = el(
    'div',
    { className: 'form-stack' },
    el('p', { className: 'muted-text', style: { margin: 0 } }, '이 기기에서 사용할 내 이름을 선택하세요.'),
    el(
      'div',
      { className: 'form-stack', style: { gap: '8px' } },
      ...members.map((m) =>
        el(
          'button',
          {
            type: 'button',
            className: `btn ${m.id === currentMemberId ? 'btn-primary' : ''}`,
            style: { justifyContent: 'flex-start' },
            onClick: () => {
              if (sheetRef) sheetRef.close();
              onSelectMember(m.id);
            },
          },
          el('span', { className: 'member-dot', style: { background: m.color } }),
          m.name,
          m.id === currentMemberId ? el('span', { style: { marginLeft: 'auto', fontSize: '12px' } }, '현재 선택') : null
        )
      )
    ),
    el('hr', { style: { border: 'none', borderTop: '1px solid var(--border)', margin: '4px 0' } }),
    el(
      'form',
      {
        className: 'form-stack',
        onSubmit: async (e) => {
          e.preventDefault();
          const name = newNameInput.value.trim();
          if (!name) {
            showToast('이름을 입력해 주세요.');
            return;
          }
          if (sheetRef) sheetRef.close();
          await onAddNewMember(name);
        },
      },
      el('label', { className: 'field-label' }, '목록에 없나요? 새 이름으로 참여'),
      el(
        'div',
        { className: 'btn-row' },
        newNameInput,
        el('button', { type: 'submit', className: 'btn btn-soft', style: { flex: '0 0 auto' } }, '참여')
      )
    )
  );

  sheetRef = openSheet({
    title: '나는 누구인가요?',
    bodyEl: body,
    dismissible,
  });
  return sheetRef;
}
