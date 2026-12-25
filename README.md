# herdr-quota-bar

![Quota Bar](preview.png)

Mod reutilizable (y layout opcional `main-quota`) para **Herdr desktop app** que integra en una sola barra compacta de `34px`:

- Selector de máquina (`This computer` / remotas)
- Chips de cuota y estado de los harnesses AI instalados en tu `PATH`
- Colapso automático a botón vectorial `...` cuando el ancho del sidebar no alcanza
- Popover de detalle con barras de progreso, contadores de reinicio y metadatos
- Botón de actualización con spinner nativo y acceso a Configuración

Funciona en **Windows, macOS y Linux**.

## Instalación

### Opción 1 — Con tu agente desde GitHub (`herdr-mod`)
Publica esta carpeta en un repo público de GitHub y agrégale el topic `herdr-mod` (o `herdr-layout` si quieres publicar el layout completo). Después cualquiera puede pedirle a su agente:

```text
Read ~/.config/herdr-app/AGENTS.md, then add this mod: herdr.dev/mods/<tu-usuario>/herdr-quota-bar
```

### Opción 2 — Copia manual
1. Copia `mods/quota-bar/` a `~/.config/herdr-app/mods/quota-bar/`.
2. Opcionalmente copia `layouts/main-quota.json` a `~/.config/herdr-app/layouts/main-quota.json` y cambia de layout con `Ctrl+Shift+L`.
3. Para usarlo en cualquier otro layout como barra independiente (sin el selector de máquina ni el botón de configuración de `sheet-side`):
   ```json
   {
     "id": "quota-strip",
     "type": "block",
     "size": { "px": 34 },
     "content": {
       "mod": "quota-bar",
       "props": { "footer": false }
     }
   }
   ```

## Verificación

```sh
herdr-app check ~/.config/herdr-app/mods/quota-bar
```

## Harnesses soportados (19)

- **Cuota real en vivo:** `agy` (Antigravity)
- **Estado / versión real:** `cursor-agent` (`cursor-agent.cmd` en Windows), `copilot`
- **Detección automática de presencia + `--version`:** `claude`, `codex`, `gemini`, `opencode`, `amp`, `aider`, `goose`, `grok`, `kimi`, `kiro-cli`/`kiro`, `crush`, `ollama`, `pi`, `qodercli`/`qoder`, `hermes`, `mastracode`
