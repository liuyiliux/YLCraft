import type { CSSProperties } from 'react'

export const canvasPageStyle: CSSProperties = {
  position: 'relative',
  height: 'calc(100vh - 104px)',
  minHeight: 700,
  overflow: 'hidden',
  borderRadius: 8,
  background: '#151411',
  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.035), 0 16px 52px rgba(0,0,0,0.2)',
}

export const canvasTopLeftStyle: CSSProperties = {
  position: 'absolute',
  left: 18,
  top: 16,
  zIndex: 12,
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  minHeight: 32,
  padding: '4px 7px',
  border: '1px solid rgba(255,255,255,0.09)',
  borderRadius: 7,
  background: 'rgba(25,23,20,0.86)',
  color: '#f2eee6',
  boxShadow: '0 12px 30px rgba(0,0,0,0.2), inset 0 1px 0 rgba(255,255,255,0.05)',
  backdropFilter: 'blur(12px)',
}

export const canvasTopRightStyle: CSSProperties = {
  position: 'absolute',
  right: 18,
  top: 16,
  zIndex: 12,
  display: 'flex',
  alignItems: 'center',
  gap: 8,
}

export const canvasIconButtonStyle: CSSProperties = {
  color: '#f2eee6',
  border: '1px solid rgba(255,255,255,0.1)',
  background: 'rgba(255,255,255,0.04)',
}

export const canvasTitleInputStyle: CSSProperties = {
  width: 180,
  color: '#f2eee6',
  fontWeight: 600,
  paddingInline: 4,
}

export const canvasSavedTextStyle: CSSProperties = {
  color: 'rgba(242,238,230,0.56)',
  fontSize: 12,
  paddingRight: 6,
}

export const canvasMetricTagStyle: CSSProperties = {
  marginInlineEnd: 0,
  borderRadius: 6,
  borderColor: 'rgba(255,255,255,0.1)',
  background: 'rgba(28,26,23,0.84)',
  color: 'rgba(242,238,230,0.82)',
  padding: '4px 10px',
}

/* 分镜统计（任务 26）：与节点数标签同款底，青色描边区分「这是分镜信息」 */
export const canvasShotStatsTagStyle: CSSProperties = {
  ...canvasMetricTagStyle,
  color: '#22d3ee',
  borderColor: 'rgba(34,211,238,0.35)',
  background: 'rgba(20,32,34,0.86)',
}

export const canvasPillButtonStyle: CSSProperties = {
  borderRadius: 7,
  borderColor: 'rgba(255,255,255,0.12)',
  background: 'rgba(28,26,23,0.84)',
  color: '#f2eee6',
  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.06)',
}

export const canvasTopActionButtonStyle: CSSProperties = {
  ...canvasIconButtonStyle,
  width: 30,
  height: 30,
  display: 'inline-grid',
  placeItems: 'center',
}

export const canvasDockStyle: CSSProperties = {
  position: 'absolute',
  left: '50%',
  bottom: 20,
  zIndex: 12,
  transform: 'translateX(-50%)',
  display: 'flex',
  alignItems: 'center',
  gap: 5,
  padding: '7px 8px',
  borderRadius: 8,
  border: '1px solid rgba(255,255,255,0.12)',
  background: 'rgba(25,23,20,0.9)',
  boxShadow: '0 14px 34px rgba(0,0,0,0.28), inset 0 1px 0 rgba(255,255,255,0.05)',
  backdropFilter: 'blur(12px)',
}

export const canvasDockButtonStyle: CSSProperties = {
  width: 32,
  height: 32,
  color: '#f2eee6',
  borderRadius: 6,
  display: 'inline-grid',
  placeItems: 'center',
}

export const canvasDockDividerStyle: CSSProperties = {
  width: 1,
  height: 22,
  margin: '0 4px',
  background: 'rgba(255,255,255,0.14)',
}

export const canvasWorkspaceStyle: CSSProperties = {
  position: 'absolute',
  inset: 0,
  display: 'flex',
  minWidth: 0,
  overflow: 'hidden',
}

export const canvasSurfacePaneStyle: CSSProperties = {
  position: 'relative',
  minWidth: 0,
  flex: '1 1 auto',
  overflow: 'hidden',
}

export const canvasInspectorRailStyle: CSSProperties = {
  flex: '0 0 auto',
  minWidth: 0,
  alignSelf: 'stretch',
  margin: '68px 16px 16px 0',
  overflow: 'hidden',
  borderRadius: 8,
  border: '1px solid rgba(255,255,255,0.1)',
  background: 'rgba(25,23,20,0.9)',
  color: '#f2eee6',
  boxShadow: '0 14px 36px rgba(0,0,0,0.22), inset 0 1px 0 rgba(255,255,255,0.05)',
  backdropFilter: 'blur(12px)',
  transition: 'width 180ms cubic-bezier(0.16, 1, 0.3, 1)',
}

export const canvasSelectionHudStyle: CSSProperties = {
  height: '100%',
  overflow: 'auto',
  padding: 12,
}

export const canvasInspectorCollapsedStyle: CSSProperties = {
  height: '100%',
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: 10,
  padding: '8px 4px',
}

export const canvasInspectorRailButtonStyle: CSSProperties = {
  color: '#f2eee6',
  border: '1px solid rgba(255,255,255,0.1)',
  background: 'rgba(255,255,255,0.04)',
}

export const canvasInspectorStatusDotStyle: CSSProperties = {
  width: 7,
  height: 7,
  borderRadius: '50%',
  boxShadow: '0 0 0 3px rgba(255,255,255,0.05)',
}

export const canvasInspectorCollapsedLabelStyle: CSSProperties = {
  color: 'rgba(242,238,230,0.52)',
  fontSize: 10,
  lineHeight: 1,
  writingMode: 'vertical-rl',
  textOrientation: 'mixed',
  userSelect: 'none',
}

export const canvasHudHeaderStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 8,
}

export const canvasHudEyebrowStyle: CSSProperties = {
  color: 'rgba(242,238,230,0.46)',
  fontSize: 11,
}

export const canvasHudActionRowStyle: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: 6,
  paddingTop: 2,
}

export const canvasHudTitleInputStyle: CSSProperties = {
  color: '#f2eee6',
  fontSize: 16,
  fontWeight: 700,
  padding: '2px 0',
}

export const nodeHeaderIconStyle: CSSProperties = {
  width: 26,
  height: 26,
  display: 'grid',
  placeItems: 'center',
  borderRadius: 6,
  border: '1px solid rgba(255,255,255,0.11)',
  background: 'rgba(255,255,255,0.045)',
  color: 'rgba(242,238,230,0.78)',
  fontSize: 13,
}

export const nodeRolePillStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  height: 18,
  padding: '0 6px',
  borderRadius: 4,
  border: '1px solid',
  background: 'rgba(255,255,255,0.035)',
  fontSize: 9,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  letterSpacing: 0,
  textTransform: 'uppercase',
}

export const imageNodeMediaBadgeStyle: CSSProperties = {
  position: 'absolute',
  left: 8,
  top: 8,
  zIndex: 2,
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
  padding: '4px 6px',
  borderRadius: 4,
  border: '1px solid rgba(255,255,255,0.17)',
  background: 'rgba(10,12,12,0.68)',
  color: 'rgba(245,248,248,0.88)',
  fontSize: 10,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  backdropFilter: 'blur(10px)',
}

export const imageNodePortOverlayStyle: CSSProperties = {
  position: 'absolute',
  inset: 0,
  zIndex: 5,
  pointerEvents: 'none',
}

export const imageNodeEmptyPortRailStyle: CSSProperties = {
  position: 'absolute',
  inset: 0,
  zIndex: 3,
  pointerEvents: 'none',
}

export const canvasEdgePortStyle: CSSProperties = {
  position: 'absolute',
  top: '50%',
  zIndex: 4,
  width: 14,
  height: 14,
  boxSizing: 'border-box',
  borderRadius: '50%',
  border: '3px solid',
  transform: 'translateY(-50%)',
  cursor: 'crosshair',
  pointerEvents: 'auto',
  touchAction: 'none',
  transition: 'background 120ms ease, border-color 120ms ease, box-shadow 120ms ease, transform 120ms ease',
}

export const canvasEdgePortInputStyle: CSSProperties = { left: -7 }
export const canvasEdgePortOutputStyle: CSSProperties = { right: -7 }

export const canvasEdgePortLabelStyle: CSSProperties = {
  position: 'absolute',
  top: '50%',
  padding: '3px 5px',
  borderRadius: 4,
  background: 'rgba(12,13,14,0.78)',
  border: '1px solid rgba(255,255,255,0.12)',
  color: 'rgba(245,248,248,0.72)',
  fontSize: 10,
  lineHeight: 1.1,
  whiteSpace: 'nowrap',
  opacity: 0,
  pointerEvents: 'none',
  transition: 'opacity 120ms ease',
}

export const canvasEdgePortInputLabelStyle: CSSProperties = { left: 18, transform: 'translateY(-50%)' }
export const canvasEdgePortOutputLabelStyle: CSSProperties = { right: 18, transform: 'translateY(-50%)' }

export const imageNodeEmptyBodyStyle: CSSProperties = {
  minWidth: 0,
  width: '100%',
  display: 'grid',
  justifyItems: 'stretch',
  alignItems: 'center',
  alignSelf: 'stretch',
  color: 'var(--textSecondary)',
}

export const imageNodeEmptyContentStyle: CSSProperties = {
  minWidth: 0,
  width: '100%',
  display: 'grid',
  justifyItems: 'stretch',
  gap: 8,
}

export const nodeCardHeaderStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '26px minmax(0, 1fr)',
  gap: 8,
  alignItems: 'start',
  padding: '1px 0 7px 8px',
  borderLeft: '2px solid transparent',
}

export const nodeTypeTagStyle: CSSProperties = {
  marginInlineEnd: 0,
  borderRadius: 6,
  fontSize: 11,
  lineHeight: 1.35,
}

export const nodeStatusPillStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
  height: 20,
  padding: '0 7px',
  borderRadius: 5,
  border: '1px solid rgba(255,255,255,0.11)',
  background: 'rgba(255,255,255,0.04)',
  color: 'rgba(242,238,230,0.72)',
  fontSize: 11,
  lineHeight: 1,
}

export const nodeStatusDotMiniStyle: CSSProperties = {
  width: 6,
  height: 6,
  borderRadius: 999,
}

export const nodeCardTitleStyle: CSSProperties = {
  display: 'block',
  marginTop: 5,
  color: '#f2eee6',
  fontSize: 13,
  fontWeight: 700,
  lineHeight: 1.25,
}

export const nodeCardSubtitleStyle: CSSProperties = {
  display: 'block',
  marginTop: 3,
  color: 'rgba(242,238,230,0.48)',
  fontSize: 11,
  lineHeight: 1.35,
}

export const nodeCardIdStyle: CSSProperties = {
  color: 'rgba(242,238,230,0.24)',
  fontSize: 10,
  lineHeight: 1.4,
  maxWidth: 88,
  overflow: 'visible',
  whiteSpace: 'nowrap',
}

export const nodeVariableStripStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  maxWidth: 'calc(100% + 24px)',
  justifySelf: 'stretch',
  alignSelf: 'stretch',
  width: 'calc(100% + 24px)',
  minWidth: 0,
  boxSizing: 'border-box',
  gap: 4,
  marginInline: -12,
  padding: '6px 8px',
  borderRadius: 6,
  border: '1px solid rgba(255,255,255,0.08)',
  background: 'rgba(12,12,11,0.34)',
}

export const nodeVariableStripFloatingStyle: CSSProperties = {
  ...nodeVariableStripStyle,
  gridTemplateColumns: 'minmax(0, 1fr)',
  width: '100%',
  marginInline: 0,
  padding: 0,
  gap: 3,
  border: 'none',
  borderRadius: 0,
  borderTop: '1px solid rgba(255,255,255,0.14)',
  borderBottom: '1px solid rgba(255,255,255,0.14)',
  background: 'rgba(12,13,14,0.72)',
}

export const nodeVariableRowStyle: CSSProperties = {
  position: 'relative',
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  alignItems: 'center',
  width: '100%',
  minWidth: 0,
  justifySelf: 'stretch',
}

export const nodeVariablePortListStyle: CSSProperties = {
  display: 'grid',
  gap: 4,
  width: '100%',
  minWidth: 0,
  justifySelf: 'stretch',
}

export const nodeVariableDirectionStyle: CSSProperties = {
  position: 'absolute',
  left: 9,
  top: '50%',
  zIndex: 1,
  transform: 'translateY(-50%)',
  color: 'rgba(242,238,230,0.44)',
  fontSize: 9,
  fontWeight: 700,
  letterSpacing: 0,
  fontVariantNumeric: 'tabular-nums',
  pointerEvents: 'none',
}

export const nodeVariableChipWrapStyle: CSSProperties = {
  position: 'relative',
  display: 'block',
  width: '100%',
  minWidth: 0,
}

export const nodeVariableChipStyle: CSSProperties = {
  display: 'block',
  width: '100%',
  minWidth: 0,
  boxSizing: 'border-box',
  overflow: 'visible',
  whiteSpace: 'nowrap',
  padding: '2px 8px',
  borderRadius: 5,
  border: '1px solid rgba(255,255,255,0.1)',
  background: 'rgba(255,255,255,0.035)',
  fontSize: 11,
  lineHeight: 1.45,
}

export const nodeVariableDirectionOutputStyle: CSSProperties = {
  left: 'auto',
  right: 9,
}

export const nodeVariableChipContentStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) auto',
  alignItems: 'center',
  gap: 8,
  minWidth: 0,
}

export const nodeVariableLabelStyle: CSSProperties = {
  minWidth: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
}

export const nodeVariableMetaStyle: CSSProperties = {
  flex: 'none',
  color: 'rgba(242,238,230,0.42)',
  fontSize: 9,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  lineHeight: 1,
  textTransform: 'uppercase',
  whiteSpace: 'nowrap',
}

export const nodeVariableInputChipStyle: CSSProperties = {
  position: 'relative',
  paddingLeft: 34,
  cursor: 'default',
}

export const nodeVariableOutputChipStyle: CSSProperties = {
  position: 'relative',
  paddingRight: 34,
  textAlign: 'right',
  cursor: 'default',
}

export const nodeVariablePortDotStyle: CSSProperties = {
  position: 'absolute',
  top: '50%',
  zIndex: 3,
  width: 12,
  height: 12,
  borderRadius: '50%',
  border: '3px solid',
  backgroundClip: 'padding-box',
  transform: 'translateY(-50%)',
  boxSizing: 'border-box',
  cursor: 'crosshair',
  touchAction: 'none',
  transition: 'background 120ms ease, border-color 120ms ease, box-shadow 120ms ease, transform 120ms ease',
}

export const nodeVariablePanelStyle: CSSProperties = {
  padding: 10,
  borderRadius: 12,
  border: '1px solid rgba(255,255,255,0.1)',
  background: 'rgba(18,17,15,0.42)',
}

export const nodeContractSummaryStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)',
  gap: 6,
  width: '100%',
  minWidth: 0,
  padding: 7,
  borderRadius: 8,
  border: '1px solid rgba(255,255,255,0.08)',
  background: 'rgba(11,12,13,0.28)',
}

export const nodeContractSummaryCompactStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  flexWrap: 'wrap',
  gap: 6,
  width: '100%',
  minWidth: 0,
  padding: '5px 7px',
  borderRadius: 6,
  border: '1px solid rgba(255,255,255,0.075)',
  background: 'rgba(12,12,11,0.24)',
}

export const nodeContractCompactLabelStyle: CSSProperties = {
  color: 'rgba(242,238,230,0.38)',
  fontSize: 9,
  fontWeight: 800,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  letterSpacing: 0,
}

export const nodeContractCompactMetricStyle: CSSProperties = {
  color: 'rgba(242,238,230,0.7)',
  fontSize: 10,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
}

export const nodeContentSectionStyle: CSSProperties = {
  display: 'grid',
  gap: 6,
  minWidth: 0,
  paddingTop: 7,
  borderTop: '1px solid rgba(255,255,255,0.08)',
}

export const nodeContentResultSectionStyle: CSSProperties = {
  borderTopColor: 'rgba(116,198,192,0.26)',
}

export const nodeContentSectionLabelStyle: CSSProperties = {
  color: 'rgba(242,238,230,0.4)',
  fontSize: 9,
  fontWeight: 800,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  lineHeight: 1,
  letterSpacing: 0,
}

export const nodeContentSectionBodyStyle: CSSProperties = {
  display: 'grid',
  gap: 6,
  minWidth: 0,
}

export const nodeContractColumnStyle: CSSProperties = {
  display: 'grid',
  gap: 4,
  minWidth: 0,
}

export const nodeContractColumnLabelStyle: CSSProperties = {
  color: 'rgba(242,238,230,0.42)',
  fontSize: 9,
  fontWeight: 800,
  letterSpacing: 0,
  lineHeight: 1,
}

export const nodeContractBadgeStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '8px minmax(0, 1fr) auto',
  alignItems: 'center',
  gap: 5,
  minWidth: 0,
  padding: '3px 5px',
  borderRadius: 5,
  border: '1px solid',
  background: 'rgba(255,255,255,0.035)',
  fontSize: 10,
  lineHeight: 1.2,
}

export const nodeContractKindDotStyle: CSSProperties = {
  width: 7,
  height: 7,
  borderRadius: 999,
  boxShadow: '0 0 0 2px rgba(255,255,255,0.06)',
}

export const nodeContractPortLabelStyle: CSSProperties = {
  minWidth: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
}

export const nodeContractTypeLabelStyle: CSSProperties = {
  color: 'rgba(242,238,230,0.48)',
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
}

export const nodeContractStateStyle: CSSProperties = {
  gridColumn: '2 / 4',
  minWidth: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  color: 'rgba(242,238,230,0.38)',
  fontSize: 9,
}

export const workflowPlanPanelStyle: CSSProperties = {
  padding: 10,
  borderRadius: 12,
  border: '1px solid rgba(255,255,255,0.1)',
  background: 'rgba(18,17,15,0.34)',
}

export const workflowPlanHeaderStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 8,
}

export const workflowPlanListStyle: CSSProperties = {
  display: 'grid',
  gap: 5,
}

export const workflowTracePanelStyle: CSSProperties = {
  padding: 10,
  borderRadius: 12,
  border: '1px solid rgba(255,255,255,0.1)',
  background: 'rgba(18,17,15,0.5)',
}

export const workflowTraceListStyle: CSSProperties = {
  display: 'grid',
  gap: 6,
}

export const workflowTraceItemStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '20px minmax(0, 1fr) auto',
  gap: 7,
  alignItems: 'center',
  minWidth: 0,
}

export const workflowPlanItemStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '20px auto minmax(0, 1fr) auto',
  gap: 6,
  alignItems: 'center',
  minWidth: 0,
}

export const workflowPlanIndexStyle: CSSProperties = {
  width: 18,
  height: 18,
  display: 'inline-grid',
  placeItems: 'center',
  borderRadius: 999,
  background: 'rgba(255,255,255,0.06)',
  color: 'rgba(242,238,230,0.58)',
  fontSize: 11,
  fontVariantNumeric: 'tabular-nums',
}

export const inputMappingRowStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'auto minmax(0, 1fr) auto',
  gap: 6,
  alignItems: 'center',
  minWidth: 0,
}

export const inputMappingControlGridStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) minmax(116px, 0.7fr)',
  gap: 6,
  alignItems: 'center',
}

export const mediaPickerCardStyle: CSSProperties = {
  display: 'grid',
  gap: 8,
}

export const mediaPickerControlStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 6,
}

export const mediaPickerActionRowStyle: CSSProperties = {
  display: 'flex',
  justifyContent: 'flex-end',
  gap: 6,
}

export const mediaPickerPreviewStyle: CSSProperties = {
  minHeight: 68,
  display: 'grid',
  gridTemplateColumns: '62px minmax(0, 1fr)',
  gap: 8,
  alignItems: 'center',
  padding: 6,
  borderRadius: 14,
  border: '1px solid var(--yl-node-stroke, #44403c)',
  background: 'var(--yl-node-panel, rgba(12,11,10,0.42))',
}

export const mediaPickerImageStyle: CSSProperties = {
  width: 62,
  height: 54,
  display: 'block',
  objectFit: 'cover',
  borderRadius: 4,
}

export const mediaPickerKindStyle: CSSProperties = {
  width: 62,
  height: 54,
  display: 'grid',
  placeItems: 'center',
  borderRadius: 10,
  border: '1px solid var(--yl-node-stroke, #44403c)',
  background: 'var(--yl-node-fill, rgba(12,11,10,0.42))',
  color: 'var(--yl-node-muted, #9bc2ff)',
  fontSize: 10,
  fontWeight: 700,
}

export const mediaPickerMetaStyle: CSSProperties = {
  minWidth: 0,
  display: 'grid',
  gap: 4,
}

export const mediaPickerTitleStyle: CSSProperties = {
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  color: 'var(--yl-node-text, #f2eee6)',
  fontSize: 12,
}

export const mediaPickerUrlStyle: CSSProperties = {
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  color: 'var(--yl-node-faint, rgba(242,238,230,0.48))',
  fontSize: 10,
}
export const generationComposerStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  width: '100%',
  minWidth: 0,
  maxWidth: '100%',
  boxSizing: 'border-box',
  gap: 10,
}

export const generationPromptBoxStyle: CSSProperties = {
  width: '100%',
  minWidth: 0,
  maxWidth: '100%',
  boxSizing: 'border-box',
  borderRadius: 12,
  border: '1px solid rgba(255,255,255,0.12)',
  background: 'rgba(18,17,15,0.44)',
  isolation: 'isolate',
  overflow: 'hidden',
}

export const generationPromptInputStyle: CSSProperties = {
  display: 'block',
  border: 0,
  boxShadow: 'none',
  resize: 'none',
  background: 'transparent',
  color: '#f2eee6',
  minWidth: 0,
  width: '100%',
  maxWidth: '100%',
  boxSizing: 'border-box',
  overflow: 'hidden',
  padding: '10px 12px',
}

export const generationControlGridStyle: CSSProperties = {
  display: 'grid',
  width: '100%',
  minWidth: 0,
  maxWidth: '100%',
  gridTemplateColumns: 'minmax(0, 1fr) auto',
  gap: 6,
  alignItems: 'center',
  boxSizing: 'border-box',
}

export const generationModelControlStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) 88px',
  minWidth: 0,
  gap: 6,
}

export const generationSizeSelectStyle: CSSProperties = {
  width: '100%',
  minWidth: 0,
}

export const generationPromptLibraryButtonStyle: CSSProperties = {
  borderColor: 'rgba(255,255,255,0.12)',
  background: 'rgba(255,255,255,0.045)',
  color: 'rgba(242,238,230,0.86)',
  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.05)',
  whiteSpace: 'nowrap',
}

export const generationResultRailStyle: CSSProperties = {
  display: 'grid',
  gap: 6,
  minWidth: 0,
  paddingTop: 2,
}

export const generationResultRailHeaderStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 8,
  color: 'rgba(242,238,230,0.52)',
  fontSize: 10,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
}

export const generationResultGridStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
  gap: 5,
  minWidth: 0,
}

export const generationResultImageWrapStyle: CSSProperties = {
  width: '100%',
  height: 58,
  overflow: 'hidden',
  borderRadius: 6,
  border: '1px solid rgba(255,255,255,0.12)',
  background: 'rgba(12,11,10,0.44)',
}

export const generationResultImageStyle: CSSProperties = {
  width: '100%',
  height: 58,
  display: 'block',
  objectFit: 'cover',
}

export const generationResultOverflowStyle: CSSProperties = {
  minWidth: 0,
  height: 58,
  display: 'grid',
  placeItems: 'center',
  borderRadius: 6,
  border: '1px solid rgba(255,255,255,0.12)',
  background: 'rgba(255,255,255,0.045)',
  color: 'rgba(242,238,230,0.68)',
  fontSize: 12,
  fontVariantNumeric: 'tabular-nums',
}

export const generationRunActionRowStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) auto',
  gap: 6,
  minWidth: 0,
}

export const generationDirectRunButtonStyle: CSSProperties = {
  width: 34,
  height: 34,
  borderRadius: 10,
  borderColor: 'rgba(255,255,255,0.14)',
  background: 'rgba(255,255,255,0.055)',
  color: 'rgba(242,238,230,0.84)',
}

export const generationRunButtonStyle: CSSProperties = {
  width: '100%',
  height: 34,
  border: 0,
  borderRadius: 10,
  color: '#171512',
  background: 'linear-gradient(180deg, #fffaf0, #c8c1b5)',
  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.72), 0 10px 24px rgba(0,0,0,0.18)',
}

export const imageBackendPickerStyle: CSSProperties = {
  position: 'relative',
  minWidth: 0,
}

export const imageBackendPickerButtonStyle: CSSProperties = {
  width: '100%',
  minWidth: 0,
  height: 24,
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) auto',
  alignItems: 'center',
  gap: 6,
  padding: '0 8px',
  borderRadius: 7,
  border: '1px solid rgba(255,255,255,0.12)',
  background: 'rgba(255,255,255,0.045)',
  color: 'rgba(242,238,230,0.88)',
  cursor: 'pointer',
  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.05)',
}

export const imageBackendPickerLabelStyle: CSSProperties = {
  minWidth: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  textAlign: 'left',
  fontSize: 12,
  lineHeight: 1,
}

export const imageBackendPickerChevronStyle: CSSProperties = {
  color: 'rgba(242,238,230,0.54)',
  fontSize: 9,
  lineHeight: 1,
}

export const imageBackendPickerMenuStyle: CSSProperties = {
  position: 'absolute',
  zIndex: 40,
  left: 0,
  right: 0,
  top: 28,
  display: 'grid',
  gap: 4,
  maxHeight: 180,
  overflowY: 'auto',
  padding: 5,
  borderRadius: 10,
  border: '1px solid rgba(255,255,255,0.14)',
  background: 'rgba(28,26,23,0.98)',
  boxShadow: '0 18px 38px rgba(0,0,0,0.36), inset 0 1px 0 rgba(255,255,255,0.06)',
}

export const imageBackendPickerOptionStyle: CSSProperties = {
  width: '100%',
  minWidth: 0,
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  gap: 2,
  padding: '7px 8px',
  border: 0,
  borderRadius: 7,
  background: 'transparent',
  color: 'rgba(242,238,230,0.84)',
  textAlign: 'left',
  cursor: 'pointer',
}

export const imageBackendPickerOptionActiveStyle: CSSProperties = {
  background: 'rgba(232,226,216,0.16)',
  color: '#fff7e8',
}

export const imageBackendPickerModelStyle: CSSProperties = {
  minWidth: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  color: 'rgba(242,238,230,0.48)',
  fontSize: 11,
}

export const imageBackendPickerEmptyStyle: CSSProperties = {
  padding: '8px',
  color: 'rgba(242,238,230,0.48)',
  fontSize: 12,
}

export const inlineNodeEditorShellStyle: CSSProperties = {
  borderRadius: 6,
  border: '1px solid rgba(255,255,255,0.09)',
  background: 'rgba(12,12,11,0.34)',
  overflow: 'hidden',
}

export const inlineNodeTextAreaStyle: CSSProperties = {
  border: 0,
  boxShadow: 'none',
  resize: 'none',
  background: 'transparent',
  color: '#f2eee6',
  padding: '10px 11px',
  fontSize: 12,
  lineHeight: 1.55,
}

export const inlineNodeInputStyle: CSSProperties = {
  background: 'var(--yl-node-panel, rgba(255,255,255,0.05))',
  borderColor: 'var(--yl-node-stroke, rgba(255,255,255,0.12))',
  color: 'var(--yl-node-text, #f2eee6)',
}

export const inlineNodeControlGridStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) auto',
  gap: 8,
  alignItems: 'center',
}

export const inlineSearchEditorStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '90px minmax(0, 1fr) auto',
  gap: 8,
  alignItems: 'center',
}

export const nodeActionRowStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  flexWrap: 'wrap',
  gap: 6,
  paddingTop: 2,
}

export const nodePrimaryActionButtonStyle: CSSProperties = {
  borderColor: 'rgba(219,205,181,0.72)',
  color: '#fff9ed',
  background: 'rgba(184,155,111,0.22)',
  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.12)',
}

export const generationBatchHintStyle: CSSProperties = {
  color: 'rgba(242,238,230,0.5)',
  fontSize: 11,
  lineHeight: 1.45,
}

export const generationPromptGuideStyle: CSSProperties = {
  color: 'rgba(242,238,230,0.54)',
  fontSize: 11,
  lineHeight: 1.45,
}

export const generationBatchStateStyle: CSSProperties = {
  color: 'rgba(242,238,230,0.76)',
  fontSize: 11,
  fontVariantNumeric: 'tabular-nums',
}

export const generationBatchModeControlStyle: CSSProperties = {
  minWidth: 0,
  maxWidth: '100%',
  overflow: 'hidden',
}

export const generationBatchModeSelectStyle: CSSProperties = {
  width: '100%',
  minWidth: 0,
  maxWidth: '100%',
}

export const nodeSecondaryActionButtonStyle: CSSProperties = {
  borderColor: 'rgba(255,255,255,0.12)',
  background: 'rgba(255,255,255,0.045)',
  color: 'rgba(242,238,230,0.86)',
  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.05)',
}

export const nodeOutputInlineStyle: CSSProperties = {
  display: 'grid',
  gap: 6,
  padding: '8px 9px',
  borderRadius: 10,
  border: '1px solid rgba(255,255,255,0.08)',
  borderLeft: '2px solid rgba(216,201,179,0.48)',
  background: 'rgba(18,17,15,0.34)',
  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.04)',
}

export const nodeOutputInlineElevatedStyle: CSSProperties = {
  ...nodeOutputInlineStyle,
  background: 'rgba(18,17,15,0.5)',
}

export const nodeOutputStatusDotStyle: CSSProperties = {
  width: 7,
  height: 7,
  borderRadius: 999,
  boxShadow: '0 0 0 2px rgba(255,255,255,0.06)',
}

export const nodeOutputTitleStyle: CSSProperties = {
  color: '#f2eee6',
  fontSize: 12,
  fontWeight: 700,
}

export const nodeOutputTimeStyle: CSSProperties = {
  color: 'rgba(242,238,230,0.42)',
  fontSize: 11,
}

export const nodeOutputCopyButtonStyle: CSSProperties = {
  height: 22,
  paddingInline: 6,
  color: 'rgba(242,238,230,0.7)',
}

export const nodeOutputTextStyle: CSSProperties = {
  margin: 0,
  maxHeight: 110,
  overflow: 'auto',
  whiteSpace: 'pre-wrap',
  wordBreak: 'break-word',
  fontSize: 12,
  lineHeight: 1.55,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
}

export const imageProvenanceStripStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  minWidth: 0,
  width: 'fit-content',
  maxWidth: '100%',
  padding: '4px 6px',
  borderRadius: 4,
  border: '1px solid rgba(255,255,255,0.14)',
  background: 'rgba(10,12,12,0.66)',
  color: 'rgba(245,248,248,0.78)',
  fontSize: 10,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  backdropFilter: 'blur(10px)',
}

export const imageProvenanceLeadStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 4,
  color: '#d6ebe8',
  whiteSpace: 'nowrap',
}

export const imageProvenanceDetailStyle: CSSProperties = {
  minWidth: 0,
  overflow: 'visible',
  whiteSpace: 'nowrap',
  color: 'rgba(245,248,248,0.62)',
}

export const imageProvenanceAssetStyle: CSSProperties = {
  marginLeft: 'auto',
  color: '#82c99e',
  whiteSpace: 'nowrap',
}

export const imageProvenanceTransientStyle: CSSProperties = {
  marginLeft: 'auto',
  color: 'rgba(245,248,248,0.46)',
  whiteSpace: 'nowrap',
}

export const imagePromptOverlayStackStyle: CSSProperties = {
  position: 'absolute',
  left: 10,
  right: 10,
  bottom: 10,
  display: 'grid',
  gap: 6,
}

export const imagePromptReferenceBadgeStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  minWidth: 0,
  width: 'fit-content',
  maxWidth: '100%',
  padding: '5px 8px',
  borderRadius: 999,
  border: '1px solid rgba(255,255,255,0.16)',
  background: 'rgba(18,17,15,0.68)',
  color: '#fff7e8',
  fontSize: 11,
  lineHeight: 1.35,
  overflow: 'visible',
  whiteSpace: 'nowrap',
  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.08)',
  backdropFilter: 'blur(12px)',
}

export const imagePromptEditorOverlayStyle: CSSProperties = {
  borderRadius: 10,
  border: '1px solid rgba(255,255,255,0.13)',
  background: 'rgba(18,17,15,0.62)',
  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.08)',
  backdropFilter: 'blur(12px)',
  overflow: 'hidden',
}

export const imagePromptInlineTextAreaStyle: CSSProperties = {
  ...inlineNodeTextAreaStyle,
  padding: '6px 8px',
  color: '#fff7e8',
  minHeight: 30,
}
