import { Transform } from 'class-transformer';
import { IsEmail, IsOptional, IsString, IsUrl, Length, Matches, MaxLength, ValidateIf } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { normalizeIdentity } from '../../common/utils/credentials';

const normalize = ({ value }: { value: unknown }) => typeof value === 'string' ? normalizeIdentity(value) : value;
const trim = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value;

export class RegisterDto {
  @ApiProperty({ minLength: 3, maxLength: 64, example: 'vpshub' })
  @Transform(normalize)
  @IsString()
  @Matches(/^[a-z0-9][a-z0-9._-]{2,63}$/)
  username!: string;

  @ApiProperty({ format: 'email', maxLength: 254 })
  @Transform(normalize)
  @IsEmail()
  @Length(3, 254)
  email!: string;

  @ApiProperty({ minLength: 1, maxLength: 120 })
  @Transform(trim)
  @IsString()
  @Length(1, 120)
  @Matches(/^[^\p{Cc}]+$/u)
  fullName!: string;

  @ApiProperty({ format: 'password', minLength: 8, maxLength: 128, writeOnly: true })
  @IsString()
  @Length(8, 128)
  password!: string;

  @ApiProperty({ format: 'password', minLength: 8, maxLength: 128, writeOnly: true })
  @IsString()
  @Length(8, 128)
  confirmPassword!: string;
}

export class LoginDto {
  @ApiProperty({ description: 'Email hoặc username', maxLength: 254 })
  @Transform(normalize)
  @IsString()
  @Length(1, 254)
  identifier!: string;

  @ApiProperty({ format: 'password', maxLength: 128, writeOnly: true })
  @IsString()
  @Length(1, 128)
  password!: string;
}

const normalizeOptionalUrl = ({ value }: { value: unknown }) => {
  if (value === null) return null;
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
};

export class ProfileDto {
  @ApiPropertyOptional({ minLength: 1, maxLength: 120 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 120)
  @Matches(/^[^\p{Cc}]+$/u)
  fullName?: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 2048 })
  @IsOptional()
  @Transform(normalizeOptionalUrl)
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(2048)
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  avatarUrl?: string | null;
}

export class PasswordDto {
  @ApiProperty({ format: 'password', maxLength: 128, writeOnly: true })
  @IsString()
  @Length(1, 128)
  currentPassword!: string;

  @ApiProperty({ format: 'password', minLength: 8, maxLength: 128, writeOnly: true })
  @IsString()
  @Length(8, 128)
  newPassword!: string;

  @ApiProperty({ format: 'password', minLength: 8, maxLength: 128, writeOnly: true })
  @IsString()
  @Length(8, 128)
  confirmPassword!: string;
}
