import { Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  Max,
  MaxLength,
  MinLength,
} from 'class-validator';
import { CreditMovementType } from '@prisma/client';
import { PageQueryDto } from '../../catalog/dto/catalog.dto';

export class LedgerQueryDto extends PageQueryDto {
  @IsOptional()
  @IsEnum(CreditMovementType)
  type?: CreditMovementType;
}

export class TransferDto {
  /** Cómo identificar al destinatario. */
  @IsIn(['EMAIL', 'CEDULA'])
  destinationType!: 'EMAIL' | 'CEDULA';

  @IsString()
  @MinLength(3)
  @MaxLength(160)
  destination!: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'El monto admite como máximo 2 decimales' })
  @IsPositive()
  @Max(100_000)
  amount!: number;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;
}
