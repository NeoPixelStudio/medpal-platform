// Tipos públicos del contrato v1. Se mantienen alineados con OpenAPI.

export type UUID = string;
export type ISODateTime = string;
export type ISODate = string;

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance?: string;
  requestId?: string;
  tenantId?: string;
  errors?: unknown;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
}

export interface ClientProfileSummary {
  id: UUID;
  nombres: string;
  apellidos: string;
  perfilValido: boolean;
  primerLogin: boolean;
}

export interface DoctorProfileSummary {
  id: UUID;
  nombres: string;
  apellidos: string;
  medVisible: boolean;
  medActivo: boolean;
}

export interface SecretaryProfileSummary {
  id: UUID;
  nombres: string;
  apellidos: string;
  telefono: string | null;
}

export interface LaboratoryTechnicianProfileSummary {
  id: UUID;
  nombres: string;
  apellidos: string;
  telefono: string | null;
}

export interface InstitutionProfileSummary {
  id: UUID;
  nombre: string;
  razonSocial: string | null;
  ruc: string | null;
  telefono: string | null;
  direccion: string | null;
  ciudad: string | null;
}

export interface UserSummary {
  id: UUID;
  login: string;
  email: string | null;
  roles: string[];
  status: string;
  client: ClientProfileSummary | null;
  doctor: DoctorProfileSummary | null;
  secretary: SecretaryProfileSummary | null;
  laboratoryTechnician: LaboratoryTechnicianProfileSummary | null;
  institution: InstitutionProfileSummary | null;
}

export interface AuthResponse extends AuthTokens {
  user: UserSummary;
}

export interface ProfessionalRegistrationResponse {
  user: UserSummary;
  activationRequired: true;
  activationExpiresAt: ISODateTime;
  /** Solo se expone fuera de producción; en producción se envía por correo. */
  activationToken?: string;
}

export interface ActivationResponse {
  activated: true;
  user: UserSummary;
}

export interface ResendActivationResponse {
  message: string;
  /** Solo se expone fuera de producción; en producción se envía por correo. */
  activationToken?: string;
}

export interface TenantInfo {
  id: UUID;
  slug: string;
  name: string;
  timezone: string;
  currency: string;
}

export interface CurrentUser extends UserSummary {
  activeRole: string;
  legacyRoleCode: number;
  tenant: TenantInfo;
}

export interface HealthStatus {
  status: 'ok' | 'unavailable';
  service: string;
  version: string;
  uptimeSeconds?: number;
  checks?: Record<string, { status: 'up' | 'down'; latencyMs?: number }>;
  timestamp: string;
}

export interface Specialty {
  id: UUID;
  nombre: string;
  urlImage: string | null;
  parentId: UUID | null;
}

export interface SpecialtyDetail extends Specialty {
  children: Specialty[];
  doctorsCount: number;
}

export interface PageMeta {
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface Paged<T> {
  items: T[];
  meta: PageMeta;
}

export interface DoctorCard {
  id: UUID;
  nombres: string;
  apellidos: string;
  tituloHonorifico: string | null;
  fotoNombre: string | null;
  recomendaciones: number;
  specialties: Array<{ id: UUID; nombre: string }>;
  cities: string[];
  officesCount: number;
  priceFrom: number | null;
}

export interface ScheduleSlot {
  startAt: ISODateTime;
  endAt: ISODateTime;
  available: boolean;
}

export interface DayAvailability {
  date: ISODate;
  slots: ScheduleSlot[];
}

export interface OfficeAvailability {
  officeId: UUID;
  timezone: string;
  durationMinutes: number;
  from: ISODate;
  to: ISODate;
  days: DayAvailability[];
}

export type AppointmentStatus =
  | 'PENDING_PAYMENT'
  | 'APPROVED'
  | 'CANCELLED'
  | 'REJECTED'
  | 'ATTENDED'
  | 'NO_SHOW'
  | 'EXPIRED';

export interface Appointment {
  id: UUID;
  status: AppointmentStatus;
  startAt: ISODateTime;
  endAt: ISODateTime;
  createdAt: ISODateTime;
  channel: string;
  type: string;
  price: number;
  discount: number;
  creditsUsed: number;
  creditsValue: number;
  totalToPay: number;
  currency: string;
  paymentDeadlineAt: ISODateTime | null;
  rescheduleCount: number;
  maxReschedules: number;
  canCancel: boolean;
  canReschedule: boolean;
  office: {
    id: UUID;
    nombre: string;
    direccion: string | null;
    ciudad: string | null;
    institution: { id: UUID; nombre: string; logoImg: string | null } | null;
  };
  doctor: { id: UUID; nombres: string; apellidos: string; fotoNombre: string | null };
  service: { id: UUID; nombre: string; precio: number } | null;
  specialty: { id: UUID; nombre: string } | null;
  phoneNumber: string | null;
  thirdPartyName: string | null;
}

export interface CreditBalance {
  balance: number;
  movements: number;
  updatedAt: ISODateTime | null;
}

export interface CreditLedgerEntry {
  id: UUID;
  type: string;
  amount: number;
  balanceAfter: number;
  referenceType: string | null;
  referenceId: string | null;
  description: string | null;
  createdAt: ISODateTime;
}

export interface CreditPackage {
  id: UUID;
  name: string;
  credits: number;
  price: number;
  saving: number | null;
  unitPrice: number | null;
}

export interface CreditTransferResult {
  transferId: UUID;
  amount: number;
  createdAt: ISODateTime;
  fromBalance: number;
  to: { clientId: UUID; nombre: string; balance: number };
}

export interface Payment {
  id: UUID;
  status: string;
  provider: string;
  amount: number;
  currency: string;
  providerTransactionId: string | null;
  createdAt: ISODateTime;
  paidAt: ISODateTime | null;
  refundedAt: ISODateTime | null;
  appointment: { id: UUID; startAt: ISODateTime; status: string } | null;
}

export interface PaymentIntent {
  payment: Payment;
  checkout: {
    provider: string;
    configured: boolean;
    url: string | null;
    note: string;
  };
  package?: { id: UUID; name: string; credits: number };
}
