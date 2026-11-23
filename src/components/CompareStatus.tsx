import { GitCompare } from 'lucide-react';
import { useAppState, useNotify } from '../context/AppContext';
import { openPath } from '../lib/tauri';
import { plural } from '../lib/format';
import { explainError } from '../lib/errors';

/**
 * Shows a comparison of two runs as it happens, then its result. The report
 * is opened from here when wanted; nothing opens by itself.
 */
export function CompareStatus() {
  const { compare } = useAppState();
  const notify = useNotify();

  if (compare.status === 'idle') return null;

  if (compare.status === 'running') {
    return (
      <div className="compare-status" role="status">
        Comparing{compare.total > 0 ? `: ${compare.done} of ${compare.total}` : '…'}
      </div>
    );
  }

  if (compare.status === 'error') {
    const { message, detail } = explainError(compare.error);
    return (
      <div className="compare-status compare-failed" role="alert" title={detail}>
        Could not compare these runs. {message}
      </div>
    );
  }

  const { changed, added, removed, unchanged } = compare.counts;
  const same = changed + added + removed === 0;
  return (
    <div className={`compare-status ${same ? 'compare-same' : 'compare-differs'}`} role="status">
      <span>
        {same
          ? `No differences: all ${plural(unchanged, 'page')} look the same.`
          : `${plural(changed + added + removed, 'page')} differ: ${changed} changed, ${added} added, ${removed} removed. ${unchanged} unchanged.`}
      </span>
      <button type="button" className="primary-btn" onClick={() => openPath(compare.reportFile).catch(notify)}>
        <GitCompare size={14} /> Open Comparison
      </button>
    </div>
  );
}
