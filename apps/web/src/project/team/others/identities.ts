import type { ContactIdentity } from "@apx/protocol";
import type { SelectOption } from "@apx/ui";
import { useT } from "../../../i18n/index.ts";

const WAYS: readonly ContactIdentity[] = ["phone", "phone_digits", "email", "address", "code"];

/** How a service can know who is writing. */
export function useIdentityOptions(): SelectOption[] {
  const t = useT();
  return WAYS.map((value) => ({ value, label: t(`others.id.${value}`) }));
}
