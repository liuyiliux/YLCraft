/*
 * 版本记录抽屉（任务 27）：保存当前版本 / 回到这版 / 删除，上限 12 版。
 *
 * 只负责展示与调用 canvasVersions 的存取；「回退」真正落到画布由调用方做
 * （要走 commitActiveDocument 才有 Ctrl+Z）。
 */
import { useEffect, useState } from 'react'
import { App, Button, Drawer, Empty, Popconfirm, Tooltip } from 'antd'
import { DeleteOutlined, HistoryOutlined, RollbackOutlined, SaveOutlined } from '@ant-design/icons'
import {
  CANVAS_VERSION_LIMIT,
  deleteCanvasVersion,
  formatVersionLabel,
  loadCanvasVersions,
  saveCanvasVersion,
  type CanvasVersion,
} from './canvasVersions'
import { useDialogKeyGuard } from './canvasImageEdit'
import type { CanvasDocument } from './types'

export default function CanvasVersionDrawer({
  open,
  document,
  onClose,
  onRestore,
}: {
  open: boolean
  document: CanvasDocument
  onClose: () => void
  onRestore: (version: CanvasVersion) => void
}) {
  const { message } = App.useApp()
  const [versions, setVersions] = useState<CanvasVersion[]>([])
  const [busy, setBusy] = useState(false)

  useDialogKeyGuard(open)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    void loadCanvasVersions(document.id).then((list) => {
      if (!cancelled) setVersions(list)
    })
    return () => { cancelled = true }
  }, [document.id, open])

  const handleSave = async () => {
    setBusy(true)
    try {
      setVersions(await saveCanvasVersion(document.id, document))
      message.success('已保存当前版本')
    } catch (error) {
      message.error(`保存失败：${error instanceof Error ? error.message : '浏览器存储不可用'}`)
    } finally {
      setBusy(false)
    }
  }

  const handleDelete = async (versionId: string) => {
    setBusy(true)
    try {
      setVersions(await deleteCanvasVersion(document.id, versionId))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Drawer
      title={(
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <HistoryOutlined />
          版本记录
        </span>
      )}
      open={open}
      onClose={onClose}
      width={380}
      destroyOnHidden
      extra={(
        <Button
          type="primary"
          size="small"
          icon={<SaveOutlined />}
          loading={busy}
          onClick={() => { void handleSave() }}
        >
          保存当前版本
        </Button>
      )}
    >
      <div style={{ display: 'grid', gap: 12 }} data-canvas-no-zoom>
        <div style={{ fontSize: 12, opacity: 0.6, lineHeight: 1.6 }}>
          存在本机浏览器（IndexedDB，按画布隔离），上限 {CANVAS_VERSION_LIMIT} 版，超出后自动丢最旧的一版。
          回退前会先自动备份当前画布。
        </div>

        {versions.length ? versions.map((version) => (
          <div
            key={version.id}
            data-canvas-version-item
            style={{
              display: 'grid',
              gap: 8,
              padding: '10px 12px',
              borderRadius: 10,
              border: '1px solid rgba(245,245,244,.14)',
              background: 'rgba(255,255,255,.03)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <span style={{ fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {version.label}
              </span>
              <span style={{ fontSize: 11, opacity: 0.5, flex: 'none' }}>{formatVersionLabel(version.at)}</span>
            </div>
            <div style={{ fontSize: 12, opacity: 0.65 }}>
              {version.nodeCount} 节点 / {version.connectionCount} 条连线
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Popconfirm
                title="回到这版？"
                description="当前画布会被覆盖（会先自动备份一版，也能 Ctrl+Z 撤销）。"
                okText="回退"
                cancelText="取消"
                onConfirm={() => onRestore(version)}
              >
                <Button size="small" type="text" icon={<RollbackOutlined />}>回到这版</Button>
              </Popconfirm>
              <Tooltip title="删除这个版本">
                <Button
                  size="small"
                  type="text"
                  danger
                  icon={<DeleteOutlined />}
                  disabled={busy}
                  onClick={() => { void handleDelete(version.id) }}
                />
              </Tooltip>
            </div>
          </div>
        )) : (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description="还没有版本，点右上「保存当前版本」留一版"
            style={{ marginTop: 24 }}
          />
        )}
      </div>
    </Drawer>
  )
}
