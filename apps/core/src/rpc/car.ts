import type { Car } from "../car/service.ts";
import type { Handlers } from "./router.ts";

export function carHandlers(car: Car) {
  return {
    "car.settings": (_p, ctx) => car.status(ctx.device?.id),
    "car.configure": (patch) => car.configure(patch),
    "car.trip_start": ({ trip_id, source, destination, at, consent_revision }, ctx) =>
      car.tripStart({
        trip_id,
        ...(consent_revision ? { consent_revision } : {}),
        source,
        at,
        ...(destination ? { destination } : {}),
        ...(ctx.device ? { device_id: ctx.device.id } : {}),
      }),
    "car.position": (p) => car.position(p),
    "car.trip_end": ({ trip_id, at }) => car.tripEnd(trip_id, at),
    "car.trip": () => car.trip(),
    "car.answer": ({ alert_id, action }) => car.answer(alert_id, action),
    "car.errand": ({ task_id, action }) => car.errand(task_id, action),
    "car.phones": () => ({ phones: car.phones() }),
    "car.phone": (p, ctx) => car.phone(p, ctx.device?.id),
    "car.places": ({ limit }) => ({ places: car.places(limit) }),
    "car.place_choice": ({ key, choice }) => car.placeChoice(key, choice),
    "car.preview": async (p, ctx) => ({ errands: await car.preview(p, ctx.device?.id) }),
  } satisfies Partial<Handlers>;
}
