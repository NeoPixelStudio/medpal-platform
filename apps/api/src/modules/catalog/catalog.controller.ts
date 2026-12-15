import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';
import { Tenant } from '../../common/decorators/tenant.decorator';
import { CatalogService } from './catalog.service';
import {
  DoctorQueryDto,
  InstitutionQueryDto,
  OfficeQueryDto,
  PromotionQueryDto,
  ServiceQueryDto,
  SpecialtyQueryDto,
} from './dto/catalog.dto';

@ApiTags('Catalog')
@Public()
@Controller('catalog')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('specialties')
  @ApiOperation({ summary: 'Listado de especialidades' })
  listSpecialties(@Tenant('id') tenantId: string, @Query() query: SpecialtyQueryDto) {
    return this.catalog.listSpecialties(tenantId, query);
  }

  @Get('tree')
  @ApiOperation({
    summary: 'Árbol de categorías y especialidades para la pantalla de inicio',
  })
  getTree(@Tenant('id') tenantId: string) {
    return this.catalog.getTree(tenantId);
  }

  @Get('specialties/:id')
  @ApiOperation({ summary: 'Detalle de una especialidad' })
  getSpecialty(
    @Tenant('id') tenantId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.catalog.getSpecialty(tenantId, id);
  }

  @Get('doctors')
  @ApiOperation({ summary: 'Búsqueda de médicos por especialidad, ciudad o texto' })
  listDoctors(@Tenant('id') tenantId: string, @Query() query: DoctorQueryDto) {
    return this.catalog.listDoctors(tenantId, query);
  }

  @Get('doctors/:id')
  @ApiOperation({ summary: 'Perfil público del médico con oficinas, servicios y horarios' })
  getDoctor(
    @Tenant('id') tenantId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.catalog.getDoctor(tenantId, id);
  }

  @Get('institutions')
  @ApiOperation({ summary: 'Instituciones de salud' })
  listInstitutions(@Tenant('id') tenantId: string, @Query() query: InstitutionQueryDto) {
    return this.catalog.listInstitutions(tenantId, query);
  }

  @Get('institutions/:id')
  @ApiOperation({ summary: 'Detalle de una institución y sus oficinas' })
  getInstitution(
    @Tenant('id') tenantId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.catalog.getInstitution(tenantId, id);
  }

  @Get('offices')
  @ApiOperation({ summary: 'Oficinas de atención' })
  listOffices(@Tenant('id') tenantId: string, @Query() query: OfficeQueryDto) {
    return this.catalog.listOffices(tenantId, query);
  }

  @Get('offices/:id')
  @ApiOperation({ summary: 'Detalle de oficina con horarios y servicios' })
  getOffice(
    @Tenant('id') tenantId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.catalog.getOffice(tenantId, id);
  }

  @Get('services')
  @ApiOperation({ summary: 'Servicios médicos por médico' })
  listServices(@Tenant('id') tenantId: string, @Query() query: ServiceQueryDto) {
    return this.catalog.listServices(tenantId, query);
  }

  @Get('promotions')
  @ApiOperation({ summary: 'Promociones vigentes' })
  listPromotions(@Tenant('id') tenantId: string, @Query() query: PromotionQueryDto) {
    return this.catalog.listPromotions(tenantId, query);
  }
}
