---
title: "Por qué tu agente de código con IA no encuentra un archivo que existe"
description: "Revisá la ruta exacta, los filtros de búsqueda y las reglas de Git antes de cambiar tu proyecto o pedirle al agente que vuelva a buscar."
lang: es
slug: ai-agent-cannot-find-file
draft: false
published: "2026-12-14"
image:
  src: ../../../assets/blog/ai-agent-cannot-find-file/hero.webp
  alt: "Una línea azul de búsqueda pasa por encima de un documento entre planos oscuros."
  caption: "Ilustración conceptual de una búsqueda que no detecta un archivo que existe."
sources:
  - label: "Incidencia #31994 de OpenCode: glob omite archivos ignorados por Git en la rama de desarrollo"
    url: https://github.com/anomalyco/opencode/issues/31994
    checked: "2026-12-14"
  - label: "Referencia de OpenCode: herramientas Read, Glob y Grep"
    url: https://opencode.ai/docs/tools/
    checked: "2026-12-14"
  - label: "Referencia de Git: git check-ignore"
    url: https://git-scm.com/docs/git-check-ignore
    checked: "2026-12-14"
  - label: "Documentación de APX: proyectos y carpetas de sólo lectura"
    url: https://apxagent.app/es/docs/concepts/projects/
    checked: "2026-12-14"
---

Tenés `dist/example.js` abierto en el editor, pero tu agente de programación dice que el archivo no existe. Antes de volver a compilar el proyecto o tocar `.gitignore`, pedile que compruebe esa ruta exacta. Una búsqueda sin resultados sólo te dice qué encontró la herramienta con sus reglas actuales. No te dice qué hay en el disco.

## Comprobá la ruta exacta antes de confiar en la búsqueda

Empezá por un archivo sin datos sensibles cuya ruta conozcas. Pedile al agente que indique en qué carpeta está trabajando y que compruebe el archivo directamente, sin cambiar nada. Si tenés más de un clon o worktree abierto, confirmá que ambos estén mirando la misma copia. Que el nombre de la rama te suene no te dice qué carpeta usó la herramienta.

```bash
pwd
ls -l -- dist/example.js
```

Ejecutá esos comandos desde la carpeta del proyecto, en una terminal de la misma máquina o contenedor que usa el agente. Si `ls` muestra la ruta, ya sabés que hay una entrada para ese nombre; todavía no sabés si el agente puede leerla. Pedile que lea directamente una línea que no contenga datos sensibles. Si falla, anotá el error: una carpeta ausente, un enlace roto, un permiso denegado y una búsqueda vacía son problemas distintos. No amplíes permisos sólo para que pase la prueba.

## Revisá qué abarcó la búsqueda

Glob busca rutas que coinciden con un patrón; grep busca texto entre los archivos que llega a consultar. Preguntá qué herramienta usó el agente, en qué carpeta empezó y qué patrón o filtro por tipo de archivo aplicó. Si el archivo se puede abrir directamente pero no aparece al buscar, quizá quedó fuera de la carpeta consultada, algún filtro lo descartó o estaba más allá del límite de resultados. Si lo que buscabas era texto, también puede pasar que ese texto no esté en el archivo.

Si el archivo está en una copia de trabajo de Git, ejecutá esto desde la misma carpeta en la que corriste `ls`, así la ruta relativa sigue apuntando al mismo archivo:

```bash
git check-ignore -v -- dist/example.js
```

Una línea como `.gitignore:3:dist/`, seguida de la ruta, identifica la regla que coincide. Si el patrón empieza con `!`, es una excepción, no una exclusión. Que el comando no muestre nada no significa que todas las búsquedas incluyan esa ruta: `git check-ignore` omite por defecto los archivos que Git ya tiene bajo seguimiento, y la herramienta de búsqueda puede aplicar otros filtros. Si Git identifica una exclusión, dejala como está y pedí una lectura directa del archivo puntual. No hace falta quitar la regla ni recorrer todo el repositorio para revisar un archivo generado.

## Qué pasó en el caso de OpenCode

En la [incidencia #31994 de OpenCode](https://github.com/anomalyco/opencode/issues/31994), abierta el 12 de junio de 2026, el reporte mostró una ruta dentro de `node_modules` que la terminal podía listar pero el `glob` de OpenCode no devolvía. La prueba se hizo en la rama de desarrollo, sin indicar una versión etiquetada. El reporte atribuyó el resultado a cómo ripgrep aplica las exclusiones en esa copia. La incidencia se cerró automáticamente por inactividad el 17 de agosto y seguía cerrada el 14 de diciembre. Eso no demuestra que haya salido una corrección ni dice cómo se comporta otra versión de OpenCode.

Si reportás tu caso, incluí la versión, la carpeta desde la que buscaste, el patrón, si se pudo leer la ruta exacta y qué devolvió la comprobación de Git. Hacé la prueba con un archivo inocuo en vez de publicar credenciales o configuraciones reales. Así quien mantiene la herramienta puede distinguir un filtro de búsqueda de un problema de acceso.

## Probá la misma comprobación en APX

Abrí el chat en el [proyecto de APX](/es/docs/concepts/projects/) correcto y dale al agente una ruta sin datos sensibles, relativa a la carpeta de ese proyecto. Probá: «Decime qué carpeta estás usando y comprobá si podés leer directamente `dist/example.js`. No edites nada. Si lo podés leer, decime si la búsqueda anterior incluía esa carpeta y qué filtros usaste». Tomá la lectura exacta y el resultado de búsqueda como observaciones separadas. Si el archivo está en una copia de referencia aprobada, APX documenta las [carpetas de sólo lectura](/es/docs/concepts/projects/#carpetas-de-solo-lectura); indicá también el nombre de esa carpeta. Eso no hace aparecer el archivo en todas las búsquedas ni elimina los límites de cada herramienta. Si el problema es dónde terminó un cambio que ya se hizo, consultá la [guía para recuperar cambios hechos en otra rama o worktree](/es/blog/ai-agent-wrong-git-branch/).
