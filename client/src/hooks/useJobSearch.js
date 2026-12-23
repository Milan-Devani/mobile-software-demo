import { useEffect, useState } from 'react';

// A draft belongs to the URL it was edited on. Back/forward and updates from
// the other search field invalidate the draft without writing back to the URL.
export const useJobSearch = ({ committed, scope, onCommit }) => {
  const [draft, setDraft] = useState(null);
  if (draft && draft.scope !== scope) setDraft(null);
  const activeDraft = draft?.scope === scope ? draft : null;

  useEffect(() => {
    if (!activeDraft || !onCommit || activeDraft.value.trim() === committed) return;
    const timer = setTimeout(() => onCommit(activeDraft.value.trim()), 500);
    return () => clearTimeout(timer);
  }, [activeDraft, committed, onCommit]);

  return [activeDraft?.value ?? committed, value => setDraft({ scope, value })];
};
