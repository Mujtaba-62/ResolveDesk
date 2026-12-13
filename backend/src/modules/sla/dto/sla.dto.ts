import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsInt, Max, Min } from 'class-validator';
import { TicketPriority } from '../../../database/entities';

export class CreateSlaPolicyDto {
  @ApiProperty({ enum: TicketPriority }) @IsEnum(TicketPriority) priority: TicketPriority;
  @ApiProperty({ example: 120 }) @IsInt() @Min(1) @Max(60 * 24 * 30) responseMinutes: number;
  @ApiProperty({ example: 1440 }) @IsInt() @Min(1) @Max(60 * 24 * 90) resolutionMinutes: number;
}
