---
title: Recados en el camino
description: Mientras manejás, APX busca un lugar para tus recados cerca del camino y te pregunta en el auto si querés ir.
---

Los recados son las cosas chicas que hacés cuando salís: comprar leche, retirar un paquete, sacar plata. Prendé **En
el auto** y APX los tiene en cuenta mientras manejás. Cuando pasás cerca de un lugar donde se puede hacer alguno, te
avisa en la pantalla del auto, en el celular y en el panel, y contestás con un toque o con la voz.

Empieza apagado. Hasta que lo prendas, el celular no corre nada en segundo plano y APX no busca nada.

## Qué necesitás

- La app de APX en un celular Android, emparejada con tu APX ([Tu celular](/es/devices/phone/)). Funciona igual
  cuando APX corre en un servidor: el celular le habla con su propia clave y la app no tiene que estar abierta.
- Una conexión con Android Auto. Maps puede aportar el destino, pero navegar no inicia un viaje por sí solo.

## Prenderlo

1. Abrí **Ajustes › En el auto** en APX en tu computadora y activá **Recados en todos los teléfonos**.
2. En cada Android que deba participar, activá **Usar este teléfono para recados**. Los dos interruptores son independientes y empiezan apagados. **Ajustes › Privacidad › Ubicación durante viajes** también debe permitir compartirla.
3. Permití lo que pide la lista, un toque cada uno: **Leer notificaciones** (para detectar Android Auto y
   leer el destino de Maps), **Ubicación**, **Ubicación con APX cerrada** y **Notificaciones**.
   La ubicación en segundo plano tiene su propia explicación y confirmación antes de abrir los permisos de Android.
   Permití la ubicación siempre para que conectar el auto inicie un viaje con APX en segundo plano o el teléfono
   bloqueado. Si no lo permitís, ese punto sigue pendiente; abrir APX todavía puede iniciar el viaje. Este permiso
   de Android no prende ninguno de los interruptores de recados ni **Ubicación durante viajes**, ni comparte tu
   posición fuera de un viaje autorizado para recados. Podés revocarlo en los permisos de la app en Android.
4. Probalo sin manejar: **Probar sin auto** usa tu ubicación hasta que detengas la prueba o salgas de la app.

Apagá **Recados en todos los teléfonos** en la computadora para detenerlos en todas partes, o **Usar este teléfono para recados** en un teléfono para detener solo ese. La computadora también lista tus teléfonos en **Teléfonos**: **Apagar** detiene uno desde ahí, y se apaga en su próxima posición. Solo el teléfono vuelve a encenderse. Perder internet no termina un viaje autorizado. Al desconectar Android Auto, el teléfono detiene el seguimiento automático, incluso sin internet y aunque Maps siga abierto. El corte remoto de GPS necesita el core y el APK en 2.18.1 o posterior; un APK anterior puede seguir usando GPS aunque el core actualizado descarte las posiciones. Mirá [Privacidad y telemetría](/es/reference/privacy/#la-ubicación-del-teléfono-se-elige-por-separado) para los límites de tiempo y compatibilidad.

En el panel, **Ajustes › En el auto** tiene el resto: con cuánta anticipación querés enterarte de un lugar, de dónde
salen los lugares y si también querés el aviso en tu chat (Telegram, WhatsApp…).

:::note[Una app que no se instaló desde Play Store]
Android Auto muestra la app de APX en el auto solo con **Fuentes desconocidas** activado en la configuración de
desarrollador de Android Auto (abrí la configuración de Android Auto, tocá **Versión** diez veces y después el menú ›
**Configuración para desarrolladores**).
:::

## Los recados y dónde se hacen

Un recado dice en qué tipo de lugar se hace: **Supermercado**, **Farmacia**, **Librería**, **Ferretería**,
**Cajero**, **Retiro de paquetes**, etc. Cuando le pedís uno a un agente ("recordame comprar papas fritas"), él elige
el tipo de lugar; en el formulario de la tarea podés cambiarlo, sumar una marca o cadena ("La Anónima") o fijar un
lugar ("el correo de la calle Mitre").

Algo que se vende en varios tipos de negocio lleva todos, el mejor primero: las pilas son **Supermercado**,
**Kiosco**, **Electrónica**.

## Mientras manejás

Con el APK actualizado de 2.18.2, conectar Android Auto inicia el viaje sin necesitar una ruta en Maps ni un recado
pendiente. Después de comprobar con APX tu permiso actual de ubicación durante viajes y empezar el seguimiento,
publica una notificación de texto: «Buen viaje, te sigo desde APX.». No habla el saludo, abre el micrófono, inicia
una llamada ni guarda un chat. Android Auto decide cómo mostrar las notificaciones de mensajes; leerlas en voz
alta depende de los ajustes y controles del auto. El saludo está separado de las ofertas de recados: al responderle hablás
con tu agente, no aceptás una oferta pendiente. Descartarlo conserva la oferta existente y sus respuestas. Si las notificaciones están
bloqueadas, APX puede reintentar el aviso en otra actualización de la conexión después de que las permitas.

Si Android impide iniciar el seguimiento, el teléfono muestra qué permiso falta o que el viaje no empezó, en
vez de decir que está en curso. El mapa y la búsqueda de lugares del auto usan solamente una posición del viaje
autorizado: abrir un recado no lee ubicación por separado si no hay un viaje que te esté siguiendo.

Cuando adelante tuyo, lo bastante cerca, hay un lugar para un recado, APX te lo ofrece una vez por recado y por viaje:

| Respuesta | Qué pasa |
|---|---|
| **Voy** | Google Maps te lleva. |
| **Sumar parada** | Intenta abrir la ruta completa de Maps, conservando tu destino y agregando el lugar en el camino. |
| **Otro lugar** | APX busca el siguiente para el mismo recado y no te vuelve a ofrecer este en el viaje. |
| **Más tarde** | Espera un rato (15 minutos o 3 km) y te lo vuelve a ofrecer. |
| **No en este viaje** | Ese recado espera al próximo viaje. |
| **No me avises más** | No hay más avisos hasta que el auto se vuelva a conectar. |
| **Ya lo hice** | El recado se cierra. |

Para sumar una parada, APX necesita conocer el destino. Le pasa esa ruta completa a Maps en el teléfono, en lugar de
reemplazarla por una que termine en el recado. Espera que APX confirme la ruta actual para que un aviso pendiente no
restaure un destino anterior. Si falta esa confirmación o la ruta completa, APX no abre la ruta vieja ni convierte
esta acción en **Voy**. Si ninguna app acepta la ruta, APX te dice que no pudo abrirla.
Maps y Android Auto controlan si la ruta aparece en la pantalla del auto; comprobala con el auto detenido.

En el auto, la app de APX muestra un mapa con los avisos y tus recados abiertos al costado, cada uno con un pin, la distancia y el lugar, y un botón para hablar con tu superagente. Un recado que todavía no tiene lugar busca uno donde estás cuando lo abrís.

Para ver las respuestas de un aviso, abrí APX en la pantalla del auto y tocá el aviso pendiente. Fuera de APX,
Android Auto decide cómo mostrar las notificaciones. Sus controles son los de lectura y respuesta de mensajes,
no los botones del recado.

Sin abrir APX, los avisos también llegan como mensajes que Android Auto puede leer en voz alta; contestá con la voz: "voy",
"otro", "después", "no", "ya está", "no me avises más". Cualquier otra cosa que digas le llega a tu superagente, y su
respuesta te la lee.

Con Android Auto conectado, cada aviso nuevo usa esa notificación de mensaje, sin otra notificación en el teléfono.
Sin un auto conectado, el teléfono muestra el aviso con sus botones. Los avisos pendientes siguen disponibles en APX.

Mientras manejás, tu superagente contesta corto, y con **Responder con voz mientras manejo** sus respuestas en tu chat
empiezan con un audio.

## Lugares que usás

Cada respuesta le enseña a APX sobre el lugar: los que elegís salen primero la próxima vez, los que rechazás bajan.
**Ajustes › En el auto › Lugares que usás** los lista; marcá uno como **Siempre este** o **Nunca**, u olvidalo.

## De dónde salen los lugares

- **OpenStreetMap** (por defecto): gratis, sin clave. Los lugares se guardan una semana, así un viaje hace pocas
  búsquedas. La mayoría de los negocios en OpenStreetMap no tienen cargado el horario, así que "abierto ahora" muchas
  veces no se sabe.
- **Google**: sumá tu propia clave de Google Maps Platform (Places API) para más cobertura, abierto ahora y
  calificaciones. Google pide facturación en tu proyecto aunque el uso sea gratis; los recados de una persona entran en
  las cantidades gratis del mes, y podés poner un tope diario en la consola de Google para que nunca se cobre nada.

Tu posición va solo a tu APX: un punto por vez mientras dura el viaje, nunca un historial.

## En la pantalla de inicio del teléfono

Agregá el widget **Recados en el camino** desde la lista de widgets de tu pantalla de inicio: muestra hasta cuatro recados cerca de tu camino, cada uno con su lugar más cercano y la distancia; tocá uno para abrir la ruta. Android Auto muestra los widgets del teléfono cuando Google los habilite para tu auto.
