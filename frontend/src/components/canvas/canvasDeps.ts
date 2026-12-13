/* 画布模块的公共依赖片段。
   7 个 ctx 里 message / 文档 / patch / 选中反复出现，抽到这里各声明一次；
   各模块只 extends 自己真正用到的片段，避免 53 个字段里三成是重复。 */
import type { MutableRefObject } from 'react'
import type { CanvasDocument } from './types'

export interface CanvasRunMessage {
  success: (content: any) => void
  warning: (content: any) => void
  error: (content: any) => void
  info: (content: any) => void
  loading: (content: any) => void
  destroy: (key: string) => void
}

export type CanvasMessageDep = {
  message: CanvasRunMessage
}

export type CanvasDocumentDep = {
  activeDocument: CanvasDocument | undefined
  activeDocumentRef: MutableRefObject<CanvasDocument | undefined>
}

export type CanvasPatchActiveDep = {
  patchActiveDocument: (patch: Partial<CanvasDocument>, options?: { history?: boolean }) => void
}

export type CanvasPatchMetadataDep = {
  patchNodeMetadata: (nodeId: string, patch: Record<string, unknown>, options?: { history?: boolean }) => void
}

export type CanvasSelectionDep = {
  setSelectedNodeIds: (ids: string[]) => void
}
