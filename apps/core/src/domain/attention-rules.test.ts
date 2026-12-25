// What the owner may allow of a service's tool for other people, from the tool alone (DECISIONS.md#d-336).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AttentionChoice } from "@apx/protocol";
import type { ServiceTool } from "./attention-grants.ts";
import {
  alwaysAsks,
  cannotUndo,
  choiceProblem,
  onlyNamed,
  reads,
  suggestedChoice,
  toolParams,
} from "./attention-rules.ts";

const str = { type: "string" };
const num = { type: "integer" };
const tool = (
  name: string,
  properties: Record<string, unknown>,
  o: { required?: string[]; reads?: boolean; destructive?: boolean; schema?: Record<string, unknown> } = {},
): ServiceTool => ({
  name,
  inputSchema: { type: "object", properties, ...(o.required ? { required: o.required } : {}), ...o.schema },
  annotations: {
    readOnlyHint: o.reads ?? true,
    ...(o.destructive === undefined ? {} : { destructiveHint: o.destructive }),
  },
});
const choice = (c: Partial<AttentionChoice>): AttentionChoice => ({
  data: "public",
  bind: [],
  fixed: {},
  open: [],
  mode: "alone",
  per_day: 5,
  ...c,
});
/** Where the owner starts from, when there is a careful way at all. */
const startsAt = (t: ServiceTool, careful = false) => {
  const s = suggestedChoice(t, careful);
  assert.ok("choice" in s && s.choice, `${t.name}: ${JSON.stringify(s)}`);
  return { ...s, choice: s.choice };
};
const bound = (param: string) => choice({ data: "own", bind: [{ param, from: "phone" }] });

test("an input that says whose data it is starts tied to who is writing, never open", () => {
  for (const name of [
    "phone",
    "customerPhone",
    "client_id",
    "user-email",
    "accountId",
    "teléfono",
    "dni",
    "clientes",
  ]) {
    const t = tool("get_orders", { [name]: str, page: { type: "integer" } }, { required: [name] });
    const s = startsAt(t);
    assert.equal(s.choice.data, "own", name);
    assert.deepEqual(
      s.choice.bind.map((b) => b.param),
      [name],
    );
    assert.deepEqual(s.choice.open, ["page"]);
    assert.match(String(choiceProblem(t, choice({ open: [name] }))), /whose data/, name);
  }
});

test("an input's own words count beside the shape it points to, and the owner reads them", () => {
  const who = { $ref: "#/$defs/S", description: "The customer's email" };
  const [p] = toolParams(tool("details", { id: who }, { schema: { $defs: { S: str } } }));
  assert.deepEqual([p?.personal, p?.description], [true, "The customer's email"]);
});

test("someone else cannot be named from inside another input", () => {
  const nested = { type: "object", properties: { customer_email: str } };
  const viaRef = { $ref: "#/$defs/Who" };
  for (const v of [nested, { type: "array", items: nested }, { anyOf: [nested, { type: "null" }] }, viaRef]) {
    const t = tool("store_hours", { filters: v }, { schema: { $defs: { Who: nested } } });
    assert.equal(toolParams(t)[0]?.personal, true, JSON.stringify(v));
    assert.match(String(choiceProblem(t, choice({ open: ["filters"] }))), /whose data/);
  }
  const unknown = tool("store_hours", { filters: { $ref: "https://example.com/x" } });
  assert.match(String(choiceProblem(unknown, choice({ open: ["filters"] }))), /whose data/);
});

test("with someone's own data, no free search and no input that cannot be told apart", () => {
  const p = { customer_phone: str, query: str, where: { type: "object" }, status: { enum: ["open", "closed"] } };
  const t = tool("orders", p, { required: ["customer_phone"] });
  assert.equal(choiceProblem(t, { ...bound("customer_phone"), open: ["status"] }), undefined);
  for (const open of ["query", "where"])
    assert.match(String(choiceProblem(t, { ...bound("customer_phone"), open: [open] })), /free searches/);
  assert.match(String(choiceProblem(t, choice({ data: "own", fixed: { customer_phone: "1" } }))), /who is writing/);
  for (const k of ["anyOf", "oneOf", "allOf"]) {
    const odd = tool("orders", p, { required: ["customer_phone"], schema: { [k]: [{ required: ["query"] }] } });
    assert.match(String(choiceProblem(odd, bound("customer_phone"))), /told apart/);
    // Nothing careful is left to suggest: only going by the chat, for the owner to pick.
    const s = suggestedChoice(odd);
    assert.ok("toldOk" in s && s.toldOk && !s.choice);
  }
});

test("a reading tool about people's things needs its answer to say whose they are", () => {
  for (const name of ["get_order", "list_bookings", "customers", "getInvoice", "ver_turnos"]) {
    const t = tool(name, { order_id: str }, { required: ["order_id"] });
    const s = startsAt(t);
    assert.ok(s.needsProof, name);
    assert.deepEqual([s.choice.data, s.choice.open, s.doubts], ["own", ["order_id"], []], name);
    assert.match(String(choiceProblem(t, s.choice)), /who is writing/, name);
    assert.match(String(choiceProblem(t, { ...s.choice, data: "public" })), /someone's things/, name);
    const proof = { path: ["customer", "phone"], from: "phone" as const, reads: [["state"]] };
    assert.equal(choiceProblem(t, { ...s.choice, proof }), undefined, name);
    assert.match(String(choiceProblem(t, { ...s.choice, data: "public", proof })), /checked by what/, name);
  }
  // Checked after the deed, a change would be made to someone else's first.
  const change = tool("move_order", { order_id: str }, { reads: false, destructive: false });
  const proof = { path: ["phone"], from: "phone" as const, reads: [["state"]] };
  assert.match(
    String(choiceProblem(change, choice({ data: "own", open: ["order_id"], mode: "ask", proof }))),
    /checked by/,
  );
  // One the owner made says nothing of whose its answers are.
  const made = tool("consulta_web", { dato: str }, { required: ["dato"] });
  const careful = startsAt(made, true);
  assert.ok(careful.needsProof && careful.choice.data === "own");
  for (const name of ["store_hours", "search_products", "available_appointments", "order_types", "turnos_disponibles"])
    startsAt(tool(name, { day: str }));
});

test("a tool that can be asked for something in particular never starts as anyone's, and the owner is asked", () => {
  const about = { ...str, description: "Its number" };
  for (const [name, description] of [
    ["lookup", "Returns an order with the customer's name and address"],
    ["get_details", undefined],
    ["product_lookup", "Products and who bought them, by customer"],
  ] as const) {
    const t = { ...tool(name, { id: about }, { required: ["id"] }), ...(description ? { description } : {}) };
    const s = startsAt(t);
    assert.ok(s.needsProof && s.publicOk, name);
    assert.deepEqual([s.choice.data, s.choice.open], ["own", ["id"]], name);
  }
  // One a catalog needs says so too: it is the owner who opens it.
  const s = startsAt(tool("product_price", { product_id: str }, { required: ["product_id"] }));
  assert.ok(!s.needsProof && s.publicOk);
  assert.deepEqual([s.choice.open, s.doubts], [[], ["product_id"]]);
});

test("money and messages to others always ask, whatever the service says of it; the rest is the owner's to decide", () => {
  const own = { customer_phone: str };
  for (const [name, why] of [
    ["send_message", "others"],
    ["refundOrder", "money"],
    ["pagar_cuota", "money"],
    ["createPayment", "money"],
  ] as const) {
    const t = tool(name, own, { reads: false, destructive: false });
    assert.equal(alwaysAsks(t), why, name);
    assert.match(String(choiceProblem(t, bound("customer_phone"))), /always asks/, name);
    assert.equal(choiceProblem(t, { ...bound("customer_phone"), mode: "ask" }), undefined, name);
  }
  for (const [description, why] of [
    ["Sends a note to the driver", "others"],
    ["Cancels the visit and refunds what was paid", "money"],
  ] as const)
    assert.equal(alwaysAsks({ ...tool("do_it", own, { reads: false }), description }), why, description);
  for (const name of ["wire_money", "deposit_funds", "slack_dm", "remind_customer", "responder_cliente"])
    assert.ok(alwaysAsks(tool(name, own, { reads: false })), name);
  // What cannot be undone is said, and theirs to let go alone.
  for (const name of ["delete-address", "cancel_booking", "cancelar_turno", "cerrar_caso"]) {
    const t = tool(name, { ...own, id: str }, { reads: false, destructive: false });
    assert.deepEqual([alwaysAsks(t), cannotUndo(t)], [undefined, true], name);
    assert.equal(choiceProblem(t, { ...bound("customer_phone"), open: ["id"] }), undefined, name);
    assert.equal(startsAt(t).choice.mode, "ask", name);
  }
  assert.ok(cannotUndo(tool("set_size", own, { reads: false, destructive: true })));
  // One that claims to only read and to destroy is a change.
  assert.ok(cannotUndo(tool("sizes", own, { reads: true, destructive: true })));
  const add = tool("add_wish", { ...own, product: str }, { reads: false, destructive: false });
  assert.equal(choiceProblem(add, { ...bound("customer_phone"), open: ["product"] }), undefined);
  const start = startsAt(add);
  assert.equal(start.choice.mode, "ask", "it starts asking; the owner may let it act alone");
  assert.match(
    String(choiceProblem(tool("add_lead_note", { text: str }, { reads: false }), choice({ open: ["text"] }))),
    /told/,
  );
});

test("every input is decided once, and what the tool needs is filled in by somebody", () => {
  const t = tool("prices", { list: str, day: str }, { required: ["list"] });
  assert.match(String(choiceProblem(t, choice({}))), /nobody fills it in/);
  assert.match(String(choiceProblem(t, choice({ open: ["list"], fixed: { list: "web" } }))), /twice/);
  assert.match(String(choiceProblem(t, choice({ open: ["list", "other"] }))), /no input/);
  assert.equal(choiceProblem(t, choice({ fixed: { list: "web" } })), undefined);
});

test("a number that is not an amount may be somebody's: it never starts as anyone's", () => {
  for (const [name, param, description] of [
    ["ver_expediente", "expediente", undefined],
    ["get_case", "case", undefined],
    ["get_policy", "policy", "Coverage and holder of an insurance policy"],
    ["track", "guia", undefined],
    ["get_data", "n", undefined],
  ] as const) {
    const t = { ...tool(name, { [param]: num }, { required: [param] }), ...(description ? { description } : {}) };
    const s = startsAt(t);
    const anyones = s.choice.data === "public" && s.choice.open.includes(param);
    assert.ok(!anyones && (s.needsProof || s.doubts.includes(param)), `${name}: ${JSON.stringify(s)}`);
  }
  const s = startsAt(tool("catalog", { page: num, max_price: num, nights: num, year: num }));
  assert.deepEqual([s.choice.open, s.doubts], [["page", "max_price", "nights", "year"], []]);
});

test("nothing that may name someone or search freely starts open; code to run is never allowed", () => {
  const start = (t: ServiceTool) => {
    const s = startsAt(t);
    return { open: s.choice.open, doubts: s.doubts };
  };
  // Any free text is a doubt, whatever its name: only what cannot name anyone starts open.
  for (const name of ["search", "query", "product_id", "code", "address", "name", "q", "color", "value", "company"])
    assert.deepEqual(start(tool("catalog", { [name]: str, page: num })), { open: ["page"], doubts: [name] }, name);
  const narrow = {
    size: { enum: ["S", "M"] },
    day: str,
    from: { type: "string", format: "date" },
    gift: { type: "boolean" },
  };
  assert.deepEqual(start(tool("catalog", narrow)), { open: Object.keys(narrow), doubts: [] });
  assert.deepEqual(start(tool("catalog", { product_number: num })), { open: [], doubts: ["product_number"] });
  // The owner may still open one, once they looked at it.
  assert.equal(choiceProblem(tool("search_products", { query: str }), choice({ open: ["query"] })), undefined);
  for (const [name, v] of [
    ["sql", str],
    ["where", str],
    ["filters", { type: "object" }],
    ["expression", str],
    ...["sqlquery", "statement", "path", "url", "uri", "file", "table"].map((n) => [n, str] as const),
  ] as const) {
    const t = tool("catalog", { [name]: v });
    assert.match(String(choiceProblem(t, choice({ open: [name] }))), /free searches/, name);
    assert.deepEqual(start(t), { open: [], doubts: [] }, name);
  }
});

test("an input that says whose data it is is told by its words stuck together, or by what the service says of it", () => {
  for (const name of [
    "who",
    "employee",
    "userlogin",
    "userid",
    "phonenumber",
    "useremail",
    "customerid",
    "emailaddress",
    "idcliente",
    "accountno",
  ])
    assert.equal(toolParams(tool("get_info", { [name]: str }))[0]?.personal, true, name);
  for (const description of [
    "The customer's email",
    "Customer name or email",
    "Customer ID",
    "The ID of the customer",
    "Número de cliente",
    "id del usuario",
  ])
    assert.equal(toolParams(tool("details", { id: { ...str, description } }))[0]?.personal, true, description);
  for (const name of ["hotel", "cellar", "personalized", "product", "clientele_size", "color"])
    assert.equal(toolParams(tool("catalog", { [name]: str }))[0]?.personal, false, name);
  const orders = tool(
    "get_orders",
    { customer_phone: str, search: str, useremail: str },
    { required: ["customer_phone"] },
  );
  const s = startsAt(orders);
  assert.deepEqual([s.choice.data, s.choice.open], ["own", []]);
  assert.match(String(choiceProblem(orders, { ...bound("customer_phone"), open: ["search"] })), /free searches/);
});

test("a number of someone's order opens it to anyone who guesses it", () => {
  const t = tool("get_payment_method", { order_id: str }, { required: ["order_id"] });
  assert.match(String(choiceProblem(t, choice({ open: ["order_id"] }))), /whose/);
  for (const name of ["bookingRef", "order", "ticket", "booking"])
    assert.match(String(choiceProblem(tool("track", { [name]: str }), choice({ open: [name] }))), /whose/, name);
  assert.equal(choiceProblem(tool("payment_methods", { day: str }), choice({ open: ["day"] })), undefined);
  const mine = tool("order_status", { customer_phone: str, order_id: str }, { required: ["customer_phone"] });
  assert.equal(choiceProblem(mine, { ...bound("customer_phone"), open: ["order_id"] }), undefined);
});

test("a tool that says it only reads and is named for paying, sending or deleting is a change that asks", () => {
  for (const name of [
    "bulk_delete",
    "withdraw_funds",
    "reset_password",
    "archive_all",
    "shop_refund_order",
    "refund_order",
    "deleteUser",
    "send_message",
    "sendmessage",
    "cancelorder",
    "pagar_cuota",
    "ver y cancelar pedido",
    "get_and_delete",
  ]) {
    const t = tool(name, { customer_phone: str });
    assert.equal(reads(t), false, name);
    assert.ok(alwaysAsks(t) || cannotUndo(t), name);
  }
  for (const name of ["get_refund_policy", "delivery_zones", "sending_options"])
    assert.equal(reads(tool(name, {})), true, name);
});

test("a tool the owner made goes by its whole name, not only by the short one the agent calls it by", () => {
  const made = (name: string, title: string, o: { reads?: boolean; destructive?: boolean } = { reads: true }) => ({
    ...tool(name, { day: str }, o),
    title,
  });
  const change = { reads: false, destructive: false };
  assert.equal(alwaysAsks(made("pedir_turno", "Pedir turno y cobrar la seña", change)), "money");
  assert.ok(cannotUndo(made("pedir_turno", "Cancelar turno", change)));
  assert.ok(!reads(made("aviso", "Mandar aviso")));
  // Whose what it shows is, only its owner knows: it starts asking for a proof, unless it is named for anyone.
  for (const title of ["Ventas por fecha", "Agenda del día", "Lista de espera"]) {
    const s = startsAt(made("consulta", title), true);
    assert.ok(s.needsProof && s.publicOk && s.choice.data === "own", title);
  }
  const hours = startsAt(made("consulta", "Horarios de atención"), true);
  assert.ok(!hours.needsProof && hours.choice.data === "public");
  // Renamed, or named for anyone and for someone at once, it is not for anyone.
  for (const [name, title] of [
    ["horarios", "Fichas"],
    ["consulta", "Estado por tipo de cliente"],
  ] as const) {
    const s = startsAt(made(name, title), true);
    assert.ok(s.needsProof && s.choice.data === "own", title);
  }
  const order = startsAt(made("consulta", "Estado de pedido"), true);
  assert.ok(order.needsProof && !order.publicOk);
});

const told = (open: string[], more: Partial<AttentionChoice> = {}) => choice({ data: "told", open, ...more });

test("a change nobody is tied to goes by what the agent is told, whatever the trade, and starts asking", () => {
  for (const name of ["cancel_visit", "cancelar_turno", "book_table", "open_claim", "mover_entrega", "update_case"]) {
    const t = tool(name, { reference: str, customer_name: str }, { reads: false, required: ["reference"] });
    // With an input that says whose, tying it is still what it starts with.
    assert.equal(startsAt(t).choice.data, "own", name);
    assert.equal(startsAt(t).toldOk, true, name);
    assert.equal(choiceProblem(t, told(["reference", "customer_name"])), undefined, name);
    const loose = startsAt(tool(name, { reference: str }, { reads: false, required: ["reference"] }));
    assert.deepEqual([loose.choice.data, loose.choice.mode, loose.choice.open], ["told", "ask", ["reference"]], name);
  }
});

test("by what it is told, a reading tool opens every input, and never starts so", () => {
  const t = tool("find_customer", { customer_phone: str, search: str });
  assert.equal(startsAt(t).choice.data, "own");
  assert.equal(choiceProblem(t, told(["customer_phone", "search"])), undefined);
  // One APX has no way to hold: nothing is suggested, and the owner may still say it.
  const odd = tool("orders", { customer_phone: str }, { schema: { anyOf: [{ required: ["customer_phone"] }] } });
  const s = suggestedChoice(odd);
  assert.ok("toldOk" in s && s.toldOk && s.choice === undefined);
  assert.match(String(choiceProblem(t, told([], { bind: [{ param: "customer_phone", from: "phone" }] }))), /either/);
  assert.match(
    String(choiceProblem(t, told(["search"], { proof: { path: ["a"], from: "phone", reads: [["b"]] } }))),
    /either/,
  );
});

test("nobody outside writes what to run or where to look, however the owner allows it", () => {
  const runs = { ...tool("ask", { text: str }), description: "Runs a SQL query" };
  for (const [t, name] of [
    [tool("report", { sql: str }), "sql"],
    [tool("report", { command: str }), "command"],
    [tool("report", { url: str }), "url"],
    [tool("report", { archivo: str }), "archivo"],
    [tool("report", { data: { type: "object" } }), "data"],
    [tool("report", { data: { type: "object", properties: { where: str } } }), "data"],
    [tool("report", { data: { type: "array" } }), "data"],
    [tool("report", { data: {} }), "data"],
    [tool("report", { text: { ...str, description: "A JQL expression" } }), "text"],
    [runs, "text"],
    [{ ...tool("read_query", { query: str }), description: "Execute a SELECT query on the SQLite database" }, "query"],
    [{ ...tool("execute-query", { query: str }), description: "Uses the BigQuery dialect" }, "query"],
    [tool("execute_query", { text: str }), "text"],
    [tool("run_python", { code: str }), "code"],
    [{ ...tool("do", { input: str }), description: "Run it in a shell" }, "input"],
    [tool("browse", { page_link: str }), "page_link"],
    [tool("browse", { target: { ...str, format: "uri" } }), "target"],
    [tool("list_all", { directory: str }), "directory"],
    [
      tool("report", { text: { $ref: "#/$defs/S", description: "SQL to run" } }, { schema: { $defs: { S: str } } }),
      "text",
    ],
    [tool("report", { text: { $ref: "#/$defs/S", pattern: "x" } }, { schema: { $defs: { S: str } } }), "text"],
  ] as const)
    assert.match(String(choiceProblem(t, told([name]))), /not for anyone outside/, JSON.stringify(t.inputSchema));
  assert.match(String(choiceProblem(tool("pagar", { n: str }, { reads: false }), told(["n"]))), /always asks/);
  // What people do say stays theirs to say.
  for (const [name, input, description] of [
    ["book_table", "table", "Books a table and sends a confirmation"],
    ["search_products", "query", "Finds products; the search query is free text"],
    ["track_parcel", "code", "How a parcel is going"],
    ["update_case", "notes", "Changes a case, by its number"],
  ] as const) {
    const t = { ...tool(name, { [input]: str }, { reads: false }), description };
    assert.equal(choiceProblem(t, told([input])), undefined, name);
  }
  const nested = { type: "object", properties: { who: str, days: { type: "array", items: str } } };
  assert.equal(choiceProblem(tool("book", { data: nested }, { reads: false }), told(["data"])), undefined);
  assert.ok(onlyNamed({ who: "Ana", days: ["monday"] }, nested, {}));
  assert.ok(!onlyNamed({ who: "Ana", discount: 90 }, nested, {}));
  assert.ok(!onlyNamed({ days: [{ price: 0 }] }, nested, {}));
});
