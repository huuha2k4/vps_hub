import { useEffect, useRef, useState } from 'react';
import { getApiErrorMessage } from '../../services/api';
import { getServerTask, refreshServerAction } from '../../services/servers';
import type { AgentAction, AgentTask } from '../../types/api';

const delays = [2000, 3000, 5000, 8000, 12000, 15000, 30000];
const maxWait = 300_000;
const terminal = (task: AgentTask) => task.status !== 'PENDING' && task.status !== 'RUNNING';
type MonitoringTask = AgentTask<AgentAction>;
type Run = { controller: AbortController; deadline: number; step: number; task?: MonitoringTask; polling: boolean };

export function useTaskRunner({ serverId, onFinish, onRequestError }: {
  serverId: string;
  onFinish: (task: MonitoringTask) => void;
  onRequestError?: (error: unknown) => void;
}) {
  const [task, setTask] = useState<MonitoringTask | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<'idle' | 'requesting' | 'tracking' | 'stopped' | 'expired'>('idle');
  const active = useRef<Run | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const callbacks = useRef({ onFinish, onRequestError });
  callbacks.current = { onFinish, onRequestError };

  useEffect(() => {
    function visibility() {
      window.clearTimeout(timer.current);
      if (active.current) schedule(active.current);
    }
    document.addEventListener('visibilitychange', visibility);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      window.clearTimeout(timer.current);
      active.current?.controller.abort();
      active.current = null;
    };
  }, [serverId]);

  function finish(run: Run, updated: MonitoringTask) {
    run.task = updated;
    setTask(updated);
    if (terminal(updated)) {
      active.current = null;
      setStatus('idle');
      callbacks.current.onFinish(updated);
    } else {
      setStatus('tracking');
      schedule(run);
    }
  }

  function schedule(run: Run) {
    window.clearTimeout(timer.current);
    if (!run.task || run.polling || document.visibilityState === 'hidden') return;
    const remaining = run.deadline - Date.now();
    if (remaining <= 0) {
      active.current = null;
      setStatus('expired');
      return;
    }
    timer.current = window.setTimeout(() => {
      if (active.current !== run || document.visibilityState === 'hidden') return;
      if (Date.now() >= run.deadline) schedule(run);
      else void poll(run);
    }, Math.min(remaining, delays[Math.min(run.step, delays.length - 1)]));
  }

  async function poll(run: Run) {
    run.polling = true;
    try {
      const next = await getServerTask(serverId, run.task!.id, run.controller.signal);
      if (active.current !== run) return;
      run.polling = false;
      run.step += 1;
      finish(run, next);
    } catch (err) {
      if (active.current !== run) return;
      active.current = null;
      setStatus('idle');
      setError(getApiErrorMessage(err, 'Không thể kiểm tra trạng thái tác vụ.'));
    }
  }

  async function trigger(action: AgentAction) {
    if (active.current) return;
    const run = { controller: new AbortController(), deadline: Date.now() + maxWait, step: 0, polling: false };
    active.current = run;
    setTask(null);
    setError(null);
    setStatus('requesting');
    try {
      const queued = await refreshServerAction(serverId, action, run.controller.signal);
      if (active.current === run) finish(run, queued);
    } catch (err) {
      if (active.current !== run) return;
      active.current = null;
      setStatus('idle');
      setError(getApiErrorMessage(err, 'Không thể gửi yêu cầu thu thập tới Agent.'));
      callbacks.current.onRequestError?.(err);
    }
  }

  function stop() {
    window.clearTimeout(timer.current);
    active.current?.controller.abort();
    active.current = null;
    setStatus('stopped');
  }

  return { task, error, status, trigger, stop, isRunning: status === 'requesting' || status === 'tracking', timedOutClient: status === 'expired' };
}
