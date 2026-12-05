---
title: "Por qué tu agente de IA no encuentra un comando que sí funciona en la terminal"
description: "Si un comando funciona en tu terminal pero el agente devuelve «command not found», compará el host, el PATH y el ejecutable antes de reinstalar."
lang: es
slug: ai-agent-command-not-found
draft: false
image:
  src: ../../../assets/blog/ai-agent-command-not-found/hero.webp
  alt: "Un prisma de vidrio separa dos carriles, uno cian y otro violeta, y solo uno lleva un bloque pequeño."
published: "2026-12-04"
sources:
  - label: "OpenCode #62732: vence la lectura del entorno al iniciar la app"
    url: https://github.com/anomalyco/opencode/issues/62732
    checked: "2026-12-04"
  - label: "OpenCode v2.4.4: código que carga el entorno de la shell"
    url: https://github.com/anomalyco/opencode/blob/v2.4.4/packages/desktop/src/main/service/shell-env.ts
    checked: "2026-12-04"
  - label: "OpenCode PR #66136: alternativa propuesta cuando vence la espera"
    url: https://github.com/anomalyco/opencode/pull/66136
    checked: "2026-12-04"
  - label: "Problemas frecuentes de APX: CLI, versión del core y registros"
    url: https://apxagent.app/es/docs/reference/troubleshooting/
    checked: "2026-12-04"
---

Corrés `node --version` en tu terminal y funciona. El agente de programación prueba lo mismo y devuelve `command not found`. Antes de reinstalar Node o cambiar de modelo, averiguá dónde se ejecutó el comando que falló. Tu terminal puede encontrar un programa que la app de escritorio, el servicio en segundo plano o el agente remoto no encuentran.

## Compará el mismo comando en los dos entornos

En macOS o Linux, corré estas comprobaciones en tu terminal y pedile al agente que las repita **con la misma herramienta de shell que falló**, en el mismo proyecto. Si probás otro ejecutable de confianza, usá la opción de versión que indique su documentación.

```sh
pwd
command -v node
node --version
```

En PowerShell, compará `Get-Location`, `Get-Command node -All` y `node --version`. Si el agente usa WSL, un contenedor o un servidor Linux, hacé primero la comparación en ese entorno. Una ruta en tu notebook no te dice qué está instalado en el servidor. Confirmá también con qué cuenta se ejecuta la herramienta: puede no ser la misma que usás en la terminal.

- **Solo la terminal encuentra el comando:** buscá la carpeta del ejecutable en el `PATH` de la shell que falló. `PATH` es la lista de carpetas donde la shell busca el comando. En una shell POSIX, `printf '%s\n' "$PATH"` muestra esa lista. No compartas rutas privadas ni vuelques todas las variables de entorno para diagnosticarlo.
- **Los dos lo encuentran, pero con rutas o versiones distintas:** mirá el orden de búsqueda. Tu terminal puede estar usando un gestor de versiones, un ejecutable intermediario u otra instalación. Si ambos encuentran la misma ruta pero la prueba de versión falla en uno, leé el error exacto. Puede faltar el intérprete que necesita ese ejecutable o el permiso para ejecutarlo.
- **Ninguno lo encuentra:** revisá las instrucciones de instalación para esa máquina y esa cuenta. Cambiar el prompt no instala un ejecutable. Si en tu terminal solo funciona como alias o función, buscá el ejecutable real en vez de copiar ese alias al prompt.

## Probá el ejecutable antes de cambiar la configuración

Si las dos shells están en la misma máquina y el agente tiene acceso a la carpeta, probá en la shell del agente la ruta absoluta de confianza que encontraste en la terminal, con la opción de versión documentada. Si con la ruta funciona pero por nombre no, tenés evidencia de un problema de búsqueda. Si tampoco funciona con la ruta, revisá la máquina, la instalación o los permisos. Agregar una carpeta al `PATH` no vuelve ejecutable un archivo al que no tenés acceso.

Para una solución que dure, usá la opción documentada del agente o servicio para configurar la ruta del ejecutable o su entorno. Agregá solo la carpeta que verificaste, no toda la configuración de tu terminal. Si el entorno se carga al arrancar, dejá que termine el trabajo en curso antes de reiniciar **el proceso que corre la herramienta**. Puede ser un servicio y no la ventana que estás mirando. Después, repetí la prueba por nombre y verificá la versión desde donde había fallado. Leé la salida antes de reintentar un trabajo que quizá ya modificó archivos o envió algo.

## Qué pasó en OpenCode Desktop

[El reporte #62732 de OpenCode](https://github.com/anomalyco/opencode/issues/62732), del 8 de noviembre de 2026, describe Desktop y su CLI incluida en la versión **2.2.6** para macOS. Tras reiniciar la máquina, Desktop se abrió al iniciar sesión y se quedó sin tiempo al leer el entorno de la shell interactiva. La sesión quedó con un `PATH` mínimo y el agente dejó de encontrar comandos que estaban en carpetas del usuario. El reporte sigue abierto y está marcado como reproducido. La prueba del hilo ejercitó el cargador de entorno con Bash, no la app de macOS por separado.

Otro comentario cuenta que en **2.3.2** cerrar y volver a abrir la ventana no alcanzó: el servicio seguía corriendo. Al 4 de diciembre, el [código de la versión v2.4.4](https://github.com/anomalyco/opencode/blob/v2.4.4/packages/desktop/src/main/service/shell-env.ts) todavía sale sin probar la alternativa de shell de inicio de sesión si vence la lectura interactiva. [La corrección propuesta](https://github.com/anomalyco/opencode/pull/66136) sigue abierta y sin integrar. Es una comprobación de ese camino en el código, no una prueba de ejecución de v2.4.4 ni un diagnóstico de todos los comandos que faltan.

## En APX: distinguí la CLI del core que está corriendo

Si el comando que falta es `apx`, empezá por las [instrucciones para la CLI de APX según tu sistema](https://apxagent.app/es/docs/reference/troubleshooting/#no-se-encuentra-el-comando-apx). Por ejemplo, el instalador actual de escritorio para Windows lo agrega al `PATH` del usuario; abrí una ventana nueva de PowerShell para que tome el cambio. En macOS, la app de escritorio no agrega `apx` al `PATH`: la documentación muestra cómo correr la CLI incluida. No instales el paquete npm de v1 para arreglar una instalación de v2.

Cuando la CLI responda, `apx --version` identifica ese ejecutable; `apx status` le pregunta su versión al core que está corriendo. Si el panel está conectado a un servidor, hacé la comparación donde falló el comando, no solo en la terminal de tu notebook. La [guía de registros de APX](https://apxagent.app/es/docs/reference/troubleshooting/#dónde-están-los-logs) explica dónde mirar el arranque del servicio. Que `apx status` funcione no te dice si `node` u otro programa está en el `PATH` del agente. Comprobalo por separado en la shell que falló.
