// apx channels / contacts / pairing: the owner's channels, the people on them and who is waiting to be approved.
import type { ApxClient } from "@apx/protocol/client";

const USAGE = {
  channels: `apx channels                                  List channels and their state
apx channels add telegram <id> --agent <agent>  Add a Telegram bot; reads its token from APX_CHANNEL_TOKEN
apx channels rm <id>                            Remove a channel (and its token)
apx channels blocked [<channel>]                Who is blocked, and how many of their messages were dropped
apx channels block <channel> <address…>         Block by number, @username, email, @domain or id, even before they write
apx channels unblock <channel> <address…>       Let them in again (an address or an id from the list)
apx channels others [on|off]                    Whether your super-agent answers other people, and who has nobody without it
apx channels outbox                             What was sent lately and how it went
apx channels send <channel> <contact> <text…>   Write to a contact yourself, in their chat on that channel
                                                (contact: an id or name from apx contacts)
apx channels email-history <channel> [after_uid uidvalidity]  Import one page of old mail quietly (25 messages)
apx channels recover <thread>                   Ask the channel again for files that never arrived in a chat
                                                (WhatsApp: your phone sends those messages again; it must be online)`,
  contacts: `apx contacts                                  People and their addresses
apx contacts add <name…>                        Add a contact (link addresses with pairing)
apx contacts block|unblock <id>                 On every channel you know them on
apx contacts supervise|unsupervise <contact>     Their answers wait for your OK (contact: an id or name)
apx contacts suggestions                        Suggested answers waiting for you
apx contacts suggestions send <id> [text…]      Send one (your text instead, when given)
apx contacts suggestions drop <id>              Drop one: nothing is sent
apx contacts rm <id>`,
  pairing: `apx pairing                                   Strangers waiting for approval
apx pairing me <code>                           This address is mine (the owner's)
apx pairing ok <code> [name…]                   Approve as a contact
apx pairing no <code>`,
};

/** The blocked list: who, what of theirs was dropped, and the id to let them in again. */
async function blockedList(client: ApxClient, channel?: string) {
  const { blocks } = await client.call("channels.blocks", channel ? { channel } : {});
  for (const b of blocks)
    console.log(
      `${b.id.padEnd(22)} ${b.channel.padEnd(14)} ${b.address}${b.name ? `  (${b.name})` : ""}${b.dropped ? `  ${b.dropped} dropped, last ${b.last_dropped_at?.slice(0, 16)}` : ""}`,
    );
  if (!blocks.length) console.log("(nobody blocked)");
}

async function blocking(client: ApxClient, sub: "block" | "unblock" | "blocked", [channel, ...who]: string[]) {
  if (sub === "blocked") return blockedList(client, channel);
  if (!channel || !who.length) throw new Error(USAGE.channels);
  if (sub === "block") {
    const { refused } = await client.call("channels.block", { channel, addresses: who });
    await blockedList(client, channel);
    if (refused.length)
      throw new Error(`not blocked:\n${refused.map((r) => `  ${r.address}: ${r.reason}`).join("\n")}`);
    return;
  }
  const { blocks } = await client.call("channels.blocks", { channel });
  // Everything is looked up before anything is let in, so a typo leaves the list as it was.
  const found = who.map((x) => {
    const b = blocks.find((y) => y.id === x || y.address.toLowerCase() === x.toLowerCase());
    if (!b) throw new Error(`${x} is not on the blocked list of ${channel} (apx channels blocked ${channel})`);
    return b;
  });
  for (const b of found) await client.call("channels.unblock", { id: b.id });
  await blockedList(client, channel);
}

/** Whether the super-agent answers other people, and where that decides if anyone does. */
async function othersAnswered(client: ApxClient, to?: string) {
  if (to !== undefined && to !== "on" && to !== "off") throw new Error(USAGE.channels);
  const { super_agent, unattended } = to
    ? await client.call("channels.others.set", { super_agent: to === "on" })
    : await client.call("channels.others", {});
  console.log(super_agent ? "your super-agent answers other people" : "your super-agent answers only you");
  if (unattended.length) console.log(super_agent ? "it answers in:" : "nobody answers in:");
  for (const u of unattended) {
    const who = [u.everyone ? "everyone who writes" : `${u.people} contacts`, ...u.rooms.map((r) => `#${r}`)];
    console.log(`  ${u.channel.padEnd(14)} ${u.label}: ${who.join(", ")}`);
  }
}

export async function channels(client: ApxClient, [sub, ...rest]: string[], opts: { agent?: string | undefined }) {
  if (sub === "help") {
    console.log(USAGE.channels);
    return;
  }
  if (sub === "others") return othersAnswered(client, rest[0]);
  if (sub === "add") {
    const [type, id] = rest;
    // The token comes in the environment, never on the command line (it would stay in the shell history).
    const token = process.env.APX_CHANNEL_TOKEN;
    if (type !== "telegram" || !id || !opts.agent || !token) throw new Error(USAGE.channels);
    await client.call("channels.set", { id, channel: { type, agent_id: opts.agent }, token });
  } else if (sub === "rm") {
    if (!rest[0]) throw new Error(USAGE.channels);
    await client.call("channels.set", { id: rest[0], channel: null });
  } else if (sub === "send") {
    const [channel, to, ...words] = rest;
    if (!channel || !to || !words.length) throw new Error(USAGE.channels);
    const person = await contactOf(client, to);
    // The same two steps as the panel's "I'll write": the contact's chat on that channel, then the message in it.
    const chat = await client.call("channels.open", { person: person.id, channel });
    await client.call("channels.send", { thread: chat.id, text: words.join(" ") });
    console.log(`sent to ${person.name} on ${channel}`);
    return;
  } else if (sub === "email-history") {
    const [channel, after, validity] = rest;
    if (
      !channel ||
      ![1, 3].includes(rest.length) ||
      (after !== undefined && (!/^\d+$/.test(after) || !/^\d+$/.test(validity ?? "")))
    )
      throw new Error(USAGE.channels);
    const request = {
      channel,
      ...(after !== undefined ? { after_uid: Number(after), uidvalidity: Number(validity) } : {}),
    };
    console.log(JSON.stringify(await client.call("channels.email_history", request), null, 2));
    return;
  } else if (sub === "recover") {
    const [thread] = rest;
    if (!thread) throw new Error(USAGE.channels);
    const r = await client.call("channels.recover", { thread });
    for (const x of r.recovered) console.log(`recovered ${x.name}  (${x.message_id})`);
    for (const x of r.missing) console.log(`missing   ${x.message_id}: ${x.reason}`);
    console.log(r.reason ?? `${r.recovered.length} of ${r.asked} recovered`);
    return;
  } else if (sub === "blocked" || sub === "block" || sub === "unblock") {
    return blocking(client, sub, rest);
  } else if (sub === "outbox") {
    for (const i of (await client.call("channels.outbox", {})).items)
      console.log(
        `${i.created_at.slice(5, 16)}  ${i.state.padEnd(9)} ${i.channel}  ${i.kind.padEnd(7)} ${i.text.replace(/\s+/g, " ").slice(0, 70)}${i.error ? `  (${i.error})` : ""}`,
      );
    return;
  } else if (sub) throw new Error(USAGE.channels);
  const { channels: list } = await client.call("channels.list", {});
  for (const c of list)
    console.log(
      `${c.id.padEnd(14)} ${c.type.padEnd(9)} ${c.status.padEnd(9)} ${(c.account ?? "").padEnd(18)} agent ${c.agent_id}${c.error ? `  — ${c.error}` : ""}`,
    );
  if (!list.length) console.log(`(no channels)\n\n${USAGE.channels}`);
}

/** A contact by id, or by name when exactly one has it (case does not matter). */
async function contactOf(client: ApxClient, idOrName: string) {
  const { persons } = await client.call("contacts.list", {});
  const byId = persons.find((p) => p.id === idOrName);
  if (byId) return byId;
  const named = persons.filter((p) => p.name.toLowerCase() === idOrName.toLowerCase());
  if (named.length === 1 && named[0]) return named[0];
  throw new Error(
    named.length
      ? `${named.length} contacts are named ${idOrName}: use the id (apx contacts)`
      : `no contact ${idOrName}`,
  );
}

export async function contacts(client: ApxClient, [sub, ...rest]: string[]) {
  if (sub === "suggestions") return suggestions(client, rest);
  if ((sub === "supervise" || sub === "unsupervise") && rest.length) {
    const p = await contactOf(client, rest.join(" "));
    await client.call("contacts.set", { id: p.id, name: p.name, supervised: sub === "supervise" });
    console.log(sub === "supervise" ? `${p.name}: supervised` : `${p.name}: answered on their own again`);
    return;
  }
  if (sub === "add" && rest.length) await client.call("contacts.set", { name: rest.join(" ") });
  else if ((sub === "block" || sub === "unblock") && rest[0]) {
    const p = (await client.call("contacts.list", {})).persons.find((x) => x.id === rest[0]);
    if (!p) throw new Error(`no person ${rest[0]}`);
    await client.call("contacts.set", { id: p.id, name: p.name, role: sub === "block" ? "blocked" : "contact" });
  } else if (sub === "rm" && rest[0]) await client.call("contacts.remove", { id: rest[0] });
  else if (sub) throw new Error(USAGE.contacts);
  for (const p of (await client.call("contacts.list", {})).persons)
    console.log(
      `${p.id.padEnd(22)} ${p.role.padEnd(8)} ${p.name}${p.addresses.length ? `  ${p.addresses.map((a) => `${a.channel}:${a.label ?? a.external_id}`).join(", ")}` : ""}`,
    );
}

/** A supervised contact's suggested answers: listed, sent (as is or with the owner's text) or dropped. */
async function suggestions(client: ApxClient, [sub, id, ...text]: string[]) {
  if (sub === "send" && id) {
    const r = await client.call("contacts.suggestions.send", { id, ...(text.length ? { text: text.join(" ") } : {}) });
    console.log(`sent (${r.delivery.state}${r.delivery.error ? `: ${r.delivery.error}` : ""})`);
    return;
  }
  if (sub === "drop" && id) {
    await client.call("contacts.suggestions.discard", { id });
    console.log("dropped");
    return;
  }
  if (sub) throw new Error(USAGE.contacts);
  const { persons } = await client.call("contacts.list", {});
  for (const s of (await client.call("contacts.suggestions.list", {})).suggestions) {
    const name = persons.find((p) => p.id === s.person_id)?.name ?? s.person_id;
    console.log(`${s.id}  ${name}: ${s.said.join(" / ").slice(0, 120)}`);
    console.log(`    → ${s.text || `(no draft: ${s.error ?? "none"})`}`);
  }
}

export async function pairing(client: ApxClient, [sub, code, ...rest]: string[]) {
  const decision = sub === "me" ? "owner" : sub === "ok" ? "contact" : sub === "no" ? "deny" : undefined;
  if (sub && (!decision || !code)) throw new Error(USAGE.pairing);
  if (decision && code) {
    const r = await client.call("pairing.respond", {
      code,
      decision,
      ...(rest.length ? { name: rest.join(" ") } : {}),
    });
    console.log(r.person ? `linked to ${r.person.name}` : "dropped");
    return;
  }
  const { requests } = await client.call("pairing.list", {});
  for (const r of requests)
    console.log(`${r.code}  ${r.channel}  ${r.name}${r.text ? `: ${r.text.slice(0, 60)}` : ""}`);
  if (!requests.length) console.log("(nobody waiting)");
}
