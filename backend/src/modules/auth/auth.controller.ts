import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CookieMutation, CurrentUser, Public, RateLimit, type AuthRequest, type Principal } from '../../common/decorators/auth';
import { UsersService } from '../users/users.service';
import { LoginDto, RegisterDto } from './auth.dto';
import { AccountResponse, ApiCookieMutation, ApiData, ResultResponse, SessionResponse, TokenResponse } from './auth.response';
import { AuthService } from './auth.service';
import { REFRESH_COOKIE, RefreshCookie } from './refresh-cookie';

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService, private readonly users: UsersService, private readonly cookie: RefreshCookie) {}

  @Public()
  @RateLimit('register')
  @Post('register')
  @ApiData(AccountResponse, 201, false, [400, 403, 409, 429, 503])
  register(@Body() dto: RegisterDto) {
    return this.auth.register(dto);
  }

  @Public()
  @CookieMutation()
  @ApiCookieMutation()
  @RateLimit('login')
  @Post('login')
  @HttpCode(200)
  @ApiData(TokenResponse, 200, false, [400, 401, 403, 429, 503])
  async login(@Body() dto: LoginDto, @Req() request: AuthRequest, @Res({ passthrough: true }) response: Response) {
    const agent = request.get('user-agent')?.replace(/[\p{Cc}]/gu, '').slice(0, 512);
    const result = await this.auth.login(dto, { userAgent: agent || null, ipAddress: request.clientIp ?? null });
    this.cookie.set(response, result.refreshToken);
    return result.body;
  }

  @Public()
  @CookieMutation()
  @ApiCookieMutation()
  @ApiCookieAuth(REFRESH_COOKIE)
  @RateLimit('refresh')
  @Post('refresh')
  @HttpCode(200)
  @ApiData(TokenResponse, 200, false, [401, 403, 429, 503])
  async refresh(@Req() request: AuthRequest, @Res({ passthrough: true }) response: Response) {
    const result = await this.auth.refresh(request.cookies[REFRESH_COOKIE]);
    this.cookie.set(response, result.refreshToken);
    return result.body;
  }

  @Public()
  @CookieMutation()
  @ApiCookieMutation()
  @ApiCookieAuth(REFRESH_COOKIE)
  @RateLimit('logout')
  @Post('logout')
  @HttpCode(200)
  @ApiData(ResultResponse, 200, false, [403, 429, 503])
  async logout(@Req() request: AuthRequest, @Res({ passthrough: true }) response: Response) {
    const result = await this.auth.logout(request.cookies[REFRESH_COOKIE]);
    this.cookie.clear(response);
    return result;
  }

  @ApiBearerAuth()
  @CookieMutation()
  @ApiCookieMutation()
  @Post('logout-all')
  @HttpCode(200)
  @ApiData(ResultResponse)
  async logoutAll(@CurrentUser() user: Principal, @Res({ passthrough: true }) response: Response) {
    const result = await this.auth.logoutAll(user);
    this.cookie.clear(response);
    return result;
  }

  @ApiBearerAuth()
  @Get('me')
  @ApiData(AccountResponse)
  me(@CurrentUser() user: Principal) {
    return this.users.me(user.id);
  }

  @ApiBearerAuth()
  @Get('sessions')
  @ApiData(SessionResponse, 200, true)
  sessions(@CurrentUser() user: Principal) {
    return this.auth.sessions(user);
  }

  @ApiBearerAuth()
  @Delete('sessions/:id')
  @ApiData(ResultResponse, 200, false, [400, 401, 404])
  async revoke(@CurrentUser() user: Principal, @Param('id', new ParseUUIDPipe()) id: string,
    @Res({ passthrough: true }) response: Response) {
    const result = await this.auth.revokeSession(user, id);
    if (id === user.sessionId) this.cookie.clear(response);
    return result;
  }
}
