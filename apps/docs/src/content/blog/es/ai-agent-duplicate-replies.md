---
title: "Por qué tu chatbot de IA responde dos veces a un mensaje"
description: "Seguí un mensaje de prueba para saber si lo atendieron dos agentes, si se envió dos veces la respuesta o si el chat solo muestra un duplicado."
lang: es
slug: ai-agent-duplicate-replies
draft: false
published: "2026-12-06"
image:
  src: ../../../assets/blog/ai-agent-duplicate-replies/hero.webp
  alt: "Un trazo de luz se divide en dos recorridos que terminan en puntos separados."
  caption: "Ilustración conceptual, no una captura de pantalla."
sources:
  - label: "Incidencia #141392 de Hermes Agent: dos adaptadores de Signal para una cuenta"
    url: "https://github.com/NousResearch/hermes-agent/issues/141392"
    checked: "2026-12-06"
  - label: "Pull request #141393 de Hermes Agent: propuesta para detectar cuentas duplicadas"
    url: "https://github.com/NousResearch/hermes-agent/pull/141393"
    checked: "2026-12-06"
  - label: "Documentación de APX: conectar y probar un canal de Signal"
    url: "https://apxagent.app/es/docs/channels/signal/"
    checked: "2026-12-06"
---

Mandás un mensaje a tu bot y recibís dos respuestas. Hasta pueden contradecirse. Antes de editar las instrucciones del agente o reiniciarlo, averiguá cuántas veces **procesó** el mensaje, cuántas respuestas **se enviaron** y cuántas **muestra** el chat. Cada número te ayuda a descartar una causa distinta.

Si el agente puede hacer más que conversar, pausá los avisos automáticos y los cambios en sistemas externos mientras investigás. Dos respuestas saltan a la vista; dos cambios en la ficha de un cliente, no siempre. Revisá qué pasó en el sistema de destino antes de repetir un pedido real.

## Seguí un solo mensaje de prueba hasta la respuesta

En un chat privado, mandá una frase única una sola vez, por ejemplo: `Prueba barrilete cobre 07. Respondé solo: recibido.` Anotá la hora y la cuenta a la que le escribiste. Esperá lo que normalmente tarda en responder en vez de reenviar el mensaje. Después compará el chat que recibió las respuestas con los registros que tengas de entradas, ejecuciones y envíos. Usá los identificadores de mensajes si están disponibles: dos textos iguales no prueban que sea el mismo mensaje. Pedí una respuesta corta para no confundir una respuesta larga dividida en partes con un duplicado.

- **Un mensaje entrante inició dos ejecuciones.** Revisá qué perfiles, servicios o equipos escuchan esa cuenta. Si el mismo servicio recibió el evento dos veces, investigá cómo maneja las entregas repetidas.
- **Una ejecución envió dos respuestas finales, no dos partes de una misma respuesta.** Revisá si un paso de envío se repitió tras agotar el tiempo de espera, o si un flujo mandó un mensaje además de devolver la respuesta habitual del chat.
- **El servicio receptor registra un mensaje, pero una app lo muestra dos veces.** Volvé a abrir el chat o comparalo en otro cliente que controles. Descartá un problema de visualización o sincronización antes de cambiar el agente.

Si ves una ejecución y dos mensajes en el historial del destinatario, pero no tenés registros de envío, no des por confirmada la causa. Que falte una entrada en el registro no prueba que no se haya enviado el mensaje. Mirá también el contenido: un aviso de «Estoy trabajando» seguido de la respuesta final no es lo mismo que dos respuestas finales.

## Un caso de Signal en el que un mensaje llegó a dos perfiles

En la [incidencia #141392 de Hermes Agent](https://github.com/NousResearch/hermes-agent/issues/141392), abierta el 19 de octubre de 2026, se reportó que dos perfiles de un mismo servicio de mensajería estaban configurados con la misma cuenta de Signal. Ambos recibían el mensaje directo y respondían en el mismo chat. El registro mostraba dos ejecuciones separadas, aunque la herramienta de diagnóstico no detectaba la configuración duplicada.

El reporte identifica la versión estable **v0.22.2** y una compilación de desarrollo del commit `ccc6956350`. Al 6 de diciembre, tanto la incidencia como [el cambio propuesto #141393](https://github.com/NousResearch/hermes-agent/pull/141393) seguían abiertos; el cambio todavía no se había integrado. Es evidencia sobre una configuración concreta de Signal, no sobre todas las versiones actuales ni todos los canales de Hermes.

## Desactivá solo el recorrido que sobra y volvé a probar

1. **Anotá qué escucha esa cuenta.** Revisá los perfiles dentro del mismo servicio y también equipos viejos, contenedores o instalaciones de prueba. Que haya un solo proceso en marcha no implica que escuche una sola vez. Para un reporte, guardá alias y nombres de perfiles o equipos; no copies números de teléfono, credenciales ni mensajes de clientes.
2. **Cambiá una cosa por vez.** Si encontraste dos conexiones que reciben el mensaje, desactivá el canal en la que no debería responder usando los controles del producto. Mantené activa la conexión prevista. Si el segundo mensaje lo mandó un flujo, aislá ese paso de envío en una copia de prueba. No des por hecho que reiniciar lo arregla.
3. **Mandá una frase de prueba nueva.** Confirmá una sola ejecución y una sola respuesta final en la app receptora. Si el problema aparecía al reconectar, repetí la prueba después de una reconexión planificada. Un resultado correcto confirma ese recorrido bajo esas condiciones, no todas las cuentas ni todos los reinicios.

## En APX: compará la conversación del canal con Signal

Si ya tenés Signal conectado, usá la [guía de Signal de APX](https://apxagent.app/es/docs/channels/signal/) para identificar la dirección guardada de signal-cli, el número vinculado y el agente. La integración de Signal lee chats individuales: hacé la prueba en una conversación directa. Mandá un mensaje fácil de identificar y compará la respuesta en Signal con la conversación de ese canal en APX. Si hay una respuesta adicional en Signal que no podés explicar con lo que ves en APX, revisá qué otro software está conectado a esa cuenta antes de atribuirle ambas respuestas a APX. La comparación acota la búsqueda, pero no identifica por sí sola quién hizo un envío sin registro.

La [guía de estado de los canales de APX](https://apxagent.app/es/docs/channels/overview/#qu%C3%A9-canales-funcionan-hoy) todavía marca Signal como «Sin verificar» contra un servidor real. Mientras revisás tu configuración, mantené privada la dirección del servicio signal-cli. Si en realidad respondió una sola vez, pero lo hizo el **agente equivocado**, empezá por revisar [quién le responde a cada contacto](../choose-ai-agent-for-each-contact/).
