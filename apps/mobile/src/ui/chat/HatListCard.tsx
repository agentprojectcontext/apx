import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { t } from "../../i18n";
import type { Message } from "../../protocol";
import { HatMark } from "../kit";
import { usePlanStyles } from "./PlanLine";

type HatList = Extract<Message["parts"][number], { type: "hat_list" }>;

const KINDS = ["added", "changed", "on", "off", "removed"] as const;
/** Rows before the rest waits behind a press. */
const SHOWN = 5;

/** What an agent did to the owner's hats in one turn, each with how it was left: changed, turned off, deleted. */
export function HatListCard({ part }: { part: HatList }) {
  const s = usePlanStyles();
  const [all, setAll] = useState(false);
  const items = KINDS.flatMap((did) => part.items.filter((i) => i.did === did));
  const counts = KINDS.flatMap((did) => {
    const n = items.filter((i) => i.did === did).length;
    return n ? [t(n === 1 ? `hatList_${did}_one` : `hatList_${did}_n`, { n })] : [];
  });
  return (
    <View style={[s.card, s.small]}>
      <Text style={s.where}>{counts.join(" · ")}</Text>
      {(all ? items : items.slice(0, SHOWN)).map((i) => (
        <View key={i.id} style={s.named}>
          {i.look ? <HatMark look={i.look} size={28} /> : null}
          <View style={s.text}>
            <Text numberOfLines={1} style={s.what}>
              {i.name}
            </Text>
            {i.project ? (
              <Text numberOfLines={1} style={s.detail}>
                {i.project}
              </Text>
            ) : null}
          </View>
          <Text style={i.did === "removed" ? s.problem : s.where}>{t(`hatList_${i.did}`)}</Text>
        </View>
      ))}
      {items.length > SHOWN ? (
        <Pressable accessibilityRole="button" onPress={() => setAll((v) => !v)} style={s.more}>
          <Text style={s.moreText}>{all ? t("hatListLess") : t("hatListAll", { n: items.length })}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
