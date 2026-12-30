import type { Locator } from "@playwright/test";
import { expect } from "./kit.ts";

/** Measure the actual rendered rows, including the warning in place of the model icon. */
export async function expectAlignedProposal(card: Locator) {
  const geometry = await card.evaluate((root) => {
    const center = (el: Element) => {
      const box = el.getBoundingClientRect();
      return box.top + box.height / 2;
    };
    const spread = (positions: number[]) => Math.max(...positions) - Math.min(...positions);
    const rows = Array.from(root.querySelectorAll(".taskoffer__panel dd"));
    const left: number[] = [];
    const arrows: number[] = [];
    const offsets = rows.map((row) => {
      const label = row.previousElementSibling;
      const value = row.querySelector(".apx-select__value, .apx-datefield__text");
      const icon = row.querySelector(".apx-select__icon, .apx-datefield__icon");
      if (!label || !value || !icon) throw new Error(`Incomplete proposal row: ${row.textContent}`);
      const arrow = row.querySelector(".apx-select__chevron svg");
      left.push(value.getBoundingClientRect().left);
      if (arrow) arrows.push(arrow.getBoundingClientRect().left);
      return spread([center(label), center(icon), center(value), ...(arrow ? [center(arrow)] : [])]);
    });
    for (const selector of [".workoffer__head", ".taskoffer__agent", ".taskoffer__summary", ".workoffer__pref"]) {
      const group = root.querySelector(selector);
      const text = group?.querySelector(".apx-cap");
      const icon =
        selector === ".taskoffer__summary"
          ? group?.querySelector(":scope > svg")
          : group?.querySelector('[role="img"], svg');
      if (!text || !icon) throw new Error(`Missing text or icon in ${selector}`);
      offsets.push(spread([center(text), center(icon)]));
    }
    const labels = Array.from(root.querySelectorAll(".taskoffer__summary .apx-cap"));
    const clipped = labels.some((label) => {
      const text = document.createRange();
      text.selectNodeContents(label);
      const bounds = label.getBoundingClientRect();
      const line = text.getBoundingClientRect();
      return line.bottom > bounds.bottom + 1 || line.top < bounds.top - 1;
    });
    return {
      clipped,
      offsets,
      values: spread(left),
      arrows: spread(arrows),
      count: arrows.length,
      selectable: rows.filter((row) => row.querySelector(".apx-select__chevron")).length,
      overflow: root.scrollWidth - root.clientWidth,
    };
  });
  expect(geometry.clipped).toBe(false);
  expect(geometry.count).toBe(5);
  expect(geometry.overflow).toBeLessThanOrEqual(1);
  expect(Math.max(...geometry.offsets, geometry.values, geometry.arrows), JSON.stringify(geometry)).toBeLessThanOrEqual(
    1,
  );
}
