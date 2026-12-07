// Common UI primitives: safe DOM builder, toast with undo, bottom sheet, inline confirm, clipboard, in-app browser detector

export function el(tag, attrs = null, ...children) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [key, val] of Object.entries(attrs)) {
      if (val === undefined || val === null || val === false) continue;
      if (key === 'className') {
        node.className = val;
      } else if (key === 'style' && typeof val === 'object') {
        Object.assign(node.style, val);
      } else if (key.startsWith('on') && typeof val === 'function') {
        node.addEventListener(key.slice(2).toLowerCase(), val);
      } else if (key === 'dataset' && typeof val === 'object') {
        for (const [dk, dv] of Object.entries(val)) {
          node.dataset[dk] = String(dv);
        }
      } else if (val === true) {
        node.setAttribute(key, '');
      } else {
        node.setAttribute(key, String(val));
      }
    }
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    if (child instanceof Node) {
      node.appendChild(child);
    } else {
      node.appendChild(document.createTextNode(String(child)));
    }
  }
  return node;
}

let activeToastTimer = null;

export function showToast(message, { undoLabel = '실행 취소', onUndo = null, durationMs = 5000 } = {}) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  root.replaceChildren();
  if (activeToastTimer) {
    clearTimeout(activeToastTimer);
    activeToastTimer = null;
  }

  const toast = el(
    'div',
    { className: 'toast', role: 'status' },
    el('span', null, message),
    onUndo
      ? el(
          'button',
          {
            type: 'button',
            className: 'toast-undo',
            onClick: async () => {
              root.replaceChildren();
              if (activeToastTimer) clearTimeout(activeToastTimer);
              await onUndo();
            },
          },
          undoLabel
        )
      : null
  );

  root.appendChild(toast);
  activeToastTimer = setTimeout(() => {
    root.replaceChildren();
    activeToastTimer = null;
  }, durationMs);
}

export function openSheet({ title, bodyEl, footerEl = null, dismissible = true, onClose = null }) {
  const root = document.getElementById('sheet-root');
  if (!root) return { close: () => {} };

  const close = () => {
    if (backdrop.parentNode === root) root.removeChild(backdrop);
    window.removeEventListener('keydown', onKeyDown);
    if (onClose) onClose();
  };

  const onKeyDown = (e) => {
    if (e.key === 'Escape' && dismissible && root.lastElementChild === backdrop) close();
  };

  const backdrop = el(
    'div',
    {
      className: 'sheet-backdrop',
      onClick: (e) => {
        if (e.target === backdrop && dismissible) close();
      },
    },
    el(
      'div',
      { className: 'sheet-panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      el(
        'div',
        { className: 'sheet-header' },
        el('h2', { className: 'sheet-title' }, title),
        dismissible
          ? el(
              'button',
              { type: 'button', className: 'sheet-close', 'aria-label': '닫기', onClick: close },
              '×'
            )
          : null
      ),
      el('div', { className: 'sheet-body' }, bodyEl),
      footerEl ? el('div', { className: 'sheet-footer' }, footerEl) : null
    )
  );

  root.appendChild(backdrop);
  window.addEventListener('keydown', onKeyDown);
  return { close };
}

/**
 * In-page confirm dialog (replaces window.confirm which is unreliable in in-app browsers).
 */
export function openConfirmSheet({
  title = '확인',
  message = '',
  confirmLabel = '삭제',
  cancelLabel = '취소',
  danger = true,
}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    const sheet = openSheet({
      title,
      bodyEl: el('p', { style: { margin: '4px 0' } }, message),
      footerEl: [
        el(
          'button',
          {
            type: 'button',
            className: 'btn',
            onClick: () => {
              sheet.close();
              finish(false);
            },
          },
          cancelLabel
        ),
        el(
          'button',
          {
            type: 'button',
            className: `btn ${danger ? 'btn-danger' : 'btn-primary'}`,
            onClick: () => {
              sheet.close();
              finish(true);
            },
          },
          confirmLabel
        ),
      ],
      onClose: () => finish(false),
    });
  });
}

export async function copyToClipboard(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to textarea fallback
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function detectInAppBrowser() {
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
  const isAndroid = /Android/i.test(ua);
  if (/KAKAOTALK/i.test(ua)) return { isInApp: true, label: '카카오톡', isAndroid };
  if (/Instagram/i.test(ua)) return { isInApp: true, label: '인스타그램', isAndroid };
  if (/NAVER\(/i.test(ua)) return { isInApp: true, label: '네이버 앱', isAndroid };
  return { isInApp: false, label: '', isAndroid };
}

export function getMember(group, memberId) {
  const m = group && group.members && group.members[memberId];
  return m || { name: '알 수 없음', color: '#94A3B8', active: false };
}

export function getSortedMembers(group, { includeInactive = false } = {}) {
  const map = (group && group.members) || {};
  return Object.entries(map)
    .map(([id, m]) => ({ id, ...m }))
    .filter((m) => includeInactive || m.active !== false)
    .sort((a, b) => (Number(a.joinedAt || 0) - Number(b.joinedAt || 0)) || (a.id < b.id ? -1 : 1));
}

export function getSortedItems(items, { includeArchived = false } = {}) {
  return [...(items || [])]
    .filter((it) => includeArchived || !it.archived)
    .sort((a, b) => (Number(a.sortOrder || 0) - Number(b.sortOrder || 0)) || (Number(a.createdAt || 0) - Number(b.createdAt || 0)));
}
