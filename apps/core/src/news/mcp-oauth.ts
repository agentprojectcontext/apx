import type { NewsEntry } from "./entries.ts";

export const MCP_OAUTH_NEWS: NewsEntry = {
  id: "mcp-oauth",
  since: "2.21.0",
  title: {
    en: "APX signs in to remote MCP servers by itself",
    es: "APX inicia sesión solo en los servidores MCP remotos",
  },
  about: {
    en:
      "Add a server by its address and APX opens the service's permission page, keeps the sign-in and renews it, " +
      "without mcp-remote.",
    es:
      "Agregá un servidor por su dirección y APX abre la página de permisos del servicio, guarda el inicio de " +
      "sesión y lo renueva, sin mcp-remote.",
  },
  applies: (facts) => (facts.mcp ?? 0) > 0,
  text:
    "An MCP server at a URL that uses OAuth no longer needs mcp-remote: the owner adds it by its address (apx mcps " +
    "add <name> <url>, or the panel) and APX opens the service's permission page in their browser, comes back to an " +
    "APX page that says the connection is complete, keeps the tokens as its own variable and renews them by itself. " +
    "By default it asks for every permission the server offers and the owner picks on that page; --scopes asks for " +
    "fewer and --client-name sets the name the service shows. Servers already set up with mcp-remote keep working.",
  actions: [
    {
      label: { en: "Connect one with me", es: "Conectar uno conmigo" },
      prompt: "Help me connect a remote MCP server by its address so APX signs in to it by itself.",
    },
  ],
};
