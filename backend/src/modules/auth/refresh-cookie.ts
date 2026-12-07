import { Inject, Injectable } from '@nestjs/common';
import type { CookieOptions, Response } from 'express';
import { ENV, type Env } from '../../config/env';

export const REFRESH_COOKIE = 'hacore_refresh';

@Injectable()
export class RefreshCookie {
  private readonly options: CookieOptions;

  constructor(@Inject(ENV) private readonly env: Env) {
    this.options = { httpOnly: true, secure: env.secureCookie, sameSite: env.sameSite, path: '/api/auth' };
  }

  set(response: Response, token: string) {
    response.cookie(REFRESH_COOKIE, token, { ...this.options, maxAge: this.env.refreshDays * 86_400_000 });
  }

  clear(response: Response) {
    response.clearCookie(REFRESH_COOKIE, this.options);
  }
}
