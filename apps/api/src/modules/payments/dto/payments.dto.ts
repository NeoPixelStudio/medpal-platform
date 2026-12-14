import { Type } from 'class-transformer';
import {
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

/** Evento normalizado del proveedor de pagos. */
export class PaymentWebhookDto {
  /** Id interno del pago (si el proveedor lo devuelve). */
  @IsOptional()
  @IsUUID()
  paymentId?: string;

  /** Id de la transacción en el proveedor. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  providerTransactionId?: string;

  @IsIn(['PAID', 'APPROVED', 'FAILED', 'REFUNDED', 'CANCELLED'])
  status!: 'PAID' | 'APPROVED' | 'FAILED' | 'REFUNDED' | 'CANCELLED';

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  amount?: number;

  @IsOptional()
  @IsString()
  @MaxLength(8)
  currency?: string;
}
