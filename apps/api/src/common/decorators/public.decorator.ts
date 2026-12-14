import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'medpal:isPublic';

/** Marca una ruta como pública (no requiere token de acceso). */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
