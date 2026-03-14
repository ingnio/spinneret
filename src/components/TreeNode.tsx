interface Props {
  path: string;
  status: 'discovered' | 'unreachable';
  checked: boolean;
  reason?: string;
  onToggle: () => void;
}

export function TreeNode({ path, status, checked, reason, onToggle }: Props) {
  return (
    <div className={`tree-node ${status}`}>
      <label>
        <input type="checkbox" checked={checked} onChange={onToggle} />
        <span className="tree-path">{path}</span>
        <span className={`badge badge-${status}`}>{status}</span>
      </label>
      {status === 'unreachable' && reason && (
        <span className="tree-reason">{reason}</span>
      )}
    </div>
  );
}
