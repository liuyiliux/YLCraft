import { Layout, Menu, Drawer, Button, Tag, Dropdown, message } from 'antd'
import type { MenuProps } from 'antd'
import { useNavigate, useLocation, Outlet } from 'react-router-dom'
import { useState, useEffect, createContext, useContext, useMemo, useCallback, ReactNode } from 'react'
import { useTheme } from '../../constants/theme'
import ThemeToggle from '../ThemeToggle'
import {
  DashboardOutlined,
  BookOutlined,
  SettingOutlined,
  FolderOpenOutlined,
  PictureOutlined,
  PlayCircleOutlined,
  ThunderboltOutlined,
  UnorderedListOutlined,
  DatabaseOutlined,
  BranchesOutlined,
  EditOutlined,
  EnvironmentOutlined,
  FireOutlined,
  MenuOutlined,
  SearchOutlined,
  SendOutlined,
  ReadOutlined,
  KeyOutlined,
  VideoCameraOutlined,
  TeamOutlined,
  SafetyCertificateOutlined,
  FontSizeOutlined,
  LogoutOutlined,
  UserOutlined,
} from '@ant-design/icons'
import { useAuth } from '../../auth/AuthProvider'

const { Content, Header } = Layout

function navLabel(text: string, status?: '实验' | '辅助') {
  if (!status) return text
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
      <span>{text}</span>
      <Tag
        color={status === '实验' ? 'orange' : 'default'}
        style={{ marginInlineEnd: 0, fontSize: 11, lineHeight: '18px' }}
      >
        {status}
      </Tag>
    </span>
  )
}

const MAIN_NAV: MenuProps['items'] = [
  { key: '/story', icon: <BookOutlined />, label: '创作项目' },
  { key: '/assets', icon: <FolderOpenOutlined />, label: '素材库' },
  { key: '/tasks', icon: <UnorderedListOutlined />, label: '任务中心' },
]

const BOTTOM_NAV: MenuProps['items'] = [
  { key: '/accounts', icon: <KeyOutlined />, label: '账号中心' },
  { key: '/settings', icon: <SettingOutlined />, label: '设置' },
]

const menuItems: MenuProps['items'] = [
  { key: '/', icon: <DashboardOutlined />, label: navLabel('概览', '辅助') },
  ...MAIN_NAV,
  {
    key: 'g-world',
    icon: <EnvironmentOutlined />,
    label: '世界观',
    children: [
      { key: '/novel-world', icon: <FireOutlined />, label: navLabel('小说世界提取', '实验') },
      { key: '/world-map', icon: <EnvironmentOutlined />, label: navLabel('世界地图', '辅助') },
      { key: '/writing-styles', icon: <FontSizeOutlined />, label: navLabel('写作风格', '实验') },
    ],
  },
  { type: 'divider' as const },
  {
    key: 'g-creative-workspace',
    icon: <BranchesOutlined />,
    label: '创作工作台',
    children: [
      { key: '/characters', icon: <TeamOutlined />, label: '角色' },
      { key: '/previs', icon: <VideoCameraOutlined />, label: '3D 预演' },
      { key: '/canvas', icon: <BranchesOutlined />, label: '创作画布' },
    ],
  },
  {
    key: 'g-acquisition',
    icon: <SearchOutlined />,
    label: '采集与下载',
    children: [
      { key: '/crawler', label: navLabel('内容搜索', '实验') },
      { key: '/download', label: '下载' },
      { key: '/breaker', label: navLabel('爆款拆解', '实验') },
      // 博主中心已合并原「UP主分析」：一个入口覆盖 B站/抖音/小红书，
      // 搜人 → 看作品。原来两个入口功能重复，用户要在两者间来回找。
      { key: '/platform-users', label: navLabel('博主中心', '实验') },
      // 「我的数据」已合并 B站/抖音/小红书（2026-09-29）：
      // 原来 B站走 /my-data、抖音小红书走 /my-platform-data，
      // 菜单里两个同名入口（都叫"我的数据"），用户要在两者间来回找。
      // 现在统一到 /my-platform-data，B站作为其中一个平台选项。
      { key: '/my-platform-data', label: navLabel('我的数据', '实验') },
      { key: '/inspiration', label: navLabel('灵感广场', '实验') },
      { key: '/provenance-clean', icon: <SafetyCertificateOutlined />, label: '审计去水印' },
    ],
  },
  {
    key: 'g-creation',
    icon: <PictureOutlined />,
    label: 'AI 创作',
    children: [
      { key: '/image-gen', icon: <PictureOutlined />, label: 'AI 图片' },
      { key: '/motion', icon: <PlayCircleOutlined />, label: '动图工作台' },
      { key: '/puppet-motion', icon: <ThunderboltOutlined />, label: '木偶动图' },
      { key: '/multi-platform-gen', label: navLabel('多平台生图', '实验') },
      { key: '/video-gen', label: navLabel('视频生成', '实验') },
      { key: '/model-3d', label: navLabel('图生 3D', '实验') },
      { key: '/prompt-library', icon: <DatabaseOutlined />, label: 'Prompt 参考库' },
      { key: '/platform-templates', label: navLabel('平台模板', '辅助') },
      { key: '/comfyui', label: navLabel('ComfyUI', '实验') },
      { key: '/agent', label: navLabel('智能体', '实验') },
    ],
  },
  {
    key: 'g-editing',
    icon: <EditOutlined />,
    label: '编辑制作',
    children: [
      { key: '/image-editor', label: navLabel('图片编辑', '实验') },
      { key: '/clip-ops', label: navLabel('视频剪辑', '实验') },
      { key: '/clip', label: navLabel('AI 剪辑', '实验') },
      { key: '/subtitle', label: navLabel('字幕提取', '实验') },
      { key: '/bgm', label: navLabel('BGM 配乐', '实验') },
      { key: '/live2d', label: navLabel('Live2D 工厂', '实验') },
    ],
  },
  {
    key: 'g-reader',
    icon: <ReadOutlined />,
    label: '阅读中心',
    children: [
      { key: '/reader', label: navLabel('本地阅读', '辅助') },
      { key: '/novel-search', label: '小说搜索' },
      { key: '/novel-bookshelf', label: '小说书架' },
      { key: '/book-source', label: navLabel('书源管理', '辅助') },
    ],
  },
  {
    key: 'g-publishing',
    icon: <SendOutlined />,
    label: '发布运营',
    children: [
      { key: '/publish', label: navLabel('一键发布', '实验') },
    ],
  },
  { type: 'divider' as const },
  ...BOTTOM_NAV,
]

const MOBILE_BREAKPOINT = 768

function findSelectedKey(items: MenuProps['items'], pathname: string): string {
  if (!items) return '/'
  for (const item of items) {
    if (!item || !('key' in item)) continue
    const k = item.key as string
    if ('children' in item && item.children) {
      const found = findSelectedKey(item.children, pathname)
      if (found !== '/') return found
    } else if (k.startsWith('/')) {
      if (k === '/' ? pathname === '/' : pathname.startsWith(k)) return k
    }
  }
  return '/'
}

/** 全屏工作区上下文：页面可请求隐藏 AppLayout 的 Header，占满视口（不新增路由）。 */
interface FullscreenContextValue {
  fullscreen: boolean
  setFullscreen: (value: boolean) => void
  toggleFullscreen: () => void
}

const FullscreenContext = createContext<FullscreenContextValue | null>(null)

export function FullscreenProvider({ children }: { children: ReactNode }) {
  const [fullscreen, setFullscreen] = useState(false)
  const toggleFullscreen = useCallback(() => setFullscreen((value) => !value), [])
  const value = useMemo(() => ({ fullscreen, setFullscreen, toggleFullscreen }), [fullscreen, toggleFullscreen])
  return <FullscreenContext.Provider value={value}>{children}</FullscreenContext.Provider>
}

export function useFullscreenWorkspace() {
  const ctx = useContext(FullscreenContext)
  if (!ctx) {
    return { fullscreen: false, setFullscreen: () => {}, toggleFullscreen: () => {} }
  }
  return ctx
}

export default function AppLayout() {
  return (
    <FullscreenProvider>
      <AppLayoutShell />
    </FullscreenProvider>
  )
}

function AppLayoutShell() {
  const navigate = useNavigate()
  const location = useLocation()
  const { theme: THEME, themeId } = useTheme()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [isMobile, setIsMobile] = useState(window.innerWidth < MOBILE_BREAKPOINT)
  const { fullscreen, setFullscreen } = useFullscreenWorkspace()
  const { user, logout } = useAuth()

  useEffect(() => {
    const handleResize = () => {
      const mobile = window.innerWidth < MOBILE_BREAKPOINT
      setIsMobile(mobile)
      if (!mobile) setDrawerOpen(false)
    }
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [])

  const selectedKey = findSelectedKey(menuItems, location.pathname)

  // 路由切换后自动退出全屏，避免离开角色工作区后仍隐藏 Header
  useEffect(() => {
    if (fullscreen) setFullscreen(false)
  }, [location.pathname])

  const handleMenuClick: MenuProps['onClick'] = ({ key }) => {
    if (key.startsWith('/')) {
      navigate(key)
      setDrawerOpen(false)
    }
  }

  const handleLogout = async () => {
    try {
      await logout()
      navigate('/login', { replace: true })
    } catch (error) {
      message.error(error instanceof Error ? error.message : '退出登录失败')
    }
  }

  const chromeVisible = !fullscreen

  return (
    <Layout style={{ minHeight: '100vh', background: THEME.bgPage }}>
      {/* ========== Desktop Top Navigation ========== */}
      {!isMobile && chromeVisible && (
        <Header
          style={{
            background: THEME.bgCard,
            borderBottom: `1px solid ${THEME.border}`,
            height: 52,
            lineHeight: '52px',
            padding: '0 16px',
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            position: 'sticky',
            top: 0,
            zIndex: 100,
          }}
        >
          {/* Logo */}
          <div
            onClick={() => navigate('/')}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              flexShrink: 0,
              cursor: 'pointer',
              paddingRight: 8,
            }}
          >
            <FireOutlined style={{ fontSize: 20, color: THEME.coser }} />
            <span style={{ fontSize: 15, fontWeight: 700, color: THEME.textPrimary, letterSpacing: 1 }}>
              YL<span style={{ color: THEME.primary }}>Craft</span>
            </span>
          </div>

          {/* Horizontal main menu — overflow folds into ellipsis automatically */}
          <Menu
            mode="horizontal"
            theme={themeId === 'dawn' ? 'light' : 'dark'}
            selectedKeys={[selectedKey]}
            items={menuItems}
            onClick={handleMenuClick}
            style={{ flex: 1, minWidth: 0, border: 'none', background: 'transparent', lineHeight: '50px' }}
          />

          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0 }}>
            <ThemeToggle />
            <Dropdown
              menu={{ items: [{ key: 'logout', icon: <LogoutOutlined />, label: '退出登录', onClick: handleLogout }] }}
              placement="bottomRight"
            >
              <Button type="text" icon={<UserOutlined />} style={{ color: THEME.textPrimary }}>
                {user?.display_name || user?.username}
              </Button>
            </Dropdown>
            <a href="/docs" style={{ color: THEME.textSecondary, fontSize: 13 }}>文档</a>
            <a href="/api" style={{ color: THEME.textSecondary, fontSize: 13 }}>API</a>
          </div>
        </Header>
      )}

      {/*
        ========== Main Content Area ==========
        这里**不能**再写 `minHeight: 100vh`：它位于 52px 的顶栏之下，`100vh` 会把整页撑成
        `100vh + 52px`，于是**每个页面都多出 52px 的幽灵滚动**。因为顶栏是 `position: sticky`，
        页面一滚它就钉在原位不动，而上方的页面内容被滚出去——表现是"工具栏被导航栏遮住了"，
        看起来像画布太高，其实是整页被滚了 52px（滚动位置还会随热更新保留下来）。
        改为"占满剩余空间"：总高恒等于 100vh，页面不再滚动；需要内部滚动的页面由 `Content`
        的 `overflow: auto` 承担。
      */}
      <Layout style={{ flex: 1, minHeight: 0 }}>
        {/* Mobile Header */}
        {isMobile && chromeVisible && (
          <Header
            style={{
              background: THEME.bgCard,
              borderBottom: `1px solid ${THEME.border}`,
              height: 52,
              lineHeight: '52px',
              padding: '0 16px',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              position: 'sticky',
              top: 0,
              zIndex: 50,
            }}
          >
            <Button
              type="text"
              icon={<MenuOutlined style={{ color: THEME.textPrimary, fontSize: 18 }} />}
              onClick={() => setDrawerOpen(true)}
              style={{ flexShrink: 0 }}
            />
            <FireOutlined style={{ fontSize: 18, color: THEME.coser }} />
            <span style={{ fontSize: 16, fontWeight: 700, color: THEME.textPrimary }}>
              YL<span style={{ color: THEME.primary }}>Craft</span>
            </span>
          </Header>
        )}

        {/* Page Content — 锁定视口高度，页面内容在此固定容器内滚动，不再撑高 body */}
        <Content
          style={{
            padding: fullscreen ? 0 : isMobile ? 12 : 16,
            background: THEME.bgPage,
            height: fullscreen ? '100vh' : 'calc(100vh - 52px)',
            overflow: 'auto',
          }}
        >
          <Outlet />
        </Content>
      </Layout>

      {/* ========== Mobile Drawer Menu ========== */}
      <Drawer
        title={
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <FireOutlined style={{ fontSize: 20, color: THEME.coser }} />
            <span style={{ fontSize: 18, fontWeight: 700, color: THEME.textPrimary, letterSpacing: 2 }}>
              YL<span style={{ color: THEME.primary }}>Craft</span>
            </span>
          </div>
        }
        placement="left"
        onClose={() => setDrawerOpen(false)}
        open={drawerOpen}
        width={260}
        styles={{
          body: { padding: 0, background: THEME.bgCard },
          header: {
            background: THEME.bgCard,
            borderBottom: `1px solid ${THEME.border}`,
          },
        }}
      >
        <Menu
          mode="inline"
          theme={themeId === 'dawn' ? 'light' : 'dark'}
          selectedKeys={[selectedKey]}
          items={menuItems}
          onClick={handleMenuClick}
          style={{ background: 'transparent', border: 'none', marginTop: 8 }}
        />
      </Drawer>
    </Layout>
  )
}
