import { type Copy, text } from "./shared.ts";

export const comparisonIndexTitle = text(
  "Compare AI Agent Apps and Alternatives | APX",
  "Compará apps de agentes de IA y sus alternativas | APX",
);

// Use the search term that fits each comparison, not the same suffix on every page.
export const comparisonTitles: Record<string, Copy> = {
  "deepseek-harness": text(
    "APX vs DeepSeek Harness: AI Agent App or Runtime?",
    "APX vs DeepSeek Harness: app o motor de agentes de IA",
  ),
  "hermes-agent": text(
    "Hermes Agent Alternative: Open-Source AI Teams | APX",
    "Alternativa a Hermes Agent: equipos de IA de código abierto | APX",
  ),
  openclaw: text(
    "OpenClaw Alternative for Self-Hosted AI Teams | APX",
    "Alternativa a OpenClaw: equipos de IA en tu servidor | APX",
  ),
  openbot: text(
    "APX vs OpenBot: Desktop AI Agents and Licensing",
    "APX vs OpenBot: agentes de IA de escritorio y licencias",
  ),
  "claude-cowork": text(
    "Claude Cowork Alternative for Local AI Teams | APX",
    "Alternativa a Claude Cowork: equipos locales de IA | APX",
  ),
  "chatgpt-dots": text(
    "ChatGPT dots Alternative: AI Agents on Your PC | APX",
    "Alternativa a ChatGPT dots: agentes de IA en tu PC | APX",
  ),
  manus: text(
    "Manus Alternative: Local AI Agents for Projects | APX",
    "Alternativa a Manus: agentes locales de IA para proyectos | APX",
  ),
  devin: text(
    "APX vs Devin: AI Coding Agents or Project Teams?",
    "APX vs Devin: agentes de código o equipos de proyectos",
  ),
  paperclip: text(
    "APX vs Paperclip: Self-Hosted AI Agent Management",
    "APX vs Paperclip: gestión de agentes de IA en tu servidor",
  ),
  viktor: text(
    "APX vs Viktor: Local AI Teams or Hosted AI Employee?",
    "APX vs Viktor: equipo local de IA o empleado de IA en la nube",
  ),
  "grok-bot": text(
    "Grok Bot Alternative: AI Agents on Your Hardware | APX",
    "Alternativa a Grok Bot: agentes de IA en tus equipos | APX",
  ),
  muse: text(
    "APX vs Meta Muse: AI Project Teams or Personal Assistant?",
    "APX vs Meta Muse: equipo de IA o asistente personal",
  ),
  instinct: text(
    "APX vs Instinct: AI Teams or a Personal Assistant?",
    "APX vs Instinct: equipo de IA o asistente personal",
  ),
};
