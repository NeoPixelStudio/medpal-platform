/* eslint-disable */
/**
 * Exporta el documento OpenAPI a openapi/openapi.json y openapi/openapi.yaml.
 * Requiere `npm run build` antes (lee los DTOs ya compilados con el plugin de Swagger).
 */
const { join } = require('node:path');
const { mkdirSync, writeFileSync } = require('node:fs');
const { Test } = require('@nestjs/testing');
const { SwaggerModule } = require('@nestjs/swagger');
const { stringify } = require('yaml');

const { AppModule } = require('../dist/app.module');
const { PrismaService } = require('../dist/prisma/prisma.service');
const { buildOpenApiConfig } = require('../dist/openapi');

async function main() {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PrismaService)
    .useValue({
      $connect: async () => undefined,
      $disconnect: async () => undefined,
      $queryRaw: async () => [{ ok: 1 }],
    })
    .compile();

  const app = moduleRef.createNestApplication({ logger: false });
  app.setGlobalPrefix('api/v1');
  await app.init();

  const document = SwaggerModule.createDocument(app, buildOpenApiConfig());

  const outputDir = join(__dirname, '..', '..', '..', 'openapi');
  mkdirSync(outputDir, { recursive: true });
  writeFileSync(join(outputDir, 'openapi.json'), `${JSON.stringify(document, null, 2)}\n`, 'utf8');
  writeFileSync(join(outputDir, 'openapi.yaml'), stringify(document), 'utf8');

  await app.close();
  console.log(`OpenAPI exportado en ${outputDir}`);
}

main().catch((error) => {
  console.error('No se pudo exportar OpenAPI:', error);
  process.exit(1);
});
