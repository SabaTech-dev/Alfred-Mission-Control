# AMC E2E hallazgos — card 41359f13 (2027-01-01)

Origen: E2E interactivo AMC (card 0800901d, gate Alfred 01:40 1-ene; evidencia
`workspace-qa-tester/reports/qa/amc/e2e-2026-12-14/`, build aeb6048 en :3101).
Diagnóstico en código + fixes 1-3; hallazgos 4-5 documentación/mejora de
testabilidad. Branch: `fix/amc-e2e-findings`.

## 1. React hydration #418 en 43/45 vistas — FIXED (código)

**Causa raíz.** `I18nProvider` detecta el locale del navegador y lo aplica en un
`setTimeout(0)`. Un macrotask puede interrumpirse entre commits de hidratación
(rendering concurrente / límites suspendidos): si el locale detectado difiere
del locale SSR (`en`), el switch a mitad de hidratación re-renderiza texto y
React emite el error minificado #418 (args `text`) en cada vista que use `t()`.
El fingerprint del navegador stealth del E2E era `es-ES` (verificado
reproduciendo con `seed=42`: `navigator.language = es-ES`, TZ `Europe/Madrid`),
por lo que el switch diferido siempre disparaba. `office` (ssr:false) y
`pipeline-governance` no renderizan texto i18n SSR — por eso estaban limpias.

**Fix.** El switch diferido ahora usa doble `requestAnimationFrame` (solo corre
tras el primer paint posterior a la hidratación, cuando el árbol está
completo). Los cambios manuales de locale (`setLocale`) siguen siendo
inmediatos: ocurren por interacción del usuario, siempre post-hidratación.

**Tests.** `src/i18n/provider.test.tsx` — «does not switch to the detected
locale synchronously on mount» + flujo manual existente.

**Nota de reproducción.** No reproducible de forma determinista en build prod
actual ni dev (la carrera depende del timing/carga — el E2E del 14-dic pasó en
:3101 bajo carga, con los 45 views encadenados). El fix elimina la ventana de
carrera por construcción.

## 2. office «R3F no monta» — FALSO POSITIVO del metric del E2E

La evidencia de la QA (`body_head` con «The Office Mode … Switch to FPS Mode»)
corresponde al overlay `OfficeControlsOverlay`, que solo renderiza DESPUÉS de
que `Office3D` monta. Verificado en vivo (build prod actual, seed=42):
`canvas` = 1 (1920x947), overlay presente, sin «Loading office...». El canvas
WebGL no produce texto DOM, así que `body_len` 109 no puede observarlo. **No
hay bug**; el check E2E debe validarse contra `document.querySelector('canvas')`
(no contra texto del body).

## 3. pipeline-governance «Failed to refresh statuses/visitors» — FIXED (código)

**Causa raíz.** El error lo emite `useOfficePolling` (página /office), no
pipeline-governance: al navegar fuera de /office, el fetch en vuelo a
`/api/sessions` se aborta con `TypeError: Failed to fetch`, el guard
`isMounted` se chequeaba solo antes del `await`, y el `console.error` caía en
la consola de la página destino (por eso el capture de QA lo atribuyó a
pipeline-governance).

**Fix.**
- `src/hooks/useOfficePolling.ts`: `AbortController` por poll, abortado en el
  cleanup del efecto; guards `isMounted/aborted` tras cada `await`; el catch
  silencia errores post-unmount.
- `src/lib/office-utils.ts` `fetchWithTimeout`: ahora respeta una `signal`
  externa (antes la sobreescribía con su controller interno, anulando el
  abort del caller).

**Tests.** `src/hooks/useOfficePolling.test.ts` — silencia el error tras
unmount; sigue logueando errores reales montado.

## 4. Kanban modal — testabilidad MEJORADA + flujo documentado

Flujo real: botón «+ Agregar Tarea» por columna (`kanban.addTask`) abre
`TaskModal`; el submit es `<form onSubmit>` con botón **«Crear»**
(`kanban.taskModal.create`). El fallo E2E del 14-dic fue de selectores: el
placeholder del título es «Título de la tarea...» y el botón «Crear» no tenía
ningún selector estable.

**Mejora aplicada (testabilidad, sin cambio de UX):**
- `data-testid="kanban-task-title"` (input título en TaskModal).
- `data-testid="kanban-task-submit"` (botón Crear/Actualizar).
- `data-testid="kanban-add-task-<columnId>"` (botón + Agregar Tarea por
  columna).

Recomendación E2E: usar estos testids y enviar con click en
`kanban-task-submit` (no Enter) para evitar la ambigüedad de implicit
submission con múltiples inputs en el form.

## 5. Chat canSend — diseño + propuesta de seed para E2E

`AgentChatPanel` exige `agentId` y `sessionKey` activos: `canSend = !readOnly
&& !sending && input.trim() && agentId && sessionKey`. Las sesiones se cargan
de la API del gateway; sin agente/sesión el input queda deshabilitado **por
diseño** (evita enviar a sesión inexistente). No es bug.

**Propuesta para E2E (no implementada aquí):** en el workspace de test
(`data-test-workspace/openclaw.json`) seedear un agente fake (p.ej.
`id: "e2e-dummy"`) y/o una sesión activa, para que el panel de chat tenga
sesión seleccionable y el flujo canSend sea ejercitable de punta a punta sin
tocar prod.
