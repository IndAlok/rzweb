import { create } from 'zustand';
import { mark, readLink, type Invite } from '../../../mcp/src/tabLink';
import { toast } from '../toast';

// a link that somebody has opened here and nobody has answered yet.
export const useInvite = create<{ invite: Invite | null }>()(() => ({ invite: null }));
export const answered = () => useInvite.setState({ invite: null });

// the part behind the # holds the secret, so it leaves the address at once.
function take() {
  if (!location.hash.startsWith(mark)) return;
  const invite = readLink(location.hash);
  history.replaceState(history.state, '', location.pathname + location.search);
  if (invite) useInvite.setState({ invite });
  else toast.error('The link from the AI client is not complete. Copy the whole link again, up to its last letter.');
}

export function watchInvites() {
  take();
  window.addEventListener('hashchange', take);
  return () => window.removeEventListener('hashchange', take);
}
