import { taskTalked } from "../src/hooks/chatSelectors";
import type { Thread } from "../src/hooks/useWorkspace";

test("back from a task's own chat is to the task; a helper's or an outside engine's goes back where it was", () => {
  const of = (more: Partial<Thread>) => taskTalked({ id: "th", ...more } as Thread);
  expect(of({ task_id: "t1" })).toBe("t1");
  expect(of({ about_task: "t1" })).toBe("t1");
  expect(of({ task_id: "t1", parent_id: "th_0" })).toBeUndefined();
  expect(of({ task_id: "t1", engine: "claude" as never })).toBeUndefined();
  expect(of({ from_task: "t1" })).toBeUndefined();
});
