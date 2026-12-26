const controls = 'div:is([role="switch"],[role="checkbox"],[role="radio"],[role="tab"])';
const unavailable = '[aria-disabled="true"],[aria-hidden="true"],[inert]';

// React Native Web handles Enter on Pressable, but limits Space to button roles.
// Listen after component handlers so custom shortcuts and native form fields win.
function handleControlKey(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey ||
      event.metaKey || event.shiftKey) return;
  const target = event.target;
  if (!(target instanceof HTMLElement) || target !== document.activeElement ||
      target.isContentEditable || !target.matches(controls) || target.closest(unavailable)) return;

  if (event.key === ' ' || event.key === 'Spacebar') {
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) target.click();
    return;
  }

  // Move focus without starting a new exercise, changing a setting or loading a tab.
  // Space or Enter confirms the focused choice.
  const role = target.getAttribute('role');
  if (role !== 'tab' && role !== 'radio') return;
  const groupRole = role === 'tab' ? '[role="tablist"]' : '[role="radiogroup"]';
  const group = target.closest(groupRole);
  if (!group) return;
  const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];
  if (!keys.includes(event.key)) return;
  const members = Array.from(group.querySelectorAll<HTMLElement>(`div[role="${role}"]`))
    .filter(item => item.closest(groupRole) === group && !item.closest(unavailable) &&
      item.getClientRects().length > 0 && item.hasAttribute('tabindex'));
  const index = members.indexOf(target);
  if (index < 0 || members.length < 2) return;
  event.preventDefault();
  event.stopPropagation();
  const delta = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? members.length - 1 :
    (index + delta + members.length) % members.length;
  members[next]?.focus();
}

export function attachWebControlKeys() {
  if (typeof document === 'undefined') return;
  document.addEventListener('keydown', handleControlKey);
  return () => document.removeEventListener('keydown', handleControlKey);
}
