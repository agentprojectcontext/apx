---
title: "Por qué la tarea programada de tu agente de IA corre a otra hora"
description: "Compará la hora esperada con la próxima ejecución y el inicio real para detectar problemas de zona horaria, cambio de hora o entrega."
lang: es
slug: ai-agent-schedule-timezone
draft: false
published: "2026-11-30"
image:
  src: ../../../assets/blog/ai-agent-schedule-timezone/hero.webp
  alt: Dos arcos desfasados sobre planos azul oscuro marcan horas distintas.
  caption: Ilustración conceptual de dos relojes que no coinciden.
sources:
  - label: "Incidencia #54260 de Hermes Agent: el gateway conserva la zona horaria anterior"
    url: https://github.com/NousResearch/hermes-agent/issues/54260
    checked: "2026-11-30"
  - label: "Documentación de Hermes Agent: tareas programadas y zonas por tarea"
    url: https://hermes-agent.nousresearch.com/docs/user-guide/features/cron#per-job-timezone
    checked: "2026-11-30"
  - label: "Documentación de APX: horarios de rutinas y vista previa de flujos"
    url: https://apxagent.app/es/docs/office/routines/
    checked: "2026-11-30"
---

Programaste el informe de la mañana para las 9 y te llegó a las 10. Antes de adelantar una hora la programación, fijate cuándo debía arrancar la tarea y cuándo arrancó de verdad. Desde la bandeja de entrada, un error de zona horaria, una ejecución que tardó una hora y una notificación demorada se ven igual.

## Compará la hora esperada, la próxima ejecución y el inicio real

1. **Anotá qué significa «a las 9».** ¿Son las 9 de `America/New_York`, las 09:00 UTC o cada 24 horas desde el último inicio? Son reglas distintas. Para un informe al abrir la oficina, usá la zona horaria del equipo identificada por un nombre como `America/New_York` si el programador lo permite. Para un intervalo fijo, comprobá cómo lo cuenta tu herramienta en lugar de suponer que sigue el reloj de la oficina.
2. **Guardá la próxima ejecución prevista antes de editar.** Copiá fecha, hora y zona o diferencia con UTC de la vista previa o el estado de la tarea. Averiguá dónde corre el programador: el servidor o contenedor puede usar una zona distinta de la de tu compu o teléfono. Si el panel no dice qué zona muestra, consultá la marca de tiempo original o la documentación antes de interpretar lo que ves.
3. **Contrastá una ejecución programada con el historial.** Si hay registro, anotá el inicio y el fin; por separado, verificá a qué hora llegó el mensaje. Primero compará los instantes en UTC. Por ejemplo: el 30 de noviembre de 2026, las 09:00 en Nueva York son las 14:00 UTC, y las 09:00 UTC son las 04:00 en Nueva York. Esas cinco horas pueden ser una diferencia de zona, no cinco horas de trabajo.

Si la próxima ejecución ya figura a la hora equivocada, revisá la zona de la tarea y la configuración que está usando el programador. Si el horario previsto está bien pero el inicio fue tarde, verificá si el servicio estuvo apagado, si la tarea quedó en espera o si hubo un reintento. Si arrancó y terminó a tiempo pero el mensaje llegó tarde, revisá la entrega. Si no hay registro, anotá qué evidencia falta: no vuelvas a ejecutar a ciegas una tarea que quizás ya mandó un mensaje o modificó un registro.

## Guardar un cambio no garantiza que el servicio lo esté usando

En la [incidencia #54260 de Hermes Agent](https://github.com/NousResearch/hermes-agent/issues/54260), abierta el 28 de junio de 2026, una persona que usaba la versión v0.17.0 en Docker contó que el gateway en marcha seguía programando con la zona anterior después de cambiar la configuración. En su prueba, reiniciarlo hizo que tomara la nueva zona. Al 30 de noviembre, la incidencia y las dos propuestas de corrección enlazadas seguían abiertas. El reporte describe esa instalación, no todas las versiones actuales de Hermes.

La [documentación actual de cron de Hermes](https://hermes-agent.nousresearch.com/docs/user-guide/features/cron#per-job-timezone) también describe una zona por tarea que prevalece sobre la del perfil para una programación cron. Revisá la tarea antes de cambiar todo el perfil. Si tu versión indica que tenés que reiniciar después de un cambio, hacelo cuando no interrumpa trabajo en curso y volvé a comprobar la próxima ejecución. No reinicies ni recrees tareas de producción solo para ver si el mensaje llega antes.

## Probá un arranque programado antes de reactivar acciones reales

Usá una tarea descartable con el mismo tipo de programación y la misma zona, pero sin mensajes a clientes, escrituras en datos reales ni pagos. Registrá la zona y compará el inicio esperado con el inicio real de una ejecución automática. Ejecutarla a mano te dice si puede correr, no si va a arrancar a la hora prevista mañana.

Si necesitás mantener la hora local cuando cambia el horario de verano, comprobá fechas a ambos lados del cambio. Una hora que desaparece o se repite puede hacer que el programador saltee, desplace o duplique la ejecución. Consultá qué regla usa tu herramienta o elegí un horario fuera de ese tramo. Reactivá las acciones reales recién cuando hayas comprobado el horario y la ejecución.

## Hacé la misma comprobación en APX

En la pestaña [Rutinas del proyecto en APX](/es/docs/office/routines/), abrí una rutina de prueba de solo lectura y anotá la **próxima ejecución** antes de que ocurra. Pasada esa hora, buscá en el historial la activación automática correspondiente y compará su inicio. El cron de cinco campos de las rutinas usa la zona horaria del equipo donde corre el servicio de APX, que puede ser distinta de la del navegador. En un Flow con inicio **Horario**, el panel lateral muestra las próximas ejecuciones. El Flow usa la zona horaria del dueño y, si no está configurada, la del equipo donde corre el servicio. Verificá la activación correspondiente antes de habilitar un paso de entrega.

**Correr ahora** no comprueba el próximo horario. APX también documenta una ejecución de recuperación cuando el servicio vuelve después de perder una rutina, así que un inicio tardío tras una caída no demuestra un problema de zona horaria. Si estás probando algo más que el horario, seguí la [guía para probar flujos sin contactar a nadie](/es/blog/test-ai-agent-workflow-safely/) y verificá cada paso y sus efectos por separado.
