import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import type { TenantContext } from '../../common/types';
import {
  DEFAULT_TENANT_SETTINGS,
  mergeTenantSettings,
  type TenantSettings,
} from './tenant-settings';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CACHE_TTL_MS = 60_000;

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

@Injectable()
export class TenantsService {
  private readonly logger = new Logger(TenantsService.name);
  private readonly tenantCache = new Map<string, CacheEntry<TenantContext>>();
  private readonly settingsCache = new Map<string, CacheEntry<TenantSettings>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  /**
   * Resuelve el tenant por id (UUID) o slug. Sin pista, usa el tenant por defecto.
   */
  async resolve(hint?: string | null): Promise<TenantContext> {
    const value = hint?.trim() || this.config.getOrThrow<string>('tenant.defaultSlug');
    const byId = UUID_PATTERN.test(value);
    const cacheKey = byId ? `id:${value}` : `slug:${value.toLowerCase()}`;

    const cached = this.tenantCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }

    const tenant = await this.prisma.tenant.findFirst({
      where: {
        deletedAt: null,
        ...(byId ? { id: value } : { slug: value.toLowerCase() }),
      },
      select: { id: true, slug: true, name: true, timezone: true, currency: true },
    });

    if (!tenant) {
      throw new Error(`Tenant no encontrado: ${value}`);
    }

    this.tenantCache.set(cacheKey, { value: tenant, expiresAt: Date.now() + CACHE_TTL_MS });
    return tenant;
  }

  async getSettings(tenantId: string): Promise<TenantSettings> {
    const cached = this.settingsCache.get(tenantId);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }

    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { settings: true },
    });

    const settings = tenant
      ? mergeTenantSettings(tenant.settings)
      : { ...DEFAULT_TENANT_SETTINGS };

    this.settingsCache.set(tenantId, {
      value: settings,
      expiresAt: Date.now() + CACHE_TTL_MS,
    });
    return settings;
  }

  /** Invalida caché tras cambios administrativos del tenant. */
  invalidate(tenantId?: string): void {
    if (!tenantId) {
      this.tenantCache.clear();
      this.settingsCache.clear();
      this.logger.debug('Caché de tenants invalidada por completo');
      return;
    }
    this.settingsCache.delete(tenantId);
    for (const [key, entry] of this.tenantCache.entries()) {
      if (entry.value.id === tenantId) {
        this.tenantCache.delete(key);
      }
    }
  }
}
