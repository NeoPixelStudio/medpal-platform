import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  hashArguments,
  loadConfig,
  MedpalApi,
  writeAudit,
  type GatewayConfig,
} from './api';

const VERSION = '0.1.0';

const uuidSchema = z.string().uuid();
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato YYYY-MM-DD');

function jsonResult(value: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
  };
}

async function runWithAudit(
  config: GatewayConfig,
  tool: string,
  args: unknown,
  action: () => Promise<unknown>,
) {
  const startedAt = Date.now();
  try {
    const value = await action();
    await writeAudit(config, {
      timestamp: new Date().toISOString(),
      tool,
      ok: true,
      durationMs: Date.now() - startedAt,
      argsHash: hashArguments(args),
    });
    return jsonResult(value);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await writeAudit(config, {
      timestamp: new Date().toISOString(),
      tool,
      ok: false,
      durationMs: Date.now() - startedAt,
      argsHash: hashArguments(args),
      error: message,
    });
    return {
      content: [{ type: 'text' as const, text: JSON.stringify({ error: message }) }],
      isError: true,
    };
  }
}

function registerReadOnlyTools(server: McpServer, api: MedpalApi, config: GatewayConfig): void {
  server.tool(
    'list_specialties',
    'Lista las especialidades médicas disponibles en la plataforma.',
    {
      q: z.string().max(120).optional().describe('Texto a buscar en el nombre de la especialidad'),
    },
    async (args) =>
      runWithAudit(config, 'list_specialties', args, () =>
        api.get('/catalog/specialties', { q: args.q }),
      ),
  );

  server.tool(
    'search_doctors',
    'Busca médicos por especialidad, ciudad o nombre. Devuelve datos públicos de contacto profesional.',
    {
      specialtyId: uuidSchema.optional().describe('Id de especialidad'),
      city: z.string().max(80).optional().describe('Ciudad de atención'),
      q: z.string().max(120).optional().describe('Nombre o apellido del médico'),
      page: z.number().int().min(1).optional(),
      pageSize: z.number().int().min(1).max(50).optional(),
    },
    async (args) =>
      runWithAudit(config, 'search_doctors', args, () =>
        api.get('/catalog/doctors', {
          specialtyId: args.specialtyId,
          city: args.city,
          q: args.q,
          page: args.page,
          pageSize: args.pageSize,
        }),
      ),
  );

  server.tool(
    'get_doctor',
    'Devuelve el perfil público de un médico: especialidades, oficinas, servicios y horarios.',
    { doctorId: uuidSchema.describe('Id del médico') },
    async (args) =>
      runWithAudit(config, 'get_doctor', args, () =>
        api.get(`/catalog/doctors/${args.doctorId}`),
      ),
  );

  server.tool(
    'list_institutions',
    'Lista instituciones de salud con sus ciudades y especialidades disponibles.',
    {
      city: z.string().max(80).optional(),
      q: z.string().max(120).optional(),
      page: z.number().int().min(1).optional(),
      pageSize: z.number().int().min(1).max(50).optional(),
    },
    async (args) =>
      runWithAudit(config, 'list_institutions', args, () =>
        api.get('/catalog/institutions', args),
      ),
  );

  server.tool(
    'list_offices',
    'Lista oficinas de atención con dirección, ciudad y costo de consulta.',
    {
      doctorId: uuidSchema.optional(),
      specialtyId: uuidSchema.optional(),
      city: z.string().max(80).optional(),
    },
    async (args) =>
      runWithAudit(config, 'list_offices', args, () => api.get('/catalog/offices', args)),
  );

  server.tool(
    'check_availability',
    'Consulta franjas disponibles de una oficina entre dos fechas locales (máximo 31 días).',
    {
      officeId: uuidSchema.describe('Id de la oficina'),
      from: dateSchema.describe('Fecha local inicial YYYY-MM-DD'),
      to: dateSchema.optional().describe('Fecha local final YYYY-MM-DD'),
    },
    async (args) =>
      runWithAudit(config, 'check_availability', args, () =>
        api.get(`/appointments/availability/${args.officeId}`, {
          from: args.from,
          to: args.to,
        }),
      ),
  );

  server.tool(
    'list_credit_packages',
    'Lista los paquetes de créditos con precio, cantidad y ahorro.',
    {},
    async (args) =>
      runWithAudit(config, 'list_credit_packages', args, () =>
        api.get('/credits/packages'),
      ),
  );

  server.tool(
    'get_appointment_status',
    'Consulta el estado de una cita. Requiere token de soporte y devuelve solo el estado operativo.',
    { appointmentId: uuidSchema.describe('Id de la cita') },
    async (args) =>
      runWithAudit(config, 'get_appointment_status', args, async () => {
        const appointment = await api.get<Record<string, unknown>>(
          `/appointments/${args.appointmentId}`,
        );
        return {
          id: appointment.id,
          status: appointment.status,
          startAt: appointment.startAt,
          endAt: appointment.endAt,
          totalToPay: appointment.totalToPay,
          canCancel: appointment.canCancel,
          canReschedule: appointment.canReschedule,
          office: appointment.office,
          doctor: appointment.doctor,
        };
      }),
  );

  server.tool(
    'service_health',
    'Comprueba si la API de Medpal está disponible.',
    {},
    async (args) =>
      runWithAudit(config, 'service_health', args, () => api.get('/health/ready')),
  );
}

async function main(): Promise<void> {
  const config = loadConfig();
  const api = new MedpalApi(config);

  const server = new McpServer({ name: 'medpal-agent-gateway', version: VERSION });
  registerReadOnlyTools(server, api, config);

  if (config.mode === 'write') {
    console.error(
      '[agent-gateway] AGENT_MODE=write solicitado: las tools de escritura aún no están habilitadas. Se opera en solo lectura.',
    );
  }
  if (!config.token) {
    console.error(
      '[agent-gateway] MEDPAL_AGENT_TOKEN vacío: solo funcionarán las tools públicas del catálogo.',
    );
  }

  const transport = new StdioServerTransport();
  await server.connect(transport);

  console.error(
    `[agent-gateway] listo · API ${config.apiUrl} · tenant ${config.tenant} · modo readonly · auditoría ${config.auditLog}`,
  );
}

main().catch((error) => {
  console.error('[agent-gateway] error fatal:', error);
  process.exit(1);
});
