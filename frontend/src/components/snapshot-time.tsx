import { formatDateTime, formatRelativeTime } from '../lib/format';
import { snapshotIsOld } from '../lib/monitoring';
import type { Snapshot } from '../types/api';

export function SnapshotTime({ snapshot, offline = false }: { snapshot: Snapshot<unknown> | null | undefined; offline?: boolean }) {
  if (!snapshot) return null;
  return <p className="text-xs text-slate-500 dark:text-slate-400">
    {snapshot.collectedAt ? <>Thu thập {formatDateTime(snapshot.collectedAt)} · {formatRelativeTime(snapshot.collectedAt)}</> : 'Chưa ghi nhận thời điểm thu thập'}
    {(offline || snapshotIsOld(snapshot)) && <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">Dữ liệu cũ</span>}
  </p>;
}
