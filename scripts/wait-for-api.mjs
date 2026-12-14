#!/usr/bin/env node
/** Espera a que la API responda readiness. Usado por CI y por `npm run smoke`. */

const API_URL = (process.env.API_URL ?? 'http://localhost:4000/api/v1').replace(/\/+$/, '');
const TIMEOUT_MS = Number(process.env.WAIT_TIMEOUT_MS ?? 90_000);
const startedAt = Date.now();

async function attempt() {
  try {
    const response = await fetch(`${API_URL}/health/ready`, {
      headers: { 'x-tenant-id': process.env.TENANT ?? 'medpal' },
    });
    if (response.ok) {
      console.log(`API lista en ${API_URL}`);
      return true;
    }
    console.log(`esperando… HTTP ${response.status}`);
  } catch (error) {
    console.log(`esperando… ${error instanceof Error ? error.message : String(error)}`);
  }
  return false;
}

while (Date.now() - startedAt < TIMEOUT_MS) {
  if (await attempt()) process.exit(0);
  await new Promise((resolve) => setTimeout(resolve, 2_000));
}

console.error(`La API no respondió en ${TIMEOUT_MS} ms`);
process.exit(1);
