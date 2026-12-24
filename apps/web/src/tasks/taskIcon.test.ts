import assert from "node:assert/strict";
import { test } from "node:test";
import { iconOf } from "./taskIcon.ts";

test("a task without an icon gets one from what it is about, in both languages", () => {
  for (const [title, icon] of [
    ["Preparar la propuesta para Northwind", "document"],
    ["Términos del contrato con Acme", "document"],
    ["Diseñar el afiche de la feria", "image"],
    ["Reservar el vuelo a Córdoba", "travel"],
    ["Responder los correos de la semana", "mail"],
    ["Arreglar el error del formulario", "code"],
    ["Comparar precios de proveedores", "money"],
    ["Buscar un salón para la reunión", "calendar"],
    ["Publicar las novedades en la web", "globe"],
    ["Llamar al plomero", "phone"],
    ["Find flights to Lisbon", "travel"],
    ["Fix the bug in the checkout", "code"],
    ["Buy a present for Alex", "cart"],
    ["Sales by month", "chart"],
    ["Compare the two options", "search"],
  ] as const)
    assert.equal(iconOf({ title }), icon, title);
});

test("the title is read before the rest, and the rest when the title says nothing", () => {
  assert.equal(iconOf({ title: "Fotos de la tienda", description: "Mandarlas por correo" }), "image");
  assert.equal(iconOf({ title: "Lo de ayer", description: "Mandar la factura a Acme" }), "money");
  assert.equal(iconOf({ title: "Revisar lo de ayer", goal: "El informe listo" }), "document");
});

test("the icon its agent gave wins, a word that only begins alike does not count, and nothing said is a list", () => {
  assert.equal(iconOf({ title: "Reservar el vuelo", icon: "calendar" }), "calendar");
  assert.equal(iconOf({ title: "Callar el aviso" }), "list");
  assert.equal(iconOf({ title: "Seguir el tema de siempre" }), "list");
  assert.equal(iconOf({ title: "Pasar por ahí", kind: "errand" }), "travel");
  assert.equal(iconOf({ title: "" }), "list");
});
