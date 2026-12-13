import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

const normalizeEmail = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value);

export class RegisterDto {
  @ApiProperty({ example: 'new.user@example.test' }) @Transform(normalizeEmail) @IsEmail() @MaxLength(254) email: string;
  @ApiProperty({ example: 'New User' }) @IsString() @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value)) @MinLength(2) @MaxLength(120) name: string;
  @ApiProperty({ example: 'a-long-passphrase', minLength: 12 }) @IsString() @MinLength(12) @MaxLength(128) password: string;
}

export class LoginDto {
  @ApiProperty({ example: 'requester@uni-a.test' }) @Transform(normalizeEmail) @IsEmail() email: string;
  @ApiProperty({ example: 'Password123!demo' }) @IsString() @MaxLength(128) password: string;
}

const slug = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() || undefined : value);

export class RegisterWithOrgDto extends RegisterDto {
  @ApiPropertyOptional({ example: 'university-a', description: 'Organization to join as a requester' }) @IsOptional() @Transform(slug) @IsString() @Matches(/^[a-z0-9]+(-[a-z0-9]+)*$/) @MaxLength(60) organizationSlug?: string;
}
export class EmailDto {
  @ApiProperty() @Transform(normalizeEmail) @IsEmail() @MaxLength(254) email: string;
}
export class VerifyEmailDto extends EmailDto {
  @ApiProperty({ example: '123456' }) @IsString() @Matches(/^\d{6}$/, { message: 'The code has 6 digits' }) code: string;
}
export class ResetPasswordDto extends VerifyEmailDto {
  @ApiProperty({ minLength: 12 }) @IsString() @MinLength(12) @MaxLength(128) password: string;
}
export class GoogleLoginDto {
  @ApiProperty({ description: 'Google ID token from Google Identity Services' }) @IsString() @MinLength(20) @MaxLength(4096) credential: string;
  @ApiPropertyOptional() @IsOptional() @Transform(slug) @IsString() @Matches(/^[a-z0-9]+(-[a-z0-9]+)*$/) @MaxLength(60) organizationSlug?: string;
}
export class JoinOrganizationDto {
  @ApiProperty({ example: 'university-a' }) @Transform(slug) @IsString() @Matches(/^[a-z0-9]+(-[a-z0-9]+)*$/) @MaxLength(60) organizationSlug: string;
}
