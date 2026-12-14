/**
 * Importa usuarios del backend legacy a la API v1.
 *
 * Uso:
 *   npm run db:import:legacy -- --file ./tmp/usuarios-legacy.json
 *   npm run db:import:legacy -- --file ./tmp/usuarios-legacy.json --apply
 *
 * Sin `--apply` es un ensayo: valida el archivo y comprueba conflictos contra
 * la base, pero no escribe nada. El reporte se guarda en `tmp/` (ignorado por
 * git) y solo contiene huellas de login, nunca datos personales.
 */
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { ActorType, CreditMovementType, Prisma, PrismaClient } from '@prisma/client';
import {
  LEGACY_IMPORT_REFERENCE,
  ImportInputError,
  describeIssues,
  detectExportDuplicates,
  isUuid,
  mapLegacyUser,
  maskIdentifier,
  parseLegacyExport,
  resolveIdentity,
  type ImportIssue,
  type MappedLegacyUser,
} from '../src/import/legacy-users';

interface Options {
  file: string;
  apply: boolean;
  tenant: string;
  report: string;
  limit: number | null;
  failFast: boolean;
  debug: boolean;
}

interface Totals {
  total: number;
  duplicated: number;
  invalid: number;
  planned: number;
  created: number;
  conflicts: number;
  warnings: number;
}

const USAGE = `Importación de usuarios legacy → v1

Opciones:
  --file <ruta>       Export JSON (obligatorio)
  --apply             Escribe en la base (por defecto solo simula)
  --tenant <slug>     Tenant destino (por defecto: medpal)
  --limit <n>         Procesa solo los primeros n registros
  --report <ruta>     Ruta del reporte JSON
  --fail-fast         Se detiene en el primer error de escritura
  --debug             Muestra el error original de PostgreSQL
  --help              Esta ayuda`;

const parseArgs = (argv: string[]): Options | null => {
  // npm ejecuta el script en el directorio del workspace; `INIT_CWD` conserva
  // el directorio desde donde se lanzó `npm run` para resolver rutas relativas.
  const baseDir = process.env.INIT_CWD ?? process.cwd();
  const valueOf = (name: string): string | undefined => {
    const inline = argv.find((arg) => arg.startsWith(`${name}=`));
    if (inline) return inline.slice(name.length + 1);
    const index = argv.indexOf(name);
    return index >= 0 ? argv[index + 1] : undefined;
  };

  if (argv.includes('--help') || argv.includes('-h')) return null;

  const file = valueOf('--file');
  if (!file) throw new ImportInputError('Falta --file con la ruta del export JSON');

  const limitRaw = valueOf('--limit');
  const limit = limitRaw ? Number.parseInt(limitRaw, 10) : null;
  if (limit !== null && (!Number.isFinite(limit) || limit <= 0)) {
    throw new ImportInputError('--limit debe ser un entero mayor que cero');
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  return {
    file: resolve(baseDir, file),
    apply: argv.includes('--apply'),
    tenant: valueOf('--tenant') ?? 'medpal',
    report: resolve(baseDir, valueOf('--report') ?? `tmp/legacy-import-report-${stamp}.json`),
    limit,
    failFast: argv.includes('--fail-fast'),
    debug: argv.includes('--debug'),
  };
};

/**
 * Carga `apps/api/.env` cuando el proceso no trae DATABASE_URL. No sobrescribe
 * variables ya definidas.
 */
const loadLocalEnv = (): void => {
  if (process.env.DATABASE_URL) return;
  const roots = [process.cwd()];
  if (process.env.INIT_CWD && process.env.INIT_CWD !== process.cwd()) {
    roots.push(process.env.INIT_CWD);
  }
  for (const root of roots) {
    for (const name of ['.env', '.env.local', 'apps/api/.env']) {
      try {
        process.loadEnvFile(resolve(root, name));
        if (process.env.DATABASE_URL) return;
      } catch {
        // Sin archivo local: se usa el entorno del proceso.
      }
    }
  }
};

const issue = (record: Record<string, unknown>, index: number, code: ImportIssue['code'], message: string): ImportIssue => {
  const identity = resolveIdentity(record);
  return {
    code,
    severity: 'error',
    index,
    loginHash: identity.login ? maskIdentifier(identity.login) : '-',
    message,
  };
};

const createUser = async (
  prisma: PrismaClient,
  tenantId: string,
  mapped: MappedLegacyUser,
): Promise<void> => {
  await prisma.$transaction(async (tx) => {
    const data: Prisma.UserCreateInput = {
      ...(mapped.id ? { id: mapped.id } : {}),
      tenant: { connect: { id: tenantId } },
      login: mapped.login,
      email: mapped.email,
      passwordHash: mapped.passwordHash,
      roles: mapped.roles,
      status: mapped.status,
      emailVerifiedAt: mapped.emailVerifiedAt,
      lastLoginAt: mapped.lastLoginAt,
      langKey: mapped.langKey,
      ...(mapped.createdAt ? { createdAt: mapped.createdAt } : {}),
      ...(mapped.client
        ? {
            client: {
              create: {
                tenantId,
                ...mapped.client,
              },
            },
          }
        : {}),
      ...(mapped.doctor
        ? {
            doctor: {
              create: {
                tenantId,
                ...mapped.doctor,
              },
            },
          }
        : {}),
    };

    const user = await tx.user.create({ data, include: { client: true } });

    if (mapped.client && mapped.credits > 0) {
      const clientId = user.client?.id;
      if (!clientId) {
        throw new Error('El usuario se creó sin perfil de cliente');
      }
      // Defensa ante reintentos: el asiento inicial es único por cliente.
      const existing = await tx.creditLedger.findFirst({
        where: {
          tenantId,
          clientId,
          referenceType: LEGACY_IMPORT_REFERENCE,
          referenceId: clientId,
        },
        select: { id: true },
      });
      if (existing) return;

      const account = await tx.creditAccount.create({
        data: { tenantId, clientId, balance: mapped.credits },
      });
      await tx.creditLedger.create({
        data: {
          tenantId,
          clientId,
          accountId: account.id,
          type: CreditMovementType.ADJUSTMENT,
          amount: mapped.credits,
          balanceAfter: mapped.credits,
          referenceType: LEGACY_IMPORT_REFERENCE,
          referenceId: clientId,
          description: 'Saldo inicial importado del sistema anterior',
          createdByActorType: ActorType.SYSTEM,
        },
      });
    }
  });
};

const main = async (): Promise<number> => {
  let options: Options | null;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`✖ ${error instanceof Error ? error.message : String(error)}`);
    console.error(USAGE);
    return 1;
  }
  if (!options) {
    console.log(USAGE);
    return 0;
  }

  loadLocalEnv();
  if (!process.env.DATABASE_URL) {
    console.error('✖ No hay DATABASE_URL. Define la variable o crea apps/api/.env.');
    return 1;
  }

  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(options.file, 'utf8'));
  } catch (error) {
    console.error(`✖ No se pudo leer el export: ${options.file}`);
    console.error(`  ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }

  let parsed;
  try {
    parsed = parseLegacyExport(raw);
  } catch (error) {
    if (error instanceof ImportInputError) {
      console.error(`✖ ${error.message}`);
      return 1;
    }
    throw error;
  }

  const prisma = new PrismaClient();
  const issues: ImportIssue[] = [];

  try {
    const tenantWhere = isUuid(options.tenant)
      ? { OR: [{ id: options.tenant }, { slug: options.tenant }] }
      : { slug: options.tenant };
    const tenant = await prisma.tenant.findFirst({
      where: { deletedAt: null, ...tenantWhere },
      select: { id: true, slug: true },
    });
    if (!tenant) {
      console.error(`✖ No existe el tenant "${options.tenant}"`);
      return 1;
    }

    const records = options.limit ? parsed.users.slice(0, options.limit) : parsed.users;
    const duplicates = detectExportDuplicates(records);

    const totals: Totals = {
      total: records.length,
      duplicated: 0,
      invalid: 0,
      planned: 0,
      created: 0,
      conflicts: 0,
      warnings: 0,
    };

    console.log(
      `→ ${options.apply ? 'IMPORTANDO' : 'SIMULANDO'} ${records.length} registros en el tenant ${tenant.slug}`,
    );

    for (let index = 0; index < records.length; index += 1) {
      const record = records[index];
      const blocked = duplicates.get(index);
      if (blocked && blocked.length > 0) {
        totals.duplicated += 1;
        issues.push(...blocked);
        continue;
      }

      const mapped = mapLegacyUser(record, tenant.id, index);
      if (!mapped.ok) {
        totals.invalid += 1;
        issues.push(...mapped.issues);
        continue;
      }
      issues.push(...mapped.warnings);

      const { login, email } = mapped.value;
      const client = mapped.value.client;

      if (mapped.value.id) {
        const idOwner = await prisma.user.findUnique({
          where: { id: mapped.value.id },
          select: { id: true },
        });
        if (idOwner) {
          totals.conflicts += 1;
          issues.push(
            issue(
              record,
              index,
              'EXISTS',
              'El id legacy ya existe en esta base (¿otro tenant importado con los mismos ids?)',
            ),
          );
          continue;
        }
      }

      const existing = await prisma.user.findUnique({
        where: { tenantId_login: { tenantId: tenant.id, login } },
        select: { id: true },
      });
      if (existing) {
        totals.conflicts += 1;
        issues.push(issue(record, index, 'EXISTS', 'El usuario ya existe en v1; no se sobreescribe'));
        continue;
      }

      if (email) {
        const emailOwner = await prisma.user.findFirst({
          where: { tenantId: tenant.id, email },
          select: { id: true },
        });
        if (emailOwner) {
          totals.conflicts += 1;
          issues.push(
            issue(record, index, 'EMAIL_TAKEN', 'El correo pertenece a otro usuario de v1'),
          );
          continue;
        }
      }

      if (client?.cedulaIdentidad) {
        const cedulaOwner = await prisma.client.findFirst({
          where: { tenantId: tenant.id, cedulaIdentidad: client.cedulaIdentidad },
          select: { id: true },
        });
        if (cedulaOwner) {
          totals.conflicts += 1;
          issues.push(
            issue(record, index, 'CEDULA_TAKEN', 'La cédula pertenece a otro paciente de v1'),
          );
          continue;
        }
      }

      if (!options.apply) {
        totals.planned += 1;
        continue;
      }

      try {
        await createUser(prisma, tenant.id, mapped.value);
        totals.created += 1;
      } catch (error) {
        totals.invalid += 1;
        if (error instanceof Prisma.PrismaClientKnownRequestError) {
          issues.push(
            issue(
              record,
              index,
              'CREATE_FAILED',
              `PostgreSQL rechazó el registro (${error.code})`,
            ),
          );
        } else {
          issues.push(
            issue(
              record,
              index,
              'CREATE_FAILED',
              `Error al crear el usuario (${error instanceof Error ? error.name : 'desconocido'})`,
            ),
          );
        }
        if (options.debug) {
          console.error(`  [#${index}]`, error);
        }
        if (options.failFast) break;
      }

      if ((index + 1) % 50 === 0) {
        console.log(`  … ${index + 1}/${records.length}`);
      }
    }

    totals.warnings = issues.filter((item) => item.severity === 'warning').length;

    const report = {
      generatedAt: new Date().toISOString(),
      mode: options.apply ? 'apply' : 'dry-run',
      source: parsed.source,
      exportedAt: parsed.exportedAt,
      tenant: tenant.slug,
      totals,
      issues,
    };
    mkdirSync(dirname(options.report), { recursive: true });
    writeFileSync(options.report, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

    console.log('');
    console.log(`  registros       ${totals.total}`);
    console.log(`  creados         ${totals.created}`);
    console.log(`  simulados       ${totals.planned}`);
    console.log(`  duplicados      ${totals.duplicated}`);
    console.log(`  inválidos       ${totals.invalid}`);
    console.log(`  conflictos      ${totals.conflicts}`);
    console.log(`  avisos          ${totals.warnings}`);
    console.log(`  reporte         ${options.report}`);

    const errors = issues.filter((item) => item.severity === 'error');
    if (errors.length > 0) {
      console.log('');
      console.log(describeIssues(errors.slice(0, 20)));
      if (errors.length > 20) {
        console.log(`  … y ${errors.length - 20} más en el reporte`);
      }
      return 2;
    }
    return 0;
  } finally {
    await prisma.$disconnect();
  }
};

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    console.error('✖ Importación interrumpida:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
