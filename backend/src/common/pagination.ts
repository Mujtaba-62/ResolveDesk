import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';

export class PageQueryDto {
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @ApiPropertyOptional({ default: 20, maximum: 100 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 20;
  @ApiPropertyOptional({ enum: ['ASC', 'DESC'] }) @IsOptional() @IsIn(['ASC', 'DESC', 'asc', 'desc']) sortOrder?: string;
}

export interface Page<T> { items: T[]; meta: { page: number; limit: number; total: number; totalPages: number } }

export function toPage<T>(items: T[], total: number, page: number, limit: number): Page<T> {
  return { items, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}
export function sortDir(s?: string): 'ASC' | 'DESC' { return s && s.toUpperCase() === 'ASC' ? 'ASC' : 'DESC'; }
