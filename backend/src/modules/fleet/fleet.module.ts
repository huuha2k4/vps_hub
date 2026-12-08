import { Module } from '@nestjs/common';
import { FleetService } from './fleet.service';
import { AgentController, AgentGuard, AgentsController, ServersController } from './fleet.controller';
import { AgentRelease } from './agent-release';
import { AgentState } from './agent-state';
import { AgentTransport } from './agent-transport';
import { MqttBroker } from './mqtt-broker';

@Module({ controllers: [ServersController, AgentController, AgentsController], providers: [FleetService, AgentGuard, AgentState, AgentTransport, MqttBroker, AgentRelease] })
export class FleetModule {}
