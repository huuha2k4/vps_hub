import { Body, Controller, Get, Patch, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser, RateLimit, type Principal } from '../../common/decorators/auth';
import { PasswordDto, ProfileDto } from '../auth/auth.dto';
import { AccountResponse, ApiData, ResultResponse } from '../auth/auth.response';
import { RefreshCookie } from '../auth/refresh-cookie';
import { UsersService } from './users.service';

@ApiTags('User')
@ApiBearerAuth()
@Controller('users/me')
export class UsersController {
  constructor(private readonly users: UsersService, private readonly cookie: RefreshCookie) {}

  @Get()
  @ApiData(AccountResponse)
  me(@CurrentUser() user: Principal) {
    return this.users.me(user.id);
  }

  @Patch()
  @ApiData(AccountResponse, 200, false, [400, 401])
  update(@CurrentUser() user: Principal, @Body() dto: ProfileDto) {
    return this.users.update(user.id, dto);
  }

  @Patch('password')
  @RateLimit('password')
  @ApiData(ResultResponse, 200, false, [400, 401, 409, 429, 503])
  async changePassword(@CurrentUser() user: Principal, @Body() dto: PasswordDto,
    @Res({ passthrough: true }) response: Response) {
    const result = await this.users.changePassword(user.id, dto);
    this.cookie.clear(response);
    return result;
  }
}
