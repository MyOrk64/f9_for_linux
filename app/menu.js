// Menu de contexto (botão direito), com submenus que abrem ao passar o rato, como no FM9-Edit.
// Itens: { label, action, disabled, children, cat, hint } ou { sep: true }.

let current = null;

export function closeMenu() {
  if (!current) return;
  current.remove();
  current = null;
  document.removeEventListener('pointerdown', outside, true);
  document.removeEventListener('keydown', onKey, true);
  window.removeEventListener('blur', closeMenu);
  window.removeEventListener('resize', closeMenu);
}

function outside(e) {
  if (current && !current.contains(e.target)) closeMenu();
}

function onKey(e) {
  if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); closeMenu(); }
}

function build(items, level) {
  const ul = document.createElement('div');
  ul.className = 'ctx-menu';
  ul.setAttribute('role', 'menu');
  for (const it of items) {
    if (it.sep) {
      const hr = document.createElement('div');
      hr.className = 'ctx-sep';
      ul.append(hr);
      continue;
    }
    const li = document.createElement('div');
    li.className = 'ctx-item' + (it.disabled ? ' disabled' : '') + (it.children ? ' has-sub' : '');
    li.setAttribute('role', 'menuitem');
    li.innerHTML = `${it.cat !== undefined ? `<span class="ctx-sw cat-${it.cat}"></span>` : ''}<span class="ctx-label"></span>`
      + (it.hint ? `<span class="ctx-hint"></span>` : '') + (it.children ? '<span class="ctx-arrow">▸</span>' : '');
    li.querySelector('.ctx-label').textContent = it.label;
    if (it.hint) li.querySelector('.ctx-hint').textContent = it.hint;
    if (it.children && !it.disabled) {
      let sub = null;
      li.addEventListener('pointerenter', () => {
        for (const o of ul.querySelectorAll(':scope > .ctx-item > .ctx-menu')) if (o !== sub) o.remove();
        for (const o of ul.querySelectorAll(':scope > .ctx-item.open')) o.classList.remove('open');
        if (sub && sub.isConnected) return;
        const r = li.getBoundingClientRect(); // medir antes de pôr o submenu, para não mexer na largura do menu
        sub = build(it.children, level + 1);
        sub.style.position = 'fixed';
        sub.style.visibility = 'hidden';
        li.append(sub);
        li.classList.add('open');
        place(sub, r);
        sub.style.visibility = '';
      });
    } else if (!it.disabled && it.action) {
      li.addEventListener('click', (e) => {
        e.stopPropagation();
        closeMenu();
        it.action();
      });
    }
    if (!it.children) {
      li.addEventListener('pointerenter', () => {
        for (const o of ul.querySelectorAll(':scope > .ctx-item > .ctx-menu')) o.remove();
        for (const o of ul.querySelectorAll(':scope > .ctx-item.open')) o.classList.remove('open');
      });
    }
    ul.append(li);
  }
  return ul;
}

// submenu à direita do item (ou à esquerda, se não couber), sem sair do ecrã
function place(sub, r) {
  sub.style.left = `${r.right - 2}px`;
  sub.style.top = `${r.top - 4}px`;
  const s = sub.getBoundingClientRect();
  if (s.right > innerWidth - 4) sub.style.left = `${Math.max(4, r.left - s.width + 2)}px`;
  if (s.bottom > innerHeight - 4) sub.style.top = `${Math.max(4, innerHeight - s.height - 4)}px`;
}

export function openMenu(x, y, items) {
  closeMenu();
  current = build(items, 0);
  current.classList.add('ctx-root');
  current.style.position = 'fixed';
  current.style.left = `${x}px`;
  current.style.top = `${y}px`;
  document.body.append(current);
  const s = current.getBoundingClientRect();
  if (s.right > innerWidth - 4) current.style.left = `${Math.max(4, x - s.width)}px`;
  if (s.bottom > innerHeight - 4) current.style.top = `${Math.max(4, innerHeight - s.height - 4)}px`;
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('blur', closeMenu);
  window.addEventListener('resize', closeMenu);
}
