/** 轮着显示：题组数据（data/question-groups.json）的运行时索引。纯函数。
 * hidden：真重复题，不显示；spacingPairs：长得像的题对，不在同一关/同一天同时出现。
 * 错开的依据是“搭子在不在 blocked 里”——blocked = 本关已选 + 最近做过的题
 * （state.recent 最近 80 道，约等于 4 天的量，所以同一天一定错开）。
 * 注意：错题变式/确认题是“替原题再测一次”，原题本身不在本关里，所以调用方
 * 传 blockedIds 时要把原题 id 剔掉；回溯题是新内容，blockedIds 里要含原题。 */
export function buildGroupsIndex(groups) {
  const hidden = new Set(groups?.hidden || []);
  const mates = new Map();
  for (const [a, b] of groups?.spacingPairs || []) {
    if (!a || !b || a === b || hidden.has(a) || hidden.has(b)) continue;
    if (!mates.has(a)) mates.set(a, new Set());
    if (!mates.has(b)) mates.set(b, new Set());
    mates.get(a).add(b);
    mates.get(b).add(a);
  }
  return { hidden, mates };
}

export const EMPTY_GROUPS = { hidden: new Set(), mates: new Map() };

export function isHidden(id, g) {
  return !!g?.hidden?.has(id);
}

/** 这道题的“搭子”是不是已经在 blocked 里。在，就不能再选这道。 */
export function clashes(id, g, blocked) {
  const mates = g?.mates?.get(id);
  if (!mates || !blocked) return false;
  for (const m of mates) if (blocked.has(m)) return true;
  return false;
}

export function isPickable(id, g, blocked) {
  return !isHidden(id, g) && !clashes(id, g, blocked);
}
