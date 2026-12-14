import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

/**
 * Construye el documento OpenAPI 3.1 de la API v1.
 * Se usa en runtime (`/api/v1/docs`) y en el script de exportación (`openapi/openapi.yaml`).
 */
export function buildOpenApiConfig() {
  return new DocumentBuilder()
    .setTitle('Medpal Platform API')
    .setDescription(
      'API v1 de Medpal: identidad, catálogo, agenda, créditos y pagos. ' +
        'Multi-tenant por `x-tenant-id`. Errores en formato RFC 7807 (application/problem+json).',
    )
    .setVersion('1.0.0')
    .setContact('Medpal', 'https://medpal.com.ec', 'soporte@medpal.com.ec')
    .addServer('http://localhost:4000', 'Desarrollo local')
    .addServer('https://api.medpal.com.ec', 'Producción')
    .addBearerAuth(
      { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      'bearer',
    )
    .addApiKey(
      { type: 'apiKey', in: 'header', name: 'x-tenant-id' },
      'tenant',
    )
    .addTag('Meta', 'Información del servicio')
    .addTag('Health', 'Estado del servicio')
    .addTag('Auth', 'Registro, sesión y perfil')
    .addTag('Catalog', 'Especialidades, médicos, instituciones y oficinas')
    .addTag('Scheduling', 'Disponibilidad, citas, cancelación y reagendamiento')
    .addTag('Credits', 'Saldo, movimientos, paquetes y transferencias')
    .addTag('Payments', 'Intenciones de pago y webhooks')
    .build();
}

export function setupOpenApi(app: INestApplication, path = 'api/v1/docs') {
  const document = SwaggerModule.createDocument(app, buildOpenApiConfig());
  SwaggerModule.setup(path, app, document, {
    swaggerOptions: { persistAuthorization: true },
    jsonDocumentUrl: 'api/v1/docs-json',
  });
  return document;
}
