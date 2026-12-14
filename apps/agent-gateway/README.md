# Agent Gateway (MCP)

Servidor MCP que expone la API v1 a agentes de IA con permisos acotados y auditoría.

## Estado

- Modo `readonly` por defecto.
- Tools de lectura: catálogo, disponibilidad, paquetes de créditos, estado de cita y salud del servicio.
- Las tools de escritura se activarán cuando exista el flujo de aprobación humana (`approvals` ya está en el esquema).

## Variables

| Variable | Descripción |
|---|---|
| `MEDPAL_API_URL` | Base de la API, por ejemplo `http://localhost:4000/api/v1` |
| `MEDPAL_TENANT` | Slug del tenant (por defecto `medpal`) |
| `MEDPAL_AGENT_TOKEN` | Access token de un usuario de soporte |
| `AGENT_MODE` | `readonly` (por defecto) o `write` |
| `AGENT_AUDIT_LOG` | Ruta del JSONL de auditoría |
| `AGENT_TIMEOUT_MS` | Timeout de cada llamada |

## Uso

```bash
npm run build -w @medpal/agent-gateway
MEDPAL_API_URL=http://localhost:4000/api/v1 \
MEDPAL_AGENT_TOKEN=... \
node apps/agent-gateway/dist/index.js
```

Ejemplo de configuración en un cliente MCP:

```json
{
  "mcpServers": {
    "medpal": {
      "command": "node",
      "args": ["C:/ruta/al/repo/apps/agent-gateway/dist/index.js"],
      "env": {
        "MEDPAL_API_URL": "http://localhost:4000/api/v1",
        "MEDPAL_AGENT_TOKEN": "token-de-soporte",
        "AGENT_MODE": "readonly"
      }
    }
  }
}
```

## Reglas

- Nunca se registran argumentos completos: solo un hash y el resultado de la llamada.
- Las tools no exponen datos clínicos ni credenciales.
- Si la API responde error, el agente recibe `{ error }` con `isError: true`.
