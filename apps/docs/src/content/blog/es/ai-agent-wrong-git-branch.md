---
title: "Qué hacer si un agente de IA edita la rama equivocada de Git"
description: "Comprobá qué rama y worktree cambiaron, preservá los cambios sin commit y recuperá el trabajo si hubo un commit local o un push."
lang: es
slug: ai-agent-wrong-git-branch
draft: false
published: "2026-11-28"
image:
  src: ../../../assets/blog/ai-agent-wrong-git-branch/hero.webp
  alt: "Un cubo flota sobre el brazo violeta de una bifurcación de vidrio, lejos del carril cian."
  caption: "Ilustración conceptual de un cambio que termina en la rama equivocada."
sources:
  - label: "Issue #95968 de Claude Code: reporte de cambios en el checkout equivocado"
    url: https://github.com/anthropics/claude-code/issues/95968
    checked: "2026-11-28"
  - label: "Manual de Git: worktrees vinculados y estado compartido"
    url: https://git-scm.com/docs/git-worktree
    checked: "2026-11-28"
  - label: "Carpetas de proyecto y referencias de solo lectura en APX"
    url: https://apxagent.app/es/docs/concepts/projects/
    checked: "2026-11-28"
---

Le diste una rama a un agente de código. Te avisa que el arreglo está listo, pero los archivos cambiaron en el checkout principal. **Pausá al agente y a quienes estén trabajando en segundo plano antes de pedirle que lo arregle.** Primero averiguá dónde quedaron los cambios y si se subieron al remoto. De eso depende qué podés mover sin pisar el trabajo de otra persona.

## Comprobá por separado la carpeta, la rama y los cambios

Una rama es el nombre de una línea de historial. Un checkout es la carpeta en la que editás los archivos. Un worktree vinculado de Git te da otra carpeta de trabajo, con su propio `HEAD` y su propia área de preparación, pero comparte con el checkout original las referencias de las ramas y la base de objetos. Abrir una sesión en la carpeta correcta no prueba que todas las ediciones y los comandos hayan quedado ahí.

Esa diferencia importa en el [issue #95968 de Claude Code](https://github.com/anthropics/claude-code/issues/95968). El 22 de septiembre de 2026, un usuario de macOS con la versión **2.1.274** contó que inició la sesión en un worktree vinculado, pidió un rebase y el agente terminó modificando el checkout principal. Al 28 de noviembre, el reporte seguía abierto, con la etiqueta `stale` (inactivo) y sin una corrección vinculada. Es un caso reportado, no una reproducción ni una conclusión sobre otras versiones.

Ejecutá estos comandos de consulta desde cada carpeta que quieras comprobar, o anteponé `git -C <carpeta>` a cada subcomando:

```bash
git worktree list
git rev-parse --show-toplevel
git branch --show-current
git rev-parse --short HEAD
git status --untracked-files=all
git diff
git diff --cached
```

Si `git status` indica que hay un merge o rebase en curso, frená acá. Registrá el estado y resguardá los archivos que necesites antes de decidir cómo terminar o abortar la operación. No empieces un cherry-pick ni hagas reset, clean o stash como parte de esta guía.

Compará la ruta raíz y la rama con las que esperabas. Si el nombre de la rama sale vacío, Git está en `HEAD` separado (*detached HEAD*); no significa que encontró la rama correcta. Si usás `git status --short`, `??` marca archivos sin seguimiento: ninguno de los dos comandos de diff muestra su contenido. Si el agente dice que creó un commit, usá `git log -5 --oneline --decorate` y comprobá el commit y su contenido, no solo el título. Si pudo hacer push, revisá el remoto o el pull request directamente: la referencia local del remoto puede estar desactualizada.

## Elegí cómo recuperar el trabajo según lo que cambió

- **Cambios sin commit:** Guardá por separado los diffs revisados de los cambios preparados y no preparados con `git diff --cached --binary` y `git diff --binary`. Copiá los archivos sin seguimiento que necesites a un lugar seguro, fuera del checkout. Dejá el origen intacto mientras trasladás solo los fragmentos deseados a un worktree de destino limpio. Si el agente tocó tus mismas líneas, resolvelo a mano. Revisá el diff de destino y corré las pruebas pertinentes antes de limpiar el origen.
- **Commit solo local:** Revisalo con `git show <sha>`. Si sabés exactamente qué incluye, podés hacer el cherry-pick con la rama de destino activa y el worktree limpio. Si el commit mezcla cambios ajenos a la tarea, trasladá solo los que correspondan. Verificá el destino antes de decidir qué hacer con el commit original.
- **Commit subido o pull request abierto:** Verificá la rama remota. Si hay un PR, comprobá su repositorio y rama de origen, la base y si ya se fusionó. Si otras personas pueden estar usando ese historial, acordá la corrección con quien mantiene el repositorio. Cambiar la base del PR no quita un commit de la rama a la que se subió, y un revert también puede disparar CI o un despliegue. No empieces con un push forzado.


## Pedí una comprobación antes de la primera edición

Dale al agente una ruta, una rama y un commit de partida, no solo el nombre de la rama. Pedile que muestre los tres datos desde Git y que se detenga si alguno no coincide. Empezá con un cambio chico y verificá que solo haya cambiado el worktree previsto. Dejá fuera de la tarea los cambios de rama, rebases, commits, pushes y PR si no los necesitás. Antes de abrir un PR, revisá otra vez el diff y su base: pueden haber cambiado desde la primera comprobación. El [manual de `git worktree`](https://git-scm.com/docs/git-worktree) detalla qué estado es compartido y cuál pertenece a cada carpeta.

## Aplicá la misma comprobación en un proyecto de APX

En [Proyectos de APX](https://apxagent.app/es/docs/concepts/projects/), registrá la carpeta del worktree previsto como proyecto si ya contiene `AGENTS.md` o `.apx/`. En la tarea de ese proyecto, poné la ruta, la rama y el commit de partida entre los criterios de entrega. Empezá con una consulta de Git sin cambios; después pedí la lista de archivos editados y el diff final de esa misma carpeta. La [guía para verificar el trabajo de un agente](https://apxagent.app/es/blog/verify-ai-agent-work/) te ayuda a definir qué evidencia vas a revisar.

Un proyecto le da al agente una carpeta e instrucciones; no bloquea la rama de Git. APX documenta carpetas de solo lectura para material de referencia separado, pero sus controles de carpeta no son un aislamiento del sistema operativo. Conservá las comprobaciones de Git y usá la protección de ramas del servicio donde alojás el repositorio. Que la comprobación local salga bien no autoriza a publicar cambios.
