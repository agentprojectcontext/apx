---
title: "Qué hacer si tu agente de IA compacta el contexto una y otra vez sin editar"
description: "Detectá un bucle de compactación: revisá qué archivos vuelve a leer el agente y verificá un cambio chico antes de ajustar el contexto del modelo."
lang: es
slug: ai-agent-compaction-loop
draft: false
published: "2026-12-12"
image:
  src: ../../../assets/blog/ai-agent-compaction-loop/hero.webp
  alt: "Documentos luminosos dan vueltas alrededor de la misma pila en una pista de vidrio azul y violeta."
  caption: "Ilustración conceptual de un agente que vuelve a leer los mismos archivos."
sources:
  - label: "Incidencia #68563 de OpenCode: compactaciones repetidas sin ediciones, diciembre de 2026"
    url: https://github.com/anomalyco/opencode/issues/68563
    checked: "2026-12-12"
  - label: "Documentación de APX: actividad del chat e indicador de contexto"
    url: https://apxagent.app/es/docs/office/chat/
    checked: "2026-12-12"
  - label: "Documentación de APX: cómo funciona la compactación de conversaciones"
    url: https://apxagent.app/es/docs/concepts/conversations/#compactación
    checked: "2026-12-12"
---

Tu agente de programación ya leyó tres veces los mismos archivos. Cada vez resume la conversación y vuelve a arrancar por esas lecturas. El registro muestra actividad, pero no hay ningún cambio en el código. Antes de darle otra hora o cambiar de modelo, fijate si la próxima edición entra entre dos compactaciones de contexto.

## Mirá qué pasa justo después de compactar

La ventana de contexto es la cantidad de información que un modelo puede manejar en una solicitud. Compactar hace lugar: reemplaza parte del material anterior por un resumen más corto. El resumen puede conservar *qué* archivos importan y *por qué*, sin guardar todo su contenido. Si después el agente vuelve a cargarlos enteros, puede llenar la ventana otra vez antes de editar nada.

Si tenés dos ciclos seguidos, anotá tres cosas: si bajó el uso de contexto al compactar, qué archivos volvió a leer y qué cambió en disco. En una copia de trabajo de Git, `git status --short` lista rutas modificadas y sin seguimiento, `git diff` muestra cambios de archivos versionados que todavía no preparaste para el commit y `git diff --cached` muestra los que sí preparaste. Compará con el estado inicial: un cambio que ya estaba no demuestra que este turno avanzó. Si solo pediste investigar, buscá un hallazgo que puedas revisar, no un diff.

Si el contexto baja, las mismas lecturas lo vuelven a llenar y el resultado esperado no aparece, tenés evidencia de un bucle de relectura. Si el contexto nunca baja o el proveedor rechaza la solicitud antes de que se lean los archivos, el síntoma es otro. No todos los errores de límite de contexto son este bucle.

## Un caso de OpenCode: 23 resúmenes, ninguna edición

En la [incidencia #68563 de OpenCode](https://github.com/anomalyco/opencode/issues/68563), abierta el 5 de diciembre de 2026 y todavía abierta al 12 de diciembre, una persona reportó 23 compactaciones completas sin ediciones en OpenCode 2.4.2, en una ejecución sin interfaz con un modelo local. Estimó que cada compactación bajaba el contexto de unos 50.000 tokens a 12.000, pero que releer unos nueve archivos fuente volvía a llenarlo. En su comparación, la tarea terminó al ampliar la ventana configurada de 65.536 a 98.304 tokens tanto en el servidor del modelo como en OpenCode. Más tarde, un comentario describió el mismo patrón en 2.4.6 con un proveedor simulado y conteos de tokens sintéticos. Son casos concretos: no prueban que les pase a todas las versiones, modelos o tareas, ni que agrandar la ventana siempre lo resuelva.

## Dale al próximo turno un cambio que pueda terminar

1. **Conservá lo que ya existe.** Frená el turno trabado antes de reintentar. Mirá el estado de la copia de trabajo y anotá qué ediciones u otros efectos ya ocurrieron. No restablezcas el repositorio ni vuelvas a aplicar el parche a ciegas.
2. **Anotá desde dónde retomar.** Guardá el objetivo, los cambios que verificaste, los archivos o símbolos relevantes, una pregunta abierta y la próxima prueba. Enlazá la consigna completa en vez de pegar toda la conversación. Si abrís un chat nuevo, pasale esa nota y asegurate de que trabaje sobre la copia correcta.
3. **Pedí un solo cambio verificable.** Por ejemplo: «Revisá `formatDate` y sus pruebas unitarias. Leé solo la función y los casos relevantes. Cambiá el comportamiento ante una entrada vacía y corré las pruebas de formato de fechas. Si necesitás mirar otro módulo, frená y decime qué dependencia te falta». Antes de encargarle lo siguiente, revisá el diff y el resultado de las pruebas. Abrir un chat nuevo con la misma consigna amplia puede reiniciar el bucle.
4. **Tocá la ventana solo si el paso chico tampoco entra.** Antes de subir el límite en el cliente, comprobá cuánto soporta el servidor del modelo y dejá espacio para la respuesta. Cambiá un ajuste por vez, repetí la prueba acotada y compará las relecturas y el trabajo verificado, no solo el tiempo. Una ventana más grande puede consumir más memoria en un servidor local; por sí sola no le indica al agente que lea menos.

## En APX: usá los pasos para decidir si seguís

En el [chat de APX](https://apxagent.app/es/docs/office/chat/#hablar-con-un-agente), desplegá los pasos del turno para buscar lecturas repetidas. El indicador junto al selector de modelo muestra el uso del último turno que lo reportó, no una medición antes y después de cada resumen. **Se resumió la charla** indica que APX resumió turnos anteriores, pero no cuenta cada compactación. Si tu sesión no muestra el uso de contexto, revisá su propio registro y contrastá las relecturas con el diff y el resultado de las pruebas. La [compactación de APX](https://apxagent.app/es/docs/concepts/conversations/#compactación) conserva los turnos recientes palabra por palabra y resume los más viejos; las sesiones de Claude Code y Codex compactan sus propias transcripciones. Mirá la evidencia de la sesión que estás usando. Que baje el porcentaje no demuestra que avanzó, y `/compact` no achica la próxima tarea. Para dar por hecha la edición, revisá la copia de trabajo y la salida de las pruebas.
