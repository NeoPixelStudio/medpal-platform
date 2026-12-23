import { IsEmail, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

const PASSWORD_RULE = /^(?=.*[A-Za-z])(?=.*\d).+$/;
const LOGIN_RULE = /^[a-zA-Z0-9._-]{4,40}$/;
const LOGIN_MESSAGE =
  'El login debe tener entre 4 y 40 caracteres (letras, números, punto, guion o guion bajo)';
const PASSWORD_MESSAGE = 'La contraseña debe incluir al menos una letra y un número';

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
  @Matches(LOGIN_RULE, { message: LOGIN_MESSAGE })
  login!: string;

  @IsEmail({}, { message: 'El correo electrónico no es válido' })
  @MaxLength(160)
  email!: string;

  @IsString()
  @MinLength(10, { message: 'La contraseña debe tener al menos 10 caracteres' })
  @MaxLength(128)
  @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE })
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

/** Registro de un profesional de la salud. La cuenta nace PENDING hasta activarse. */
export class RegisterDoctorDto {
  @IsString()
  @Matches(LOGIN_RULE, { message: LOGIN_MESSAGE })
  login!: string;

  @IsEmail({}, { message: 'El correo electrónico no es válido' })
  @MaxLength(160)
  email!: string;

  @IsString()
  @MinLength(10, { message: 'La contraseña debe tener al menos 10 caracteres' })
  @MaxLength(128)
  @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE })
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

  /** Registro médico del Ministerio de Salud Pública. */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  msp?: string;

  /** Código de la SENESCYT. */
  @IsOptional()
  @IsString()
  @MaxLength(60)
  codigoSenescyt?: string;
}

/** Registro de una institución de salud. La cuenta nace PENDING hasta activarse. */
export class RegisterInstitutionDto {
  @IsString()
  @Matches(LOGIN_RULE, { message: LOGIN_MESSAGE })
  login!: string;

  @IsEmail({}, { message: 'El correo electrónico no es válido' })
  @MaxLength(160)
  email!: string;

  @IsString()
  @MinLength(10, { message: 'La contraseña debe tener al menos 10 caracteres' })
  @MaxLength(128)
  @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE })
  password!: string;

  /** Nombre comercial de la institución. */
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  nombre!: string;

  /** Razón social. */
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  razonSocial?: string;

  /** RUC ecuatoriano (13 dígitos). */
  @IsOptional()
  @IsString()
  @Matches(/^\d{13}$/, { message: 'El RUC debe tener 13 dígitos' })
  ruc?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  telefono?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  direccion?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  ciudad?: string;
}

export class ActivateAccountDto {
  /** Código de activación recibido por correo. */
  @IsString()
  @MinLength(20)
  @MaxLength(200)
  token!: string;
}

export class ResendActivationDto {
  /** Login o correo electrónico de la cuenta pendiente. */
  @IsString()
  @MinLength(3)
  @MaxLength(160)
  identifier!: string;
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
  @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE })
  newPassword!: string;
}
