import React, { useState, useEffect, useRef, useCallback } from "react";
import { Layout, Card, Spin, Empty, Button, Tooltip } from "antd";
import {
  DatabaseOutlined,
  LinkOutlined,
  SyncOutlined,
  TableOutlined,
} from "@ant-design/icons";
import dbService from "@/services/MysqlService";
import { getConnectionById } from "@/utils/connectionLookup";
import useCommonStore from "@/store/common";
import { formatStorageSize, formatTime } from "@/utils/util";
import MonacoEditor from "@/components/MonacoEditor";
import { createStyles } from "antd-style";
import { format } from "sql-formatter";

const useStyle = createStyles(({ css }) => ({
  tableInfoCard: css`
    height: 100%;
    display: flex;
    flex-direction: column;
    .ant-card-body {
      flex: 1;
      padding: 0;
      padding-top: 1px;
      /* 让 body 内部用 flex 让 Editor 撑满,footer 固定底部 */
      display: flex;
      flex-direction: column;
      min-height: 0;
    }
  `,
  ddlEditorWrap: css`
    flex: 1;
    min-height: 0;
    padding-right: 8px;
  `,
  ddlFooter: css`
    flex: 0 0 auto;
    border-top: 1px solid #f0f0f0;
    padding: 6px 12px;
    background: #fafafa;
    font-size: 12px;
    color: var(--ant-color-text-secondary);
    display: flex;
    flex-direction: column;
    gap: 2px;
    overflow: hidden;
  `,
  /* 信息行右侧值: 过长时省略号截断,完整内容走 title 悬浮 */
  infoValue: css`
    min-width: 0;
    margin-left: 12px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-align: right;
  `,
  /* 卡片标题文本: 连接名/库名过长时同样省略 */
  cardTitleText: css`
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  `,
}));

const { Sider } = Layout;

// 信息行: 左侧 label 不换行不压缩,右侧值过长时省略号截断,悬浮 title 显示完整内容
const InfoRow: React.FC<{ label: string; value?: React.ReactNode }> = ({
  label,
  value,
}) => {
  const { styles } = useStyle();
  const text = value || "-";
  return (
    <div className="flex justify-between">
      <span style={{ flexShrink: 0 }}>{label}</span>
      <span
        className={styles.infoValue}
        title={
          typeof text === "string" || typeof text === "number"
            ? String(text)
            : undefined
        }
      >
        {text}
      </span>
    </div>
  );
};

const RightInfo: React.FC = () => {
  const { selectedDataSource, selectedDatabase, activeTab, tabs } =
    useCommonStore();
  const [serverInfo, setServerInfo] = useState<any>(null);
  const [databaseInfo, setDatabaseInfo] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [connectionInfo, setConnectionInfo] = useState<any>(null);
  const [createTableSql, setCreateTableSql] = useState<string>("");
  // 当前激活 tab 关联表的元信息(创建/修改时间/注释) —— 固定显示在 DDL 编辑器底部
  const [tableMeta, setTableMeta] = useState<{
    create_time: string | null;
    update_time: string | null;
    table_comment: string;
  } | null>(null);
  const { styles } = useStyle();

  useEffect(() => {
    if (selectedDataSource) {
      const fetchServerInfo = async () => {
        setLoading(true);
        try {
          const connection = getConnectionById(selectedDataSource);

          if (connection) {
            await dbService.initDataSource(selectedDataSource, connection);
            const info = await dbService.getServerInfo(selectedDataSource);
            setServerInfo(info);
            setConnectionInfo(connection);
          }
        } catch (error) {
          console.error("获取服务器信息失败:", error);
        } finally {
          setLoading(false);
        }
      };

      fetchServerInfo();
    } else {
      setServerInfo(null);
      setConnectionInfo(null);
    }
  }, [selectedDataSource]);

  useEffect(() => {
    if (selectedDataSource && selectedDatabase) {
      const fetchDatabaseInfo = async () => {
        setLoading(true);
        try {
          const connection = getConnectionById(selectedDataSource);
          if (connection) {
            await dbService.initDataSource(selectedDataSource, connection);
            const info = await dbService.getDatabaseInfo(
              selectedDataSource,
              selectedDatabase,
            );
            setDatabaseInfo(info);
          }
        } catch (error) {
          console.error("获取数据库信息失败:", error);
        } finally {
          setLoading(false);
        }
      };

      fetchDatabaseInfo();
    } else {
      setDatabaseInfo(null);
    }
  }, [selectedDataSource, selectedDatabase]);

  // 当前激活 tab 关联的表信息（render 时计算一次；同一 activeTab 对应同一 tab 对象，
  // 引用稳定 -> 作为 effect 依赖可避免 setTabs/setActiveTab 分两次渲染导致的重复查询）
  const activeTableInfo = (() => {
    const activeTabItem = tabs.find((tab) => tab.key === activeTab);
    if (activeTabItem && activeTabItem.tableInfo) {
      return activeTabItem.tableInfo;
    }
    return null;
  })();

  // DDL/表元信息缓存：切换 tab 回到已打开的表时命中缓存，避免重复查 SHOW CREATE TABLE/getTableInfo
  const ddlCache = useRef<
    Map<string, { sql: string; meta: typeof tableMeta; ts: number }>
  >(new Map());

  // 拉取 DDL + 表元信息；force=true 时清掉该表缓存强制重查（标题栏刷新按钮用）。
  // seq 守卫：快速切换 tab、手动刷新与 effect 并发时，只采用最后一次请求的结果
  const fetchSeq = useRef(0);
  const fetchTableDdl = useCallback(
    async (force = false) => {
      if (!activeTableInfo || activeTableInfo.isNewTable) {
        setCreateTableSql("");
        setTableMeta(null);
        setLoading(false);
        return;
      }
      const cacheKey = `${activeTableInfo.dataSourceId}:${activeTableInfo.databaseName}:${activeTableInfo.tableName}`;
      if (force) {
        ddlCache.current.delete(cacheKey);
      } else {
        const cached = ddlCache.current.get(cacheKey);
        if (cached && Date.now() - cached.ts < 5 * 60 * 1000) {
          setCreateTableSql(cached.sql);
          setTableMeta(cached.meta);
          setLoading(false);
          return;
        }
      }
      const seq = ++fetchSeq.current;
      setLoading(true);
      try {
        const connection = getConnectionById(activeTableInfo.dataSourceId);
        if (connection) {
          await dbService.initDataSource(
            activeTableInfo.dataSourceId,
            connection,
          );
          // 并发拉 DDL 和元信息(独立请求,任一失败不影响另一个)
          const [sql, meta] = await Promise.all([
            dbService
              .getCreateTableSql(
                activeTableInfo.dataSourceId,
                activeTableInfo.databaseName,
                activeTableInfo.tableName,
              )
              .catch(() => ""),
            dbService
              .getTableInfo(
                activeTableInfo.dataSourceId,
                activeTableInfo.databaseName,
                activeTableInfo.tableName,
              )
              .catch(() => null),
          ]);
          if (fetchSeq.current !== seq) return; // 已有更新的请求，丢弃本次结果
          ddlCache.current.set(cacheKey, { sql, meta, ts: Date.now() });
          setCreateTableSql(sql);
          setTableMeta(meta);
        }
      } catch (error) {
        if (fetchSeq.current !== seq) return;
        console.error("获取建表语句失败:", error);
        setCreateTableSql("");
        setTableMeta(null);
      } finally {
        if (fetchSeq.current === seq) setLoading(false);
      }
    },
    [activeTableInfo],
  );

  useEffect(() => {
    fetchTableDdl();
  }, [fetchTableDdl]);

  const shouldShowTableInfo = () => {
    return activeTableInfo !== null;
  };

  const renderTableInfo = () => {
    const tableInfo = activeTableInfo;
    if (!tableInfo) return null;

    const isNewTable = !!tableInfo.isNewTable;

    return (
      <Card
        className={styles.tableInfoCard}
        title={
          <div className="flex items-center" style={{ minWidth: 0 }}>
            <TableOutlined
              style={{ marginRight: "8px", color: "#00b96b", flexShrink: 0 }}
            />
            <span style={{ flexShrink: 0 }}>
              {tableInfo.databaseName}.{tableInfo.tableName}
            </span>
            {/* DDL 有 5 分钟缓存，表名后放刷新按钮强制重查 */}
            {!isNewTable && (
              <Tooltip title="刷新">
                <Button
                  type="text"
                  size="small"
                  icon={<SyncOutlined />}
                  loading={loading}
                  onClick={() => fetchTableDdl(true)}
                  style={{ marginLeft: 4, flexShrink: 0 }}
                />
              </Tooltip>
            )}
          </div>
        }
        variant="borderless"
        style={{ boxShadow: "none" }}
      >
        {!isNewTable && (
          <>
            <div className={styles.ddlEditorWrap}>
              <MonacoEditor
                language="mysql"
                value={
                  createTableSql
                    ? format(createTableSql, { language: "mysql" })
                    : ""
                }
                options={{
                  readOnly: true,
                  automaticLayout: true,
                  minimap: { enabled: false },
                  lineNumbers: "off",
                  folding: false,
                  scrollBeyondLastLine: false,
                  contextmenu: false,
                }}
              />
            </div>
            {tableMeta && (
              <div className={styles.ddlFooter}>
                {tableMeta.table_comment && (
                  <span style={{ wordBreak: "break-all" }}>
                    {tableMeta.table_comment}
                  </span>
                )}
                <div
                  style={{ display: "flex", flexWrap: "wrap", gap: "2px 16px" }}
                >
                  <span>
                    创建时间：{formatTime(tableMeta.create_time) || "-"}
                  </span>
                  <span>
                    修改时间：{formatTime(tableMeta.update_time) || "-"}
                  </span>
                </div>
              </div>
            )}
          </>
        )}
      </Card>
    );
  };

  const renderDatabaseInfo = () => {
    return (
      <Card
        title={
          <div className="flex items-center" style={{ minWidth: 0 }}>
            <DatabaseOutlined
              style={{ marginRight: "8px", color: "#00b96b", flexShrink: 0 }}
            />
            <span
              className={styles.cardTitleText}
              title={selectedDatabase || undefined}
            >
              {selectedDatabase}
            </span>
          </div>
        }
        variant="borderless"
        style={{ boxShadow: "none" }}
      >
        <div className="space-y-3">
          <InfoRow
            label="字符集"
            value={databaseInfo?.DEFAULT_CHARACTER_SET_NAME}
          />
          <InfoRow
            label="排序规则"
            value={databaseInfo?.DEFAULT_COLLATION_NAME}
          />
          <InfoRow
            label="数据库大小"
            value={formatStorageSize(databaseInfo?.size)}
          />
          <InfoRow
            label="创建时间"
            value={formatTime(databaseInfo?.create_time)}
          />
          <InfoRow label="数据源" value={connectionInfo?.name} />
        </div>
      </Card>
    );
  };

  const renderServerInfo = () => (
    <Card
      title={
        <div className="flex items-center" style={{ minWidth: 0 }}>
          <LinkOutlined
            style={{ marginRight: "8px", color: "#00b96b", flexShrink: 0 }}
          />
          <span
            className={styles.cardTitleText}
            title={connectionInfo?.name || undefined}
          >
            {connectionInfo?.name || "数据源信息"}
          </span>
        </div>
      }
      variant="borderless"
      style={{ boxShadow: "none" }}
    >
      <div className="space-y-3">
        <InfoRow label="服务器版本" value={serverInfo?.version} />
        <InfoRow
          label="主机"
          value={connectionInfo?.host || serverInfo?.host}
        />
        <InfoRow
          label="端口"
          value={connectionInfo?.port || serverInfo?.port}
        />
        <InfoRow
          label="用户名"
          value={connectionInfo?.user || serverInfo?.user}
        />
        <InfoRow label="客户端字符集" value="自动" />
      </div>
    </Card>
  );

  return (
    <Sider>
      {loading ? (
        <div style={{ padding: "20px", textAlign: "center" }}>
          <Spin description="加载信息..." />
        </div>
      ) : shouldShowTableInfo() ? (
        renderTableInfo()
      ) : selectedDataSource ? (
        selectedDatabase ? (
          renderDatabaseInfo()
        ) : (
          renderServerInfo()
        )
      ) : (
        <div style={{ padding: "20px", textAlign: "center" }}>
          <Empty description="请选择一个数据源" />
        </div>
      )}
    </Sider>
  );
};

export default RightInfo;
