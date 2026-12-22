import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { ConfigProvider, App as AntApp } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import { ThemeProvider, useTheme } from './constants/theme'
import AppLayout from './components/layout/AppLayout'
import DashboardPage from './pages/dashboard'
import DownloadPage from './pages/download'
import BreakerPage from './pages/breaker'
import ClipLabPage from './pages/clip'
import StoryPage from './pages/story'
import CanvasPage from './pages/canvas'
import TasksPage from './pages/tasks'
import SettingsPage from './pages/settings'
import AssetsPage from './pages/assets'
import CharacterDetailPage, { CharacterWorkspaceEntry } from './pages/character-detail'
import ImageGenPage from './pages/image-gen'
import MotionPage from './pages/motion'
import VideoGenPage from './pages/video-gen'
import Model3DPage from './pages/model-3d'
import Model3DViewerPage from './pages/model3d-viewer'
import PrevisPage from './pages/previs'
import ProvenanceCleanPage from './pages/provenance-clean'
import ClipOpsPage from './pages/clip-ops'
import Live2DPage from './pages/live2d'
import PuppetMotionPage from './pages/puppet-motion'
import SubtitlePage from './pages/subtitle'
import BGMPage from './pages/bgm'
import AgentPage from './pages/agent'
import AccountsPage from './pages/accounts'
import TelegramLoginPage from './pages/telegram-login'
import PublishPage from './pages/publish'
import CrawlerPage from './pages/crawler'
import PlatformUsersPage from './pages/platform-users'
import MyPlatformDataPage from './pages/my-platform-data'
import MyDataPage from './pages/my-data'
import ComfyUIPage from './pages/comfyui'
import ImageEditorPage from './pages/image-editor'
import NovelSearchPage from './pages/novel-search'
import NovelReaderPage from './pages/novel-reader'
import NovelBookshelfPage from './pages/novel-bookshelf'
import NovelWorldPage from './pages/novel-world'
import WorldMapPage from './pages/world-map'
import WritingStylesPage from './pages/writing-styles'
import BookSourcePage from './pages/book-source'
import PlatformTemplatesPage from './pages/platform-templates'
import PromptLibraryPage from './pages/prompt-library'
import InspirationPage from './pages/inspiration'
import MultiPlatformGenPage from './pages/image-gen/MultiPlatformGen'
import PlayerPage from './pages/player'
import ReaderPage from './pages/reader'
import LoginPage from './pages/auth/LoginPage'
import { AuthProvider } from './auth/AuthProvider'
import RequireAuth from './auth/RequireAuth'

/** 包裹层：读取当前主题并传给 Ant Design ConfigProvider */
function AntdThemeWrapper({ children }: { children: React.ReactNode }) {
  const { themeDef } = useTheme()

  return (
    <ConfigProvider
      theme={{
        token: themeDef.antdToken,
        components: themeDef.antdComponents,
      }}
      locale={zhCN}
    >
      <AntApp>{children}</AntApp>
    </ConfigProvider>
  )
}

export default function App() {
  return (
    <ThemeProvider>
      <AntdThemeWrapper>
        <BrowserRouter>
          <AuthProvider>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route path="/model3d-viewer/:assetId" element={<RequireAuth><Model3DViewerPage /></RequireAuth>} />
              <Route element={<RequireAuth><AppLayout /></RequireAuth>}>
              <Route index element={<DashboardPage />} />
              <Route path="download" element={<DownloadPage />} />
              <Route path="assets" element={<AssetsPage />} />
              <Route path="asset-hub" element={<Navigate to="/assets" replace />} />
              <Route path="characters" element={<CharacterWorkspaceEntry />} />
              <Route path="characters/new" element={<CharacterDetailPage />} />
              <Route path="characters/:characterId" element={<CharacterDetailPage />} />
              <Route path="breaker" element={<BreakerPage />} />
              <Route path="clip" element={<ClipLabPage />} />
              <Route path="story" element={<StoryPage />} />
              <Route path="canvas" element={<CanvasPage />} />
              <Route path="image-gen" element={<ImageGenPage />} />
              <Route path="motion" element={<MotionPage />} />
              <Route path="multi-platform-gen" element={<MultiPlatformGenPage />} />
              <Route path="video-gen" element={<VideoGenPage />} />
              <Route path="model-3d" element={<Model3DPage />} />
              <Route path="previs" element={<PrevisPage />} />
              <Route path="provenance-clean" element={<ProvenanceCleanPage />} />
              <Route path="comfyui" element={<ComfyUIPage />} />
              <Route path="clip-ops" element={<ClipOpsPage />} />
              <Route path="live2d" element={<Live2DPage />} />
              <Route path="puppet-motion" element={<PuppetMotionPage />} />
              <Route path="subtitle" element={<SubtitlePage />} />
              <Route path="bgm" element={<BGMPage />} />
              <Route path="tasks" element={<TasksPage />} />
              <Route path="agent" element={<AgentPage />} />
              <Route path="accounts" element={<AccountsPage />} />
              {/* Telegram MTProto 登录是多步状态机（api_id/api_hash →
                  手机号 → 验证码 → 可选两步验证），与"抓一次 cookie"
                  差别太大，单独一页（2026-10-01） */}
              <Route path="telegram-login" element={<TelegramLoginPage />} />
              <Route path="publish" element={<PublishPage />} />
              <Route path="crawler" element={<CrawlerPage />} />
              <Route path="platform-users" element={<PlatformUsersPage />} />
              <Route path="my-platform-data" element={<MyPlatformDataPage />} />
              <Route path="my-data" element={<MyDataPage />} />
              <Route path="inspiration" element={<InspirationPage />} />
              <Route path="image-editor" element={<ImageEditorPage />} />
              <Route path="novel-search" element={<NovelSearchPage />} />
              <Route path="novel-bookshelf" element={<NovelBookshelfPage />} />
              <Route path="novel-world" element={<NovelWorldPage />} />
              <Route path="writing-styles" element={<WritingStylesPage />} />
              <Route path="world-map" element={<WorldMapPage />} />
              <Route path="novel-reader/:id" element={<NovelReaderPage />} />
              <Route path="reader" element={<ReaderPage />} />
              <Route path="book-source" element={<BookSourcePage />} />
              <Route path="platform-templates" element={<PlatformTemplatesPage />} />
              <Route path="prompt-library" element={<PromptLibraryPage />} />
              <Route path="player/assets/:assetId" element={<PlayerPage />} />
              <Route path="settings" element={<SettingsPage />} />
              <Route path="provider-presets" element={<Navigate to="/settings?tab=presets" replace />} />
              <Route path="*" element={<Navigate to="/" replace />} />
              </Route>
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </AuthProvider>
        </BrowserRouter>
      </AntdThemeWrapper>
    </ThemeProvider>
  )
}
