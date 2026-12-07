import { Module } from '@nestjs/common';
import { FleetService } from './fleet.service';
import { AgentController, AgentGuard, ServersController } from './fleet.controller';
import { AgentState } from './agent-state';
import { AgentTransport } from './agent-transport';
import { MqttBroker } from './mqtt-broker';

@Module({ controllers: [ServersController, AgentController], providers: [FleetService, AgentGuard, AgentState, AgentTransport, MqttBroker] })
export class FleetModule {}
