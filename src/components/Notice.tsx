import { useEffect } from 'react';
import { X } from 'lucide-react';
import { useAppState, useAppDispatch } from '../context/AppContext';

const SHOWN_FOR_MS = 10_000;

/**
 * A short message at the foot of the window for something that did not work
 * but does not stop anything, such as a folder that could not be opened.
 */
export function Notice() {
  const { notice } = useAppState();
  const dispatch = useAppDispatch();

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => dispatch({ type: 'NOTICE_CLEAR' }), SHOWN_FOR_MS);
    return () => clearTimeout(timer);
  }, [notice, dispatch]);

  if (!notice) return null;
  return (
    <div className="notice" role="alert">
      <div>
        <p>{notice.message}</p>
        {notice.detail && <p className="notice-detail">{notice.detail}</p>}
      </div>
      <button type="button" aria-label="Dismiss" onClick={() => dispatch({ type: 'NOTICE_CLEAR' })}>
        <X size={14} />
      </button>
    </div>
  );
}
