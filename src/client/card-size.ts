// 已废弃（待删除）：手牌 / 溶液区的尺寸改回 CSS 里写死的 px，不再需要 JS 现算。
//   手牌    PC 64×90、手机 72×100   → styles.css 的 .hand-area / @media (max-width:768px)
//   溶液区  PC 80×112、手机 48×67   → styles.css 的 .solution-zone / 同一条 @media
// 物理边界不依赖这里的任何计算：physics.ts 每帧对每张牌 getBoundingClientRect() 实测。
// 本文件已无任何 import（app.ts 的调用与 data-hand-count 都已移除），可以直接删除。
export {};
