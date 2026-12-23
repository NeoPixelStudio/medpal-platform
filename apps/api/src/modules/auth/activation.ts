import { createHash, randomBytes } from 'node:crypto';

/** Bytes de entropía del código de activación (se envía en base64url). */
export const ACTIVATION_TOKEN_BYTES = 32;

/** En base de datos solo se guarda el hash SHA-256 del código. */
export function hashActivationToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export interface ActivationGrant {
  /** Código en claro: solo se enseña una vez (respuesta en dev o correo). */
  token: string;
  tokenHash: string;
  expiresAt: Date;
}

export function createActivationGrant(
  now: Date,
  ttlSeconds: number,
  generateToken: () => string = () => randomBytes(ACTIVATION_TOKEN_BYTES).toString('base64url'),
): ActivationGrant {
  const token = generateToken();
  return {
    token,
    tokenHash: hashActivationToken(token),
    expiresAt: new Date(now.getTime() + ttlSeconds * 1000),
  };
}

export function isActivationExpired(expiresAt: Date | null | undefined, now: Date): boolean {
  return !expiresAt || expiresAt.getTime() <= now.getTime();
}
