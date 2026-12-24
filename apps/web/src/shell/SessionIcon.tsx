import { EngineIcon, engineBrand } from "@apx/ui";

/**
 * An engine's logo in the list: Claude Code and Codex (and the other model makers) as their own round app icons; a
 * coding agent's one-colour mark bare, with no tile around it.
 */
export function SessionIcon({ engine }: { engine: string }) {
  const brand = engineBrand(engine);
  const app = brand === "claude" || brand === "codex" || brand === "gemini" || brand === "openai" || brand === "ollama";
  return app ? (
    <EngineIcon engine={engine} tile size={20} />
  ) : (
    <span className="kindtile" style={{ width: 20, height: 20 }}>
      <EngineIcon engine={engine} size={17} />
    </span>
  );
}
