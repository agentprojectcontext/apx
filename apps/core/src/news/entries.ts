// Release news worth acting on: what a release lets the super-agent do for this owner. Each entry is told once, and
// only to an owner it applies to. See rules/DECISIONS.md#d-117

import { ACTIVE_TASKS_NEWS } from "./active-tasks.ts";
import { ACTIVITY_REVIEW_NEWS } from "./activity-review.ts";
import { ACTIVITY_REVIEW_HISTORY_NEWS } from "./activity-review-history.ts";
import { AGENT_FALLBACKS_NEWS } from "./agent-fallbacks.ts";
import { AGENT_FOLDER_NEWS } from "./agent-folder.ts";
import { AGENT_MIGRATION_NEWS } from "./agent-migration.ts";
import { AGENT_PROMPTS_NEWS } from "./agent-prompts.ts";
import { AGENT_REVIEW_NEWS } from "./agent-review.ts";
import { AGENTS_REACH_NEWS } from "./agents-reach.ts";
import { ALARMS_NEWS } from "./alarms.ts";
import { APX_ACCOUNT_NEWS } from "./apx-account.ts";
import { ARTIFACT_APP_ICONS_NEWS } from "./artifact-app-icons.ts";
import { ATTENTION_TOOLS_NEWS } from "./attention-tools.ts";
import { AUTO_JUDGE_NEWS } from "./auto-judge.ts";
import { BLOCKED_LIST_NEWS } from "./blocked-list.ts";
import { BROWSER_EDIT_NEWS } from "./browser-edit.ts";
import { BROWSER_JAVASCRIPT_NEWS } from "./browser-javascript.ts";
import { BROWSER_RECIPES_NEWS } from "./browser-recipes.ts";
import { BROWSER_SIGN_IN_NEWS } from "./browser-sign-in.ts";
import { CALL_SERVICES_NEWS } from "./call-services.ts";
import { CAR_WIDGET_NEWS } from "./car-widget.ts";
import { CHANNEL_AGENTS_NEWS } from "./channel-agents.ts";
import { CHANNEL_SETUP_NEWS } from "./channel-setup.ts";
import { CHAT_CONTINUATIONS_NEWS } from "./chat-continuations.ts";
import { CHROME_TABS_NEWS } from "./chrome-tabs.ts";
import { COMPUTER_POINTER_NEWS } from "./computer-pointer.ts";
import { CONTACT_AGENT_NEWS } from "./contact-agent.ts";
import { CONTACT_BOOKING_NEWS } from "./contact-booking.ts";
import { CONTACT_CONSULT_REFERENCE_NEWS } from "./contact-consult-reference.ts";
import { CONTACT_NOTES_NEWS, CONTACT_PROJECT_READING_NEWS } from "./contact-notes.ts";
import { CONTEXTUAL_RESEARCH_NEWS } from "./contextual-research.ts";
import { ENTER_AGENT_PAGE_NEWS } from "./enter-agent-page.ts";
import { ERRANDS_ON_THE_WAY_NEWS } from "./errands-on-the-way.ts";
import { EVENT_MUTE_NEWS } from "./event-mute.ts";
import { EXTENSION_EVENTS_NEWS } from "./extension-events.ts";
import { EXTENSION_SESSIONS_NEWS } from "./extension-sessions.ts";
import { EXTERNAL_SESSIONS_NEWS } from "./external-sessions.ts";
import { GOOGLE_PHONE_NEWS } from "./google-phone.ts";
import { GOOGLE_SHEETS_NEWS } from "./google-sheets.ts";
import { GROUP_CHATS_NEWS } from "./group-chats.ts";
import { GUIDES_3D_NEWS } from "./guides-3d.ts";
import { HELPER_MODEL_NEWS } from "./helper-model.ts";
import { HERMES_IMPORT_NEWS } from "./hermes-import.ts";
import { HOME_CHANNEL_SWITCH_NEWS } from "./home-channel-switch.ts";
import { INSTAGRAM_PEOPLE_NEWS } from "./instagram-people.ts";
import { KEYS_ANYWHERE_NEWS } from "./keys-anywhere.ts";
import { LOCAL_MODELS_NEWS } from "./local-models.ts";
import { MARKETPLACE_NEWS } from "./marketplace.ts";
import { MCP_CONTEXT_NEWS } from "./mcp-context.ts";
import { MCP_OAUTH_NEWS } from "./mcp-oauth.ts";
import { MCP_OPEN_NEWS } from "./mcp-open.ts";
import { MCP_REACH_NEWS } from "./mcp-reach.ts";
import { MEMORY_CONFLICTS_NEWS } from "./memory-conflicts.ts";
import { MEMORY_REVIEW_NEWS } from "./memory-review.ts";
import { MOVE_BACKUP_NEWS } from "./move-backup.ts";
import { OLDER_NEWS } from "./older-entries.ts";
import { OTHERS_ANSWERED_NEWS } from "./others-answered.ts";
import { PHONE_CENTER_BUTTON_NEWS } from "./phone-center-button.ts";
import { PHONE_DICTATION_NEWS } from "./phone-dictation.ts";
import { PHONE_NODE_NEWS } from "./phone-node.ts";
import { PHONE_PRIVACY_NEWS } from "./phone-privacy.ts";
import { PORTABLE_VOICE_NEWS } from "./portable-voice.ts";
import { PROJECT_FOLLOWUP_NEWS } from "./project-followup.ts";
import { PROJECT_HATS_NEWS } from "./project-hats.ts";
import { PUBLIC_ARTIFACTS_NEWS } from "./public-artifacts.ts";
import { QUEUED_MESSAGES_NEWS } from "./queued-messages.ts";
import { QUICK_CHAT_NEWS } from "./quick-chat.ts";
import { RESEARCH_FROM_CHAT_NEWS } from "./research-from-chat.ts";
import { RETAINED_EMAIL_NEWS } from "./retained-email.ts";
import { ROOM_AGENT_NEWS } from "./room-agent.ts";
import { ROOM_HANDOFF_NEWS } from "./room-handoff.ts";
import { ROUTINE_PERMISSIONS_NEWS } from "./routine-permissions.ts";
import { SERVER_BROWSER_CONTROL_NEWS } from "./server-browser-control.ts";
import { SESSION_PROMOTE_NEWS } from "./session-promote.ts";
import { SIDE_QUESTION_NEWS } from "./side-question.ts";
import { SIGN_IN_CARDS_NEWS } from "./sign-in-cards.ts";
import { SIMPLE_CHANNELS_NEWS } from "./simple-channels.ts";
import { SIMPLE_PANEL_NEWS } from "./simple-panel.ts";
import { SPLIT_CHATS_NEWS } from "./split-chats.ts";
import { SPLIT_WINDOWS_NEWS } from "./split-windows.ts";
import { STALLED_TASKS_NEWS } from "./stalled-tasks.ts";
import { STORAGE_OLD_NEWS } from "./storage-old.ts";
import { STORAGE_UPLOADS_NEWS } from "./storage-uploads.ts";
import { STORE_COMPACT_NEWS } from "./store-compact.ts";
import { SUBPROJECTS_NEWS } from "./subprojects.ts";
import { SUPER_AGENT_SETUP_NEWS } from "./super-agent-setup.ts";
import { TASK_CARD_OPTIONS_NEWS } from "./task-card-options.ts";
import { TASK_GOALS_NEWS } from "./task-goals.ts";
import { TASK_PROPOSALS_NEWS } from "./task-proposals.ts";
import { TASK_REGROUP_NEWS } from "./task-regroup.ts";
import { TASK_SESSIONS_NEWS } from "./task-sessions.ts";
import { VOICE_CALLS_NEWS } from "./voice-calls.ts";
import { VOICE_GREETING_NEWS } from "./voice-greeting.ts";
import { VOICE_MISSING_NEWS } from "./voice-missing.ts";
import { VOICE_WAKE_NEWS } from "./voice-wake.ts";
import { VOICE_WAKE_CONVERSATION_NEWS } from "./voice-wake-conversation.ts";
import { WHATSAPP_GROUPS_NEWS } from "./whatsapp-groups.ts";
import { WORK_OFFERS_NEWS } from "./work-offers.ts";
import { WORKFLOWS_NEWS } from "./workflows.ts";

/** What an entry may ask about this install before it is told. */
export type NewsFacts = {
  /** The owner's widgets and apps, in every project. */
  artifacts: number;
  /** Google's parts signed in to, and whether Gmail can be read (the owner's own client: APX's only sends). */
  google: { calendar: boolean; gmail: boolean; drive: boolean; gmailReadable: boolean };
  /** The super-agent runs the secretary profile (chief of staff). */
  secretary: boolean;
  /** People other than the owner write to them on a channel (contacts the agents answer). */
  contacts: boolean;
  /** Channels the owner connected (Telegram, WhatsApp…). */
  channels: number;
  /** An SMTP mailbox is configured as an Email channel. */
  email: boolean;
  /** A WhatsApp account is connected. */
  whatsapp?: boolean;
  /** Catalog integrations the owner connected (GitHub, Notion…). */
  integrations: number;
  /** The owner's private MCP connections, including project-limited ones. */
  mcp?: number;
  /** An installed extension declares observations the owner can opt into. */
  extensionEvents?: boolean;
  /** An installed connector has a managed sign-in session that APX can disconnect. */
  extensionSessions?: boolean;
  /** This core can run the isolated Linux computer (macOS, Linux or Windows) and the owner has a project to try there. */
  computer: boolean;
  /** This core runs on a Mac and the owner has work there (a project). */
  mac: boolean;
  /** The owner turned APX's voice on, yet its speech or hearing models are not on this computer. */
  voiceMissing?: boolean;
  /** The core host supports local CPU speech instead of MLX. */
  cpuVoice?: boolean;
  /** The owner has Codex sessions whose account limits the panel can query. */
  codex: boolean;
  claude?: boolean;
  /** At least one paired Desktop can use coordinated remote updates. */
  desktop?: boolean;
  /** Devices paired to reach this core from elsewhere (a desktop app by address, a phone, a browser). */
  devices?: number;
  googlePhone?: boolean;
  /** A phone (Android or iOS) is paired: it lends its location and camera while its app is open. */
  phone?: boolean;
  /** A paired Android phone can show the errands home-screen widget. */
  androidPhone?: boolean;
  /** Open tasks with an agent on them. */
  tasks?: number;
  /** Open tasks whose comments piled up (worth cleaning). */
  noisyTasks?: number;
  /** A Hermes home folder is on this machine (moving from it is offered). */
  hermes?: boolean;
  /** A model app (Ollama, LM Studio) was found running on this computer. */
  localModels?: boolean;
  /** Agents that run on a model of their own (not the router alone). */
  ownModels?: number;
  /** Agents other than the super-agent with instructions of their own (a prompt worth reviewing). */
  promptedAgents?: number;
  /** The chats' database is over 500 MB and keeps its free space until it is rewritten once (compacted). */
  bigStore?: boolean;
  /** Files in chats older than 90 days are kept on this computer (the cleanup by age can remove them). */
  oldFiles?: boolean;
  /** APX moved (or tried to move) a project's files from .apc/ to .apx/. */
  agentFolder?: boolean;
  /** Projects the owner registered (the base project not counted). */
  projects?: number;
  /** A channel reads at least one room (a Discord channel, a group). */
  rooms?: boolean;
  discordRooms?: boolean;
  /** Google Calendar's event reminders are on. */
  eventReminders?: boolean;
  /** Routines an agent answers (not a message or a command alone). */
  routines?: number;
  /** Agents besides the super-agent (a group chat needs two in all). */
  agents?: number;
  /** Contextual research is on. */
  research?: boolean;
};

export type NewsAction = {
  /** The button, in the owner's language (English for any other). */
  label: { en: string; es: string };
  /** What pressing it says to the super-agent, as the owner's words. */
  prompt: string;
};

export type NewsEntry = {
  /** Stable and short: it travels in a channel button's id (64 bytes on Telegram). */
  id: string;
  /** The first release that has it. */
  since: string;
  /** A few words, in the owner's language (English for any other): the Help menu's line and the dialog's heading. */
  title: { en: string; es: string };
  /** One or two sentences for the owner, in their words: what they can do now. The dialog shows it. */
  about: { en: string; es: string };
  applies: (facts: NewsFacts) => boolean;
  /** What changed, for the super-agent to tell in its own words (English; the model writes the owner's language). */
  text: string;
  actions: NewsAction[];
};

export const NEWS: readonly NewsEntry[] = [
  {
    id: "chat-timeline",
    since: "2.22.0",
    title: { en: "Find your place in a chat", es: "Retomá la lectura del chat" },
    about: {
      en: "Preview messages in the left margin and jump to a pending question.",
      es: "Mirá los mensajes desde el margen izquierdo y saltá a una pregunta pendiente.",
    },
    applies: (facts) => facts.desktop === true,
    text: "Hover or focus a chat timeline mark to preview it. Select a mark to jump to its message. Green marks need a decision. Open the question mark beside a chat to reply there without leaving your current chat. Dismiss a reminder above the chat without answering the question.",
    actions: [
      {
        label: { en: "Show me how", es: "Mostrame cómo" },
        prompt: "Explain how to find a pending question with the chat timeline.",
      },
    ],
  },
  {
    id: "editable-dictation",
    since: "2.22.0",
    title: { en: "Edit while you dictate", es: "Corregí mientras dictás" },
    about: {
      en: "Fix a word, paste a screenshot or drop files into the chat without stopping the microphone. Send everything together.",
      es: "Corregí una palabra, pegá una captura o arrastrá archivos al chat sin parar el micrófono. Mandá todo junto.",
    },
    applies: (facts) => facts.desktop === true,
    text: "On the computer, edit earlier words while dictation continues at the end. Paste a screenshot or drop files without stopping. Stop leaves a draft; Send waits for transcription and uploads.",
    actions: [
      {
        label: { en: "Show me how", es: "Mostrame cómo" },
        prompt: "Explain how to edit a dictated message and include a screenshot while I speak.",
      },
    ],
  },
  {
    id: "expand-split-view",
    since: "2.22.0",
    title: { en: "Focus on one split view", es: "Concentrate en una vista dividida" },
    about: {
      en: "Hover over any split view’s title to expand it. Show the hidden views to bring them back at their original sizes without losing your place.",
      es: "Pasá el mouse sobre el título de cualquier vista dividida para expandirla. Mostrá las vistas ocultas para recuperarlas con su tamaño anterior sin perder lo que estabas haciendo.",
    },
    applies: (facts) => facts.desktop === true,
    text: "In a split workspace, expand any view from its title bar or use Tab to reach the action. The other views stay open, and the expanded view can still use its browser and side panel. The Show hidden views button gives the count and restores the arrangement.",
    actions: [
      {
        label: { en: "Show me how", es: "Mostrame cómo" },
        prompt: "Explain how to expand one split view and then bring all my views back.",
      },
    ],
  },
  {
    id: "owner-reactions",
    since: "2.22.0",
    title: { en: "React to an answer", es: "Reaccioná a una respuesta" },
    about: {
      en: "Right-click to copy text or Markdown, attach a reply as context or react. On your phone, tap the reply. Drag the emoji row to see more.",
      es: "Hacé clic derecho para copiar texto o Markdown, adjuntar una respuesta como contexto o reaccionar. En el celular, tocá la respuesta. Deslizá la fila para ver más emojis.",
    },
    applies: () => true,
    text: "In your own chats, the last three thumbs in the same direction on this agent's answers among the last 40 messages guide presentation. Drag the row for more emoji; recent choices appear first on each device. Only thumbs guide answers. The first reaction offers an optional explanation once across devices. Reactions never start a turn or approve an action.",
    actions: [
      {
        label: { en: "Show me how", es: "Mostrame cómo" },
        prompt:
          "Explain how I can react, change or remove feedback on an answer on desktop and phone, and which emoji guide later answers.",
      },
    ],
  },
  INSTAGRAM_PEOPLE_NEWS,
  KEYS_ANYWHERE_NEWS,
  BLOCKED_LIST_NEWS,
  SIMPLE_CHANNELS_NEWS,
  OTHERS_ANSWERED_NEWS,
  GOOGLE_PHONE_NEWS,
  MEMORY_CONFLICTS_NEWS,
  ATTENTION_TOOLS_NEWS,
  PORTABLE_VOICE_NEWS,
  ARTIFACT_APP_ICONS_NEWS,
  PHONE_CENTER_BUTTON_NEWS,
  PHONE_DICTATION_NEWS,
  PHONE_PRIVACY_NEWS,
  CAR_WIDGET_NEWS,
  VOICE_GREETING_NEWS,
  ERRANDS_ON_THE_WAY_NEWS,
  PHONE_NODE_NEWS,
  SERVER_BROWSER_CONTROL_NEWS,
  AUTO_JUDGE_NEWS,
  EXTENSION_SESSIONS_NEWS,
  ALARMS_NEWS,
  ACTIVE_TASKS_NEWS,
  STALLED_TASKS_NEWS,
  MCP_OPEN_NEWS,
  AGENT_FOLDER_NEWS,
  SIGN_IN_CARDS_NEWS,
  CALL_SERVICES_NEWS,
  RETAINED_EMAIL_NEWS,
  {
    id: "owner-external-session",
    since: "2.21.0",
    title: { en: "A coding session of your own", es: "Una sesión de código tuya" },
    about: {
      en: "Ask your agent to open you a session with Claude Code or Codex: it lands in your inbox and you write in it from the panel or your phone.",
      es: "Pedile a tu agente que te abra una sesión con Claude Code o Codex: queda en tu bandeja y le escribís desde el panel o el teléfono.",
    },
    applies: (facts) => Boolean(facts.claude || facts.codex),
    text: "When the owner asks for a session to work in themselves (\"open me a session with Codex\"), start_session with owner:true opens it as the owner's chat: no parent, the project's write policy, listed in their inbox, and they write in it from any app. Its first result comes back to your chat as a note, not a turn. Sessions you open for your own work stay read-only to the owner. Offer it only when they want to talk to the engine themselves.",
    actions: [
      {
        label: { en: "Open me a coding session", es: "Abrime una sesión de código" },
        prompt: "Open me a coding session of my own in this project, so I can talk to the engine myself.",
      },
    ],
  },
  {
    id: "email-home-notices",
    since: "2.20.0",
    title: { en: "Important Email in Home", es: "Correo importante en Inicio" },
    about: {
      en: "Choose which Email mailboxes your super-agent announces important mail from in Home.",
      es: "Elegí de qué casillas de Email te avisa el superagente del correo importante en Inicio.",
    },
    applies: (facts) => facts.email,
    text: "Email accounts can opt into important new-mail announcements in Home using email.home_notices in channels.set or the account settings. Off by default, independent of global chat-app notices. Existing sender filters, approval and reply rules remain unchanged. Quiet hours defer announcements. Imported history and marked mail never announce. Mail is untrusted, and the announcement has no agent tools. Offer to enable it only for the mailbox the owner chooses; do not change Gmail or global notification preferences.",
    actions: [
      {
        label: { en: "Choose a mailbox", es: "Elegir una casilla" },
        prompt: "Help me choose an Email account for important-mail announcements in Home.",
      },
    ],
  },

  ROUTINE_PERMISSIONS_NEWS,
  MCP_REACH_NEWS,
  MCP_CONTEXT_NEWS,
  EVENT_MUTE_NEWS,
  CHAT_CONTINUATIONS_NEWS,
  PROJECT_FOLLOWUP_NEWS,
  SUBPROJECTS_NEWS,
  ROOM_HANDOFF_NEWS,
  HOME_CHANNEL_SWITCH_NEWS,
  ACTIVITY_REVIEW_NEWS,
  ACTIVITY_REVIEW_HISTORY_NEWS,
  CONTEXTUAL_RESEARCH_NEWS,
  RESEARCH_FROM_CHAT_NEWS,
  AGENT_PROMPTS_NEWS,
  AGENT_REVIEW_NEWS,
  AGENT_MIGRATION_NEWS,
  TASK_GOALS_NEWS,
  CHANNEL_SETUP_NEWS,
  CHANNEL_AGENTS_NEWS,
  WHATSAPP_GROUPS_NEWS,
  CONTACT_AGENT_NEWS,
  ROOM_AGENT_NEWS,
  TASK_SESSIONS_NEWS,
  TASK_PROPOSALS_NEWS,
  WORK_OFFERS_NEWS,
  {
    id: "work-offer-hats",
    since: "2.22.0",
    title: { en: "Choose a hat before starting work", es: "Elegí un sombrero antes de empezar" },
    about: {
      en: "Click the project and agent on a proposal to change the hat for just that task or session.",
      es: "Tocá el proyecto y el agente de una propuesta para cambiar el sombrero solo para esa tarea o sesión.",
    },
    applies: (facts) => (facts.projects ?? 0) > 0 && (facts.promptedAgents ?? 0) > 0,
    text: "In the panel, expand a task or session proposal by clicking the summary row. If the agent has hats, the owner can keep, change or remove the suggested hat just for that work. Offer to list their project hats without starting anything.",
    actions: [
      {
        label: { en: "Show my project hats", es: "Mostrame los sombreros de mis proyectos" },
        prompt: "List the hats available to my project agents without changing or starting anything.",
      },
    ],
  },
  SPLIT_WINDOWS_NEWS,
  SESSION_PROMOTE_NEWS,
  TASK_CARD_OPTIONS_NEWS,
  COMPUTER_POINTER_NEWS,
  TASK_REGROUP_NEWS,
  QUEUED_MESSAGES_NEWS,
  EXTERNAL_SESSIONS_NEWS,
  HERMES_IMPORT_NEWS,
  GOOGLE_SHEETS_NEWS,
  BROWSER_EDIT_NEWS,
  BROWSER_JAVASCRIPT_NEWS,
  QUICK_CHAT_NEWS,
  SPLIT_CHATS_NEWS,
  VOICE_MISSING_NEWS,
  CHROME_TABS_NEWS,
  LOCAL_MODELS_NEWS,
  MOVE_BACKUP_NEWS,
  AGENT_FALLBACKS_NEWS,
  BROWSER_SIGN_IN_NEWS,
  STORE_COMPACT_NEWS,
  STORAGE_UPLOADS_NEWS,
  STORAGE_OLD_NEWS,
  SIDE_QUESTION_NEWS,
  MEMORY_REVIEW_NEWS,
  GROUP_CHATS_NEWS,
  VOICE_CALLS_NEWS,
  VOICE_WAKE_NEWS,
  VOICE_WAKE_CONVERSATION_NEWS,
  MARKETPLACE_NEWS,
  PUBLIC_ARTIFACTS_NEWS,
  EXTENSION_EVENTS_NEWS,
  APX_ACCOUNT_NEWS,
  CONTACT_BOOKING_NEWS,
  CONTACT_NOTES_NEWS,
  CONTACT_PROJECT_READING_NEWS,
  CONTACT_CONSULT_REFERENCE_NEWS,
  SIMPLE_PANEL_NEWS,
  BROWSER_RECIPES_NEWS,
  SUPER_AGENT_SETUP_NEWS,
  AGENTS_REACH_NEWS,
  HELPER_MODEL_NEWS,
  WORKFLOWS_NEWS,
  MCP_OAUTH_NEWS,
  {
    id: "discord-room-hours",
    since: "2.20.0",
    title: { en: "Choose what Discord does after hours", es: "Elegí qué hace Discord fuera de horario" },
    about: {
      en: "Discord rooms can show a brief notice with the next opening time, answer pending requests when attention hours begin, or do both. Neither is on by default.",
      es: "Las salas de Discord pueden avisar cuándo vuelve el bot, responder consultas pendientes al reabrir o hacer las dos cosas. Ninguna opción está prendida por defecto.",
    },
    applies: (c) => Boolean(c.discordRooms),
    text: "Offer to show both switches under the Discord account’s Behavior › Attention hours. They apply to requests addressed to the bot in rooms that can answer. Leave both off unless the owner chooses otherwise.",
    actions: [
      {
        label: { en: "Show me where to set Discord hours", es: "Mostrame dónde se configura el horario de Discord" },
        prompt: "Show me where to set these Discord room options without changing my settings.",
      },
    ],
  },
  {
    id: "storage-screen",
    since: "2.13.0",
    title: { en: "See and free up APX's disk space", es: "Mirá y liberá el espacio que usa APX" },
    about: {
      en: "Settings › Storage shows what APX keeps on your computer by area, and Free up space clears caches and old logs. You can also delete an agents' computer or an old backup one by one. APX also tells you when your disk is almost full.",
      es: "Configuración › Almacenamiento muestra lo que APX guarda en tu computadora por área, y Liberar espacio borra la caché y los registros viejos. También podés borrar de a una las computadoras de los agentes o las copias viejas. APX también te avisa cuando tu disco está casi lleno.",
    },
    applies: () => true,
    text:
      "Settings, Storage now shows how much disk APX uses, split into chats and files, projects, the agents' " +
      "computers, the browser, local models, logs, caches and backups. Free up space removes only what APX makes " +
      "again by itself (caches and old logs) and says first how much; chats, memory, files and projects stay. When " +
      "the disk holding APX has less than 5 GB free, the panel says so with a link to that screen. Only the owner " +
      "frees space, from the screen. The agents' computers and the backups open into a list of each one, which " +
      "the owner deletes one by one after a confirmation (a computer only once it is off).",
    actions: [
      {
        label: { en: "Where do I see it?", es: "¿Dónde lo veo?" },
        prompt: "Tell me in two lines where I see how much disk APX uses and what Free up space removes.",
      },
    ],
  },
  {
    id: "keyless-model-provider",
    since: "2.21.0",
    title: { en: "Ask APX to add a local model engine", es: "Pedile a APX que agregue un motor local" },
    about: {
      en: "APX can add an OpenAI-compatible engine that needs no key. Review its address and models before approving; the default does not change.",
      es: "APX puede agregar un motor compatible con OpenAI que no necesita clave. Revisá la dirección y los modelos antes de aprobar; el motor predeterminado no cambia.",
    },
    applies: () => true,
    text: "When the owner asks, apx_settings providers.add_keyless adds a new OpenAI-compatible engine with id, label, base_url and models. It keeps a confirmation in every mode, does not accept secrets or replace an engine, and changes no model selection. Use HTTPS or loopback HTTP. Engines with credentials still belong in Settings › Engines and models.",
    actions: [],
  },
  {
    id: "plan-usage-tool",
    since: "2.13.0",
    title: { en: "Ask about your plan quotas", es: "Consultá las cuotas de tus planes" },
    about: {
      en: "Ask your agent how much is left on your AI plans and when they reset, for any engine on this computer, not just the ones in the top bar.",
      es: "Preguntale a tu agente cuánto te queda en tus planes de IA y cuándo se reinician, para cualquier motor de esta computadora, no solo los de la barra superior.",
    },
    applies: (facts) => Boolean(facts.claude || facts.codex),
    text: "When the owner asks about their AI plans, apx_settings method engines.usage reads the quotas of every engine detected on this computer, also those kept out of the top bar; params.query filters by engine id or provider/plan name. Claude and Codex currently report windows; other engines may be unsupported or unavailable. Keep checked_at and missing data explicit, never infer zero usage. This is a read-only query, not proactive monitoring or automatic stopping.",
    actions: [
      {
        label: { en: "Check plan quotas", es: "Consultar cuotas" },
        prompt: "Check the reported quotas and reset times for all my AI plans. Tell me which data is unavailable.",
      },
    ],
  },
  {
    id: "email-as-mail",
    since: "2.14.0",
    title: { en: "Received mail looks like mail", es: "El correo recibido se ve como correo" },
    about: {
      en: "Mail that reaches an Email account shows as it was sent, pictures hidden until you ask, and you can stop reading a sender or a whole domain from their card.",
      es: "El correo que llega a una cuenta de Email se ve como fue enviado, con las imágenes ocultas hasta que las pidas, y desde su ficha podés dejar de leer a un remitente o a todo un dominio.",
    },
    applies: (s) => s.email,
    text:
      "Mail that reaches the owner's Email account now shows in its chat as it was sent (formatting, links), with " +
      "pictures hidden until the owner shows them; the agent still reads only the words. Email accounts no longer " +
      "mail a code to strangers; they wait in Approvals. A sender's card can stop reading them or their whole domain, " +
      "and the account has a Never read list. The owner marks their own addresses by typing them, no code.",
    actions: [
      {
        label: { en: "Clean up my mail senders", es: "Ordenar mis remitentes" },
        prompt:
          "Look at who has written to my Email account and suggest which senders or domains I could stop reading.",
      },
    ],
  },
  {
    id: "email-cards",
    since: "2.13.0",
    title: { en: "Emails as cards in the chat", es: "Los emails, como tarjetas en el chat" },
    about: {
      en: "An email your agent writes shows as a card you can send from Gmail or an Email channel, with a few seconds to undo, or open in your mail app.",
      es: "Un email que escribe tu agente aparece como una tarjeta que podés mandar desde Gmail o un canal de Email, con unos segundos para deshacer, o abrir en tu app de correo.",
    },
    applies: () => true,
    text:
      "An email an agent writes for the owner now shows as a card in the chat, on the computer and on the phone. " +
      "With Gmail or an Email channel connected the owner sends it from the card, with a few seconds to undo; " +
      "otherwise it opens in their mail app, Gmail or Outlook on the web, or is copied. Mail that reaches an Email " +
      "channel shows the same way.",
    actions: [
      {
        label: { en: "Write one to try it", es: "Escribí uno para probarlo" },
        prompt: "Draft a short test email to me so I can see the new email card and how I send it from there.",
      },
    ],
  },
  {
    id: "help-whats-new",
    since: "2.12.0",
    title: { en: "What's new, in the Help menu", es: "Las novedades, en el menú de ayuda" },
    about: {
      en: "The ? at the foot of the sidebar keeps what each release brought: open one to read it and ask your super-agent to set it up. The guides and the Discord are there too.",
      es: "El ? al pie de la barra lateral guarda lo que trajo cada versión: abrí una para leerla y pedirle a tu super-agente que te la configure. Ahí también están las guías y el Discord.",
    },
    applies: () => true,
    text:
      "The panel now has a Help menu (the ? at the foot of the sidebar) with what each release brought the owner: each " +
      "entry opens to what it lets them do, with a button that asks the super-agent for it, and every release can be " +
      "gone through again. It also links the guides, the Discord and feedback. From now on you tell only the one thing " +
      "that matters most and leave the rest there.",
    actions: [
      {
        label: { en: "What can you set up for me?", es: "¿Qué me podés configurar?" },
        prompt:
          "Look at what is new in APX for me and tell me, in two lines, the one thing worth setting up first. Change " +
          "nothing until I answer.",
      },
    ],
  },
  {
    id: "event-reminders",
    since: "2.12.0",
    title: { en: "Reminders before your events", es: "Recordatorios antes de tus eventos" },
    about: {
      en:
        "Google Calendar can message you shortly before each event, 30 minutes by default. Turn " +
        "it on in Resources › Integrations, on Google Calendar's page.",
      es:
        "Google Calendar puede avisarte poco antes de cada evento, 30 minutos por defecto. " +
        "Activalo en Recursos › Integraciones, en la página de Google Calendar.",
    },
    applies: (f) => f.google.calendar,
    text:
      "Google Calendar can now remind the owner of each event shortly before it starts (30 minutes by default): when, " +
      "how soon, what and where or the meeting link, in one line on their channel. All-day and declined events are left " +
      "out, and no model is called. It is off until turned on in Configure integration on Google Calendar's " +
      "page (Resources › Integrations), where the lead time is set too; quiet hours hold reminders like any the owner asked for.",
    actions: [
      {
        label: { en: "Turn on reminders", es: "Activar recordatorios" },
        prompt:
          "Turn on reminders for my Google Calendar events, then tell me in a line how long before they come and " +
          "where I can change it.",
      },
    ],
  },
  {
    id: "mail-check",
    since: "2.12.0",
    title: {
      en: "New mail is checked from Gmail's settings, as often as you choose",
      es: "La revisión del correo se configura en Gmail, con la frecuencia que elijas",
    },
    about: {
      en:
        "Choose how often APX looks at your new Gmail and whether only important mail counts. Do " +
        "it in Resources › Integrations, on Gmail's page.",
      es:
        "Elegí cada cuánto revisa APX tu correo nuevo de Gmail y si solo cuenta el importante. " +
        "Hacelo en Recursos › Integraciones, en la página de Gmail.",
    },
    applies: (f) => f.google.gmailReadable,
    text:
      "The Important mail routine is now Gmail's own mail check: it is turned on, timed (from every minute to once a " +
      "day) and narrowed to what Gmail marks important under Configure integration on Gmail's page (Resources › " +
      "Integrations). New mail outside ads, social and lists reaches the super-agent, who tells the owner what needs " +
      "them or stays quiet. An owner who had the routine on keeps it on, at the same pace. The same place can now bring " +
      "the signature the owner has in Gmail into APX.",
    actions: [
      {
        label: { en: "Set up the mail check", es: "Configurar la revisión de mails" },
        prompt:
          "Tell me whether my Gmail mail check is on and how often it looks, then ask me whether I want it on, how often, " +
          "and whether only important mail. Change nothing until I answer.",
      },
    ],
  },
  {
    id: "temporary-browser-consent",
    since: "2.12.0",
    title: {
      en: "Approve browser scripts for a tab or one turn",
      es: "Aprobá scripts del navegador para una pestaña o un turno",
    },
    about: {
      en:
        "When an agent asks to run a script, you can allow it once, for that tab, or for the " +
        "current turn. Permission ends when the tab changes or the turn finishes.",
      es:
        "Cuando un agente pide ejecutar un script, podés permitirlo una vez, para esa pestaña o " +
        "para el turno actual. El permiso termina al cambiar la pestaña o al acabar el turno.",
    },
    applies: () => true,
    text: "The browser JavaScript card offers Allow once, Allow in this tab and During this turn. Temporary consent allows new scripts without another card, but only for the same agent, chat and exact approved origin. Tab consent ends on navigation, reload, closure or browser reconnection; turn consent covers only the current run, including other tabs on the same origin. Tab consent expires within 30 minutes; turn consent lasts until the run ends, without an extra consent time limit. Both are lost on core restart and can be revoked. They never grant other tools, agents, chats or future routines. Scripts can read private data or send as the signed-in account; passwords, 2FA and card handling remain prohibited. An updated Desktop build is required for embedded tabs.",
    actions: [
      {
        label: { en: "Review temporary browser consent", es: "Revisar permisos temporales del navegador" },
        prompt:
          "Explain the temporary tab and current-turn choices on browser JavaScript approvals and how to revoke them. Do not execute JavaScript or change any permission yet.",
      },
    ],
  },
  {
    id: "secretary-capabilities",
    since: "2.12.0",
    title: { en: "Choose what your secretary watches for you", es: "Elegí qué vigila tu secretaria por vos" },
    about: {
      en:
        "In Settings › Super-agent you can turn Team news on or off and give it your own " +
        "instructions. Mail is checked from Gmail's settings.",
      es:
        "En Configuración › Super-agente podés activar o desactivar las noticias del equipo y darle tus " +
        "propias instrucciones. El correo se revisa desde los ajustes de Gmail.",
    },
    applies: (f) => f.secretary,
    text: "Settings → Super-agent has its own switch and custom instructions for Team news; it is no longer an action in New routine. Existing scheduled records, prompts and history are reused without replay. Profile changes do not reactivate a disabled capability. Changing the switch schedules the next check, not an immediate send. New mail is checked from Gmail's own settings.",
    actions: [
      {
        label: { en: "Review secretary capabilities", es: "Revisar capacidades de secretaría" },
        prompt: "Show me my team news settings and help me review them without enabling anything yet.",
      },
    ],
  },
  {
    id: "webhook-flows",
    since: "2.12.0",
    title: { en: "Run work only when a webhook arrives", es: "Ejecutá trabajo solo cuando llegue un webhook" },
    about: {
      en:
        "The new Flows entry in the sidebar lets you draw, on a canvas, what should happen when a " +
        "webhook arrives. Try it with sample data and see each run step by step.",
      es:
        "La nueva entrada Flows de la barra lateral te permite dibujar en un lienzo qué debe " +
        "pasar cuando llega un webhook. Probalo con datos de ejemplo y mirá cada ejecución paso " +
        "a paso.",
    },
    applies: (f) => f.secretary && f.channels > 0,
    text: "Flows now have their own global sidebar entry with a visual editor: the owner draws webhook, checks, a table and an agent or routine on a canvas, tries sample data without running anything, and sees each run step by step with its time and tokens. Flows accept authenticated webhook events, filter and write persistent project tables without a model, and optionally invoke a fixed agent or a manual-only routine when there is work. Idle, empty, filtered and duplicate events use no model calls. Each Flow has separate revocable route credentials in Settings, Devices. Events and run links survive restart. External sends are not exactly-once; review automation permissions before enabling effects.",
    actions: [
      {
        label: { en: "Prepare a Flow", es: "Preparar un Flow" },
        prompt:
          "Help me prepare a disabled project Flow, choose its filter and fixed action, and review public authentication before enabling it.",
      },
    ],
  },
  {
    id: "flow-graphs",
    since: "2.12.0",
    title: {
      en: "Flows run as drawn, with branches and model steps",
      es: "Los Flows se ejecutan como los dibujás, con ramas y pasos de modelo",
    },
    about: {
      en:
        "A Flow now runs exactly what you drew: yes and no branches, steps that join again and a " +
        "step that asks a model once. Each run shows every step.",
      es:
        "Un Flow ahora se ejecuta exactamente como lo dibujáste: ramas de sí y no, pasos que se " +
        "vuelven a unir y un paso que consulta un modelo una vez. Cada ejecución muestra todos " +
        "los pasos.",
    },
    applies: (f) => f.secretary && f.channels > 0,
    text: "A Flow now runs exactly the steps drawn in its editor: checks have yes and no branches, steps can join again, each step can receive what arrived or an earlier step's result, and a direct model step asks one set-up model once, without tools. Saving a drawing while the Flow is on (or turning it on) makes it what runs for new events; events already received finish with their version. Each run shows every step with its times, input, output and why it stopped. A model call is never sent twice: if its answer is lost the run is marked for the owner to look at. Each run has 10 minutes.",
    actions: [
      {
        label: { en: "Draw a branched Flow", es: "Dibujar un Flow con caminos" },
        prompt:
          "Help me plan a Flow with a yes/no check and the steps on each branch, then open it in the Flows editor, still off, for me to review.",
      },
    ],
  },
  {
    id: "flow-schedules",
    since: "2.12.0",
    title: {
      en: "Flows can run on a schedule, run now and be stopped",
      es: "Los Flows pueden ejecutarse con horario, ahora mismo y detenerse",
    },
    about: {
      en:
        "A Flow can start on a schedule, such as every hour or weekdays at 08:30. Use Run now on " +
        "its page to start it, and stop a run that is going.",
      es:
        "Un Flow puede empezar con un horario, por ejemplo cada hora o los días laborables a las " +
        "08:30. Usá Ejecutar ahora en su página para iniciarlo y detené una ejecución en curso.",
    },
    applies: (f) => f.secretary && f.channels > 0,
    text: "A Flow can now start on a schedule instead of a webhook: every 5 minutes, every hour, weekdays at 08:30, daily at 03:00 or any cron, in the owner's time zone, with the next runs shown in its editor and list. If APX was off at a run's time, the Flow runs once when APX starts, not once per missed time. Any published Flow has Run now on its page (a webhook Flow asks for a sample body, filled in with the last one it received), and a run that is going can be stopped: steps that haven't started don't run, and a model step already sent is left for the owner to look at, never sent again.",
    actions: [
      {
        label: { en: "Schedule a Flow", es: "Programar un Flow" },
        prompt:
          "Help me plan a Flow that runs on a schedule (when, in my time zone, and what each step does), then open it in the Flows editor, still off, for me to review.",
      },
    ],
  },
  {
    id: "flow-notify-http",
    since: "2.12.0",
    title: {
      en: "Flows can message you or a contact, and call other services",
      es: "Los Flows pueden escribirte, escribir a un contacto y llamar a otros servicios",
    },
    about: {
      en:
        "A Flow can end by sending a message on one of your chat apps, or call another service's " +
        "address using your saved Secrets. It asks you before doing something new.",
      es:
        "Un Flow puede terminar enviando un mensaje por una de tus apps de chat, o llamar a la " +
        "dirección de otro servicio con tus Secretos guardados. Te pregunta antes de hacer algo " +
        "nuevo.",
    },
    applies: (f) => f.secretary && f.channels > 0,
    text: "A Flow can now end in a message sent as the owner on one of their chat apps, to themselves, to someone they know there or to a room they listed, with values of the run in the words; it can skip the message when there is nothing to tell. It can also call another service's URL with GET, POST or PUT, keys taken from Secrets, and later steps read the answer. Before a Flow sends or calls somewhere new it asks the owner, and each message or change goes out once: one without an answer is left for the owner to look at, never repeated.",
    actions: [
      {
        label: { en: "Get told by a Flow", es: "Que un Flow me avise" },
        prompt:
          "Help me plan a Flow that tells me on my chat app when something I care about happens (what starts it, what it checks, what the message says), then open it in the Flows editor, still off, for me to review.",
      },
    ],
  },
  {
    id: "flow-steps",
    since: "2.12.0",
    title: {
      en: "Flows branch into cases, and run code, SQL and commands",
      es: "Los Flows se ramifican en casos y ejecutan código, SQL y comandos",
    },
    about: {
      en:
        "Flows now have checks with several cases, variables, JavaScript, SQL and shell command " +
        "steps. You approve a command or a database change before it runs.",
      es:
        "Los Flows ahora tienen comprobaciones con varios casos, variables y pasos de " +
        "JavaScript, SQL y comandos de shell. Aprobás un comando o un cambio en una base de " +
        "datos antes de que se ejecute.",
    },
    applies: (f) => f.secretary,
    text: "A Flow's check can now have several cases (a field is a value, or a formula holds) and goes on by the first that holds, else by otherwise. New blocks, none of which calls a model: Variables names values once for later steps; JavaScript runs a short function apart, with no files, internet or programs; SQL reads or writes a SQLite database in the project's folder with values always kept apart from the query; Cmd runs a shell command in the project's folder, values reaching it only as variables and input. Before a Flow runs a command or changes a database the owner allows it, and one that gets cut is left for the owner to look at, never run again.",
    actions: [
      {
        label: { en: "Sort things with a Flow", es: "Ordenar con un Flow" },
        prompt:
          "Help me plan a Flow that sorts what arrives into cases (what starts it, each case and what each way does, any database or command it uses), then open it in the Flows editor, still off, for me to review.",
      },
    ],
  },
  {
    id: "flow-tables",
    since: "2.12.0",
    title: {
      en: "Project tables: see them, fill them, and let Flows read them",
      es: "Tablas de proyecto: verlas, rellenarlas y dejar que los Flows las lean",
    },
    about: {
      en:
        "Each project has its own tables. See and edit them in Flows › Tables, and let a Flow " +
        "read or save rows with its Read and Save steps.",
      es:
        "Cada proyecto tiene sus propias tablas. Miralas y editalas en Flows › Tablas, y dejá " +
        "que un Flow lea o guarde filas con sus pasos Leer y Guardar.",
    },
    applies: (f) => f.secretary,
    text: "Each project now has tables of its own, a row per key and a value per column. The owner sees them on the Flows screen under Tables, where they add, change and delete rows and make tables and columns. A Flow's Read and Save steps pick any table of the project, or make a new table or column right there; a save fills it column by column and a read gives later steps each column. The super-agent can read a table or fill it without a Flow, like adding a lead to the leads table, and a Flow reads it later. A Flow variable can hold one of the owner's secrets, picked from the list: it is used only in a request's headers or a command's variables, never in a message or an instruction.",
    actions: [
      {
        label: { en: "Make a leads table", es: "Crear una tabla de leads" },
        prompt:
          "Make a leads table in the project I pick, with name, email and stage columns, and tell me how to fill it from a Flow or by asking you.",
      },
      {
        label: { en: "Keep leads in a table", es: "Guardar leads en una tabla" },
        prompt:
          "Help me plan a Flow that saves each incoming lead to a project table under its email and reads it back later, then open it in the Flows editor, still off, for me to review.",
      },
    ],
  },
  {
    id: "flow-agents",
    since: "2.12.0",
    title: { en: "Your super-agent draws Flows for you", es: "Tu super-agente dibuja Flows por vos" },
    about: {
      en:
        "Ask in any chat for a Flow and your assistant draws it for you. Review it in the editor, or " +
        "ask it to turn it on and try it: it asks for your OK first.",
      es:
        "Pedí un Flow en cualquier chat y tu asistente lo dibuja por vos. Revisalo en el editor, o " +
        "pedile que lo prenda y lo pruebe: antes te pide el OK.",
    },
    applies: (f) => f.secretary,
    text: "The super-agent can now make a Flow in a project or change one's steps when the owner asks in any chat: it draws the steps, connects and places them, checks what keeps the drawing from running and fixes it. The chat shows the Flow's drawing with a button to open it in the editor. In the Flow editor itself, the Ask button opens a chat with the super-agent over the canvas: the owner says what to change and watches the steps appear as it draws them. What it saves is a draft: nothing runs until the owner turns it on, in the editor or by asking the super-agent, which shows a card with what the Flow sends, calls, runs and changes and waits for their OK; it can then run it once with sample data, after another OK, and say how each step went.",
    actions: [
      {
        label: { en: "Draw a Flow with me", es: "Dibujar un Flow conmigo" },
        prompt:
          "Ask me what I want automated, then draw that Flow in the right project as a draft and show it to me here, still off, for me to review in the editor.",
      },
    ],
  },
  {
    id: "flow-ai-step",
    since: "2.12.0",
    title: {
      en: "A Flow's AI step: an agent or a bot of its own, on the model you pick",
      es: "El paso de IA de un Flow: un agente o un bot propio, con el modelo que elijas",
    },
    about: {
      en:
        "A Flow's AI step can use one of your agents or a bot made just for that Flow. Pick the " +
        "model and how freely it acts, and add values from earlier steps while you type.",
      es:
        "El paso de IA de un Flow puede usar uno de tus agentes o un bot hecho solo para ese " +
        "Flow. Elegí el modelo y cuánta libertad tiene, y agregá valores de pasos anteriores " +
        "mientras escribís.",
    },
    applies: (f) => f.secretary,
    text: "A Flow's AI model step can now be answered by an agent of the crew (with its instructions, memory and tools) or by a bot written just for that Flow: a name and how it works, starting from scratch each run. The owner picks the harness (APX, or Claude Code or Codex when they're installed), the model, the effort and how freely it acts. By default it works alone, without handing work to other agents; a switch on the step lets it. In every field that takes values, typing {{ or $ or pressing a button offers what arrived, earlier steps, variables and APX's values, shown as badges; secrets only where the step reads them itself, like a request's headers or a command's variables.",
    actions: [
      {
        label: { en: "Add a bot to a Flow", es: "Sumar un bot a un Flow" },
        prompt:
          "Help me plan a Flow with an AI model step answered by a bot of its own (its name, how it works, what it receives and what it hands on), then open it in the Flows editor, still off, for me to review.",
      },
    ],
  },
  {
    id: "flow-test-events",
    since: "2.12.0",
    title: {
      en: "Test a Flow with a real event before turning it on",
      es: "Probá un Flow con un evento real antes de activarlo",
    },
    about: {
      en:
        "In the Flow editor, Listen for a test event waits for one real event and runs your " +
        "drawing, even with the Flow off. A schedule Flow has Test now.",
      es:
        "En el editor del Flow, Escuchar un evento de prueba espera un evento real y ejecuta tu " +
        "dibujo, incluso con el Flow desactivado. Un Flow con horario tiene Probar ahora.",
    },
    applies: (f) => f.secretary,
    text: "A webhook Flow's address now shows in its editor from the start, with an end the owner names (from the Flow's name, changeable with a click), and a test address beside it. Listen for a test event in the editor's top bar waits five minutes for one event at the test address and runs the drawing as it is, for real, even with the Flow off: its steps light up as they run, and a log at the bottom shows what arrived and what each step got and gave. A schedule Flow has Test now. It asks first when the Flow would send, call, run or change something new. Test runs are listed with the Flow's runs, marked as tests.",
    actions: [
      {
        label: { en: "Test a Flow", es: "Probar un Flow" },
        prompt:
          "Tell me which of my Flows I could test with a real event now, and how to send one to its test address from the service that will call it.",
      },
    ],
  },
  {
    id: "restricted-public-ingress",
    since: "2.12.0",
    title: {
      en: "A public address without exposing the private app",
      es: "Una dirección pública sin exponer la app privada",
    },
    about: {
      en:
        "In Settings › Devices you can turn on a public web address for Flows, LINE, Teams and " +
        "widgets you choose to publish. Your panel and files stay private.",
      es:
        "En Configuración › Dispositivos podés activar una dirección web pública para Flows, LINE, " +
        "Teams y los widgets que decidas publicar. Tu panel y tus archivos siguen siendo " +
        "privados.",
    },
    applies: (f) => f.artifacts > 0 || f.channels > 0,
    text: "Settings › Devices now manages one restricted public HTTPS address for signed LINE/Teams webhooks, registered Flows with separate rotatable/revocable route tokens, and explicitly published read-only widgets. The panel, RPC, private widget state and files stay private. Turning on the tunnel does not publish private widgets. The public provider supplies the address; a fixed public IP is not promised. Publishing requires reviewing the HTML for private literals; public widgets cannot use private data or APX actions.",
    actions: [
      {
        label: { en: "Review public access", es: "Revisar acceso público" },
        prompt:
          "Help me review which APX resources should be public and open Settings › Devices without enabling a tunnel or publishing anything yet.",
      },
      {
        label: { en: "Prepare a read-only widget", es: "Preparar un widget de solo lectura" },
        prompt:
          "Help me prepare a read-only public widget, review its HTML for private content and explain its public-data limits before asking me to publish it.",
      },
    ],
  },
  {
    id: "email-preferences",
    since: "2.12.0",
    title: {
      en: "Keep connection settings separate from email preferences",
      es: "Separá los ajustes de conexión de las preferencias de correo",
    },
    about: {
      en:
        "Connection settings and email preferences are now apart. Add several mailboxes, each " +
        "with its own signature, and set a general signature in Settings › Account.",
      es:
        "Los ajustes de conexión y las preferencias de correo ahora están separados. Agregá varios " +
        "buzones, cada uno con su propia firma, y define una firma general en Configuración › Cuenta.",
    },
    applies: (f) => f.google.gmail || f.email,
    text: "Integrations now separate editing a connection from configuring preferences. Gmail's local email signature is in Configure integration. Email channels also allow adding and selecting multiple SMTP mailboxes, each with its own signature and existing channel preferences. Account settings hold an optional global text/HTML signature, editable before connecting an account. A specific account signature wins; an explicitly disabled account signature blocks the global fallback, and a message can omit either. Existing account signatures are preserved. No Gmail settings are changed or signatures imported.",
    actions: [
      {
        label: { en: "Review email preferences", es: "Revisar preferencias de email" },
        prompt:
          "Show me where to configure my email signature without reconnecting my account. Do not change anything yet.",
      },
    ],
  },
  PROJECT_HATS_NEWS,
  ENTER_AGENT_PAGE_NEWS,
  GUIDES_3D_NEWS,
  ...OLDER_NEWS,
];

export { newsFacts } from "./facts.ts";

/** The action a channel button stands for. */
export const newsAction = (entryId: string, index: number): NewsAction | undefined =>
  NEWS.find((e) => e.id === entryId)?.actions[index];
