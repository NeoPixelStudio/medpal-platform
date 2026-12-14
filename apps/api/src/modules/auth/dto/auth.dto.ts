import { IsEmail, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

const PASSWORD_RULE = /^(?=.*[A-Za-z])(?=.*\d).+$/;

export class LoginDto {
  /** Login o correo electrónico. */
  @IsString()
  @MinLength(3)
  @MaxLength(160)
  identifier!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password!: string;
}

export class RegisterDto {
  @IsString()
  @Matches(/^[a-zA-Z0-9._-]{4,40}$/, {
    message: 'El login debe tener entre 4 y 40 caracteres (letras, números, punto, guion o guion bajo)',
  })
  login!: string;

  @IsEmail({}, { message: 'El correo electrónico no es válido' })
  @MaxLength(160)
  email!: string;

  @IsString()
  @MinLength(10, { message: 'La contraseña debe tener al menos 10 caracteres' })
  @MaxLength(128)
  @Matches(PASSWORD_RULE, {
    message: 'La contraseña debe incluir al menos una letra y un número',
  })
  password!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(80)
  nombres!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(80)
  apellidos!: string;

  /** Cédula de identidad (10 dígitos en Ecuador). */
  @IsOptional()
  @IsString()
  @Matches(/^\d{10}$/, { message: 'La cédula debe tener 10 dígitos' })
  cedulaIdentidad?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  telefono?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  celular?: string;
}

export class RefreshTokenDto {
  @IsString()
  @MinLength(20)
  refreshToken!: string;
}

export class ChangePasswordDto {
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  currentPassword!: string;

  @IsString()
  @MinLength(10, { message: 'La contraseña debe tener al menos 10 caracteres' })
  @MaxLength(128)
  @Matches(PASSWORD_RULE, {
    message: 'La contraseña debe incluir al menos una letra y un número',
  })
  newPassword!: string;
}
