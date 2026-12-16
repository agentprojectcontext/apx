---
title: "Qué hacer si no podés pegar una captura en tu agente de IA"
description: "Guardá la captura como PNG y adjuntala como archivo. Así podés distinguir un problema al pegar, al subir la imagen o al enviarla al modelo."
lang: es
slug: ai-agent-screenshot-paste
draft: false
published: "2026-12-17"
image:
  src: ../../../assets/blog/ai-agent-screenshot-paste/hero.webp
  alt: "Una persona desliza hacia un robot una imagen con un círculo y un triángulo, al lado de un portapapeles vacío."
  caption: "Ilustración conceptual de cómo enviar una imagen como archivo en vez de pegarla."
sources:
  - label: "OpenCode #62181: las imágenes pegadas desde el portapapeles no se adjuntan en macOS"
    url: https://github.com/anomalyco/opencode/issues/62181
    checked: "2026-12-16"
  - label: "OpenCode #67489: la interfaz de terminal de OpenCode a veces se cierra al pegar una imagen en macOS"
    url: https://github.com/anomalyco/opencode/issues/67489
    checked: "2026-12-16"
  - label: "Documentación de la terminal de OpenCode: adjuntar archivos con @"
    url: https://opencode.ai/docs/cli/tui/#context
    checked: "2026-12-16"
  - label: "Manual de Apple para Mac: guardar y copiar capturas de pantalla"
    url: https://support.apple.com/es-es/guide/mac-help/mh26782/mac
    checked: "2026-12-16"
  - label: "Documentación de APX: adjuntos y selector de modelo del chat"
    url: https://apxagent.app/es/docs/office/chat/#el-cuadro-de-redacción
    checked: "2026-12-16"
---

Copiás una captura, intentás pegarla en tu agente de programación y no aparece nada en el cuadro de mensaje. Guardá la captura como PNG y adjuntala como archivo. Además de permitirte seguir, la prueba te orienta: si esa misma imagen funciona como archivo, dejá la configuración del modelo como está por ahora y revisá cómo recibe el pegado la aplicación.

## Guardá la captura y comprobá que se adjuntó

1. **Guardá una imagen de prueba.** Hacé una captura sin datos sensibles, por ejemplo, de dos figuras que hayas dibujado. En Mac, `Mayúsculas–Comando–4` guarda el área que selecciones como archivo; si además mantenés apretada la tecla `Control`, va al portapapeles. Abrí el PNG guardado y comprobá que sea el que querías compartir. Antes de mandar una captura real, fijate si muestra nombres de cuenta, tokens u otros datos que no querés compartir.
2. **Elegí el archivo desde el agente.** Usá el selector de imágenes si la aplicación lo tiene. En la [interfaz de terminal de OpenCode](https://opencode.ai/docs/cli/tui/#context), escribí `@` y seleccioná el archivo desde una ubicación que esa sesión pueda leer. Una ruta de tu computadora no le sirve a una sesión que corre en otra máquina si el archivo no está accesible ahí. Si ves la ruta escrita como texto común, no des por hecho que la imagen se adjuntó.
3. **Buscá una miniatura o una marca de adjunto antes de enviar.** Si aparece, mandá la imagen de prueba y una pregunta en el mismo mensaje. Elegí una pregunta cuya respuesta no esté en el texto ni en el nombre del archivo: «¿Qué figura hay justo a la izquierda del triángulo?». Compará la respuesta con la imagen. Acertar sirve como comprobación rápida; no demuestra que el modelo pueda leer cada etiqueta de tu captura real.

## El primer síntoma te dice qué revisar

- **Al pegar no pasa nada, pero el archivo funciona.** Revisá el atajo de pegado que indica la documentación del agente. Si usás un multiplexor de terminal, probá fuera de él. Mantené la misma imagen y cambiá una sola cosa por vez. Una aplicación puede copiar los píxeles y otra, una referencia al archivo guardado. Para vos, las dos acciones dicen «Copiar».
- **El archivo guardado tampoco se adjunta.** Comprobá que el PNG se abra, que el agente tenga acceso y que la aplicación acepte ese formato y tamaño. Cambiar la extensión de `.heic` a `.png` no convierte el archivo: exportalo como PNG si necesitás otro formato.
- **Aparece el adjunto, pero la respuesta ignora la imagen.** Confirmá que el modelo y la conexión que estás usando acepten imágenes. La vista previa te muestra que la aplicación puede mostrar la imagen, no qué recibió el modelo. Volvé a probar con el mismo archivo en una configuración compatible o pegá vos el texto relevante si sólo admite texto.
- **El agente se cierra al pegar.** No sigas probando en una sesión con trabajo en curso. Usá el archivo y anotá la versión de la aplicación, el sistema, la terminal, de dónde salió el contenido del portapapeles y si el adjunto directo funciona. Si abrís un reporte, compartí sólo un registro sin datos sensibles o un ejemplo inocuo.

## Qué pasó en OpenCode en macOS

La [incidencia #62181 de OpenCode](https://github.com/anomalyco/opencode/issues/62181), abierta el 5 de noviembre de 2026, describe un fallo silencioso en la versión **2.2.1**. La captura copiada como imagen no se adjuntaba, pero sí funcionaba al copiar una referencia al archivo guardado. No se pudo determinar si el atajo llegaba a OpenCode o si fallaba la lectura del portapapeles. Un mantenedor cerró la incidencia como **no planificada** el 10 de diciembre porque no llegó la información que había pedido. El cierre no demuestra que se haya corregido el fallo.

La [incidencia #67489](https://github.com/anomalyco/opencode/issues/67489) es otro caso. El 1 de diciembre de 2026, un usuario informó que OpenCode **2.4.3** se cerraba a veces al leer una imagen pegada, antes de mandar el mensaje. Adjuntar esa misma imagen por ruta le funcionaba. La misma persona volvió a ver el cierre en **2.5.1** el 15 de diciembre, y la incidencia seguía **abierta** al consultarla el 16 de diciembre. Son reportes de configuraciones concretas en Mac, no de todas las versiones de OpenCode ni de todas las terminales.

## En APX: adjuntá la imagen guardada en un chat individual

Arrastrá el PNG guardado al cuadro de mensaje o elegí **+ › Agregar archivo**. Podés [elegir un modelo para este chat](/es/docs/office/chat/#el-cuadro-de-redacción) sin cambiar el predeterminado. Revisá la miniatura antes de enviar y hacé la misma prueba inocua con un modelo y una conexión que acepten imágenes. La miniatura confirma qué archivo elegiste, no que el modelo lo haya interpretado. Hacé esta prueba en un chat individual: los chats grupales de APX sólo admiten texto.

Si el agente interpreta la imagen en la primera respuesta pero no puede retomarla más adelante, es otro síntoma. Mirá [cómo comprobar si el agente sigue teniendo acceso a un adjunto en una conversación larga](/es/blog/ai-agent-attachment-context-loss/).
