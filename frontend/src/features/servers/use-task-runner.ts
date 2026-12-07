import { useCallback, useEffect, useRef, useState } from 'react';
import { getApiErrorMessage } from '../../services/api';
import { getServerTask, refreshServerAction } from '../../services/servers';
import type { AgentAction, AgentTask, TaskStatus } from '../../types/api';

const TERMINAL_STATUSES = new Set<TaskStatus>(['SUCCESS', 'FAILED', 'TIMEOUT', 'CANCELLED', 'UNKNOWN']);
const BACKOFF_MS = [2000, 3000, 5000, 8000, 12000, 15000];
const MAX_WAIT_MS = 300_000;

type UseTaskRunnerOptions = {
  serverId: string;
  onSuccess?: (task: AgentTask) => void;
};

export function useTaskRunner({ serverId, onSuccess }: UseTaskRunnerOptions) {
  const [task, setTask] = useState<AgentTask | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [timedOutClient, setTimedOutClient] = useState(false);

  const timerRef = useRef<number | null>(null);
  const stepRef = useRef(0);
  const startedAtRef = useRef(0);
  const activeTaskRef = useRef<AgentTask | null>(null);
  const mountedRef = useRef(true);
  const onSuccessRef = useRef(onSuccess);
  onSuccessRef.current = onSuccess;

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const schedulePoll = useCallback(
    (targetServerId: string, taskId: string) => {
      clearTimer();
      if (document.visibilityState === 'hidden') return;

      const delay = BACKOFF_MS[Math.min(stepRef.current, BACKOFF_MS.length - 1)];
      timerRef.current = window.setTimeout(async () => {
        if (!mountedRef.current || document.visibilityState === 'hidden') return;

        if (Date.now() - startedAtRef.current > MAX_WAIT_MS) {
          setTimedOutClient(true);
          activeTaskRef.current = null;
          return;
        }

        try {
          const updated = await getServerTask(targetServerId, taskId);
          if (!mountedRef.current) return;
          setTask(updated);

          if (TERMINAL_STATUSES.has(updated.status)) {
            activeTaskRef.current = null;
            if (updated.status === 'SUCCESS') {
              onSuccessRef.current?.(updated);
            }
            return;
          }

          activeTaskRef.current = updated;
          stepRef.current += 1;
          schedulePoll(targetServerId, taskId);
        } catch (err) {
          if (!mountedRef.current) return;
          setError(getApiErrorMessage(err, 'Không thể kiểm tra trạng thái tác vụ.'));
          activeTaskRef.current = null;
        }
      }, delay);
    },
    [clearTimer],
  );

  useEffect(() => {
    mountedRef.current = true;
    const handleVisibility = () => {
      const current = activeTaskRef.current;
      if (document.visibilityState === 'visible' && current && !TERMINAL_STATUSES.has(current.status)) {
        schedulePoll(current.server_id, current.id);
      } else if (document.visibilityState === 'hidden') {
        clearTimer();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      mountedRef.current = false;
      clearTimer();
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [clearTimer, schedulePoll]);

  const trigger = useCallback(
    async (action: AgentAction) => {
      clearTimer();
      setError(null);
      setTimedOutClient(false);
      stepRef.current = 0;
      startedAtRef.current = Date.now();

      try {
        const queued = await refreshServerAction(serverId, action);
        if (!mountedRef.current) return null;
        setTask(queued);

        if (TERMINAL_STATUSES.has(queued.status)) {
          activeTaskRef.current = null;
          if (queued.status === 'SUCCESS') onSuccessRef.current?.(queued);
          return queued;
        }

        activeTaskRef.current = queued;
        schedulePoll(serverId, queued.id);
        return queued;
      } catch (err) {
        if (!mountedRef.current) return null;
        setError(getApiErrorMessage(err, 'Không thể gửi yêu cầu tới Agent.'));
        activeTaskRef.current = null;
        return null;
      }
    },
    [clearTimer, schedulePoll, serverId],
  );

  const stop = useCallback(() => {
    clearTimer();
    activeTaskRef.current = null;
  }, [clearTimer]);

  const isRunning = Boolean(task && !TERMINAL_STATUSES.has(task.status) && !timedOutClient && !error);

  return { task, isRunning, error, timedOutClient, trigger, stop };
}
