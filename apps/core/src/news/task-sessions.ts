import type { NewsEntry } from "./entries.ts";

export const TASK_SESSIONS_NEWS: NewsEntry = {
  id: "task-sessions",
  since: "2.20.0",
  title: { en: "One conversation per task", es: "Una conversación por tarea" },
  about: {
    en: "Tasks keep your original request separate from the working summary. Follow the responsible agent's main session for progress, questions and the result. Earlier comments remain available to read.",
    es: "Las tareas conservan tu pedido original separado del resumen de trabajo. Seguí la sesión principal del responsable para ver avances, preguntas y el resultado. Los comentarios anteriores siguen disponibles para leer.",
  },
  applies: (facts) => (facts.tasks ?? 0) > 0,
  text: "A task created from a chat keeps the owner's words verbatim with a link to their message, independently of its editable summary. The responsible agent carries it to completion in one main session; helpers return their findings there and cannot change the task. Questions use ask_owner in that session; the agent closes with task_close and the final answer is the result. Task comments are read-only, never deleted or duplicated. The owner reads that session; they tell a task something from this chat, or continue it in a chat of their own (Continue in Chats, under its work).",
  actions: [
    {
      label: { en: "Continue a task", es: "Seguir una tarea" },
      prompt: "Show my open tasks and help me go on with the one I pick.",
    },
  ],
};
