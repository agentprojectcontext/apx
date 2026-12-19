import type { NewsEntry } from "./entries.ts";

// Told once to an owner with a project: from Home, work apart they did not ask for is asked on a card (DECISIONS.md#d-322).
export const WORK_OFFERS_NEWS: NewsEntry = {
  id: "work-offers",
  since: "2.21.0",
  title: { en: "Start it apart, or do it here", es: "Empezalo aparte, o hacelo acá" },
  about: {
    en:
      "When your agent wants to take something from Home to its own session (in its project, for a project's work) " +
      "or to a task with a date and you did not ask for that, it asks on a card: New session or New task starts it, " +
      "Do it here keeps it in the chat with what the project knows. Pick Don't ask again to keep your answer; you " +
      "can change it in Settings.",
    es:
      "Cuando tu agente quiere llevar algo de Inicio a una sesión propia (en su proyecto, si es trabajo de un " +
      "proyecto) o a una tarea con fecha y no se lo pediste, te pregunta con un cartel: Nueva sesión o Nueva tarea " +
      "lo empieza, Hacelo acá lo deja en el chat con lo que el proyecto sabe. Elegí No volver a preguntar para " +
      "guardar tu respuesta; la cambiás en Ajustes.",
  },
  applies: (facts) => (facts.projects ?? 0) > 0,
  text:
    "From Home, a session (in its project, for a project's work) or a dated task the owner did not ask for now " +
    "shows a card in the chat: New session or New task starts it with your brief, Do it here sends their word back " +
    "to you to do it in the chat, with that project's notes and skills for that turn. Don't ask " +
    "again keeps their answer per kind; offers.set_prefs through apx_settings sets it back to ask when they say so. " +
    "Tell them in a line, and offer to set how they want it.",
  actions: [
    {
      label: { en: "Change how you ask", es: "Cambiar cómo me preguntás" },
      prompt:
        "Show me how you ask before starting work apart from Home, for sessions and for tasks, and let me change it.",
    },
  ],
};
