# @medpal/sdk

Cliente TypeScript de la API v1 de Medpal.

```ts
import { MedpalClient } from '@medpal/sdk';

const medpal = new MedpalClient({
  baseUrl: 'http://localhost:4000/api/v1',
  tenantId: 'medpal',
  onTokens: (tokens) => {
    if (tokens) localStorage.setItem('medpal.tokens', JSON.stringify(tokens));
    else localStorage.removeItem('medpal.tokens');
  },
});

await medpal.login({ identifier: 'paciente', password: 'Medpal2026!' });
const doctors = await medpal.listDoctors({ city: 'Quito' });
```

- Tokens: el cliente renueva la sesión una vez ante un `401` si tiene refresh token.
- Idempotencia: `createAppointment` y `transferCredits` aceptan `Idempotency-Key`.
- Errores: se lanzan como `MedpalApiError` con `status` y `problem` (RFC 7807).
