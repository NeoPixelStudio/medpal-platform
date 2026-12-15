import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { money } from '../../common/money';
import { paged, resolvePagination } from '../../common/pagination';
import { PrismaService } from '../../prisma/prisma.service';
import { buildCatalogTree } from './catalog-tree';
import type {
  DoctorQueryDto,
  InstitutionQueryDto,
  OfficeQueryDto,
  PromotionQueryDto,
  ServiceQueryDto,
  SpecialtyQueryDto,
} from './dto/catalog.dto';

const doctorListInclude = {
  doctorSpecialties: {
    select: { specialty: { select: { id: true, nombre: true } } },
  },
  offices: {
    where: { deletedAt: null },
    select: { id: true, ciudad: true, costoConsulta: true },
  },
} satisfies Prisma.DoctorInclude;

type DoctorCardRow = Prisma.DoctorGetPayload<{ include: typeof doctorListInclude }>;

const activePromotionWhere = (): Prisma.PromotionWhereInput => {
  const now = new Date();
  return { activo: true, inicio: { lte: now }, fin: { gte: now } };
};

@Injectable()
export class CatalogService {
  constructor(private readonly prisma: PrismaService) {}

  // ─────────────────────────── Especialidades ───────────────────────────

  async listSpecialties(tenantId: string, query: SpecialtyQueryDto) {
    const items = await this.prisma.specialty.findMany({
      where: {
        tenantId,
        deletedAt: null,
        ...(query.q ? { nombre: { contains: query.q, mode: 'insensitive' } } : {}),
      },
      orderBy: { nombre: 'asc' },
      select: { id: true, nombre: true, urlImage: true, parentId: true },
    });
    return { items };
  }

  /**
   * Árbol de categorías y especialidades para la pantalla de inicio.
   * Una sola consulta por bloque: nada de N+1.
   */
  async getTree(tenantId: string) {
    const [categories, uncategorized] = await this.prisma.$transaction([
      this.prisma.category.findMany({
        where: { tenantId, deletedAt: null },
        orderBy: [{ orden: 'asc' }, { nombre: 'asc' }],
        select: {
          id: true,
          nombre: true,
          fotoNombre: true,
          orden: true,
          specialties: {
            where: { specialty: { deletedAt: null } },
            select: {
              specialty: {
                select: {
                  id: true,
                  nombre: true,
                  urlImage: true,
                  _count: { select: { doctorSpecialties: true } },
                },
              },
            },
          },
        },
      }),
      this.prisma.specialty.findMany({
        where: { tenantId, deletedAt: null, specialtyCategories: { none: {} } },
        orderBy: { nombre: 'asc' },
        select: {
          id: true,
          nombre: true,
          urlImage: true,
          _count: { select: { doctorSpecialties: true } },
        },
      }),
    ]);

    return buildCatalogTree(categories, uncategorized);
  }

  async getSpecialty(tenantId: string, id: string) {
    const specialty = await this.prisma.specialty.findFirst({
      where: { id, tenantId, deletedAt: null },
      select: {
        id: true,
        nombre: true,
        urlImage: true,
        parentId: true,
        children: {
          where: { deletedAt: null },
          select: { id: true, nombre: true, urlImage: true },
          orderBy: { nombre: 'asc' },
        },
        _count: { select: { doctorSpecialties: true } },
      },
    });
    if (!specialty) {
      throw new NotFoundException('Especialidad no encontrada');
    }
    const { _count, ...rest } = specialty;
    return { ...rest, doctorsCount: _count.doctorSpecialties };
  }

  // ─────────────────────────── Médicos ───────────────────────────

  async listDoctors(tenantId: string, query: DoctorQueryDto) {
    const { page, pageSize, skip, take } = resolvePagination(query);
    const where: Prisma.DoctorWhereInput = {
      tenantId,
      deletedAt: null,
      medActivo: true,
      medVisible: true,
      ...(query.specialtyId
        ? { doctorSpecialties: { some: { specialtyId: query.specialtyId } } }
        : {}),
      ...(query.city
        ? {
            offices: {
              some: {
                deletedAt: null,
                ciudad: { equals: query.city, mode: 'insensitive' },
              },
            },
          }
        : {}),
      ...(query.q
        ? {
            OR: [
              { nombres: { contains: query.q, mode: 'insensitive' } },
              { apellidos: { contains: query.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.doctor.findMany({
        where,
        include: doctorListInclude,
        orderBy: [{ apellidos: 'asc' }, { nombres: 'asc' }],
        skip,
        take,
      }),
      this.prisma.doctor.count({ where }),
    ]);

    return paged(rows.map((row) => this.toDoctorCard(row)), total, page, pageSize);
  }

  async getDoctor(tenantId: string, id: string) {
    const doctor = await this.prisma.doctor.findFirst({
      where: { id, tenantId, deletedAt: null, medVisible: true, medActivo: true },
      include: {
        doctorSpecialties: {
          select: { specialty: { select: { id: true, nombre: true, urlImage: true } } },
        },
        services: {
          where: { deletedAt: null },
          orderBy: { nombre: 'asc' },
          select: {
            id: true,
            nombre: true,
            precio: true,
            descuentoValor: true,
            descuentoInicio: true,
            descuentoFin: true,
            promocionDetalles: true,
          },
        },
        promotions: {
          where: activePromotionWhere(),
          orderBy: { fin: 'asc' },
          select: {
            id: true,
            nombre: true,
            descripcion: true,
            descuentoValor: true,
            inicio: true,
            fin: true,
          },
        },
        offices: {
          where: { deletedAt: null },
          orderBy: { nombre: 'asc' },
          include: {
            institution: { select: { id: true, nombre: true, logoImg: true, ciudad: true } },
            officeSpecialties: {
              select: { specialty: { select: { id: true, nombre: true } } },
            },
            schedules: {
              where: { active: true },
              orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }],
              select: {
                id: true,
                dayOfWeek: true,
                startTime: true,
                endTime: true,
                slotMinutes: true,
              },
            },
          },
        },
      },
    });

    if (!doctor) {
      throw new NotFoundException('Médico no encontrado');
    }

    return {
      id: doctor.id,
      nombres: doctor.nombres,
      apellidos: doctor.apellidos,
      tituloHonorifico: doctor.tituloHonorifico,
      fotoNombre: doctor.fotoNombre,
      msp: doctor.msp,
      acess: doctor.acess,
      declaracionProfesional: doctor.declaracionProfesional,
      practicaDesde: doctor.practicaDesde,
      recomendaciones: doctor.recomendaciones,
      specialties: doctor.doctorSpecialties.map((item) => item.specialty),
      services: doctor.services.map((service) => ({
        ...service,
        precio: money(service.precio),
        descuentoValor: service.descuentoValor ? Number(service.descuentoValor) : null,
      })),
      promotions: doctor.promotions.map((promotion) => ({
        ...promotion,
        descuentoValor: Number(promotion.descuentoValor),
      })),
      offices: doctor.offices.map((office) => ({
        id: office.id,
        nombre: office.nombre,
        direccion: office.direccion,
        ciudad: office.ciudad,
        provincia: office.provincia,
        latitud: office.latitud ? Number(office.latitud) : null,
        longitud: office.longitud ? Number(office.longitud) : null,
        costoConsulta: money(office.costoConsulta),
        costoPrimeraConsulta: office.costoPrimeraConsulta
          ? money(office.costoPrimeraConsulta)
          : null,
        afiliacion: office.afiliacion,
        pagoReservaHabilitacion: office.pagoReservaHabilitacion,
        tiempoPorClienteMinutos: office.tiempoPorClienteMinutos,
        institution: office.institution,
        specialties: office.officeSpecialties.map((item) => item.specialty),
        schedules: office.schedules,
      })),
    };
  }

  // ─────────────────────────── Instituciones ───────────────────────────

  async listInstitutions(tenantId: string, query: InstitutionQueryDto) {
    const { page, pageSize, skip, take } = resolvePagination(query);
    const where: Prisma.InstitutionWhereInput = {
      tenantId,
      deletedAt: null,
      ...(query.city
        ? { offices: { some: { deletedAt: null, ciudad: { equals: query.city, mode: 'insensitive' } } } }
        : {}),
      ...(query.q ? { nombre: { contains: query.q, mode: 'insensitive' } } : {}),
    };

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.institution.findMany({
        where,
        orderBy: { nombre: 'asc' },
        skip,
        take,
        include: {
          _count: { select: { offices: true } },
          offices: {
            where: { deletedAt: null },
            take: 50,
            select: {
              ciudad: true,
              officeSpecialties: {
                select: { specialty: { select: { id: true, nombre: true } } },
              },
            },
          },
        },
      }),
      this.prisma.institution.count({ where }),
    ]);

    return paged(
      rows.map((row) => ({
        id: row.id,
        nombre: row.nombre,
        telefono: row.telefono,
        logoImg: row.logoImg,
        direccion: row.direccion,
        ciudad: row.ciudad,
        pais: row.pais,
        officesCount: row._count.offices,
        cities: uniqueStrings(row.offices.map((office) => office.ciudad)),
        specialties: uniqueSpecialties(
          row.offices.flatMap((office) =>
            office.officeSpecialties.map((item) => item.specialty),
          ),
        ),
      })),
      total,
      page,
      pageSize,
    );
  }

  async getInstitution(tenantId: string, id: string) {
    const institution = await this.prisma.institution.findFirst({
      where: { id, tenantId, deletedAt: null },
      include: {
        offices: {
          where: { deletedAt: null },
          orderBy: { nombre: 'asc' },
          include: {
            doctor: { select: { id: true, nombres: true, apellidos: true, fotoNombre: true } },
            officeSpecialties: {
              select: { specialty: { select: { id: true, nombre: true } } },
            },
          },
        },
      },
    });
    if (!institution) {
      throw new NotFoundException('Institución no encontrada');
    }

    return {
      id: institution.id,
      nombre: institution.nombre,
      telefono: institution.telefono,
      logoImg: institution.logoImg,
      direccion: institution.direccion,
      ciudad: institution.ciudad,
      pais: institution.pais,
      latitud: institution.latitud ? Number(institution.latitud) : null,
      longitud: institution.longitud ? Number(institution.longitud) : null,
      offices: institution.offices.map((office) => ({
        id: office.id,
        nombre: office.nombre,
        direccion: office.direccion,
        ciudad: office.ciudad,
        costoConsulta: money(office.costoConsulta),
        afiliacion: office.afiliacion,
        doctor: office.doctor,
        specialties: office.officeSpecialties.map((item) => item.specialty),
      })),
    };
  }

  // ─────────────────────────── Oficinas ───────────────────────────

  async listOffices(tenantId: string, query: OfficeQueryDto) {
    const { page, pageSize, skip, take } = resolvePagination(query);
    const where: Prisma.OfficeWhereInput = {
      tenantId,
      deletedAt: null,
      ...(query.doctorId ? { doctorId: query.doctorId } : {}),
      ...(query.institutionId ? { institutionId: query.institutionId } : {}),
      ...(query.city ? { ciudad: { equals: query.city, mode: 'insensitive' } } : {}),
      ...(query.specialtyId
        ? { officeSpecialties: { some: { specialtyId: query.specialtyId } } }
        : {}),
    };

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.office.findMany({
        where,
        orderBy: [{ ciudad: 'asc' }, { nombre: 'asc' }],
        skip,
        take,
        include: {
          doctor: { select: { id: true, nombres: true, apellidos: true, fotoNombre: true } },
          institution: { select: { id: true, nombre: true, logoImg: true } },
          officeSpecialties: {
            select: { specialty: { select: { id: true, nombre: true } } },
          },
        },
      }),
      this.prisma.office.count({ where }),
    ]);

    return paged(
      rows.map((office) => ({
        id: office.id,
        nombre: office.nombre,
        direccion: office.direccion,
        ciudad: office.ciudad,
        provincia: office.provincia,
        latitud: office.latitud ? Number(office.latitud) : null,
        longitud: office.longitud ? Number(office.longitud) : null,
        costoConsulta: money(office.costoConsulta),
        afiliacion: office.afiliacion,
        pagoReservaHabilitacion: office.pagoReservaHabilitacion,
        tiempoPorClienteMinutos: office.tiempoPorClienteMinutos,
        doctor: office.doctor,
        institution: office.institution,
        specialties: office.officeSpecialties.map((item) => item.specialty),
      })),
      total,
      page,
      pageSize,
    );
  }

  async getOffice(tenantId: string, id: string) {
    const office = await this.prisma.office.findFirst({
      where: { id, tenantId, deletedAt: null },
      include: {
        doctor: { select: { id: true, nombres: true, apellidos: true, fotoNombre: true } },
        institution: { select: { id: true, nombre: true, logoImg: true, ciudad: true } },
        officeSpecialties: {
          select: { specialty: { select: { id: true, nombre: true } } },
        },
        officeServices: {
          include: {
            service: {
              select: { id: true, nombre: true, precio: true, deletedAt: true },
            },
          },
        },
        schedules: {
          where: { active: true },
          orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }],
        },
      },
    });

    if (!office) {
      throw new NotFoundException('Oficina no encontrada');
    }

    return {
      id: office.id,
      nombre: office.nombre,
      direccion: office.direccion,
      ciudad: office.ciudad,
      provincia: office.provincia,
      pais: office.pais,
      referenciasFisicas: office.referenciasFisicas,
      latitud: office.latitud ? Number(office.latitud) : null,
      longitud: office.longitud ? Number(office.longitud) : null,
      costoConsulta: money(office.costoConsulta),
      costoPrimeraConsulta: office.costoPrimeraConsulta
        ? money(office.costoPrimeraConsulta)
        : null,
      tiempoPorClienteMinutos: office.tiempoPorClienteMinutos,
      afiliacion: office.afiliacion,
      pagoReservaHabilitacion: office.pagoReservaHabilitacion,
      doctor: office.doctor,
      institution: office.institution,
      specialties: office.officeSpecialties.map((item) => item.specialty),
      services: office.officeServices
        .filter((item) => !item.service.deletedAt)
        .map((item) => ({
          id: item.service.id,
          nombre: item.service.nombre,
          precio: money(item.service.precio),
        })),
      schedules: office.schedules.map((schedule) => ({
        id: schedule.id,
        dayOfWeek: schedule.dayOfWeek,
        startTime: schedule.startTime,
        endTime: schedule.endTime,
        slotMinutes: schedule.slotMinutes,
      })),
    };
  }

  // ─────────────────────────── Servicios y promociones ───────────────────────────

  async listServices(tenantId: string, query: ServiceQueryDto) {
    const { page, pageSize, skip, take } = resolvePagination(query);
    const where: Prisma.ServiceWhereInput = {
      tenantId,
      deletedAt: null,
      ...(query.doctorId ? { doctorId: query.doctorId } : {}),
      ...(query.q ? { nombre: { contains: query.q, mode: 'insensitive' } } : {}),
    };

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.service.findMany({
        where,
        orderBy: { nombre: 'asc' },
        skip,
        take,
        include: {
          doctor: { select: { id: true, nombres: true, apellidos: true } },
        },
      }),
      this.prisma.service.count({ where }),
    ]);

    return paged(
      rows.map((service) => ({
        id: service.id,
        nombre: service.nombre,
        precio: money(service.precio),
        descuentoValor: service.descuentoValor ? Number(service.descuentoValor) : null,
        descuentoInicio: service.descuentoInicio,
        descuentoFin: service.descuentoFin,
        promocionDetalles: service.promocionDetalles,
        doctor: service.doctor,
      })),
      total,
      page,
      pageSize,
    );
  }

  async listPromotions(tenantId: string, query: PromotionQueryDto) {
    const promotions = await this.prisma.promotion.findMany({
      where: {
        tenantId,
        ...activePromotionWhere(),
        ...(query.specialtyId ? { specialtyId: query.specialtyId } : {}),
        ...(query.doctorId ? { doctorId: query.doctorId } : {}),
      },
      orderBy: { fin: 'asc' },
      include: {
        specialty: { select: { id: true, nombre: true } },
        doctor: { select: { id: true, nombres: true, apellidos: true } },
      },
    });

    return {
      items: promotions.map((promotion) => ({
        id: promotion.id,
        nombre: promotion.nombre,
        descripcion: promotion.descripcion,
        descuentoValor: Number(promotion.descuentoValor),
        inicio: promotion.inicio,
        fin: promotion.fin,
        specialty: promotion.specialty,
        doctor: promotion.doctor,
      })),
    };
  }

  // ─────────────────────────── Helpers ───────────────────────────

  private toDoctorCard(row: DoctorCardRow) {
    const priceFrom = row.offices.length
      ? row.offices
          .map((office) => office.costoConsulta)
          .reduce((lowest, current) => (current.lessThan(lowest) ? current : lowest))
      : null;

    return {
      id: row.id,
      nombres: row.nombres,
      apellidos: row.apellidos,
      tituloHonorifico: row.tituloHonorifico,
      fotoNombre: row.fotoNombre,
      recomendaciones: row.recomendaciones,
      specialties: row.doctorSpecialties.map((item) => item.specialty),
      cities: uniqueStrings(row.offices.map((office) => office.ciudad)),
      officesCount: row.offices.length,
      priceFrom: priceFrom ? money(priceFrom) : null,
    };
  }
}

function uniqueStrings(values: Array<string | null>): string[] {
  return [...new Set(values.filter((value): value is string => Boolean(value)))].sort();
}

function uniqueSpecialties(
  values: Array<{ id: string; nombre: string }>,
): Array<{ id: string; nombre: string }> {
  const map = new Map<string, { id: string; nombre: string }>();
  for (const value of values) {
    map.set(value.id, value);
  }
  return [...map.values()].sort((a, b) => a.nombre.localeCompare(b.nombre));
}
