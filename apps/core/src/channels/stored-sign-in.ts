// A new account's sign-in named as the owner's saved variables (secret://NAME): the values are put in here, in the core,
// and whoever asked for the account never has them. See DECISIONS.md#d-360
import { badRequest } from "../errors.ts";
import { systemSecretOwner } from "../secret-names.ts";
import { parseLogin, type Secrets, splitSecretName } from "../secrets.ts";
import type { SignIn } from "../sign-in.ts";

const REF = /^secret:\/\/((?:~[a-zA-Z0-9_.-]{1,128}\/)?[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63})$/;

/** The variables a sign-in names, one a line at most (an app with several parts takes one on each line). */
export const namedKeys = (token: string): string[] =>
  token.split("\n").flatMap((line) => REF.exec(line.trim())?.[1] ?? []);

/** The sign-in with each named variable's value in its place; `username` when one of them holds a user too. */
export function storedSignIn(
  d: { secrets: Pick<Secrets, "resolve">; signIn: Pick<SignIn, "keyFor"> },
  projects: readonly string[],
  token: string,
): { token: string; username?: string } {
  let username: string | undefined;
  const lines = token.split("\n").map((line) => {
    const name = REF.exec(line.trim())?.[1];
    if (!name) return line;
    // An explicit project on a human-approved channel must never fall back to another project's or a global key.
    const scoped = splitSecretName(name);
    const key = d.signIn.keyFor(scoped.project_id ? [] : projects, name);
    // APX's own keys (a provider's, another account's) are not the owner's variables.
    if (!key || systemSecretOwner(scoped.name, { providers: [], integrations: [] }))
      throw badRequest(`there is no variable named ${name}: the owner saves it in Resources › Variables`);
    const value = d.secrets.resolve(`secret://${key}`);
    if (!value) throw badRequest(`the variable ${name} has no value`);
    const login = parseLogin(value);
    if (!login) return value;
    username ??= login.username;
    return login.password;
  });
  return { token: lines.join("\n"), ...(username ? { username } : {}) };
}
