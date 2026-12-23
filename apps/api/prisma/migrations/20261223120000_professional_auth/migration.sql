-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "Role" ADD VALUE 'ROLE_SEC';
ALTER TYPE "Role" ADD VALUE 'ROLE_LAB';
ALTER TYPE "Role" ADD VALUE 'ROLE_INS';

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "activationExpiresAt" TIMESTAMPTZ(6),
ADD COLUMN     "activationTokenHash" TEXT;

-- AlterTable
ALTER TABLE "doctors" ADD COLUMN     "cedulaIdentidad" TEXT,
ADD COLUMN     "codigoSenescyt" TEXT;

-- AlterTable
ALTER TABLE "institutions" ADD COLUMN     "razonSocial" TEXT,
ADD COLUMN     "ruc" TEXT,
ADD COLUMN     "userId" UUID;

-- CreateTable
CREATE TABLE "secretaries" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "nombres" TEXT NOT NULL,
    "apellidos" TEXT NOT NULL,
    "cedulaIdentidad" TEXT,
    "telefono" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    "deletedAt" TIMESTAMPTZ(6),

    CONSTRAINT "secretaries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "laboratory_technicians" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "nombres" TEXT NOT NULL,
    "apellidos" TEXT NOT NULL,
    "cedulaIdentidad" TEXT,
    "telefono" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    "deletedAt" TIMESTAMPTZ(6),

    CONSTRAINT "laboratory_technicians_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "secretaries_userId_key" ON "secretaries"("userId");

-- CreateIndex
CREATE INDEX "secretaries_tenantId_apellidos_nombres_idx" ON "secretaries"("tenantId", "apellidos", "nombres");

-- CreateIndex
CREATE UNIQUE INDEX "secretaries_tenantId_cedulaIdentidad_key" ON "secretaries"("tenantId", "cedulaIdentidad");

-- CreateIndex
CREATE UNIQUE INDEX "laboratory_technicians_userId_key" ON "laboratory_technicians"("userId");

-- CreateIndex
CREATE INDEX "laboratory_technicians_tenantId_apellidos_nombres_idx" ON "laboratory_technicians"("tenantId", "apellidos", "nombres");

-- CreateIndex
CREATE UNIQUE INDEX "laboratory_technicians_tenantId_cedulaIdentidad_key" ON "laboratory_technicians"("tenantId", "cedulaIdentidad");

-- CreateIndex
CREATE UNIQUE INDEX "users_activationTokenHash_key" ON "users"("activationTokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "doctors_tenantId_cedulaIdentidad_key" ON "doctors"("tenantId", "cedulaIdentidad");

-- CreateIndex
CREATE UNIQUE INDEX "institutions_userId_key" ON "institutions"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "institutions_tenantId_ruc_key" ON "institutions"("tenantId", "ruc");

-- AddForeignKey
ALTER TABLE "institutions" ADD CONSTRAINT "institutions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "secretaries" ADD CONSTRAINT "secretaries_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "secretaries" ADD CONSTRAINT "secretaries_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "laboratory_technicians" ADD CONSTRAINT "laboratory_technicians_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "laboratory_technicians" ADD CONSTRAINT "laboratory_technicians_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

