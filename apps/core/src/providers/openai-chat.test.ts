import assert from "node:assert/strict";
import { test } from "node:test";
import { geminiName, openaiChat } from "./openai-chat.ts";
import { classifyHttp, ProviderError, type TransportRequest } from "./types.ts";

const OUT_OF_RESERVE = (afford: number) =>
  JSON.stringify({
    error: {
      message: `This request requires more credits, or fewer max_tokens. You requested up to 65536 tokens, but can only afford ${afford}. To increase, visit https://openrouter.ai/settings/credits and add more credits`,
      code: 402,
    },
  });

const answer = () =>
  new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "Hi" }, finish_reason: "stop" }] }));

function request(fetchImpl: typeof fetch, extra: Partial<TransportRequest> = {}): TransportRequest {
  return {
    baseUrl: "https://openrouter.example/api/v1",
    key: "",
    model: "acme/model",
    messages: [{ role: "user", content: "Hello" }],
    tools: [],
    signal: new AbortController().signal,
    firstByteMs: 1000,
    fetchImpl,
    ...extra,
  };
}

test("an OpenRouter 402 that names what the credit covers is asked again once with that many output tokens", async () => {
  const asked: Array<number | undefined> = [];
  const done = await openaiChat(
    request((async (_url, init) => {
      asked.push((JSON.parse(String(init?.body)) as { max_tokens?: number }).max_tokens);
      return asked.length === 1 ? new Response(OUT_OF_RESERVE(3561), { status: 402 }) : answer();
    }) as typeof fetch),
  );
  assert.equal(done.message.content, "Hi");
  assert.deepEqual(asked, [undefined, 3561]);
});

test("a 402 is the account's credit, said plainly, and not tried again when what is left is too little", async () => {
  for (const [body, tries] of [
    [OUT_OF_RESERVE(300), 1],
    ['{"error":{"message":"Insufficient credits","code":402}}', 1],
    [OUT_OF_RESERVE(3561), 2],
  ] as const) {
    let calls = 0;
    const failed = await openaiChat(
      request((async () => {
        calls++;
        return new Response(body, { status: 402 });
      }) as typeof fetch),
    ).catch((err: unknown) => err);
    assert.ok(failed instanceof ProviderError);
    assert.equal(failed.kind, "quota");
    assert.match(failed.message, /^HTTP 402: the account('s credit covers only \d+ output tokens| is out of credit)/);
    assert.equal(calls, tries, body);
  }
  // A request that already asked for less than the credit covers is not asked again for more.
  let calls = 0;
  await assert.rejects(
    openaiChat(
      request(
        (async () => {
          calls++;
          return new Response(OUT_OF_RESERVE(3561), { status: 402 });
        }) as typeof fetch,
        { maxOutputTokens: 2000 },
      ),
    ),
  );
  assert.equal(calls, 1);
  assert.equal(classifyHttp(402, OUT_OF_RESERVE(5000)).limit, true);
});

test("Gemini gets function names it accepts, in the tools and in calls other models made, and calls come back named as APX knows them", async () => {
  let body: {
    tools: Array<{ function: { name: string } }>;
    messages: Array<{ tool_calls?: Array<{ function: { name: string } }> }>;
  } = { tools: [], messages: [] };
  const done = await openaiChat(
    request(
      (async (_url, init) => {
        body = JSON.parse(String(init?.body)) as typeof body;
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  role: "assistant",
                  content: null,
                  tool_calls: [{ id: "c2", type: "function", function: { name: "_2_look_up", arguments: "{}" } }],
                },
                finish_reason: "tool_calls",
              },
            ],
          }),
        );
      }) as typeof fetch,
      {
        baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
        model: "gemini-flash",
        tools: [
          { type: "function", function: { name: "web_search", description: "Search", parameters: {} } },
          { type: "function", function: { name: "2 look up", description: "Look up", parameters: {} } },
        ],
        messages: [
          { role: "user", content: "Find it" },
          {
            role: "assistant",
            content: null,
            tool_calls: [{ id: "c1", type: "function", function: { name: "web search", arguments: "{}" } }],
          },
          { role: "tool", tool_call_id: "c1", content: "unknown tool" },
        ],
      },
    ),
  );
  const valid = /^[a-zA-Z_][a-zA-Z0-9_.:-]{0,63}$/;
  const sent = [
    ...body.tools.map((t) => t.function.name),
    ...body.messages.flatMap((m) => m.tool_calls?.map((c) => c.function.name) ?? []),
  ];
  assert.deepEqual(sent, ["web_search", "_2_look_up", "web_search"]);
  for (const name of sent) assert.match(name, valid);
  assert.equal(done.message.tool_calls?.[0]?.function.name, "2 look up");
  assert.match(geminiName("x".repeat(80)), valid);
});
