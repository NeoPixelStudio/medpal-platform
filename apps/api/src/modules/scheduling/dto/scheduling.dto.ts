import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { AppointmentStatus } from '@prisma/client';
import { PageQueryDto } from '../../catalog/dto/catalog.dto';

export const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export class AvailabilityQueryDto {
  /** Fecha local (YYYY-MM-DD) de inicio del rango. */
  @Matches(DATE_PATTERN, { message: 'from debe tener formato YYYY-MM-DD' })
  from!: string;

  /** Fecha local final (incluida). Máximo 31 días. */
  @IsOptional()
  @Matches(DATE_PATTERN, { message: 'to debe tener formato YYYY-MM-DD' })
  to?: string;
}

export class CreateAppointmentDto {
  @IsUUID()
  officeId!: string;

  /** Instante de inicio en ISO 8601 (UTC). */
  @IsISO8601({ strict: true })
  startAt!: string;

  @IsOptional()
  @IsUUID()
  serviceId?: string;

  @IsOptional()
  @IsUUID()
  specialtyId?: string;

  /** Si es true, aplica créditos del paciente. */
  @IsOptional()
  @IsBoolean()
  useCredits?: boolean;

  /** Créditos a usar; si se omite con useCredits, se usan los máximos posibles. */
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(500)
  creditsToUse?: number;

  @IsOptional()
  @IsString()
  @Matches(/^\+?\d{7,15}$/, { message: 'El teléfono debe tener entre 7 y 15 dígitos' })
  phoneNumber?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  thirdPartyDocument?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  thirdPartyName?: string;
}

export class MyAppointmentsQueryDto extends PageQueryDto {
  @IsOptional()
  @IsEnum(AppointmentStatus)
  status?: AppointmentStatus;

  @IsOptional()
  @Matches(DATE_PATTERN)
  from?: string;

  @IsOptional()
  @Matches(DATE_PATTERN)
  to?: string;
}

export class RescheduleDto {
  @IsISO8601({ strict: true })
  startAt!: string;
}

export class CancelDto {
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}
