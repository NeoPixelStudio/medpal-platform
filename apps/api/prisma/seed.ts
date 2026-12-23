import { PrismaClient, Role, type Specialty } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

const DEMO_PASSWORD = 'Medpal2026!';
const TENANT_SLUG = 'medpal';

interface DoctorSeed {
  login: string;
  email: string;
  nombres: string;
  apellidos: string;
  msp: string;
  especialidades: string[];
  ciudad: string;
  direccion: string;
  costo: number;
}

const DOCTORS: DoctorSeed[] = [
  {
    login: 'dra.vargas',
    email: 'vargas@medpal.com.ec',
    nombres: 'María',
    apellidos: 'Vargas',
    msp: 'MSP-1001',
    especialidades: ['Medicina General', 'Pediatría'],
    ciudad: 'Quito',
    direccion: 'Av. Amazonas N34-120 y Av. Naciones Unidas',
    costo: 25,
  },
  {
    login: 'dr.mendoza',
    email: 'mendoza@medpal.com.ec',
    nombres: 'Carlos',
    apellidos: 'Mendoza',
    msp: 'MSP-1002',
    especialidades: ['Cardiología', 'Medicina General'],
    ciudad: 'Guayaquil',
    direccion: 'Av. 9 de Octubre 1234 y Pedro Moncayo',
    costo: 40,
  },
  {
    login: 'dra.ponce',
    email: 'ponce@medpal.com.ec',
    nombres: 'Andrea',
    apellidos: 'Ponce',
    msp: 'MSP-1003',
    especialidades: ['Dermatología'],
    ciudad: 'Cuenca',
    direccion: 'Av. Ordóñez Lasso 3-45',
    costo: 35,
  },
];

async function main() {
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 12);

  const tenant = await prisma.tenant.upsert({
    where: { slug: TENANT_SLUG },
    update: { name: 'Medpal' },
    create: {
      slug: TENANT_SLUG,
      name: 'Medpal',
      timezone: 'America/Guayaquil',
      currency: 'USD',
      settings: {
        maxReschedules: 1,
        cancellationWindowHours: 2,
        minLeadMinutes: 30,
        paymentDeadlineHours: 20,
        creditValue: 4,
        affiliateDiscountPercent: 10,
      },
    },
  });
  const tenantId = tenant.id;

  console.log(`Tenant listo: ${tenant.slug} (${tenant.id})`);

  // ── Especialidades ──
  const specialtyNames = [
    'Medicina General',
    'Pediatría',
    'Cardiología',
    'Dermatología',
    'Ginecología',
    'Traumatología',
    'Oftalmología',
    'Odontología',
    'Psicología',
    'Nutrición',
  ];
  const specialties = new Map<string, Specialty>();
  for (const nombre of specialtyNames) {
    const specialty = await prisma.specialty.upsert({
      where: { tenantId_nombre: { tenantId, nombre } },
      update: {},
      create: { tenantId, nombre },
    });
    specialties.set(nombre, specialty);
  }
  console.log(`Especialidades: ${specialties.size}`);

  // ── Categorías del catálogo ──
  // Nombres tomados del sistema anterior. Odontología y Ginecología quedan sin
  // categoría a propósito: la app debe mostrarlas igual (como en legacy).
  const categorySeed = [
    { nombre: 'Medicina General', orden: 1, especialidades: ['Medicina General', 'Nutrición'] },
    { nombre: 'Niños y Adolescentes', orden: 2, especialidades: ['Pediatría'] },
    { nombre: 'Organismo', orden: 3, especialidades: ['Cardiología', 'Dermatología'] },
    { nombre: 'Adultos Mayores', orden: 4, especialidades: ['Cardiología'] },
    { nombre: 'Movilidad/Lesiones', orden: 5, especialidades: ['Traumatología'] },
    { nombre: 'Medicina Alternativa', orden: 6, especialidades: ['Psicología', 'Nutrición'] },
  ];
  for (const item of categorySeed) {
    const category = await prisma.category.upsert({
      where: { tenantId_nombre: { tenantId, nombre: item.nombre } },
      update: { orden: item.orden },
      create: { tenantId, nombre: item.nombre, orden: item.orden },
    });
    for (const nombre of item.especialidades) {
      const specialty = specialties.get(nombre);
      if (!specialty) continue;
      await prisma.specialtyCategory.upsert({
        where: {
          specialtyId_categoryId: { specialtyId: specialty.id, categoryId: category.id },
        },
        update: {},
        create: { specialtyId: specialty.id, categoryId: category.id },
      });
    }
  }
  console.log(`Categorías: ${categorySeed.length}`);

  // ── Paquetes de créditos ──
  const packages = [
    { name: 'Básico', credits: 5, price: 20, saving: 0, sortOrder: 1 },
    { name: 'Familiar', credits: 15, price: 54, saving: 6, sortOrder: 2 },
    { name: 'Premium', credits: 30, price: 96, saving: 24, sortOrder: 3 },
  ];
  for (const item of packages) {
    const existing = await prisma.creditPackage.findFirst({
      where: { tenantId, name: item.name },
      select: { id: true },
    });
    if (!existing) {
      await prisma.creditPackage.create({ data: { tenantId, ...item } });
    }
  }
  console.log(`Paquetes de créditos: ${packages.length}`);

  // ── Institución ──
  const institutionName = 'Clínica Medpal';
  const institutionRazonSocial = 'Clínica Medpal S.A.';
  const institutionRuc = '1790012345001';
  let institution = await prisma.institution.findFirst({
    where: { tenantId, nombre: institutionName },
  });
  if (!institution) {
    institution = await prisma.institution.create({
      data: {
        tenantId,
        nombre: institutionName,
        razonSocial: institutionRazonSocial,
        ruc: institutionRuc,
        telefono: '+593 2 000 0000',
        direccion: 'Av. República E7-100',
        ciudad: 'Quito',
        pais: 'Ecuador',
        latitud: -0.1807,
        longitud: -78.4678,
      },
    });
  } else if (!institution.razonSocial || !institution.ruc) {
    institution = await prisma.institution.update({
      where: { id: institution.id },
      data: {
        razonSocial: institution.razonSocial ?? institutionRazonSocial,
        ruc: institution.ruc ?? institutionRuc,
      },
    });
  }

  // ── Médicos, oficinas, horarios y servicios ──
  for (const seed of DOCTORS) {
    let user = await prisma.user.findFirst({
      where: { tenantId, login: seed.login },
      include: { doctor: true },
    });

    if (!user) {
      user = await prisma.user.create({
        data: {
          tenantId,
          login: seed.login,
          email: seed.email,
          passwordHash,
          roles: [Role.ROLE_MED],
          doctor: {
            create: {
              tenantId,
              nombres: seed.nombres,
              apellidos: seed.apellidos,
              msp: seed.msp,
              medActivo: true,
              medVisible: true,
              practicaDesde: new Date('2012-01-01'),
              recomendaciones: Math.floor(Math.random() * 40) + 5,
            },
          },
        },
        include: { doctor: true },
      });
    }

    let doctor = user.doctor ?? (await prisma.doctor.findUnique({ where: { userId: user.id } }));
    if (!doctor) {
      doctor = await prisma.doctor.create({
        data: {
          tenantId,
          userId: user.id,
          nombres: seed.nombres,
          apellidos: seed.apellidos,
          msp: seed.msp,
          medActivo: true,
          medVisible: true,
        },
      });
    }

    for (const specialtyName of seed.especialidades) {
      const specialty = specialties.get(specialtyName);
      if (!specialty) continue;
      await prisma.doctorSpecialty.upsert({
        where: {
          doctorId_specialtyId: { doctorId: doctor.id, specialtyId: specialty.id },
        },
        update: {},
        create: { doctorId: doctor.id, specialtyId: specialty.id },
      });
    }

    const officeName = `Consultorio ${seed.apellidos}`;
    let office = await prisma.office.findFirst({
      where: { tenantId, doctorId: doctor.id, nombre: officeName },
    });
    if (!office) {
      office = await prisma.office.create({
        data: {
          tenantId,
          doctorId: doctor.id,
          institutionId: institution.id,
          nombre: officeName,
          direccion: seed.direccion,
          ciudad: seed.ciudad,
          provincia: seed.ciudad,
          pais: 'Ecuador',
          costoConsulta: seed.costo,
          tiempoPorClienteMinutos: 30,
          afiliacion: true,
          pagoReservaHabilitacion: true,
          latitud: -0.1807,
          longitud: -78.4678,
        },
      });
    }

    const scheduleCount = await prisma.schedule.count({ where: { officeId: office.id } });
    if (scheduleCount === 0) {
      for (const dayOfWeek of [1, 2, 3, 4, 5]) {
        await prisma.schedule.createMany({
          data: [
            { officeId: office.id, dayOfWeek, startTime: '08:00', endTime: '12:00', slotMinutes: 30 },
            { officeId: office.id, dayOfWeek, startTime: '14:00', endTime: '17:00', slotMinutes: 30 },
          ],
        });
      }
    }

    const serviceCount = await prisma.service.count({ where: { doctorId: doctor.id } });
    if (serviceCount === 0) {
      await prisma.service.createMany({
        data: [
          {
            tenantId,
            doctorId: doctor.id,
            nombre: 'Consulta de especialidad',
            precio: seed.costo,
          },
          {
            tenantId,
            doctorId: doctor.id,
            nombre: 'Control y seguimiento',
            precio: Math.round(seed.costo * 0.6),
          },
        ],
      });
      await prisma.officeService.createMany({
        data: (await prisma.service.findMany({ where: { doctorId: doctor.id } })).map((service) => ({
          officeId: office!.id,
          serviceId: service.id,
        })),
        skipDuplicates: true,
      });
    }

    for (const specialtyName of seed.especialidades) {
      const specialty = specialties.get(specialtyName);
      if (!specialty) continue;
      await prisma.officeSpecialty.upsert({
        where: {
          officeId_specialtyId: { officeId: office.id, specialtyId: specialty.id },
        },
        update: {},
        create: { officeId: office.id, specialtyId: specialty.id },
      });
    }

    console.log(`Médico listo: ${seed.nombres} ${seed.apellidos} (${seed.login})`);
  }

  // ── Usuarios de operación ──
  await ensureUser(tenantId, {
    login: 'admin',
    email: 'admin@medpal.com.ec',
    passwordHash,
    roles: [Role.ROLE_ADMIN],
  });
  await ensureUser(tenantId, {
    login: 'soporte',
    email: 'soporte@medpal.com.ec',
    passwordHash,
    roles: [Role.ROLE_SUPPORT],
  });

  const secretaryUser = await ensureUser(tenantId, {
    login: 'secretaria',
    email: 'secretaria@medpal.com.ec',
    passwordHash,
    roles: [Role.ROLE_SEC],
  });
  const secretaryProfile = await prisma.secretary.findUnique({
    where: { userId: secretaryUser.id },
  });
  if (!secretaryProfile) {
    await prisma.secretary.create({
      data: {
        tenantId,
        userId: secretaryUser.id,
        nombres: 'Sofía',
        apellidos: 'Rojas',
        telefono: '+593 99 100 0001',
      },
    });
  }

  const laboratoryUser = await ensureUser(tenantId, {
    login: 'laboratorista',
    email: 'laboratorista@medpal.com.ec',
    passwordHash,
    roles: [Role.ROLE_LAB],
  });
  const laboratoryProfile = await prisma.laboratoryTechnician.findUnique({
    where: { userId: laboratoryUser.id },
  });
  if (!laboratoryProfile) {
    await prisma.laboratoryTechnician.create({
      data: {
        tenantId,
        userId: laboratoryUser.id,
        nombres: 'Diego',
        apellidos: 'Salazar',
        telefono: '+593 99 100 0002',
      },
    });
  }

  const institutionUser = await ensureUser(tenantId, {
    login: 'institucion',
    email: 'institucion@medpal.com.ec',
    passwordHash,
    roles: [Role.ROLE_INS],
  });
  if (!institution.userId) {
    institution = await prisma.institution.update({
      where: { id: institution.id },
      data: {
        userId: institutionUser.id,
        razonSocial: institution.razonSocial ?? institutionRazonSocial,
        ruc: institution.ruc ?? institutionRuc,
      },
    });
  }

  // ── Paciente de prueba con créditos ──
  const patient = await prisma.user.findFirst({
    where: { tenantId, login: 'paciente' },
    include: { client: true },
  });
  if (!patient) {
    const created = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          tenantId,
          login: 'paciente',
          email: 'paciente@medpal.com.ec',
          passwordHash,
          roles: [Role.ROLE_CLI],
          client: {
            create: {
              tenantId,
              nombres: 'Lucía',
              apellidos: 'Torres',
              cedulaIdentidad: '1710034065',
              celular: '+593 99 000 0000',
              ciudad: 'Quito',
              pais: 'Ecuador',
              perfilValido: true,
              primerLogin: false,
            },
          },
        },
        include: { client: true },
      });

      const clientId = user.client!.id;
      const account = await tx.creditAccount.create({
        data: { tenantId, clientId, balance: 10 },
      });
      await tx.creditLedger.create({
        data: {
          tenantId,
          clientId,
          accountId: account.id,
          type: 'ADJUSTMENT',
          amount: 10,
          balanceAfter: 10,
          description: 'Créditos de bienvenida (seed de desarrollo)',
          createdByActorType: 'SYSTEM',
        },
      });
      return user;
    });
    console.log(`Paciente de prueba listo: ${created.login}`);
  }

  // ── Contenido ──
  const newsCount = await prisma.news.count({ where: { tenantId } });
  if (newsCount === 0) {
    await prisma.news.createMany({
      data: [
        {
          tenantId,
          titulo: 'Medpal llega con una nueva experiencia de agenda',
          subtitulo: 'Reserva en menos de un minuto',
          contenidoIntroductorio: 'La nueva plataforma prioriza claridad y rapidez.',
          contenido:
            'Ahora puedes ver la disponibilidad real de cada médico, reservar con bloqueo de la franja y gestionar tus créditos desde la app.',
          publishedAt: new Date(),
        },
        {
          tenantId,
          titulo: 'Cómo usar tus créditos Medpal',
          subtitulo: 'Ahorra en consultas y comparte con tu familia',
          contenidoIntroductorio: 'Los créditos son saldo prepagado dentro de Medpal.',
          contenido:
            'Compra un paquete, úsalo al reservar una cita o transfiérelo a otro paciente. Cada movimiento queda registrado.',
          publishedAt: new Date(),
        },
      ],
    });
  }

  // ── Catálogos simples ──
  const countryCount = await prisma.country.count({ where: { tenantId } });
  if (countryCount === 0) {
    await prisma.country.createMany({
      data: [
        { tenantId, nombre: 'Ecuador', isoCode: 'EC' },
        { tenantId, nombre: 'Colombia', isoCode: 'CO' },
        { tenantId, nombre: 'Perú', isoCode: 'PE' },
      ],
    });
  }

  const insuranceCount = await prisma.insurance.count({ where: { tenantId } });
  if (insuranceCount === 0) {
    await prisma.insurance.createMany({
      data: [
        { tenantId, nombre: 'Saludsa' },
        { tenantId, nombre: 'Humana' },
        { tenantId, nombre: 'Confiamed' },
      ],
    });
  }

  console.log('\nSeed completado.');
  console.log(`Contraseña de demostración: ${DEMO_PASSWORD}`);
  console.log('Usuarios: admin, soporte, paciente, secretaria, laboratorista, institucion, dra.vargas, dr.mendoza, dra.ponce');
}

async function ensureUser(
  tenantId: string,
  data: {
    login: string;
    email: string;
    passwordHash: string;
    roles: Role[];
  },
) {
  const existing = await prisma.user.findFirst({
    where: { tenantId, login: data.login },
  });
  if (existing) return existing;

  const created = await prisma.user.create({ data: { tenantId, ...data } });
  console.log(`Usuario de operación listo: ${data.login}`);
  return created;
}

main()
  .catch((error) => {
    console.error('Seed falló:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
