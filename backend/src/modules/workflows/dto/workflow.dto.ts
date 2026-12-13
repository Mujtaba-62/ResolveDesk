import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsEnum, IsIn, IsInt, IsOptional, IsString, IsUUID, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { MembershipRole, TicketType } from '../../../database/entities';

export class WorkflowStepDto {
  @ApiProperty({ example: 'IT manager approval' }) @IsString() @MinLength(2) @MaxLength(120) name: string;
  @ApiProperty({ enum: ['ORG_ADMIN', 'DEPT_MANAGER'] }) @IsIn([MembershipRole.ORG_ADMIN, MembershipRole.DEPT_MANAGER]) approverRole: MembershipRole;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsUUID() approverDepartmentId?: string | null;
}

export class CreateWorkflowDto {
  @ApiProperty({ example: 'Equipment purchase' }) @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value)) @IsString() @MinLength(2) @MaxLength(120) name: string;
  @ApiProperty({ enum: TicketType }) @IsEnum(TicketType) ticketType: TicketType;
  @ApiPropertyOptional({ nullable: true, description: 'Null = type-wide fallback' }) @IsOptional() @IsUUID() categoryId?: string | null;
  @ApiProperty({ type: [WorkflowStepDto] }) @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => WorkflowStepDto) steps: WorkflowStepDto[];
}

export class UpdateDraftDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MinLength(2) @MaxLength(120) name?: string;
  @ApiProperty({ type: [WorkflowStepDto] }) @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => WorkflowStepDto) steps: WorkflowStepDto[];
}

export class SetWorkflowActiveDto { @ApiProperty() @IsBoolean() active: boolean }

export class ApprovalDecisionDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] }) @IsIn(['APPROVED', 'REJECTED']) decision: 'APPROVED' | 'REJECTED';
  @ApiPropertyOptional({ example: 'Budget confirmed' }) @IsOptional() @IsString() @MaxLength(1000) reason?: string;
  @ApiProperty({ example: 2 }) @IsInt() @Min(1) version: number;
}
