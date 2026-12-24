// What is handed over of an answer that proved to belong to who is writing (attention-proof.ts): whatever names a
// person has to be them, and what cannot be told goes (DECISIONS.md#d-336). How a field is read: attention-signs.ts.
import { record, type Whose } from "./attention-proof.ts";
import { type Key, LONG_NUMBER, type Sign, signsOf } from "./attention-signs.ts";

const plain = (v: unknown) => typeof v !== "object" || v === null;
const flat = (v: unknown): v is unknown[] => Array.isArray(v) && v.every(plain);

/** Inside the record that proved theirs, or anywhere else in the answer. */
type Where = "in" | "far";
/** What is left of a part. Nothing: it was somebody else's, and with `clash` so is whatever it is a part of. */
type Left = { value?: { of: unknown }; theirs?: boolean; less?: boolean; clash?: boolean };

export function onlyTheirs(answer: unknown, proof: Whose, who: string): unknown {
  const them = signsOf(answer, proof, who);

  /** Whether a record, a row or a value stays, by all it says of whose it is. `about`: it is in a list of people. */
  const stays = (said: Sign[], where: Where, about = false, less = false): boolean => {
    if (said.includes("other")) return false;
    if (said.includes("theirs")) return true;
    if (said.includes("strange")) return false;
    const linked = said.includes("linked");
    if (where === "far") return (linked || (!about && !less)) && said.every((x) => x === undefined || x === "linked");
    return !about || linked || said.includes("maybe");
  };
  /** The fields that are not called by somebody else. Where people are kept by their number, only theirs. */
  const fieldsOf = (v: Record<string, unknown>, holder: Key, where: Where) => {
    const all = Object.entries(v);
    const theirs = all.filter(([k]) => them.calledThem(k, where === "far" || holder.person));
    if (theirs.length) return { fields: theirs, theirs: true, less: theirs.length < all.length };
    const fields = all.filter(
      ([k]) =>
        !them.keyOf(k).long &&
        !them.foreign(k) &&
        !(where === "far" && LONG_NUMBER.test(k)) &&
        !(holder.person && /^\d+$/.test(k)),
    );
    return { fields, theirs: false, less: fields.length < all.length };
  };

  const list = (v: unknown[], key: string, where: Where): Left => {
    const parts = v.map((x): Left => {
      if (record(x)) return part(x, key, where);
      if (Array.isArray(x) && !flat(x)) return list(x, key, where);
      // A value of a list, or a row of them.
      const said = (flat(x) ? x : [x]).map((y) => them.sign(y, key, "", true));
      const goes = said.includes("aside") || !stays(said, where);
      return goes ? { clash: them.keyOf(key).main } : { value: { of: them.cleaned(x) } };
    });
    const kept = parts.flatMap((p) => (p.value ? [p.value.of] : []));
    const less = kept.length < v.length || parts.some((p) => p.less);
    // "customers": [somebody else], in a record that is then about them.
    const clash = them.keyOf(key).main && !kept.length && parts.some((p) => p.clash);
    return { value: { of: kept }, less, clash };
  };

  /** A record that is not on the way to the proof speaks for itself. */
  const part = (v: Record<string, unknown>, key: string, where: Where): Left => {
    const holder = them.keyOf(key);
    const { fields, theirs: called, less: some } = fieldsOf(v, holder, where);
    const said: Sign[] = called ? ["theirs"] : [];
    const out: [string, unknown][] = [];
    let less = some;
    let clash = false;
    for (const [k, x] of fields) {
      const field = them.keyOf(k);
      if (plain(x) || flat(x)) {
        const signs = flat(x) ? x.map((y) => them.sign(y, k, key, true)) : [them.sign(x, k, key)];
        said.push(...signs);
        clash ||= (field.whose ? field : holder).main && signs.some((s) => s === "other" || s === "strange");
        if (signs.includes("aside")) less = true;
        else out.push([k, them.cleaned(x)]);
        continue;
      }
      const left = Array.isArray(x) ? list(x, k, where) : part(x as Record<string, unknown>, k, where);
      less ||= left.less ?? false;
      if (left.value) out.push([k, left.value.of]);
      else less = true;
      if (left.theirs && field.whose) said.push(field.main ? "theirs" : "linked");
      // Whoever a part of it is about, it is about them.
      if (left.clash) {
        clash = true;
        said.push(field.main ? "other" : "strange");
      }
    }
    // How many of each: "guests": { "adults": 2 }.
    const amounts = fields.length > 0 && fields.every(([, x]) => typeof x === "number" || typeof x === "boolean");
    const about = !amounts && (holder.person || (holder.whose !== "" && (where === "far" || holder.many)));
    if (!stays(said, where, about, less)) return { less: true, clash: clash || (about && holder.main) };
    return { value: { of: Object.fromEntries(out) }, theirs: said.includes("theirs"), less };
  };

  /** The way to the proof is theirs: only what is somebody else's is taken out of it. */
  const walk = (v: unknown, path: readonly string[], key: string): unknown => {
    if (Array.isArray(v)) return v.map((x) => walk(x, path, key));
    if (!record(v)) return v;
    const where: Where = path.length === 1 ? "in" : "far";
    const { fields } = fieldsOf(v, them.keyOf(key), where);
    const kept = new Set(fields.map(([k]) => k));
    return Object.fromEntries(
      Object.entries(v).flatMap(([k, x]) => {
        if (k === path[0]) return [[k, walk(x, path.slice(1), k)]];
        if (!kept.has(k)) return [];
        if (plain(x) || flat(x)) {
          const signs = flat(x) ? x.map((y) => them.sign(y, k, key, true)) : [them.sign(x, k, key)];
          const goes = signs.some(
            (s) => s === "other" || s === "aside" || (where === "far" && (s === "strange" || s === "mention")),
          );
          return goes ? [] : [[k, them.cleaned(x)]];
        }
        const left = Array.isArray(x) ? list(x, k, where) : part(x as Record<string, unknown>, k, where);
        return left.value ? [[k, left.value.of]] : [];
      }),
    );
  };
  return walk(answer, proof.path, "");
}
