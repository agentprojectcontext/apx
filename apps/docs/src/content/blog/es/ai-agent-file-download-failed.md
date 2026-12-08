---
title: "Qué hacer si no podés descargar un archivo de tu agente de IA"
description: "Si el archivo aparece en el chat pero no se descarga, revisá desde qué conexión se creó, probá con un archivo de muestra y verificá la copia guardada."
published: "2026-12-08"
draft: false
slug: ai-agent-file-download-failed
lang: es
image:
  src: ../../../assets/blog/ai-agent-file-download-failed/hero.webp
  alt: "Un robot pequeño lleva un documento hacia una de dos bandejas de archivos."
  caption: "Ilustración conceptual, no es una captura de pantalla."
sources:
  - label: "Issue #162078 de Hermes Agent: la descarga de escritorio usa la conexión equivocada, 30 de noviembre de 2026"
    url: https://github.com/NousResearch/hermes-agent/issues/162078
    checked: "2026-12-08"
  - label: "Guía del chat de APX: Todo lo compartido, en Archivos"
    url: https://apxagent.app/es/docs/office/chat/#todo-lo-compartido-en-archivos
    checked: "2026-12-08"
---

Tu agente te dice que el informe está listo. Ves la tarjeta del archivo en el chat, pero al tocar **Descargar**, aparece un error de lectura. Antes de pedirle que genere todo de nuevo o de cambiar los permisos de una carpeta, comprobá si la descarga está buscando el archivo en la misma conexión donde el agente lo creó.

## Ver el archivo en el chat no significa que puedas guardarlo

La descarga puede fallar en tres lugares. Tal vez el archivo ya no existe donde se creó. Puede que siga ahí, pero la app lo esté buscando con otra cuenta o en otra máquina. O el navegador puede haberlo recibido y no poder guardarlo en la carpeta elegida. El nombre en la tarjeta no te dice cuál de las tres cosas pasó.

El [issue #162078 de Hermes Agent](https://github.com/NousResearch/hermes-agent/issues/162078), abierto el 30 de noviembre de 2026, describe el segundo caso. La persona que lo reportó usaba Hermes Agent v0.23.4 con dos conexiones SSH a la misma Mac, cada una con un usuario distinto, en una misma ventana de escritorio. El archivo de un chat en la segunda conexión existía y esa cuenta podía leerlo. El reporte indica que la descarga pasaba por la conexión principal, cuya cuenta no tenía acceso. Al consultar el issue el 8 de diciembre seguía abierto. Es un caso reportado para esa configuración: no lo reprodujimos por nuestra cuenta ni alcanza para decir que afecta a todas las versiones de Hermes.

## Ubicá dónde se corta la descarga

1. **Identificá qué conexión creó el archivo.** Revisá la cuenta, el perfil o el servidor del chat. Pedile al agente que confirme el nombre, el tamaño y si el original sigue donde trabajó. Que revise el archivo que ya existe, sin crear otro todavía. Una ruta como `reports/summary.pdf` depende de la carpeta de trabajo; el mismo texto puede señalar otro archivo en otra máquina.
2. **Probá la misma descarga con un archivo inocuo.** Pedí un archivo de texto corto con una palabra que puedas reconocer y que lo adjunte en el mismo chat. Si también falla, probá con solo la conexión de origen activa, si tu app lo permite. Si así funciona, acotaste el problema a la configuración de las conexiones; no demostraste que haga falta cambiar los permisos del original. Si la app indica que transfirió el archivo pero el navegador no lo puede guardar, elegí una carpeta local donde ya tengas permiso para escribir.
3. **Recuperá el original sin dar acceso a toda la carpeta.** Si ya tenés una forma autorizada de entrar a la cuenta de origen, recuperalo desde ahí. Si no, pedí que vuelvan a adjuntar el archivo existente por una vía aprobada. Evitá abrir un link público o ampliar los permisos de la carpeta por un solo informe. Si el original se perdió y hay que generarlo de nuevo, identificá el resultado como una versión nueva.
4. **Abrí lo que efectivamente descargaste.** Revisá el tamaño y abrí la copia guardada. Si es un informe, chequeá la fecha o el período que figura adentro; si es un CSV, revisá los encabezados y algunas filas esperadas. Dos archivos llamados `summary.pdf` no tienen por qué ser el mismo informe.

Si reportás el problema, incluí la versión de la app, si había más de una conexión abierta, el error exacto y el resultado de la prueba con el archivo de muestra. No adjuntes el original ni compartas rutas privadas o credenciales.

## En APX: pedí que adjunte el archivo, no solo que te diga dónde está

La [guía de archivos en el chat de APX](https://apxagent.app/es/docs/office/chat/#todo-lo-compartido-en-archivos) explica cómo volver a lo compartido en un chat. Para hacer una prueba, pedí: «Creá `download-test.txt` con el texto `bandeja azul` y adjuntalo acá como archivo. No publiques un enlace». Usá **Descargar** en la tarjeta del archivo o buscalo en **Archivos**. Abrí la copia guardada y verificá que diga `bandeja azul`.

Esto comprueba una vía de entrega en tu configuración de APX. No conecta APX con la cuenta que creó un archivo en otra app, no convierte una ruta remota en un archivo local y no garantiza la próxima descarga. Para el trabajo real, [acordá qué vas a recibir y cómo lo vas a verificar](/es/blog/verify-ai-agent-work/) antes de darlo por terminado al ver un nombre de archivo o un «listo».
