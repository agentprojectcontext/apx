// An action card's title in the owner's language. Tools write theirs in English; these are the Spanish ones.
import type { Store } from "../domain/store.ts";
import { stepsText } from "../tools/computer.ts";
import { FLOW_SETTINGS } from "../tools/flow-tool.ts";
import { planProgress } from "../tools/plan.ts";
import { settingAct } from "../tools/settings.ts";
import type { Tool } from "../tools/types.ts";

type Args = Record<string, unknown>;

const str = (v: unknown, max = 80) => {
  const text = String(v ?? "");
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
};
const file = (path: unknown, fallback: string) => (path ? String(path).split(/[\\/]/).at(-1) : fallback);
const host = (url: unknown) => {
  try {
    return new URL(String(url)).host;
  } catch {
    return String(url ?? "");
  }
};
const TASK_STATE: Record<string, string> = {
  open: "abierta",
  done: "hecha",
  dropped: "descartada",
  kept: "cumplida",
  missed: "incumplida",
  renegotiated: "renegociada",
};

/** What apx_settings changed, by the area of its method ("Cambió un canal"). */
const SETTING_AREA: Record<string, string> = {
  email: "una firma de email",
  contacts: "un contacto",
  channels: "un canal",
  imessage: "iMessage",
  owner: "tu perfil",
  notices: "los avisos",
  offers: "el trabajo aparte desde Inicio",
  agents: "los agentes",
  routines: "una rutina",
  profiles: "un perfil de agente",
  tasks: "una tarea",
  threads: "un chat",
  sessions: "las sesiones importadas",
  projects: "un proyecto",
  memory: "la memoria",
  skills: "las habilidades",
  resources: "lo que usa un proyecto",
  mcp: "un servidor MCP",
  extensions: "una extensión",
  services: "los servicios de medios",
  embeddings: "el motor de embeddings de la memoria",
  models: "los modelos",
  voice: "la voz de APX",
  transcription: "la transcripción",
  surfaces: "un widget",
  stickers: "los stickers",
};

/** Spanish titles for the built-in tools, by tool name. */
export const SPANISH_TITLES: Record<string, (a: Args) => string> = {
  video_transcript: (a) => `Miró ${str(a.url)}`,
  pass_request: (a) =>
    `${a.task === undefined ? "Revisó pedidos" : a.task ? "Actualizó pedido" : "Pasó el pedido"}: ${str(a.summary)}`,
  search_owner_notes: (a) => `Buscó «${str(a.query, 60)}» en tus notas`,
  consult_contact_sources: () => "Consultó los documentos autorizados",
  propose_contact_update: () => "Propuso una corrección para revisar",
  search_project_context: (a) => `Buscó «${str(a.query, 60)}» en el proyecto`,
  read_project_document: () => "Leyó un documento del proyecto",
  consult_super_agent: () => "Consultó al superagente",
  book_appointment: (a) => (a.start ? `Agendó un turno: ${str(a.start).replace("T", " ")}` : "Buscó horarios libres"),
  cancel_my_appointment: () => "Canceló su turno",
  contact_requests: () => "Revisó quién está esperando",
  suggest_connection: (a) => `Buscó ${str(a.query, 60)} para conectar`,
  answer_contact_request: (a) => (a.decision === "answer" ? `Dejó pasar a ${str(a.code)}` : `Ignoró a ${str(a.code)}`),
  search_chats: (a) => `Buscó «${str(a.query, 60)}» en los chats`,
  read_chat: (a) => `Leyó el chat ${str(a.chat)}`,
  channel_list: () => "Revisó los canales",
  alarm: (a) =>
    a.action === "list"
      ? "Revisó tus alarmas"
      : a.action === "cancel"
        ? "Canceló una alarma"
        : `${a.insist ? "Puso una alarma" : "Puso un aviso"}: ${str(a.text, 60)}`,
  chat_followup: (a) =>
    a.action === "create"
      ? "Programó una continuación"
      : a.action === "cancel"
        ? "Canceló una continuación"
        : "Revisó las continuaciones",
  routine_list: (a) => (a.routine ? `Revisó la rutina ${str(a.routine)}` : "Revisó las rutinas"),
  routine_set: (a) => (a.routine ? `Cambió la rutina ${str(a.routine)}` : `Creó la rutina ${str(a.name)}`),
  agent_limits: (a) =>
    a.go_on
      ? "Dejó seguir a los agentes"
      : a.runs !== undefined || a.tokens !== undefined
        ? "Cambió los límites de los agentes"
        : "Revisó los límites de los agentes",
  contact_list: () => "Revisó los contactos",
  sticker_list: () => "Revisó los stickers",
  plan_usage: () => "Consultó el consumo de tus planes de IA",
  apx_settings: (a) => {
    const { act, area } = settingAct(a);
    const what = SETTING_AREA[area] ?? "la configuración";
    return act === "look" ? "Revisó la configuración" : `${act === "remove" ? "Quitó" : "Cambió"} ${what}`;
  },
  apx_flow: (a) => {
    const { act, area } = settingAct(a, FLOW_SETTINGS);
    const what = area === "tables" ? "una tabla" : "un Flow";
    return act === "look" ? "Revisó los Flows" : `${act === "remove" ? "Quitó" : "Cambió"} ${what}`;
  },
  list_agents: () => "Buscó agentes",
  agent_set: (a) =>
    !a.agent
      ? `Creó el agente ${str(a.name ?? a.slug)}${a.project ? ` en ${str(a.project)}` : ""}`
      : a.archive
        ? `Archivó a ${str(a.agent)}`
        : [a.slug, a.name, a.role, a.description, a.prompt, a.personality, a.parent].some((v) => v !== undefined)
          ? `Cambió a ${str(a.agent)}`
          : `Miró a ${str(a.agent)}`,
  hat_write: (a) =>
    a.name || a.instructions
      ? "Escribió un sombrero"
      : Array.isArray(a.remove) && a.remove.length
        ? "Borró sombreros"
        : a.ready || a.off || a.on || a.hat
          ? "Cambió sombreros"
          : "Miró los sombreros",
  grant_tool: (a) =>
    `${a.revoke ? "Le quitó a" : "Dejó que"} ${str(a.agent ?? "un agente")} ${a.revoke ? "" : "use "}${(Array.isArray(a.tools) ? a.tools : []).join(", ").slice(0, 60)}`,
  delegate: (a) => {
    const worker = a.worker as { name?: unknown } | undefined;
    return `Le pidió a ${str(worker?.name ?? a.agent ?? a.session)}`;
  },
  list_sessions: () => "Buscó sesiones",
  start_session: (a) => `Abrió una sesión de ${str(a.engine)}`,
  workflow: (a) =>
    a.resume ? `Retomó el flujo de trabajo ${str(a.resume)}` : `Lanzó el flujo de trabajo ${str(a.name ?? "")}`,
  stop_session: (a) => `Detuvo la sesión ${str(a.session)}`,
  continue_session: (a) => `Siguió la sesión ${str(a.session)}`,
  browser_open: (a) => `Abrió ${host(a.url)}`,
  browser_snapshot: () => "Leyó la página",
  browser_evaluate: () => "Ejecutó JavaScript en el navegador",
  browser_text: () => "Leyó el texto",
  browser_do: (a) => (a.recipe ? `Usó la receta ${str(a.recipe)}` : "Hizo varios pasos en el navegador"),
  browser_click: (a) => `Hizo clic en ${str(a.ref)}`,
  browser_type: (a) => `Escribió en ${str(a.ref)}`,
  browser_use_my_login: (a) => `Usó tu sesión en ${str(a.domain)}`,
  browser_handoff: (a) => `Te pidió: ${str(a.reason, 60)}`,
  browser_sign_in: (a) => (a.secret ? `Inició sesión con ${str(a.secret, 60)}` : "Inició sesión"),
  message_contact: (a) => `Le escribió a ${str(a.to ?? "un contacto")}`,
  channel_post: (a) => (a.room ? `Publicó en #${str(a.room).replace(/^#/, "")}` : "Publicó en una sala"),
  open_document: (a) => `Abrió el documento ${a.title ? str(a.title) : file(a.path, "")}`,
  shell: (a) => `Ejecutó ${str(a.command, 60)}`,
  shell_output: () => "Leyó la salida de un proceso",
  shell_kill: () => "Detuvo un proceso",
  imessage_read: (a) => (a.with ? `Leyó los iMessages con ${str(a.with)}` : "Leyó los últimos iMessages"),
  imessage_send: (a) => `Envió un iMessage a ${str(a.to ?? "alguien")}`,
  remember: (a) => `Recordó: ${str(a.text)}`,
  recall: (a) => `Buscó «${str(a.query, 60)}» en la memoria`,
  forget: (a) => `Olvidó la nota ${str(a.id)}`,
  show_widget: (a) => `Hizo el widget ${str(a.title ?? a.name)}`,
  read_widget: (a) => (a.name ? `Leyó el widget ${str(a.name)}` : "Listó los widgets"),
  edit_widget: (a) => `Editó el widget ${str(a.name)}`,
  web_search: (a) => `Buscó ${str(a.query)}`,
  web_read: (a) => (a.url ? `Leyó ${host(a.url)}` : "Leyó una página"),
  phone_location: () => "Vio dónde está tu teléfono",
  phone_photo: () => "Pidió una foto a tu teléfono",
  screen_snapshot: (a) => (a.app ? `Miró ${str(a.app)} en tu pantalla` : "Miró tu pantalla"),
  screen_click: (a) => `Hizo clic en ${str(a.app) || "una app"}`,
  screen_type: (a) => `Escribió en ${str(a.app) || "una app"}`,
  screen_key: (a) => `Apretó ${str(a.keys)} en ${str(a.app) || "una app"}`,
  screen_do: (a) =>
    `En ${str(a.app) || "una app"}: ${stepsText(a.steps)
      .replace(/\bclick\b/g, "clic")
      .replace(/\btype\b/g, "escribir")}`.slice(0, 160),
  screen_open: (a) => `Abrió ${str(a.url ?? a.app)}${a.url && a.app ? ` en ${str(a.app)}` : ""}`,
  task_get: () => "Consultó una tarea",
  task_list: () => "Revisó las tareas",
  task_create: (a) => `Creó la tarea ${str(a.title, 60)}`,
  task_update: (a) => `Actualizó la tarea ${str(a.task)}`,
  plan: (a) => {
    const { done, count } = planProgress(a.steps);
    return `Plan: ${done} de ${count} hechos`;
  },
  task_tidy: (a) =>
    Array.isArray(a.remove) && a.remove.length
      ? `Limpió ${a.remove.length} comentarios de ${str(a.task)}`
      : a.task
        ? `Leyó los comentarios de ${str(a.task)}`
        : "Buscó tareas con muchos comentarios",
  task_close: (a) => `Marcó ${str(a.task)} como ${TASK_STATE[str(a.state)] ?? str(a.state)}`,
  commitment_settle: (a) => `Marcó ${str(a.task)} como ${TASK_STATE[str(a.outcome)] ?? str(a.outcome)}`,
  send_file: (a) => `Adjuntó ${file(a.path, "un archivo")}`,
  voice_replies: (a) => (a.on ? "Activó las respuestas habladas" : "Desactivó las respuestas habladas"),
  make_image: (a) => `Dibujó: ${str(a.prompt)}`,
  ask_owner: (a) => `Te preguntó: ${str(a.question, 60)}`,
  notify_owner: (a) => `Te avisó: ${str(a.text, 60)}`,
  read_output: () => "Leyó más de una salida",
  load_skill: (a) =>
    a.file ? `Leyó ${file(a.file, "")} de la habilidad ${str(a.name)}` : `Cargó la habilidad ${str(a.name)}`,
  file_read: (a) => `Leyó ${str(a.path ?? "un archivo")}`,
  file_write: (a) => `Escribió ${str(a.path ?? "un archivo")}`,
  file_edit: (a) => `Editó ${str(a.path ?? "un archivo")}`,
};

/** The card title for a call: the tool's own (English) unless the owner reads Spanish and there is one for it. */
export function toolTitle(store: Store, tool: Tool, args: Args): string {
  const spanish = store.settings.get("owner_language") === "en" ? undefined : SPANISH_TITLES[tool.name];
  if (!spanish) return tool.title(args);
  try {
    return spanish(args);
  } catch {
    return tool.title(args);
  }
}
