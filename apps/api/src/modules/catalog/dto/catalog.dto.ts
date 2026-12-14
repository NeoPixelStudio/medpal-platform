import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

export class PageQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class DoctorQueryDto extends PageQueryDto {
  @IsOptional()
  @IsUUID()
  specialtyId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  city?: string;

  /** Búsqueda por nombre o apellido. */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  q?: string;
}

export class InstitutionQueryDto extends PageQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  city?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  q?: string;
}

export class OfficeQueryDto extends PageQueryDto {
  @IsOptional()
  @IsUUID()
  doctorId?: string;

  @IsOptional()
  @IsUUID()
  institutionId?: string;

  @IsOptional()
  @IsUUID()
  specialtyId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  city?: string;
}

export class ServiceQueryDto extends PageQueryDto {
  @IsOptional()
  @IsUUID()
  doctorId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  q?: string;
}

export class PromotionQueryDto {
  @IsOptional()
  @IsUUID()
  specialtyId?: string;

  @IsOptional()
  @IsUUID()
  doctorId?: string;
}

export class SpecialtyQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  q?: string;
}
