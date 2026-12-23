import { createHash } from 'node:crypto';
import { Role, UserStatus } from '@prisma/client';
import { z } from 'zod';

/**
 * Lógica pura de la importación legacy → v1.
 *
 * No toca la base de datos: recibe un registro del export y devuelve el
 * payload que el script debe escribir. Así el mapeo, las validaciones y los
 * conflictos se prueban con `node:test` sin PostgreSQL.
 */

/** Marca del asiento inicial de saldo en el ledger. */
export const LEGACY_IMPORT_REFERENCE = 'LEGACY_IMPORT';

/** Roles que la v1 entiende; cualquier otro se rechaza. */
export const KNOWN_ROLES: readonly Role[] = [
  Role.ROLE_CLI,
  Role.ROLE_MED,
  Role.ROLE_ADMIN,
  Role.ROLE_SUPPORT,
  Role.ROLE_SEC,
  Role.ROLE_LAB,
  Role.ROLE_INS,
];

/**
 * Roles que el importador acepta pero cuyo perfil aún no se mapea:
 * `Secretary`, `LaboratoryTechnician` e `Institution` se crean en v1 al
 * registrarse; el usuario importado conserva el rol y se avisa en el reporte.
 */
const PROFILE_ROLE_LABELS: Partial<Record<Role, string>> = {
  [Role.ROLE_SEC]: 'secretaría',
  [Role.ROLE_LAB]: 'laboratorio',
  [Role.ROLE_INS]: 'institución',
};
const UNMAPPED_PROFILE_ROLES = new Set<Role>([Role.ROLE_SEC, Role.ROLE_LAB, Role.ROLE_INS]);

const ROLE_SET = new Set<string>(KNOWN_ROLES);
const STATUS_SET = new Set<string>(Object.values(UserStatus));
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Acepta hashes de Spring (`$2a$`, `$2b$`, `$2y$`) y el prefijo `{bcrypt}`.
const BCRYPT_RE = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type IssueCode =
  | 'INVALID_RECORD'
  | 'MISSING_LOGIN'
  | 'INVALID_LOGIN'
  | 'INVALID_ID'
  | 'INVALID_PASSWORD_HASH'
  | 'INVALID_EMAIL'
  | 'NO_ROLE'
  | 'UNKNOWN_ROLE'
  | 'PROFILE_UNMAPPED'
  | 'MISSING_NAMES'
  | 'INVALID_CREDITS'
  | 'CREDITS_WITHOUT_CLIENT'
  | 'INVALID_DISCOUNT'
  | 'DUPLICATE_LOGIN'
  | 'DUPLICATE_EMAIL'
  | 'DUPLICATE_CEDULA'
  | 'EXISTS'
  | 'EMAIL_TAKEN'
  | 'CEDULA_TAKEN'
  | 'CREATE_FAILED';

export interface ImportIssue {
  code: IssueCode;
  severity: 'error' | 'warning';
  /** Posición del registro en el archivo (0-based). */
  index: number;
  /** Huella del login para localizar la fila sin exponer datos personales. */
  loginHash: string;
  message: string;
}

export interface MappedClient {
  id?: string;
  cedulaIdentidad: string | null;
  tituloHonorifico: string | null;
  nombres: string;
  apellidos: string;
  fechaNacimiento: Date | null;
  sexo: string | null;
  tipoSangre: string | null;
  telefono: string | null;
  celular: string | null;
  direccion: string | null;
  ciudad: string | null;
  pais: string | null;
  nacionalidad: string | null;
  instruccion: string | null;
  ocupacion: string | null;
  estadoCivil: string | null;
  fotoNombre: string | null;
  alergias: string | null;
  datosRelevantes: string | null;
  descuento: number;
  perfilValido: boolean;
  primerLogin: boolean;
  primeraCompra: boolean;
  nuevasTransacciones: boolean;
  createdAt?: Date;
}

export interface MappedDoctor {
  id?: string;
  tituloHonorifico: string | null;
  nombres: string;
  apellidos: string;
  msp: string | null;
  acess: string | null;
  declaracionProfesional: string | null;
  practicaDesde: Date | null;
  numeroTelefono: string | null;
  medActivo: boolean;
  medVisible: boolean;
  fotoNombre: string | null;
  createdAt?: Date;
}

export interface MappedLegacyUser {
  id?: string;
  login: string;
  email: string | null;
  passwordHash: string;
  roles: Role[];
  status: UserStatus;
  emailVerifiedAt: Date | null;
  lastLoginAt: Date | null;
  createdAt?: Date;
  langKey: string;
  client: MappedClient | null;
  doctor: MappedDoctor | null;
  /** Saldo inicial de créditos; 0 si no aplica. */
  credits: number;
}

export type MappingResult =
  | { ok: true; value: MappedLegacyUser; warnings: ImportIssue[] }
  | { ok: false; issues: ImportIssue[] };

export interface ParsedExport {
  source: string | null;
  exportedAt: string | null;
  tenant: string | null;
  users: Array<Record<string, unknown>>;
}

export class ImportInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportInputError';
  }
}

// ── Lectura tolerante de un export legacy ──────────────────────────

type RecordLike = Record<string, unknown>;

const asRecord = (value: unknown): RecordLike =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as RecordLike)
    : {};

const asString = (value: unknown): string | undefined => {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? undefined : trimmed;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
};

const asBoolean = (value: unknown): boolean | undefined => {
  if (typeof value === 'boolean') return value;
  const text = asString(value)?.toLowerCase();
  if (text === 'true' || text === 'si' || text === 'sí' || text === '1') return true;
  if (text === 'false' || text === 'no' || text === '0') return false;
  return undefined;
};

const asDate = (value: unknown): Date | undefined => {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? undefined : value;
  const text = asString(value);
  if (!text) return undefined;
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
};

/** Busca el primer valor no vacío probando varias fuentes y alias. */
const pick = (
  sources: RecordLike[],
  keys: string[],
): unknown => {
  for (const source of sources) {
    for (const key of keys) {
      const value = source[key];
      if (value !== undefined && value !== null && value !== '') return value;
    }
  }
  return undefined;
};

const pickString = (sources: RecordLike[], keys: string[]): string | undefined =>
  asString(pick(sources, keys));

/** Huella estable y corta para reportar sin escribir el identificador. */
export const maskIdentifier = (value: string): string =>
  createHash('sha256').update(value).digest('hex').slice(0, 10);

export const isUuid = (value: string): boolean => UUID_RE.test(value);

/**
 * Recorta y colapsa espacios internos.
 *
 * El export legacy trae tabuladores y espacios sobrantes en identificadores y
 * nombres (`"\t1007-…"`, `"Dr. "`). Copiarlos tal cual rompe búsquedas,
 * comparaciones y conciliaciones con el sistema anterior.
 */
export const normalizeText = (value: string | undefined): string | undefined => {
  if (!value) return undefined;
  const collapsed = value.replace(/\s+/g, ' ').trim();
  return collapsed === '' ? undefined : collapsed;
};

// ── Entrada ────────────────────────────────────────────────────────

const exportSchema = z.object({
  source: z.string().optional(),
  exportedAt: z.string().optional(),
  tenant: z.string().optional(),
  users: z.array(z.record(z.unknown())).min(1),
});

/**
 * Valida el sobre del export. Acepta `{ users: [...] }` o directamente un
 * arreglo de usuarios.
 */
export const parseLegacyExport = (input: unknown): ParsedExport => {
  const candidate = Array.isArray(input) ? { users: input } : input;
  const parsed = exportSchema.safeParse(candidate);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'raíz'}: ${issue.message}`)
      .join('; ');
    throw new ImportInputError(`El export no tiene el formato esperado (${detail})`);
  }
  return {
    source: parsed.data.source ?? null,
    exportedAt: parsed.data.exportedAt ?? null,
    tenant: parsed.data.tenant ?? null,
    users: parsed.data.users,
  };
};

// ── Identidad ──────────────────────────────────────────────────────

export interface LegacyIdentity {
  login: string | null;
  email: string | null;
  cedula: string | null;
}

const clientProfileOf = (record: RecordLike): RecordLike =>
  asRecord(record.cliente ?? record.client ?? record.cliente_legacy);

const doctorProfileOf = (record: RecordLike): RecordLike =>
  asRecord(record.doctor ?? record.medico ?? record.doctor_legacy);

export const resolveIdentity = (record: RecordLike): LegacyIdentity => {
  const client = clientProfileOf(record);
  const cedula =
    pickString([client, record], ['cedulaIdentidad', 'cedula_identidad', 'cedula']) ?? null;
  const rawLogin = pickString([record], ['login', 'username', 'usuario']);
  // El legacy permite entrar con usuario o cédula; si no hay usuario, se usa
  // la cédula como login para no perder la cuenta.
  const login = rawLogin ?? cedula;
  const rawEmail = pickString([record, client, doctorProfileOf(record)], [
    'email',
    'correo',
    'correoElectronico',
  ]);
  const email = rawEmail ? rawEmail.toLowerCase() : null;
  return { login: login ?? null, email, cedula };
};

/**
 * Detecta claves repetidas dentro del mismo archivo. Gana el primer registro;
 * los posteriores se bloquean para no adivinar cuál es el correcto.
 */
export const detectExportDuplicates = (
  records: RecordLike[],
): Map<number, ImportIssue[]> => {
  const blocked = new Map<number, ImportIssue[]>();
  const seen: Record<'login' | 'email' | 'cedula', Map<string, number>> = {
    login: new Map(),
    email: new Map(),
    cedula: new Map(),
  };
  const labels: Record<keyof typeof seen, IssueCode> = {
    login: 'DUPLICATE_LOGIN',
    email: 'DUPLICATE_EMAIL',
    cedula: 'DUPLICATE_CEDULA',
  };

  records.forEach((record, index) => {
    const identity = resolveIdentity(record);
    (Object.keys(seen) as Array<keyof typeof seen>).forEach((key) => {
      const value = identity[key];
      if (!value) return;
      const first = seen[key].get(value);
      if (first === undefined) {
        seen[key].set(value, index);
        return;
      }
      const list = blocked.get(index) ?? [];
      list.push({
        code: labels[key],
        severity: 'error',
        index,
        loginHash: identity.login ? maskIdentifier(identity.login) : '-',
        message: `La clave ${key} ya aparece en el registro #${first}`,
      });
      blocked.set(index, list);
    });
  });

  return blocked;
};

// ── Normalizadores ─────────────────────────────────────────────────

export const parseRoles = (
  raw: unknown,
): { roles: Role[]; unknown: string[] } => {
  const values = Array.isArray(raw)
    ? raw.map((item) => asString(item)).filter((item): item is string => Boolean(item))
    : (asString(raw) ?? '')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);

  const roles = new Set<Role>();
  const unknown: string[] = [];
  values.forEach((value) => {
    const normalized = value.toUpperCase();
    if (ROLE_SET.has(normalized)) {
      roles.add(normalized as Role);
    } else {
      unknown.push(value);
    }
  });
  return { roles: [...roles], unknown };
};

export const resolveStatus = (record: RecordLike): UserStatus => {
  const explicit = pickString([record], ['status', 'estado'])?.toUpperCase();
  if (explicit && STATUS_SET.has(explicit)) return explicit as UserStatus;
  if (asDate(pick([record], ['deletedAt', 'deleted_at', 'fecha_eliminacion']))) {
    return UserStatus.DELETED;
  }
  if (asBoolean(pick([record], ['cuentaActiva', 'cuenta_activa'])) === false) {
    return UserStatus.PENDING;
  }
  return UserStatus.ACTIVE;
};

/** Normaliza el hash bcrypt tal como lo exporta Spring. */
export const normalizePasswordHash = (raw: unknown): string | null => {
  const text = asString(raw);
  if (!text) return null;
  const withoutPrefix = text.replace(/^\{bcrypt\}/i, '');
  return BCRYPT_RE.test(withoutPrefix) ? withoutPrefix : null;
};

/** Créditos con dos decimales exactos; no redondea en silencio. */
export const normalizeCredits = (
  raw: unknown,
): { ok: true; value: number } | { ok: false } => {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: 0 };
  const numeric =
    typeof raw === 'number'
      ? raw
      : Number.parseFloat(String(raw).trim().replace(',', '.'));
  if (!Number.isFinite(numeric) || numeric < 0) return { ok: false };
  const cents = Math.round(numeric * 100);
  if (Math.abs(numeric * 100 - cents) > 1e-6) return { ok: false };
  if (cents > 1_000_000_000) return { ok: false };
  return { ok: true, value: cents / 100 };
};

export const normalizeDiscount = (
  raw: unknown,
): { ok: true; value: number } | { ok: false } => {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: 0 };
  const numeric =
    typeof raw === 'number'
      ? raw
      : Number.parseFloat(String(raw).trim().replace(',', '.'));
  if (!Number.isFinite(numeric) || numeric < 0 || numeric > 100) return { ok: false };
  const cents = Math.round(numeric * 100);
  if (Math.abs(numeric * 100 - cents) > 1e-6) return { ok: false };
  return { ok: true, value: cents / 100 };
};

const optionalDate = (sources: RecordLike[], keys: string[]): Date | null =>
  asDate(pick(sources, keys)) ?? null;

const optionalUuid = (sources: RecordLike[], keys: string[]): string | null => {
  const value = pickString(sources, keys);
  return value && isUuid(value) ? value : null;
};

// ── Mapeo ──────────────────────────────────────────────────────────

/**
 * Convierte un registro del export en el payload de v1.
 *
 * - Preserva los UUID legacy (necesarios para importar citas y pagos luego).
 * - Exige hash bcrypt y roles conocidos: son datos de seguridad.
 * - No inventa contraseñas, correos ni identificadores.
 */
export const mapLegacyUser = (
  record: RecordLike,
  tenantId: string,
  index: number,
): MappingResult => {
  const errors: ImportIssue[] = [];
  const warnings: ImportIssue[] = [];
  const identity = resolveIdentity(record);
  const loginHash = identity.login ? maskIdentifier(identity.login) : '-';
  const error = (code: IssueCode, message: string): void => {
    errors.push({ code, severity: 'error', index, loginHash, message });
  };
  const warning = (code: IssueCode, message: string): void => {
    warnings.push({ code, severity: 'warning', index, loginHash, message });
  };
  // Texto libre del perfil: se limpia siempre, nunca el login ni el correo.
  const text = (sources: RecordLike[], keys: string[]): string | undefined =>
    normalizeText(pickString(sources, keys));

  if (!identity.login) {
    error('MISSING_LOGIN', 'El registro no tiene usuario ni cédula para usar como login');
  } else if (identity.login.length < 3 || identity.login.length > 80) {
    error('INVALID_LOGIN', 'El login debe tener entre 3 y 80 caracteres');
  }

  const rawId = pickString([record], ['id', 'usuarioId', 'usuario_id', 'userId']);
  let id: string | undefined;
  if (rawId) {
    if (isUuid(rawId)) id = rawId;
    else error('INVALID_ID', 'El id del usuario no es un UUID válido');
  }

  if (identity.email && !EMAIL_RE.test(identity.email)) {
    error('INVALID_EMAIL', 'El correo electrónico no es válido');
  }

  const passwordHash = normalizePasswordHash(
    pick([record], ['passwordHash', 'password_hash', 'hash', 'clave', 'contrasena']),
  );
  if (!passwordHash) {
    error(
      'INVALID_PASSWORD_HASH',
      'Falta la contraseña o no es un hash bcrypt ($2a$/$2b$/$2y$)',
    );
  }

  const roleSource = pick([record, clientProfileOf(record), doctorProfileOf(record)], [
    'roles',
    'auth',
    'authorities',
  ]);
  const { roles, unknown: unknownRoles } = parseRoles(roleSource);
  const unmappedProfiles = roles
    .filter((role) => UNMAPPED_PROFILE_ROLES.has(role))
    .map((role) => PROFILE_ROLE_LABELS[role]);
  if (unmappedProfiles.length > 0) {
    warning(
      'PROFILE_UNMAPPED',
      `El perfil de ${unmappedProfiles.join(', ')} aún no se importa; el usuario se crea solo con su rol`,
    );
  }
  if (unknownRoles.length > 0) {
    error('UNKNOWN_ROLE', `Roles desconocidos: ${unknownRoles.join(', ')}`);
  }
  if (roles.length === 0) {
    error('NO_ROLE', 'El usuario no tiene ningún rol válido');
  }

  const status = resolveStatus(record);

  const clientProfile = clientProfileOf(record);
  const doctorProfile = doctorProfileOf(record);


  const creditSource =
    pick([clientProfile, record], ['totalCreditos', 'total_creditos', 'creditos']) ??
    undefined;
  const credits = normalizeCredits(creditSource);

  const hasClientRole = roles.includes(Role.ROLE_CLI);
  const hasDoctorRole = roles.includes(Role.ROLE_MED);
  const looksLikeClient =
    hasClientRole ||
    Boolean(
      pickString([clientProfile, record], ['cedula', 'cedulaIdentidad', 'cedula_identidad']),
    );
  const looksLikeDoctor =
    hasDoctorRole || Boolean(pickString([doctorProfile], ['msp', 'registroMedico']));

  // Nombres: cada perfil conserva los suyos; si faltan, se usa la raíz.
  const clientNames = text([clientProfile, record], [
    'nombres',
    'nombresCliente',
    'nombres_cliente',
  ]);
  const clientSurnames = text([clientProfile, record], ['apellidos']);
  const doctorNames = text([doctorProfile, record], [
    'nombres',
    'nombresMedico',
    'nombres_medico',
  ]);
  const doctorSurnames = text([doctorProfile, record], ['apellidos']);
  if (looksLikeClient && (!clientNames || !clientSurnames)) {
    error('MISSING_NAMES', 'Faltan nombres o apellidos del paciente');
  }
  if (looksLikeDoctor && (!doctorNames || !doctorSurnames)) {
    error('MISSING_NAMES', 'Faltan nombres o apellidos del médico');
  }

  let client: MappedClient | null = null;
  if (looksLikeClient) {
    const clientId = optionalUuid([clientProfile], ['id', 'clienteId', 'cliente_id']);
    const discount = normalizeDiscount(
      pick([clientProfile, record], ['descuento', 'descuentoAfiliado', 'descuento_afiliado']),
    );
    if (!discount.ok) {
      error('INVALID_DISCOUNT', 'El descuento debe estar entre 0 y 100 con dos decimales');
    }
    if (clientNames && clientSurnames) {
      client = {
        ...(clientId ? { id: clientId } : {}),
        cedulaIdentidad: identity.cedula,
        tituloHonorifico: text([clientProfile], ['tituloHonorifico', 'titulo_honorifico']) ?? null,
        nombres: clientNames,
        apellidos: clientSurnames,
        fechaNacimiento: optionalDate([clientProfile], [
          'fechaNacimiento',
          'fecha_nacimiento',
        ]),
        sexo: text([clientProfile], ['sexo', 'genero']) ?? null,
        tipoSangre: text([clientProfile], ['tipoSangre', 'tipo_sangre']) ?? null,
        telefono: text([clientProfile], ['telefono', 'numeroTelefono']) ?? null,
        celular: text([clientProfile], ['celular', 'numeroCelular', 'numero_celular']) ?? null,
        direccion: text([clientProfile], ['direccion']) ?? null,
        ciudad: text([clientProfile], ['ciudad']) ?? null,
        pais: text([clientProfile], ['pais', 'país']) ?? null,
        nacionalidad: text([clientProfile], ['nacionalidad']) ?? null,
        instruccion: text([clientProfile], ['instruccion', 'instrucción']) ?? null,
        ocupacion: text([clientProfile], ['ocupacion', 'ocupación']) ?? null,
        estadoCivil: text([clientProfile], ['estadoCivil', 'estado_civil']) ?? null,
        fotoNombre: text([clientProfile], ['fotoNombre', 'foto_nombre']) ?? null,
        alergias: text([clientProfile], ['alergias']) ?? null,
        datosRelevantes: text([clientProfile], ['datosRelevantes', 'datos_relevantes']) ?? null,
        descuento: discount.ok ? discount.value : 0,
        perfilValido:
          asBoolean(pick([clientProfile], ['perfilValido', 'perfil_valido'])) ?? false,
        primerLogin:
          asBoolean(pick([clientProfile], ['primerLogin', 'primer_login'])) ?? true,
        primeraCompra:
          asBoolean(pick([clientProfile], ['primeraCompra', 'primera_compra'])) ?? true,
        nuevasTransacciones:
          asBoolean(pick([clientProfile], ['nuevasTransacciones', 'nuevas_transacciones'])) ??
          false,
      };
      const clientCreatedAt = asDate(
        pick([clientProfile], ['createdAt', 'created_at', 'created_date']),
      );
      if (clientCreatedAt) client.createdAt = clientCreatedAt;
    }
    if (!credits.ok) {
      error('INVALID_CREDITS', 'Los créditos deben ser un número >= 0 con dos decimales');
    }
  } else if (credits.ok && credits.value > 0) {
    warning('CREDITS_WITHOUT_CLIENT', 'El registro trae créditos pero no tiene perfil de paciente');
  }

  let doctor: MappedDoctor | null = null;
  if (looksLikeDoctor) {
    const doctorId = optionalUuid([doctorProfile], ['id', 'doctorId', 'doctor_id']);
    if (doctorNames && doctorSurnames) {
      doctor = {
        ...(doctorId ? { id: doctorId } : {}),
        tituloHonorifico: text([doctorProfile], ['tituloHonorifico', 'titulo_honorifico']) ?? null,
        nombres: doctorNames,
        apellidos: doctorSurnames,
        msp: text([doctorProfile], ['msp', 'registroMedico']) ?? null,
        acess: text([doctorProfile], ['acess', 'acceso']) ?? null,
        declaracionProfesional:
          text([doctorProfile], ['declaracionProfesional', 'declaracion_profesional']) ?? null,
        practicaDesde: optionalDate([doctorProfile], ['practicaDesde', 'practica_desde']),
        numeroTelefono:
          text([doctorProfile], ['numeroTelefono', 'numero_telefono', 'telefono']) ?? null,
        medActivo: asBoolean(pick([doctorProfile], ['medActivo', 'med_activo'])) ?? true,
        medVisible: asBoolean(pick([doctorProfile], ['medVisible', 'med_visible'])) ?? true,
        fotoNombre: text([doctorProfile], ['fotoNombre', 'foto_nombre']) ?? null,
      };
      const doctorCreatedAt = asDate(
        pick([doctorProfile], ['createdAt', 'created_at', 'created_date']),
      );
      if (doctorCreatedAt) doctor.createdAt = doctorCreatedAt;
    }
  }

  if (errors.length > 0) return { ok: false, issues: [...errors, ...warnings] };

  return {
    ok: true,
    warnings,
    value: {
      ...(id ? { id } : {}),
      login: identity.login as string,
      email: identity.email,
      passwordHash: passwordHash as string,
      roles,
      status,
      emailVerifiedAt: optionalDate([record], [
        'emailVerifiedAt',
        'email_verified_at',
        'fechaVerificacion',
      ]),
      lastLoginAt: optionalDate([record], ['lastLoginAt', 'last_login', 'ultimoLogin']),
      createdAt: asDate(pick([record], ['createdAt', 'created_at', 'registro_date', 'created_date'])),
      langKey: text([record], ['langKey', 'lang_key', 'idioma']) ?? 'es',
      client,
      doctor,
      credits: credits.ok ? credits.value : 0,
    },
  };
};

/** Resumen legible para consola (nunca incluye el login ni datos personales). */
export const describeIssues = (issues: ImportIssue[]): string =>
  issues
    .map(
      (issue) =>
        `#${issue.index} ${issue.severity === 'error' ? 'ERROR' : 'AVISO'} ${issue.code} (${issue.loginHash}): ${issue.message}`,
    )
    .join('\n');
