import { Controller, Get, Res, type HttpStatus } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { PrismaService } from '../../prisma/prisma.service';

const SERVICE_VERSION = '1.0.0';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Liveness: el proceso está vivo' })
  liveness() {
    return {
      status: 'ok',
      service: 'medpal-api',
      version: SERVICE_VERSION,
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    };
  }

  @Public()
  @Get('ready')
  @ApiOperation({ summary: 'Readiness: dependencias críticas disponibles' })
  async readiness(@Res({ passthrough: true }) response: Response) {
    const checks: Record<string, { status: 'up' | 'down'; latencyMs?: number }> = {};
    let healthy = true;

    try {
      const latencyMs = await this.prisma.ping();
      checks.database = { status: 'up', latencyMs };
    } catch {
      checks.database = { status: 'down' };
      healthy = false;
    }

    const status = healthy ? 'ok' : 'unavailable';
    if (!healthy) {
      response.status(503 as HttpStatus);
    }

    return {
      status,
      service: 'medpal-api',
      version: SERVICE_VERSION,
      checks,
      timestamp: new Date().toISOString(),
    };
  }
}
