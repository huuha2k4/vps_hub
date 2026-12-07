type Command = Array<string | number>;
type Reply = { result?: unknown; error?: string };

export class RedisUnavailable extends Error {
  constructor() { super('Redis REST unavailable'); }
}

export class RedisRest {
  constructor(private readonly url: string, private readonly token: string) {}

  async execute(command: Command) {
    const reply = await this.request('', command) as Reply;
    if (!reply || reply.error || !Object.hasOwn(reply, 'result')) throw new RedisUnavailable();
    return reply.result;
  }

  async pipeline(commands: Command[]) {
    if (!commands.length) return [];
    const replies = await this.request('/pipeline', commands) as Reply[];
    if (!Array.isArray(replies) || replies.length !== commands.length ||
      replies.some((reply) => !reply || reply.error || !Object.hasOwn(reply, 'result'))) throw new RedisUnavailable();
    return replies.map(({ result }) => result);
  }

  private async request(path: string, data: unknown) {
    try {
      const response = await fetch(this.url.replace(/\/$/, '') + path, {
        method: 'POST', redirect: 'error',
        headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(data), signal: AbortSignal.timeout(2500),
      });
      if (!response.ok) throw new RedisUnavailable();
      return await response.json();
    } catch {
      throw new RedisUnavailable();
    }
  }
}
