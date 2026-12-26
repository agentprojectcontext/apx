import "./FacePicker.css";
import { AgentAvatar, BLOB_NAMES } from "@apx/ui";

/** The faces an agent can have; one is always on. */
export function FacePicker({ name, value, onPick }: { name: string; value: string; onPick(face: string): void }) {
  return (
    <div className="facepick">
      {BLOB_NAMES.map((b) => (
        // ui: a face is the whole button; no kit button holds a drawing this size.
        <button
          key={b}
          type="button"
          aria-pressed={value === b}
          aria-label={b}
          className={`facepick__one${value === b ? " is-on" : ""}`}
          onClick={() => onPick(b)}
        >
          <AgentAvatar name={name} blob={b} size={52} animated={false} />
        </button>
      ))}
    </div>
  );
}
