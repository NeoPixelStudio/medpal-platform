import type {
  ActivationResponse,
  Appointment,
  AuthResponse,
  AuthTokens,
  CreditBalance,
  CreditLedgerEntry,
  CreditPackage,
  CreditTransferResult,
  CurrentUser,
  DoctorCard,
  HealthStatus,
  OfficeAvailability,
  Paged,
  Payment,
  PaymentIntent,
  ProblemDetails,
  ProfessionalRegistrationResponse,
  ResendActivationResponse,
  Specialty,
  SpecialtyDetail,
  UserSummary,
} from './types';

export class MedpalApiError extends Error {
  readonly status: number;
  readonly problem: ProblemDetails | null;

  constructor(status: number, problem: ProblemDetails | null, message?: string) {
    super(message ?? problem?.detail ?? `Error HTTP ${status}`);
    this.name = 'MedpalApiError';
    this.status = status;
    this.problem = problem;
  }
}

export interface MedpalClientOptions {
  /** URL base de la API, por ejemplo `https://api.medpal.com.ec/api/v1`. */
  baseUrl: string;
  tenantId?: string;
  accessToken?: string;
  refreshToken?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
  /** Se invoca al iniciar/renovar/cerrar sesión para persistir los tokens. */
  onTokens?: (tokens: AuthTokens | null) => void;
}

export interface RegisterInput {
  login: string;
  email: string;
  password: string;
  nombres: string;
  apellidos: string;
  cedulaIdentidad?: string;
  telefono?: string;
  celular?: string;
}

export interface RegisterDoctorInput {
  login: string;
  email: string;
  password: string;
  nombres: string;
  apellidos: string;
  cedulaIdentidad?: string;
  telefono?: string;
  msp?: string;
  codigoSenescyt?: string;
}

export interface RegisterInstitutionInput {
  login: string;
  email: string;
  password: string;
  nombre: string;
  razonSocial?: string;
  ruc?: string;
  telefono?: string;
  direccion?: string;
  ciudad?: string;
}

export interface LoginInput {
  identifier: string;
  password: string;
}

export interface ChangePasswordInput {
  currentPassword: string;
  newPassword: string;
}

export type DoctorSearch = {
  specialtyId?: string;
  city?: string;
  q?: string;
  page?: number;
  pageSize?: number;
}

export type AppointmentListQuery = {
  status?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}

export interface CreateAppointmentInput {
  officeId: string;
  startAt: string;
  serviceId?: string;
  specialtyId?: string;
  useCredits?: boolean;
  creditsToUse?: number;
  phoneNumber?: string;
  thirdPartyDocument?: string;
  thirdPartyName?: string;
}

export interface TransferInput {
  destinationType: 'EMAIL' | 'CEDULA';
  destination: string;
  amount: number;
  note?: string;
}

export type LedgerQuery = {
  type?: string;
  page?: number;
  pageSize?: number;
}

type Query = Record<string, string | number | boolean | undefined | null>;

interface RequestOptions {
  body?: unknown;
  query?: Query;
  idempotencyKey?: string;
  auth?: boolean;
  retry?: boolean;
}

const PROBLEM_CONTENT_TYPE = 'application/problem+json';

export class MedpalClient {
  private readonly baseUrl: string;
  private readonly tenantId?: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly onTokens?: (tokens: AuthTokens | null) => void;

  private accessToken?: string;
  private refreshTokenValue?: string;

  constructor(options: MedpalClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.tenantId = options.tenantId;
    this.timeoutMs = options.timeoutMs ?? 20_000;
    const fetchImpl = options.fetch ?? globalThis.fetch;
    if (!fetchImpl) {
      throw new Error('Este entorno no tiene fetch; pasa options.fetch');
    }
    this.fetchImpl = fetchImpl;
    this.accessToken = options.accessToken;
    this.refreshTokenValue = options.refreshToken;
    this.onTokens = options.onTokens;
  }

  get accessTokenValue(): string | undefined {
    return this.accessToken;
  }

  get refreshToken(): string | undefined {
    return this.refreshTokenValue;
  }

  setTokens(tokens: AuthTokens | null): void {
    this.accessToken = tokens?.accessToken;
    this.refreshTokenValue = tokens?.refreshToken;
    this.onTokens?.(tokens);
  }

  // ─────────────────────────── Salud ───────────────────────────

  health(): Promise<HealthStatus> {
    return this.request<HealthStatus>('GET', '/health', { auth: false });
  }

  ready(): Promise<HealthStatus> {
    return this.request<HealthStatus>('GET', '/health/ready', { auth: false });
  }

  // ─────────────────────────── Auth ───────────────────────────

  async register(input: RegisterInput): Promise<AuthResponse> {
    const response = await this.request<AuthResponse>('POST', '/auth/register', {
      body: input,
      auth: false,
    });
    this.setTokens(response);
    return response;
  }

  /** Registra un médico: la cuenta nace pendiente de activación y sin sesión. */
  registerDoctor(input: RegisterDoctorInput): Promise<ProfessionalRegistrationResponse> {
    return this.request<ProfessionalRegistrationResponse>('POST', '/auth/register/doctor', {
      body: input,
      auth: false,
    });
  }

  /** Registra una institución: la cuenta nace pendiente de activación y sin sesión. */
  registerInstitution(input: RegisterInstitutionInput): Promise<ProfessionalRegistrationResponse> {
    return this.request<ProfessionalRegistrationResponse>('POST', '/auth/register/institution', {
      body: input,
      auth: false,
    });
  }

  /** Activa una cuenta profesional pendiente con el código de un solo uso. */
  activateAccount(token: string): Promise<ActivationResponse> {
    return this.request<ActivationResponse>('POST', '/auth/activate', {
      body: { token },
      auth: false,
    });
  }

  /** Solicita un nuevo código de activación; invalida el anterior. */
  resendActivation(identifier: string): Promise<ResendActivationResponse> {
    return this.request<ResendActivationResponse>('POST', '/auth/activate/resend', {
      body: { identifier },
      auth: false,
    });
  }

  async login(input: LoginInput): Promise<AuthResponse> {
    const response = await this.request<AuthResponse>('POST', '/auth/login', {
      body: input,
      auth: false,
    });
    this.setTokens(response);
    return response;
  }

  async refresh(): Promise<AuthResponse> {
    if (!this.refreshTokenValue) {
      throw new MedpalApiError(401, null, 'No hay refresh token disponible');
    }
    const response = await this.request<AuthResponse>('POST', '/auth/refresh', {
      body: { refreshToken: this.refreshTokenValue },
      auth: false,
    });
    this.setTokens(response);
    return response;
  }

  async logout(): Promise<void> {
    if (this.refreshTokenValue) {
      await this.request<void>('POST', '/auth/logout', {
        body: { refreshToken: this.refreshTokenValue },
      });
    }
    this.setTokens(null);
  }

  me(role?: string): Promise<CurrentUser> {
    return this.request<CurrentUser>('GET', '/auth/me', { query: { role } });
  }

  async changePassword(input: ChangePasswordInput): Promise<void> {
    await this.request<void>('PATCH', '/auth/password', { body: input });
    // El servidor revoca las sesiones: el cliente debe volver a iniciar sesión.
    this.setTokens(null);
  }

  // ─────────────────────────── Catálogo ───────────────────────────

  listSpecialties(query?: { q?: string }): Promise<{ items: Specialty[] }> {
    return this.request('GET', '/catalog/specialties', { query, auth: false });
  }

  getSpecialty(id: string): Promise<SpecialtyDetail> {
    return this.request('GET', `/catalog/specialties/${id}`, { auth: false });
  }

  listDoctors(query?: DoctorSearch): Promise<Paged<DoctorCard>> {
    return this.request('GET', '/catalog/doctors', { query, auth: false });
  }

  getDoctor(id: string): Promise<unknown> {
    return this.request('GET', `/catalog/doctors/${id}`, { auth: false });
  }

  listInstitutions(query?: {
    city?: string;
    q?: string;
    page?: number;
    pageSize?: number;
  }): Promise<Paged<unknown>> {
    return this.request('GET', '/catalog/institutions', { query, auth: false });
  }

  getInstitution(id: string): Promise<unknown> {
    return this.request('GET', `/catalog/institutions/${id}`, { auth: false });
  }

  listOffices(query?: {
    doctorId?: string;
    institutionId?: string;
    specialtyId?: string;
    city?: string;
    page?: number;
    pageSize?: number;
  }): Promise<Paged<unknown>> {
    return this.request('GET', '/catalog/offices', { query, auth: false });
  }

  getOffice(id: string): Promise<unknown> {
    return this.request('GET', `/catalog/offices/${id}`, { auth: false });
  }

  listServices(query?: {
    doctorId?: string;
    q?: string;
    page?: number;
    pageSize?: number;
  }): Promise<Paged<unknown>> {
    return this.request('GET', '/catalog/services', { query, auth: false });
  }

  listPromotions(query?: { specialtyId?: string; doctorId?: string }): Promise<{
    items: unknown[];
  }> {
    return this.request('GET', '/catalog/promotions', { query, auth: false });
  }

  // ─────────────────────────── Citas ───────────────────────────

  availability(officeId: string, from: string, to?: string): Promise<OfficeAvailability> {
    return this.request('GET', `/appointments/availability/${officeId}`, {
      query: { from, to },
      auth: false,
    });
  }

  createAppointment(
    input: CreateAppointmentInput,
    idempotencyKey?: string,
  ): Promise<Appointment> {
    return this.request('POST', '/appointments', {
      body: input,
      idempotencyKey,
    });
  }

  listAppointments(query?: AppointmentListQuery): Promise<Paged<Appointment>> {
    return this.request('GET', '/appointments', { query });
  }

  getAppointment(id: string): Promise<Appointment> {
    return this.request('GET', `/appointments/${id}`);
  }

  cancelAppointment(id: string, reason?: string): Promise<Appointment> {
    return this.request('POST', `/appointments/${id}/cancel`, { body: { reason } });
  }

  rescheduleAppointment(id: string, startAt: string): Promise<Appointment> {
    return this.request('POST', `/appointments/${id}/reschedule`, { body: { startAt } });
  }

  // ─────────────────────────── Créditos ───────────────────────────

  listCreditPackages(): Promise<{ items: CreditPackage[] }> {
    return this.request('GET', '/credits/packages', { auth: false });
  }

  getCreditBalance(): Promise<CreditBalance> {
    return this.request('GET', '/credits/balance');
  }

  getCreditLedger(query?: LedgerQuery): Promise<Paged<CreditLedgerEntry>> {
    return this.request('GET', '/credits/ledger', { query });
  }

  transferCredits(
    input: TransferInput,
    idempotencyKey?: string,
  ): Promise<CreditTransferResult> {
    return this.request('POST', '/credits/transfers', { body: input, idempotencyKey });
  }

  // ─────────────────────────── Pagos ───────────────────────────

  paymentIntentForAppointment(appointmentId: string): Promise<PaymentIntent> {
    return this.request('POST', `/payments/appointments/${appointmentId}/intent`);
  }

  paymentIntentForPackage(packageId: string): Promise<PaymentIntent> {
    return this.request('POST', `/payments/credit-packages/${packageId}/intent`);
  }

  getPayment(paymentId: string): Promise<Payment> {
    return this.request('GET', `/payments/${paymentId}`);
  }

  // ─────────────────────────── HTTP ───────────────────────────

  private async request<T>(
    method: string,
    path: string,
    options: RequestOptions = {},
  ): Promise<T> {
    const response = await this.send(method, path, options);

    if (
      response.status === 401 &&
      options.auth !== false &&
      !options.retry &&
      this.refreshTokenValue
    ) {
      const refreshed = await this.tryRefresh();
      if (refreshed) {
        return this.request<T>(method, path, { ...options, retry: true });
      }
    }

    return this.parse<T>(response);
  }

  private async send(
    method: string,
    path: string,
    options: RequestOptions,
  ): Promise<Response> {
    const headers: Record<string, string> = { Accept: 'application/json, application/problem+json' };

    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (this.tenantId) {
      headers['x-tenant-id'] = this.tenantId;
    }
    if (options.auth !== false && this.accessToken) {
      headers.Authorization = `Bearer ${this.accessToken}`;
    }
    if (options.idempotencyKey) {
      headers['Idempotency-Key'] = options.idempotencyKey;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      return await this.fetchImpl(`${this.baseUrl}${path}${buildQuery(options.query)}`, {
        method,
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: controller.signal,
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw new MedpalApiError(0, null, `Tiempo de espera agotado (${this.timeoutMs} ms)`);
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  private async parse<T>(response: Response): Promise<T> {
    if (response.status === 204) {
      return undefined as T;
    }

    const text = await response.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }

    if (!response.ok) {
      const isProblem =
        typeof data === 'object' &&
        data !== null &&
        typeof (data as ProblemDetails).status === 'number' &&
        typeof (data as ProblemDetails).title === 'string';
      throw new MedpalApiError(
        response.status,
        isProblem ? (data as ProblemDetails) : null,
        response.headers.get('content-type')?.includes(PROBLEM_CONTENT_TYPE)
          ? undefined
          : typeof data === 'string'
            ? data
            : undefined,
      );
    }

    return data as T;
  }

  private async tryRefresh(): Promise<boolean> {
    if (!this.refreshTokenValue) return false;
    try {
      const response = await this.send('POST', '/auth/refresh', {
        body: { refreshToken: this.refreshTokenValue },
        auth: false,
        retry: true,
      });
      const data = await this.parse<AuthResponse>(response);
      this.setTokens(data);
      return true;
    } catch {
      this.setTokens(null);
      return false;
    }
  }
}

function buildQuery(query?: Query): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    params.set(key, String(value));
  }
  const serialized = params.toString();
  return serialized ? `?${serialized}` : '';
}

