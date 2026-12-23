/**
 * Live2D 拆层 manifest 的坐标归一化工具。
 */

export type NormBox = [number, number, number, number]

/**
 * 眼睛子层的 bbox 换算到整画布坐标。
 *
 * 约定：manifest 里所有层的 bbox 都是整画布归一化坐标。
 * 阶段 1 落盘的老 manifest 把子层 bbox 写成了「相对眼睛裁切区的 0~1」，
 * 前端直接当画布坐标用会让果冻眼绕画布中心缩放（眨眼时眼睛乱跑）。
 * 这里做兼容：子层 bbox 落在整眼 bbox 内 → 已是画布坐标；否则按相对坐标换算。
 */
export function normalizeSublayerBox(
  subBox: NormBox | undefined,
  parentBox: NormBox | undefined,
): NormBox {
  const parent: NormBox = parentBox || [0, 0, 1, 1]
  if (!subBox) return parent
  const [px0, py0, px1, py1] = parent
  const [sx0, sy0, sx1, sy1] = subBox
  const insideParent = sx0 >= px0 - 1e-3 && sy0 >= py0 - 1e-3
    && sx1 <= px1 + 1e-3 && sy1 <= py1 + 1e-3
  if (insideParent) return subBox
  return [
    px0 + sx0 * (px1 - px0),
    py0 + sy0 * (py1 - py0),
    px0 + sx1 * (px1 - px0),
    py0 + sy1 * (py1 - py0),
  ]
}
