import { explainError } from '../lib/errors';

interface Props {
  path: string;
  status: 'discovered' | 'unreachable';
  checked: boolean;
  reason?: string;
  onToggle: () => void;
}

export function TreeNode({ path, status, checked, reason, onToggle }: Props) {
  const isUnreachable = status === 'unreachable';
  return (
    <div className={`tree-node ${status}`}>
      <label>
        <input type="checkbox" checked={checked} onChange={onToggle} disabled={isUnreachable} />
        <span className="tree-path">{path}</span>
        <span className={`badge badge-${status}`}>{status}</span>
      </label>
      {status === 'unreachable' && reason && (
        <span className="tree-reason" title={reason}>{explainError(reason).message}</span>
      )}
    </div>
  );
}
