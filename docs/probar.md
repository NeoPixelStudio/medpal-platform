# Probar la plataforma en tu máquina

Guía corta para ver funcionando el backend nuevo con tus propios ojos. Solo
hace falta copiar y pegar comandos en la terminal de VS Code.

> Estado actual: la app `appMedpal` sigue usando el backend anterior para todo
> (los interruptores de migración están apagados). Lo que se prueba aquí es
> **la API nueva** en `http://localhost:4000`: sus datos demo y el recorrido
> completo de una reserva con créditos.

## Lo que necesitas

- **VS Code** (ya lo tienes).
- **Docker Desktop** (gratis): <https://www.docker.com/products/docker-desktop/>.
  Se instala una vez. En Windows pide reiniciar; si al abrirlo avisa de WSL 2,
  sigue el enlace que muestra.
- **Node.js 22 o superior** (en tu máquina ya está el 24).

### Plan B: sin instalar Docker

Si no quieres instalar Docker Desktop, GitHub ofrece **Codespaces** (una
máquina Linux en el navegador, con Docker incluido):

1. Entra en <https://github.com/NeoPixelStudio/medpal-platform>.
2. Botón verde **Code** → pestaña **Codespaces** → **Create codespace on main**.
3. Espera a que abra VS Code en el navegador y sigue esta guía desde el
   «Paso a paso», usando `cp` en lugar de `Copy-Item`. En la pestaña **Ports**
   abre el puerto 4000 para ver Swagger.

No subas nada desde el Codespace: el repositorio es la copia buena.

## Paso a paso (unos 5 minutos la primera vez)

1. Abre **Docker Desktop** y espera a que esté en marcha (icono en verde).
2. En VS Code: **Archivo → Abrir carpeta** →
   `C:\Users\jorge\Documents\Medpal\medpal-platform`.
3. Menú **Terminal → Nueva terminal** (o `Ctrl` + `` ` ``).
4. Ejecuta estos comandos, uno por uno:

   ```powershell
   npm install
   Copy-Item .env.example apps/api/.env
   npm run demo:setup
   npm run dev
   ```

   - `Copy-Item` solo la primera vez: si ya existe `apps/api/.env`, sáltatelo
     (no lo sobrescribas si le pusiste valores tuyos).
   - `npm run demo:setup` arranca la base de datos con Docker, prepara las
     tablas y carga los datos de ejemplo. Puede tardar un par de minutos la
     primera vez.
   - `npm run dev` deja la API encendida **en esa terminal**: no la cierres.
     Si ves `API escuchando en http://localhost:4000/api/v1`, está lista.

5. Abre en el navegador: <http://localhost:4000/api/v1/docs>.

## Qué mirar

### En Swagger (`/api/v1/docs`)

1. **Entrar**: despliega `POST /auth/login` → **Try it out** → pon:

   ```json
   { "login": "paciente", "password": "Medpal2026!" }
   ```

   Ejecuta y copia el `accessToken` de la respuesta.
2. Botón verde **Authorize** (arriba a la derecha): pega el token y acepta.
3. **`GET /catalog/tree`**: categorías con sus especialidades y cuántos
   médicos tiene cada una.
4. **`GET /catalog/doctors`**: los 3 médicos demo.
5. **`GET /credits/balance`**: el saldo de créditos del paciente.

Usuarios demo (todos con la contraseña `Medpal2026!`): `paciente`, `admin`,
`soporte`, `dra.vargas`, `dr.mendoza`, `dra.ponce`.

### El recorrido completo, de un tirón

Con la API encendida, abre **otra** terminal (el botón `+` del panel de
Terminal) y ejecuta:

```powershell
npm run smoke
```

Recorre salud, login, catálogo, árbol, disponibilidad, reserva con créditos,
saldo y cancelación con reembolso. Cada paso sale con ✓; si algo falla sale
con ✗ y el motivo. Es la misma prueba que corre el CI.

## Cómo apagarlo

- En la terminal de `npm run dev`: `Ctrl` + `C`.
- Para parar la base de datos: `npm run db:down` (los datos se conservan).
- Si alguna vez quieres empezar de cero (borra los datos demo):
  `docker compose down -v` y repite `npm run demo:setup`.

## Si algo falla

- **`docker: no se reconoce`** → Docker Desktop no está instalado o no está
  abierto. Ábrelo y vuelve a intentar.
- **El puerto 5432 o 4000 está ocupado** → cierra otro Postgres u otra API que
  tengas abierta, o pégame el mensaje.
- **La API no arranca** → pega en el chat las últimas líneas de la terminal
  (no hace falta que compartas nada más).

## Después: activar la app

Cuando llegue el momento de ver la app `appMedpal` contra la API nueva, se
hace desde `src/environments/environment.ts` (interruptores por módulo). Hoy
ningún flujo de la app usa todavía v1; el orden y cómo activarlo está en
[frontend-migration.md](frontend-migration.md).
