import { Module } from '@nestjs/common';
import { AssignmentService } from '../assignments/assignment.service';
import { RoutingService } from './routing.service';
import { WorkflowsController } from './workflows.controller';
import { WorkflowsService } from './workflows.service';

@Module({ controllers: [WorkflowsController], providers: [WorkflowsService, RoutingService, AssignmentService], exports: [RoutingService, AssignmentService, WorkflowsService] })
export class WorkflowsModule {}
