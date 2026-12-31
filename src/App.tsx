import "./App.css";
import { useEffect, useState } from "react";
import { ConfigProvider, Layout, App as AntApp, ThemeConfig } from "antd";
import Header from "./components/Header";
import Toolbar from "./components/Toolbar";
import LeftMenu from "./components/LeftMenu";
import MainContent from "./components/MainContent";
import RightInfo from "./components/RightInfo";
import Footer from "./components/Footer";
import DraggableContainer from "./components/DraggableContainer";
import { initMessageService } from "./services/messageService";
import { initModalService } from "./services/ModalService";
import useMessage from "antd/es/message/useMessage";
import zhCN from "antd/es/locale/zh_CN";
import useModal from "antd/es/modal/useModal";
import settingsService from "./services/settingsService";
import { initLocalData, syncCloudData } from "./services/userScope";
import useUserStore from "./store/user";
import AuthModal from "./components/Auth/AuthModal";
import ProUpgradeModal from "./components/Pro/ProUpgradeModal";
import CloseBehaviorModal from "./components/CloseBehaviorModal";
import { useAutoUpdater } from "@/hooks/useAutoUpdater";

function App() {
  const [messageApi, messageHolder] = useMessage({
    top: "20vh",
    duration: 3,
    maxCount: 3,
  });
  const [modalApi, modalHolder] = useModal();
  const [settingsLoaded, setSettingsLoaded] = useState(false);

  // 无感自动更新：监听主进程更新事件，下载完成后弹轻提示
  useAutoUpdater();

  const theme: ThemeConfig = {
    token: {
      colorPrimary: "#00b96b",
      borderRadius: 2,
    },
  };

  // 初始化全局服务
  useEffect(() => {
    initMessageService(messageApi);
    initModalService(modalApi);
  }, [messageApi, modalApi]);

  // 监听主进程窗口聚焦事件（主进程已做 1 分钟节流），刷新用户信息以更新 Pro 状态
  useEffect(() => {
    const unsubscribe = window.ipcRenderer.on("app:focusRefreshUser", () => {
      if (useUserStore.getState().isLoggedIn()) {
        useUserStore.getState().refreshUserInfo();
      }
    });
    return () => {
      unsubscribe?.();
    };
  }, []);

  // 初始化：本地数据整机共享（启动加载一次）→ 确定登录态 → 拉取云端数据
  // 任何一步失败（断网/接口异常）都不能阻塞主界面渲染，兜底在 finally
  useEffect(() => {
    (async () => {
      try {
        await initLocalData();
        await useUserStore.getState().initAuth();
        const user = useUserStore.getState().user;
        // Pro 状态获取失败（fetchFailed）时云端同步没有意义，按登出处理只清缓存，避免无谓的请求等待
        const email =
          user && !user.plan.fetchFailed ? user.email : null;
        await syncCloudData(email);
      } catch (error) {
        console.error("启动初始化/云端同步失败:", error);
      } finally {
        setSettingsLoaded(true);
      }
    })();
  }, []);

  // 本地数据加载完成：通知主进程关闭 splash、显示主窗口（等一帧让 React 完成主内容渲染）
  useEffect(() => {
    if (!settingsLoaded) return;
    const raf = requestAnimationFrame(() => {
      window.ipcRenderer.send("app:rendererReady");
    });
    return () => cancelAnimationFrame(raf);
  }, [settingsLoaded]);

  return (
    <ConfigProvider componentSize="small" theme={theme} locale={zhCN}>
      <AntApp>
        {messageHolder}
        {modalHolder}
        <AuthModal />
        <ProUpgradeModal />
        <CloseBehaviorModal />
        <Layout style={{ height: "100vh" }}>
          {/* 顶部菜单栏 */}
          <Header />

          <Layout>
            {/* 工具栏 */}
            <Toolbar />

            {settingsLoaded && (
              <Layout>
                {/* 左侧导航栏 */}
                <DraggableContainer
                  initialSize={settingsService.get("leftMenuWidth") || 250}
                  defaultSize={250}
                  direction="right"
                  maxSize="25%"
                  onSizeChange={(size) =>
                    settingsService.set("leftMenuWidth", size)
                  }
                >
                  <LeftMenu />
                </DraggableContainer>

                {/* 右侧主内容区 */}
                <Layout style={{ flex: 1, minWidth: 0 }}>
                  <MainContent />
                </Layout>

                {/* 右侧信息面板 */}
                <DraggableContainer
                  initialSize={settingsService.get("rightInfoWidth") || 250}
                  defaultSize={250}
                  direction="left"
                  maxSize="70%"
                  onSizeChange={(size) =>
                    settingsService.set("rightInfoWidth", size)
                  }
                >
                  <RightInfo />
                </DraggableContainer>
              </Layout>
            )}

            {/* 底部状态栏 */}
            <Footer />
          </Layout>
        </Layout>
      </AntApp>
    </ConfigProvider>
  );
}

export default App;
