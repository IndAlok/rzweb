import { create } from 'zustand';
import { readLink, type Invite } from '../../../mcp/src/tabLink';

// a link that somebody has opened here and nobody has answered yet.
export const useInvite = create<{ invite: Invite | null }>()(() => ({ invite: null }));
export const answered = () => useInvite.setState({ invite: null });

// the part behind the # holds the secret, so it leaves the address at once.
function take() {
  const invite = readLink(location.hash);
  if (!invite) return;
  history.replaceState(history.state, '', location.pathname + location.search);
  useInvite.setState({ invite });
}

export function watchInvites() {
  take();
  window.addEventListener('hashchange', take);
  return () => window.removeEventListener('hashchange', take);
}
