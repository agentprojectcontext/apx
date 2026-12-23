// What APX itself writes on a channel (not the agent's words), in the owner's language.
import type { Store } from "../domain/store.ts";

const es = {
  pairing: (name: string, agent: string, code: string, label: string) =>
    `Hola ${name}. Soy ${agent}, un asistente. Todavía no conozco este chat: hay que aprobarlo con el código ${code}. Si sos mi dueño, en APX › ${label} tocá "Soy yo" y escribilo.`,
  pairingOwner: (name: string, label: string, code: string) =>
    `${name} quiere hablar por ${label}. Código ${code}. Aprobalo acá o en APX › Canales.`,
  pairingApp: (name: string, label: string, code: string) =>
    `${name} quiere hablar por ${label} (código ${code}). Aprobalo en la lista de ${label}.`,
  askOwner: (name: string, label: string, text: string) =>
    `${name} te escribió por ${label}${text ? `: «${text}»` : "."} ¿Le contesto?`,
  mailArrived: (name: string, label: string, subject: string, line: string) =>
    `Correo de ${name} en ${label}\n${subject || "(sin asunto)"}${line ? `\n${line}` : ""}`,
  wroteFirst: (name: string, label: string, text: string) =>
    `${name} te escribió por ${label}${text ? `: «${text}»` : "."} No le contesto: quedó como contacto sin revisar.`,
  nobodyAnswers: (name: string, label: string, text: string) =>
    `${name} te escribió por ${label}${text ? `: «${text}»` : "."} Nadie le contesta: respondele vos o elegí un agente para esa cuenta.`,
  roomUnanswered: (room: string, name: string) =>
    `${name} llamó a tu agente en ${room}. Nadie contesta ahí: elegí un agente para esa sala o cuenta.`,
  answering: (name: string, label: string) => `${name} te escribió por ${label}: le contesto como contacto nuevo.`,
  answer: "Contestarle",
  willAnswer: (name: string) => `Listo: a partir de ahora le contesto a ${name}.`,
  keptQuiet: (name: string) => `Listo: ${name} queda silenciado y no te aviso más de sus mensajes.`,
  approved: "Aprobado.",
  denied: "Rechazado.",
  answered: (a: string) => `Respondido: ${a}`,
  approve: "Permitir",
  deny: "No",
  send: "Enviar",
  skip: "Omitir",
  skipped: "(omitida)",
  pickSome: "Tildá al menos una opción, o tocá Omitir.",
  cut: (more: number) => `(cortado: ${more} caracteres más, miralos en APX antes de aprobar)`,
  asContact: "Aprobar como contacto",
  ignore: "Ignorar",
  failed: (why: string) => `No pude terminar: ${why}`,
  contactFailed: "Ahora no puedo responder; ya le avisé a mi dueño.",
  contactFailedOwner: (name: string, why: string) => `No pude responderle a ${name}: ${why}`,
  passedOn: (name: string, kind: string, summary: string, rest: string) =>
    `${name} ${kind === "appointment" ? "pidió un turno" : kind === "message" ? "te dejó un mensaje" : "te pidió algo"}: ${summary}${rest ? `\n${rest}` : ""}\nQuedó en tus tareas.`,
  bookingWhen: (at: Date, timeZone?: string) =>
    new Intl.DateTimeFormat("es", {
      ...(timeZone ? { timeZone } : {}),
      weekday: "long",
      day: "numeric",
      month: "long",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(at),
  bookingTitle: (name: string) => `Turno: ${name}`,
  bookingDescription: (account: string, reason: string | undefined) =>
    `Lo agendó el contacto desde ${account}.${reason ? `\nMotivo, en sus palabras: ${reason.replace(/\s+/g, " ")}` : ""}`,
  booked: (name: string, when: string) =>
    `Agendé a ${name} el ${when}. Si no te sirve, cancelalo en APX o respondeme «cancelalo».`,
  bookingCanceledByContact: (name: string, when: string) => `${name} canceló su turno del ${when}.`,
  bookingCanceled: (when: string) => `Tu turno del ${when} fue cancelado.`,
  reactFailed: (emoji: string, where: string) =>
    `No pude reaccionar con ${emoji} en ${where}: no hay un mensaje suyo al que reaccionar o el canal no tiene reacciones. No se envió nada.`,
  reactRefused: (emoji: string, where: string, why: string) =>
    `No pude reaccionar con ${emoji} en ${where}: la plataforma rechazó la reacción (${why}). No se envió nada.`,
  reacted: (emoji: string) => `Reaccionó con ${emoji}`,
  sentSticker: (meaning: string) => (meaning ? `Mandó un sticker: ${meaning}` : "Mandó un sticker"),
  stickerTitle: "Sticker nuevo",
  stickerWaits: (where: string, meaning: string | undefined, adult: boolean) =>
    `Llegó un sticker por ${where}${meaning ? ` («${meaning}»)` : ""}${adult ? " que parece para adultos (+18)" : ""}. No lo uso hasta que lo apruebes en Canales › ${where} › Stickers y emojis.`,
  stickerMissing: (words: string, where: string) =>
    `No mandé el sticker «${words}» en ${where}: no tengo uno guardado de este canal que diga eso. No se envió nada.`,
  tooMany: (name: string) => `${name} escribe mucho seguido: pausé sus respuestas automáticas por una hora.`,
  accountCap: (label: string) =>
    `${label} llegó al tope de respuestas por hora: los mensajes de sus contactos quedan sin contestar hasta que se libere.`,
  roomCap: (room: string) =>
    `Llegué al tope de respuestas por hora en ${room}: sigo leyendo, contesto cuando se libere.`,
  roomFailed: (room: string, why: string) => `No pude responder en ${room}: ${why}`,
  notHandled: (name: string, why: string) => `No pude procesar un mensaje de ${name}: ${why}`,
  buttonFailed: (why: string) => `No pude hacerlo: ${why}`,
  goOn: "Continuar",
  wentOn: "Listo, sigue trabajando.",
  goOnPrompt:
    "Continuá el trabajo pendiente en esta sesión desde el último informe. Conservá el alcance y los permisos existentes; informá el resultado a quien te delegó.",
  stopped: "Listo, paré.",
  due: (title: string, person?: string, owedBy?: "owner" | "person") =>
    person
      ? owedBy === "person"
        ? `Vence: ${title}. Te lo debe ${person}.`
        : `Vence: ${title}. Se lo debés a ${person}.`
      : `Vence: ${title}.`,
  routineFailed: (name: string, why: string) => `La rutina «${name}» no pudo terminar: ${why}`,
  providerLimitTitle: "Límite del proveedor de modelos",
  providerLimit: (until?: string) =>
    until
      ? `El proveedor de modelos llegó a su límite de uso: los agentes quedan frenados hasta las ${until}.`
      : "El proveedor de modelos llegó a su límite de uso: los agentes quedan frenados y no dijo hasta cuándo.",
  noticeLostTitle: "Un aviso no te llegó",
  noticeLost: (channels: string, why: string, text: string) =>
    `Ningún canal pudo entregarlo (${channels}${why ? `: ${why}` : ""}). Decía: «${text}»`,
  locale: "es",
  roomClosed: (at: number) => `Ahora no puedo atender. Vuelvo <t:${at}:F>.`,
  event: (title: string, time: string, inMin: number, where: string[]) =>
    `A las ${time} (en ${inMin} min): ${title}.${where.map((w) => ` ${w}`).join(" ·")}`,
  reminders: (lines: string[]) => `Recordatorios:\n${lines.map((l) => `• ${l}`).join("\n")}`,
  digest: (texts: string[]) => `Mientras estabas en silencio:\n\n${texts.join("\n\n—\n\n")}`,
  suggested: (name: string, label: string, said: string, draft: string) =>
    `${name} te escribió por ${label}:\n${said}\n\nLe contestaría:\n«${draft}»`,
  noSuggestion: (name: string, label: string, said: string, why: string) =>
    `${name} te escribió por ${label}:\n${said}\n\nNo te sugiero respuesta: ${why}`,
  nothingToAnswer: "parece que no hace falta contestar.",
  quote: (text: string) => `«${text}»`,
  sendThis: "Mandar esta",
  writeMyself: "Contestar yo",
  suggestionSent: (name: string) => `Listo: se lo mandé a ${name}.`,
  suggestionNotSent: (name: string, why: string) => `No le llegó a ${name}: ${why}`,
  suggestionDropped: (name: string) => `Listo: no le contesto a ${name}.`,
  suggestionGone: "Esa sugerencia ya no está pendiente (ya se decidió o llegó un mensaje más nuevo).",
  inputGone: "Eso ya no está pendiente: se respondió en otro lado o venció.",
  inApp: "Esto se responde en la app de APX (el panel, el escritorio o tu teléfono vinculado), no por este canal.",
  waiting: (agent: string, what: string) =>
    `${agent} te espera: ${what}\n\nRespondele en APX (la app, el escritorio o tu teléfono).`,
  writeNow: (name: string, minutes: number) =>
    `Escribí tu respuesta para ${name}: lo próximo que me mandes acá se lo envío tal cual (durante ${minutes} minutos). Mandá «cancelar» para no enviarle nada.`,
  writeCanceled: "Listo, no le mando nada.",
  tooManyDrafts: (name: string) =>
    `${name} escribe mucho seguido: por esta hora no te sugiero más respuestas. Sus mensajes quedan en su chat.`,
};

const en: typeof es = {
  pairing: (name, agent, code, label) =>
    `Hi ${name}. I'm ${agent}, an assistant. I don't know this chat yet: it has to be approved with the code ${code}. If you are my owner, tap "It's me" in APX › ${label} and type it.`,
  pairingOwner: (name, label, code) =>
    `${name} wants to talk on ${label}. Code ${code}. Approve it here or in APX › Channels.`,
  pairingApp: (name, label, code) =>
    `${name} wants to talk on ${label} (code ${code}). Approve it in the ${label} list.`,
  askOwner: (name, label, text) => `${name} wrote to you on ${label}${text ? `: "${text}"` : "."} Shall I answer?`,
  nobodyAnswers: (name, label, text) =>
    `${name} wrote to you on ${label}${text ? `: “${text}”` : "."} Nobody answers them: reply yourself or choose an agent for that account.`,
  roomUnanswered: (room, name) =>
    `${name} called your agent in ${room}. Nobody answers there: choose an agent for that room or account.`,
  answering: (name, label) => `${name} wrote to you on ${label}: I'm answering them as a new contact.`,
  mailArrived: (name, label, subject, line) =>
    `Mail from ${name} on ${label}\n${subject || "(no subject)"}${line ? `\n${line}` : ""}`,
  wroteFirst: (name, label, text) =>
    `${name} wrote to you on ${label}${text ? `: "${text}"` : "."} I'm not answering: they're kept as an unreviewed contact.`,
  answer: "Answer them",
  willAnswer: (name) => `Done: from now on I answer ${name}.`,
  keptQuiet: (name) => `Done: ${name} stays silenced and I won't report their messages anymore.`,
  approved: "Approved.",
  denied: "Denied.",
  answered: (a) => `Answered: ${a}`,
  approve: "Allow",
  deny: "No",
  send: "Send",
  skip: "Skip",
  skipped: "(skipped)",
  pickSome: "Tick at least one option, or tap Skip.",
  cut: (more) => `(cut: ${more} more characters, see them in APX before approving)`,
  asContact: "Approve as contact",
  ignore: "Ignore",
  failed: (why) => `I couldn't finish: ${why}`,
  contactFailed: "I can't answer right now; I've let my owner know.",
  contactFailedOwner: (name, why) => `I couldn't answer ${name}: ${why}`,
  passedOn: (name, kind, summary, rest) =>
    `${name} ${kind === "appointment" ? "asked for an appointment" : kind === "message" ? "left you a message" : "asked you for something"}: ${summary}${rest ? `\n${rest}` : ""}\nIt's in your tasks.`,
  bookingWhen: (at, timeZone) =>
    new Intl.DateTimeFormat("en", {
      ...(timeZone ? { timeZone } : {}),
      weekday: "long",
      day: "numeric",
      month: "long",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(at),
  bookingTitle: (name) => `Appointment: ${name}`,
  bookingDescription: (account, reason) =>
    `Booked by the contact on ${account}.${reason ? `\nReason, in their words: ${reason.replace(/\s+/g, " ")}` : ""}`,
  booked: (name, when) => `I booked ${name} on ${when}. If it doesn't suit you, cancel it in APX or reply "cancel it".`,
  bookingCanceledByContact: (name, when) => `${name} canceled their appointment on ${when}.`,
  bookingCanceled: (when) => `Your appointment on ${when} was canceled.`,
  reactFailed: (emoji, where) =>
    `I couldn't react with ${emoji} in ${where}: there is no message of theirs to react to, or the channel has no reactions. Nothing was sent.`,
  reactRefused: (emoji, where, why) =>
    `I couldn't react with ${emoji} in ${where}: the platform refused the reaction (${why}). Nothing was sent.`,
  reacted: (emoji) => `Reacted with ${emoji}`,
  sentSticker: (meaning) => (meaning ? `Sent a sticker: ${meaning}` : "Sent a sticker"),
  stickerTitle: "New sticker",
  stickerWaits: (where, meaning, adult) =>
    `A sticker arrived on ${where}${meaning ? ` ("${meaning}")` : ""}${adult ? " that looks adults-only (18+)" : ""}. I won't use it until you approve it in Channels › ${where} › Stickers and emoji.`,
  stickerMissing: (words, where) =>
    `I didn't send the sticker "${words}" in ${where}: I have none kept from this channel that says that. Nothing was sent.`,
  tooMany: (name) => `${name} is writing a lot in a row: I paused their automatic answers for an hour.`,
  accountCap: (label) =>
    `${label} hit its hourly cap of answers: its contacts' messages wait unanswered until it frees up.`,
  roomCap: (room) => `I hit the hourly cap of answers in ${room}: I keep reading and answer once it frees up.`,
  roomFailed: (room, why) => `I couldn't answer in ${room}: ${why}`,
  notHandled: (name, why) => `I couldn't handle a message from ${name}: ${why}`,
  buttonFailed: (why) => `I couldn't do it: ${why}`,
  goOn: "Continue",
  wentOn: "Done, it is working again.",
  goOnPrompt:
    "Continue the remaining work in this session from the last progress report. Keep the existing scope and permissions; report the result to the original caller.",
  stopped: "Done, I stopped.",
  due: (title, person, owedBy) =>
    person
      ? owedBy === "person"
        ? `Due: ${title}. ${person} owes it to you.`
        : `Due: ${title}. You owe it to ${person}.`
      : `Due: ${title}.`,
  routineFailed: (name, why) => `The routine "${name}" couldn't finish: ${why}`,
  providerLimitTitle: "Model provider limit",
  providerLimit: (until) =>
    until
      ? `The model provider's usage limit was reached: agents are stopped until ${until}.`
      : "The model provider's usage limit was reached: agents are stopped, and it did not say until when.",
  noticeLostTitle: "A notice didn't reach you",
  noticeLost: (channels, why, text) =>
    `No channel could deliver it (${channels}${why ? `: ${why}` : ""}). It said: "${text}"`,
  locale: "en-US",
  roomClosed: (at: number) => `I can’t help right now. I’ll be back <t:${at}:F>.`,
  event: (title, time, inMin, where) =>
    `At ${time} (in ${inMin} min): ${title}.${where.map((w) => ` ${w}`).join(" ·")}`,
  reminders: (lines) => `Reminders:\n${lines.map((l) => `• ${l}`).join("\n")}`,
  digest: (texts) => `While your quiet hours lasted:\n\n${texts.join("\n\n—\n\n")}`,
  suggested: (name, label, said, draft) => `${name} wrote to you on ${label}:\n${said}\n\nI'd answer:\n"${draft}"`,
  noSuggestion: (name, label, said, why) => `${name} wrote to you on ${label}:\n${said}\n\nNo suggested answer: ${why}`,
  nothingToAnswer: "it seems to need no answer.",
  quote: (text) => `"${text}"`,
  sendThis: "Send this",
  writeMyself: "I'll answer",
  suggestionSent: (name) => `Done: sent to ${name}.`,
  suggestionNotSent: (name, why) => `It didn't reach ${name}: ${why}`,
  suggestionDropped: (name) => `Done: I won't answer ${name}.`,
  suggestionGone: "That suggestion is no longer pending (it was decided, or a newer message came in).",
  inputGone: "That is no longer pending: it was answered elsewhere or it expired.",
  inApp: "Answer this in the APX app (the panel, the desktop or your paired phone), not on this channel.",
  waiting: (agent, what) =>
    `${agent} is waiting for you: ${what}\n\nAnswer them in APX (the app, the desktop or your phone).`,
  writeNow: (name, minutes) =>
    `Write your answer for ${name}: the next thing you send me here goes to them as it is (for ${minutes} minutes). Send "cancel" to send nothing.`,
  writeCanceled: "Done, I'm sending nothing.",
  tooManyDrafts: (name) =>
    `${name} is writing a lot in a row: no more suggested answers this hour. Their messages stay in their chat.`,
};

export type ChannelTexts = typeof es;

export const channelTexts = (store: Store): ChannelTexts => (store.settings.get("owner_language") === "en" ? en : es);
