import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEmail, IsEnum, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';
import { MembershipRole } from '../../../database/entities';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreateOrganizationDto {
  @ApiProperty({ example: 'University A' }) @Transform(trim) @IsString() @MinLength(2) @MaxLength(120) name: string;
  @ApiProperty({ example: 'university-a' }) @IsString() @Matches(/^[a-z0-9]+(-[a-z0-9]+)*$/) @MaxLength(60) slug: string;
  @ApiPropertyOptional({ description: 'Email of an existing registered user to become the first org admin' }) @IsOptional() @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value)) @IsEmail() adminEmail?: string;
}
export class UpdateOrganizationDto {
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MinLength(2) @MaxLength(120) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}
/** Platform admin edits: organization metadata only. */
export class PlatformUpdateOrganizationDto {
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MinLength(2) @MaxLength(120) name?: string;
  @ApiPropertyOptional({ example: 'university-a' }) @IsOptional() @IsString() @Matches(/^[a-z0-9]+(-[a-z0-9]+)*$/) @MaxLength(60) slug?: string;
  @ApiPropertyOptional({ description: 'false blocks every member from the organization; all data is kept' }) @IsOptional() @IsBoolean() isActive?: boolean;
}
export class AddMembershipDto {
  @ApiProperty({ example: 'someone@example.test' }) @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value)) @IsEmail() email: string;
  @ApiProperty({ enum: MembershipRole }) @IsEnum(MembershipRole) role: MembershipRole;
}
export class UpdateMembershipDto {
  @ApiPropertyOptional({ enum: MembershipRole }) @IsOptional() @IsEnum(MembershipRole) role?: MembershipRole;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
}
export class CreateDepartmentDto {
  @ApiProperty({ example: 'IT' }) @Transform(trim) @IsString() @MinLength(2) @MaxLength(100) name: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) description?: string;
}
export class UpdateDepartmentDto {
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MinLength(2) @MaxLength(100) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) description?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
}
export const AI_LABELS = ['IT', 'FACILITIES', 'FINANCE', 'HR', 'ADMINISTRATION', 'SECURITY'] as const;
export class CreateCategoryDto {
  @ApiProperty({ example: 'Network & Wi-Fi' }) @Transform(trim) @IsString() @MinLength(2) @MaxLength(100) name: string;
  @ApiProperty() @IsUUID() departmentId: string;
  @ApiPropertyOptional({ enum: AI_LABELS, description: 'Model class this category maps to' }) @IsOptional() @IsEnum(AI_LABELS) aiLabel?: string;
}
export class UpdateCategoryDto {
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MinLength(2) @MaxLength(100) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() departmentId?: string;
  @ApiPropertyOptional({ enum: AI_LABELS, nullable: true }) @IsOptional() @IsEnum(AI_LABELS) aiLabel?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
}
