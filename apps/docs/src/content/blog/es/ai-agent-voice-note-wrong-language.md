---
title: "Por qué tu agente de IA transcribe una nota de voz en otro idioma"
description: "Compará el audio, la transcripción y la respuesta. Identificá qué motor pasó el audio a texto y probá el idioma antes de actuar sobre una nota de voz."
lang: es
slug: ai-agent-voice-note-wrong-language
draft: false
image:
  src: ../../../assets/blog/ai-agent-voice-note-wrong-language/hero.webp
  alt: "Una persona habla al teléfono y un robot compara dos fichas de transcripción conectadas por una onda sonora."
  caption: "Ilustración: el audio y su transcripción se revisan por separado."
published: "2026-12-02"
sources:
  - label: "Incidencia #206027 de OpenClaw: idioma predeterminado de la transcripción local"
    url: https://github.com/openclaw/openclaw/issues/206027
    checked: "2026-12-02"
  - label: "Propuesta #205319 de OpenClaw: prueba de whisper.cpp y cambio de documentación"
    url: https://github.com/openclaw/openclaw/pull/205319
    checked: "2026-12-02"
  - label: "Documentación de OpenClaw sobre audio y notas de voz"
    url: https://docs.openclaw.ai/nodes/audio
    checked: "2026-12-02"
  - label: "Documentación del chat de APX: revisar el dictado antes de enviarlo"
    url: https://apxagent.app/es/docs/office/chat/#el-cuadro-de-redacci%C3%B3n
    checked: "2026-12-02"
---

Grabás un audio en español y tu agente te contesta en inglés. ¿En qué momento cambió el idioma? Puede haber cambiado en la respuesta y no en la transcripción. Antes de tocar las instrucciones del agente o cambiar de modelo, compará lo que grabaste con el texto que entró al chat. Por más convincente que suene la respuesta, no te dice si el agente entendió «no lo mandes» o «mandalo».

## Ubicá dónde cambiaron las palabras

1. **Reproducí el audio.** Fijate si el principio y el final están completos y si se entiende la parte importante. Si la grabación está cortada o se escucha mal, probá con otra antes de cambiar la configuración de idioma.
2. **Leé la transcripción antes de mirar la respuesta.** Usá la vista previa del texto o una prueba que solo transcriba, si tu herramienta la ofrece. Preguntarle al agente qué escuchó puede orientar, pero su respuesta no es la transcripción original. Si el texto es correcto y solo la respuesta cambia de idioma, escribí ese mismo texto en un chat de prueba y revisá las instrucciones de respuesta.
3. **Averiguá qué motor pasó el audio a texto.** Que un programa de transcripción local esté instalado no significa que se haya usado. Buscá el motor o proveedor que figura en el resultado de la prueba, no solo los que están configurados. Si el texto ya aparece en otro idioma, comprobá si ese motor está transcribiendo o traduciendo y qué significa dejar el idioma en blanco en tu versión.

## Dejar el idioma en blanco puede significar «inglés»

La [incidencia #206027 de OpenClaw](https://github.com/openclaw/openclaw/issues/206027), abierta el 26 de noviembre de 2026, analizó el commit de desarrollo `3778fe8ac53`. El reporte siguió un recorrido puntual: cuando OpenClaw seleccionaba automáticamente `whisper-cli` en modo local y no tenía un idioma configurado, no le pasaba ese dato. [whisper.cpp 1.9.5 usa inglés por defecto](https://github.com/ggml-org/whisper.cpp/blob/v1.9.5/examples/cli/cli.cpp#L84), aunque la [guía de audio de OpenClaw](https://docs.openclaw.ai/nodes/audio) decía que dejar el campo vacío activaba la detección. La incidencia original se basó en la lectura del código, no en el envío de un audio real.

La [propuesta enlazada](https://github.com/openclaw/openclaw/pull/205319) cuenta una prueba aparte en su propio commit de desarrollo, `7e6b94c2a59`, con whisper.cpp 1.9.5 y un modelo multilingüe. La misma grabación sintetizada en español salió como texto en inglés con el idioma sin configurar, y en español con el valor explícito `"auto"`. Ambas ejecuciones informaron éxito. Al 2 de diciembre, la incidencia y la propuesta seguían abiertas; la propuesta actual conserva el valor predeterminado y documenta cómo activar la detección. Es evidencia sobre ese recorrido, no sobre todas las versiones ni sobre todos los proveedores.

## Probá un ajuste por vez con la misma grabación

Usá un audio corto con datos ficticios, sin conectar envíos ni escrituras. Por ejemplo: «No mandes el pedido 42 hasta el jueves». Guardá la grabación y anotá lo que tiene que preservar la transcripción: **no mandar**, **42**, **jueves**. Si tu herramienta permite indicar un idioma, probá español explícito con un modelo multilingüe. Después probá la detección automática por separado, si la necesitás. Mantené el mismo audio y el mismo modelo, y verificá qué motor se usó cada vez. Cambiar una opción de idioma no vuelve multilingüe a un modelo que solo admite inglés.

Si confirmaste que OpenClaw está usando el mismo `whisper-cli` local del reporte, el ajuste para probar es `tools.media.audio.language`: usá `"es"` para español o probá `"auto"` por separado en una versión que le pase ese valor al programa. No copies ese ajuste a otro motor sin consultar su documentación.

Si trabajás en más de un idioma, probá un audio en cada uno y otro con idiomas mezclados si así habla tu equipo. Que una grabación salga bien no demuestra que funcione con cualquier acento o cambio de idioma. Cuando un nombre, un número o un «no» mal interpretado pueden cambiar la acción, confirmá esas palabras por escrito. No subas audios de clientes a otro servicio solo para comparar motores.

## En APX, revisá el dictado antes de enviarlo

Para escribir tu propio mensaje en el panel de APX, usá [Dictar en el cuadro de redacción](https://apxagent.app/es/docs/office/chat/#el-cuadro-de-redacci%C3%B3n). Esperá el texto final, leelo y corregilo en el campo antes de enviarlo. Si el dictado no logra pasar el audio a texto, APX puede dejarlo adjunto como nota de voz. Eso no es texto revisado: quitá el adjunto y escribí la instrucción si necesitás comprobar cada palabra.

Eso sirve para el dictado en el panel: no es una vista previa de las notas entrantes de un canal. Y aun cuando la transcripción esté bien, sigue siendo lo que recibe el agente, no lo que hizo. Mantené la [aprobación de las acciones que tienen consecuencias](https://apxagent.app/es/blog/ai-agent-permissions-checklist/) separada de la revisión del texto.
