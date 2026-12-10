import { Body, CanActivate, Controller, Delete, ExecutionContext, Get, Header, HttpCode, Injectable,
  Param, ParseUUIDPipe, Patch, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser, Public, RateLimit, type AuthRequest, type Principal } from '../../common/decorators/auth';
import { apiError } from '../../common/filters/api-error';
import { actions, agentTokenPattern, AgentHeartbeatDto, AgentPageDto, AgentPollDto, AgentPresenceDto, AgentResultDto, PageDto, RefreshServerDto, RegisterAgentDto,
  ServerDto, ServerPatchDto, TaskPageDto } from './contracts';
import { AgentRelease } from './agent-release';
import { FleetService } from './fleet.service';
import { AgentState } from './agent-state';
import { AgentTransport } from './agent-transport';
import { hashToken } from '../../common/utils/credentials';
import { RedisUnavailable } from '../../common/utils/redis-rest';
import { FileRequestDto, FileResultDto } from './file-contracts';

type AgentRequest = AuthRequest & { agentHash: string };

@Injectable()
export class AgentGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AgentRequest>();
    const credential = /^Bearer (.+)$/i.exec(request.get('authorization') ?? '')?.[1];
    if (!credential || !agentTokenPattern.test(credential)) {
      throw apiError(401, 'INVALID_AGENT_CREDENTIAL', 'Thông tin xác thực Agent không hợp lệ.');
    }
    request.agentHash = hashToken(credential);
    return true;
  }
}

const serverProperties = {
  name: { type: 'string', minLength: 1, maxLength: 255 },
  description: { type: 'string', maxLength: 4096 },
  provider: { type: 'string', maxLength: 100 },
} as const;

@ApiTags('Servers')
@ApiBearerAuth()
@Controller('servers')
export class ServersController {
  constructor(private readonly fleet: FleetService) {}

  @Post()
  @ApiBody({ schema: { type: 'object', required: ['name'], properties: serverProperties } })
  create(@CurrentUser() user: Principal, @Body() input: ServerDto) {
    return this.fleet.create(user.id, input);
  }

  @Get()
  list(@CurrentUser() user: Principal, @Query() query: PageDto) {
    return this.fleet.list(user.id, query);
  }

  @Post(':id/files/tasks')
  @HttpCode(202)
  @RateLimit('file-task')
  enqueueFile(@CurrentUser() user: Principal, @Param('id', ParseUUIDPipe) serverId: string, @Body() input: FileRequestDto) {
    return this.fleet.enqueueFile(user.id, serverId, input);
  }

  @Get(':id/files/tasks/:taskId')
  @Header('Cache-Control', 'no-store')
  fileTask(@CurrentUser() user: Principal, @Param('id', ParseUUIDPipe) serverId: string, @Param('taskId', ParseUUIDPipe) taskId: string) {
    return this.fleet.fileTask(user.id, serverId, taskId);
  }

  @Get(':id')
  get(@CurrentUser() user: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.fleet.get(user.id, id);
  }

  @Patch(':id')
  @ApiBody({ schema: { type: 'object', properties: serverProperties } })
  patch(@CurrentUser() user: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() input: ServerPatchDto) {
    return this.fleet.patch(user.id, id, input);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Disable a server and keep its task and audit history' })
  remove(@CurrentUser() user: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.fleet.remove(user.id, id);
  }

  @Post(':id/registration-token')
  registration(@CurrentUser() user: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.fleet.renew(user.id, id);
  }

  @Get(':id/agent')
  agent(@CurrentUser() user: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.fleet.getAgent(user.id, id);
  }

  @Post(':id/agent/revoke')
  @HttpCode(200)
  revoke(@CurrentUser() user: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.fleet.revoke(user.id, id);
  }

  @Get(':id/metrics')
  metrics(@CurrentUser() user: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.fleet.metrics(user.id, id);
  }

  @Get(':id/snapshots')
  snapshots(@CurrentUser() user: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.fleet.snapshots(user.id, id);
  }

  @Post(':id/refresh')
  @HttpCode(202)
  @ApiBody({ schema: { type: 'object', required: ['action'], properties: { action: { type: 'string', enum: [...actions] } } } })
  refresh(@CurrentUser() user: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() input: RefreshServerDto) {
    return this.fleet.enqueue(user.id, id, input.action);
  }

  @Get(':id/tasks')
  tasks(@CurrentUser() user: Principal, @Param('id', ParseUUIDPipe) id: string, @Query() query: TaskPageDto) {
    return this.fleet.tasks(user.id, id, query);
  }

  @Get(':id/tasks/:taskId')
  task(@CurrentUser() user: Principal, @Param('id', ParseUUIDPipe) id: string, @Param('taskId', ParseUUIDPipe) taskId: string) {
    return this.fleet.task(user.id, id, taskId);
  }
}

@ApiTags('Agents')
@ApiBearerAuth()
@Controller('agents')
export class AgentsController {
  constructor(private readonly fleet: FleetService) {}

  @Get()
  list(@CurrentUser() user: Principal, @Query() query: AgentPageDto) {
    return this.fleet.listAgents(user.id, query);
  }
}

@ApiTags('Agent')
@Public()
@Controller('agent')
export class AgentController {
  constructor(private readonly fleet: FleetService, private readonly transport: AgentTransport,
    private readonly state: AgentState, private readonly release: AgentRelease) {}

  private async withTransport<T>(response: Response, operation: () => Promise<T>) {
    try {
      return await operation();
    } catch (error) {
      if (!(error instanceof RedisUnavailable)) throw error;
      this.state.degraded('poll or heartbeat');
      response.setHeader('Retry-After', 360);
      throw apiError(503, 'AGENT_TRANSPORT_DEGRADED', 'Kênh liên lạc Agent tạm thời gián đoạn.');
    }
  }

  @Post('register')
  @RateLimit('agent-register')
  @ApiBody({ schema: { type: 'object', required: ['registrationToken', 'version'],
    properties: { registrationToken: { type: 'string', writeOnly: true, minLength: 64, maxLength: 64 }, version: { type: 'string' } } } })
  register(@Body() input: RegisterAgentDto) {
    return this.fleet.register(input);
  }

  @Post('heartbeat')
  @HttpCode(200)
  @UseGuards(AgentGuard)
  @ApiBearerAuth('agent')
  heartbeat(@Req() request: AgentRequest, @Body() input: AgentHeartbeatDto, @Res({ passthrough: true }) response: Response) {
    if (input?.permissions && (!input.startup || !input.version ||
      (input.permissions.mode === 'ADMINISTRATOR'
        ? input.permissions.uid !== 0 || input.permissions.filesystem !== 'HOST'
        : input.permissions.filesystem === 'HOST'))) {
      throw apiError(400, 'INVALID_AGENT_PERMISSIONS', 'Báo cáo quyền Agent không hợp lệ.');
    }
    if (input?.startup) return this.fleet.startup(request.agentHash, input.version, input.permissions);
    return this.withTransport(response, () => this.transport.heartbeat(request.agentHash, input?.version));
  }

  @Post('tasks/poll')
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  @UseGuards(AgentGuard)
  @ApiBearerAuth('agent')
  poll(@Req() request: AgentRequest, @Body() input: AgentPollDto, @Res({ passthrough: true }) response: Response) {
    if (input?.mode === 'claim') return this.fleet.mqttClaim(request.agentHash, input.version);
    return this.withTransport(response, () => this.transport.poll(request.agentHash, input?.version));
  }

  @Post('mqtt-credentials')
  @HttpCode(200)
  @UseGuards(AgentGuard)
  @ApiBearerAuth('agent')
  mqttCredentials(@Req() request: AgentRequest, @Body() input: AgentPresenceDto,
    @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    return this.fleet.mqttCredential(request.agentHash, input?.version);
  }

  @Post('tasks/:id/result')
  @HttpCode(200)
  @UseGuards(AgentGuard)
  @ApiBearerAuth('agent')
  @ApiBody({ schema: { type: 'object', required: ['leaseToken', 'status'], properties: {
    leaseToken: { type: 'string', format: 'uuid', writeOnly: true },
    status: { type: 'string', enum: ['SUCCESS', 'FAILED', 'TIMEOUT'] },
    result: { type: 'object', description: 'Schema depends on the task action.' }, errorCode: { type: 'string' },
  } } })
  async result(@Req() request: AgentRequest, @Param('id', ParseUUIDPipe) id: string, @Body() input: AgentResultDto) {
    return this.fleet.result(await this.fleet.authenticateHash(request.agentHash), id, input);
  }

  @Post('file-tasks/:id/result')
  @HttpCode(200)
  @UseGuards(AgentGuard)
  @ApiBearerAuth('agent')
  async fileResult(@Req() request: AgentRequest, @Param('id', ParseUUIDPipe) id: string, @Body() input: FileResultDto) {
    return this.fleet.fileResult(await this.fleet.authenticateHash(request.agentHash), id, input);
  }

  @Post('revoke')
  @HttpCode(200)
  @UseGuards(AgentGuard)
  @ApiBearerAuth('agent')
  async revoke(@Req() request: AgentRequest) {
    return this.fleet.selfRevoke(await this.fleet.authenticateHash(request.agentHash));
  }

  @Get('version')
  version() {
    return this.release.publicMetadata();
  }
}
