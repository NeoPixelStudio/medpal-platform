import { createHash } from 'node:crypto';
import { appendFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

export type AgentMode = 'readonly' | 'write';

export interface GatewayConfig {
  apiUrl: string;
  tenant: string;
  token?: string;
  mode: AgentMode;
  auditLog: string;
  timeoutMs: number;
}

export function loadConfig(): GatewayConfig {
  const apiUrl = process.env.MEDPAL_API_URL ?? 'http://localhost:4000/api/v1';
  const mode = (process.env.AGENT_MODE ?? 'readonly').toLowerCase();

  if (mode !== 'readonly' && mode !== 'write') {
    throw new Error(`AGENT_MODE inválido: ${mode} (usa readonly o write)`);
  }

  return {
    apiUrl: apiUrl.replace(/\/+$/, ''),
    tenant: process.env.MEDPAL_TENANT ?? 'medpal',
    token: process.env.MEDPAL_AGENT_TOKEN || undefined,
    mode,
    auditLog: resolve(process.env.AGENT_AUDIT_LOG ?? './tmp/agent-audit.jsonl'),
    timeoutMs: Number(process.env.AGENT_TIMEOUT_MS ?? 15_000),
  };
}

export class MedpalApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'MedpalApiError';
  }
}

export interface ApiQuery {
  [key: string]: string | number | boolean | undefined;
}

export class MedpalApi {
  constructor(private readonly config: GatewayConfig) {}

  get<T>(path: string, query?: ApiQuery): Promise<T> {
    return this.request<T>('GET', path, query);
  }

  private async request<T>(method: string, path: string, query?: ApiQuery): Promise<T> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value === undefined || value === '') continue;
      search.set(key, String(value));
    }
    const serialized = search.toString();
    const url = `${this.config.apiUrl}${path}${serialized ? `?${serialized}` : ''}`;

    const headers: Record<string, string> = {
      Accept: 'application/json',
      'x-tenant-id': this.config.tenant,
    };
    if (this.config.token) {
      headers.Authorization = `Bearer ${this.config.token}`;
    }

    let response: Response;
    try {
      response = await fetch(url, {
        method,
        headers,
        signal: AbortSignal.timeout(this.config.timeoutMs),
      });
    } catch (error) {
      throw new MedpalApiError(
        0,
        `No se pudo contactar la API (${error instanceof Error ? error.message : 'error de red'})`,
      );
    }

    const text = await response.text();
    const data = text ? safeJson(text) : null;

    if (!response.ok) {
      const detail =
        data && typeof data === 'object' && 'detail' in data
          ? String((data as { detail: unknown }).detail)
          : text || `HTTP ${response.status}`;
      throw new MedpalApiError(response.status, detail);
    }

    return data as T;
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export interface AuditEntry {
  timestamp: string;
  tool: string;
  ok: boolean;
  durationMs: number;
  argsHash: string;
  error?: string;
}

/**
 * Auditoría append-only en JSONL. No guarda argumentos completos para no
 * persistir datos personales en el log del agente.
 */
export async function writeAudit(config: GatewayConfig, entry: AuditEntry): Promise<void> {
  try {
    await mkdir(dirname(config.auditLog), { recursive: true });
    await appendFile(config.auditLog, `${JSON.stringify(entry)}\n`, 'utf8');
  } catch (error) {
    console.error(
      `[agent-gateway] No se pudo escribir auditoría: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

export function hashArguments(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value ?? {})).digest('hex').slice(0, 16);
}
