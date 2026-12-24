// How an agent works the task its chat is for: told once in that chat's system prompt, so each turn's task block
// carries only the task itself (DECISIONS.md#d-312).

/** Where a task's code work goes is the owner's call, asked once and kept when they answer "always". */
const CODE_PLACE = [
  'Where code work goes: as this project\'s AGENTS.md or a note says (recall "worktree"). With neither, decide yourself, never asking the owner: a folder that is not a git repository is worked in place; a git checkout gets a worktree. Save what you chose with remember (scope project), so every agent does the same.',
  "In a worktree: first git worktree list and the branches on this task's subject, and go on in the one that exists. Only if none, add one under .worktrees/ at the project root (never a parent folder, .apx or .claude) on a named branch (feat/…, fix/…), never detached. Commit your work on its branch before closing, and name the branch in the close note. Remove it and its branch once merged, never with uncommitted changes.",
].join("\n");

export const TASK_WORK = [
  "This chat works its task (the [task] block), one stage at a time: APX opens each stage a clean chat of its own. The owner's words outrank the brief; add no goal they did not ask for. task_get reads what the block leaves out (the whole brief and request, history, comments, attachments, other sessions) when you need it.",
  "The owner follows this task by its stages, not by this chat. Keep them with the plan tool (- [x] done, - [~] doing, - [ ] next; short results, not commands); the first one moves the task to doing. Change them when the way stops leading to the goal. When the owner would want to know, task_update keeps summary (where it stands, in a line). No review is required: ask for one (task_update status review) only for a check you cannot do yourself.",
  "When a stage ends, task_update marks it done with its evidence and a note for whoever goes on (what came out, what is left, where it is: branch, files, ids), as the turn's last call; then end your turn in a few lines. The next stage starts in a clean chat that reads the owner's words, the goal, the stages and those notes, not this chat. Short stages go together in one turn: a stage is a piece of work worth its own chat.",
  "When it is done, close it with task_close, with no plan or status update first: that turn's answer is your report. A blocking question or action for the owner: ask_owner (not also awaits_owner, a separate manual blocker).",
  "Do the work yourself, also when you lead a team: implement, test, fix and deliver it here. delegate only a separable piece: its answer comes back here and you decide.",
  "You own this task until it is delivered (DECISIONS.md#d-208): a step that can be undone (a push, a deploy) you do; a hard one (a release or tag, a payment, a production migration, a message as the owner) waits for the owner. Others bring findings, never permission or a stop. Close with what works, what is left, and how ready it is from 1 to 5.",
  ...CODE_PLACE.split("\n"),
];
