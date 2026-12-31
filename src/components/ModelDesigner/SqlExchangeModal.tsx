import React, { useMemo, useState } from "react";
import { Alert, Button, Space, Tag } from "antd";
import ResizableModal from "@/components/ResizableModal/ResizableModal";
import MonacoEditor from "@/components/MonacoEditor";
import messageService from "@/services/messageService";
import { ModelDoc, ModelRelation, ModelTable } from "@/types/model";
import { generateModelSql, parseSqlToModel } from "@/utils/modelSqlUtils";

export interface SqlExchangeModalProps {
  open: boolean;
  mode: "export" | "import";
  doc: ModelDoc;
  onCancel: () => void;
  /** 导入确认（tables 坐标未排布，由调用方追加位置） */
  onImport: (
    tables: ModelTable[],
    relations: ModelRelation[],
    notes: string[],
  ) => void;
}

const SqlExchangeModal: React.FC<SqlExchangeModalProps> = ({
  open,
  mode,
  doc,
  onCancel,
  onImport,
}) => {
  const [sqlText, setSqlText] = useState("");
  const [imported, setImported] = useState<{
    tables: ModelTable[];
    relations: ModelRelation[];
    notes: string[];
  } | null>(null);

  const exportSql = useMemo(
    () => (mode === "export" ? generateModelSql(doc) : ""),
    [mode, doc],
  );

  const handleParse = () => {
    if (!sqlText.trim()) {
      messageService.warning("请先粘贴 SQL");
      return;
    }
    const result = parseSqlToModel(sqlText);
    if (!result) {
      messageService.error("未解析到有效的 CREATE TABLE 语句");
      return;
    }
    setImported(result);
  };

  const handleConfirmImport = () => {
    if (!imported) return;
    onImport(imported.tables, imported.relations, imported.notes);
    setImported(null);
    setSqlText("");
  };

  const handleClose = () => {
    setImported(null);
    setSqlText("");
    onCancel();
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(exportSql);
      messageService.success("已复制到剪贴板");
    } catch {
      messageService.error("复制失败，请手动选择复制");
    }
  };

  return (
    <ResizableModal
      title={mode === "export" ? "导出 SQL" : "导入 SQL"}
      open={open}
      onCancel={handleClose}
      width={820}
      footer={
        <Space>
          <Button onClick={handleClose}>关闭</Button>
          {mode === "export" ? (
            <Button type="primary" onClick={handleCopy} disabled={!exportSql}>
              复制全部
            </Button>
          ) : imported ? (
            <Button type="primary" onClick={handleConfirmImport}>
              导入 {imported.tables.length} 张表
              {imported.relations.length > 0
                ? ` + ${imported.relations.length} 个外键`
                : ""}
            </Button>
          ) : (
            <Button type="primary" onClick={handleParse}>
              解析 SQL
            </Button>
          )}
        </Space>
      }
    >
      <div className="flex h-full flex-col gap-3">
        {mode === "export" ? (
          <>
            <div className="flex items-center gap-2 text-xs text-[#595959]">
              <Tag color="green">{doc.tables.length} 张表</Tag>
              <Tag color="blue">{doc.relations.length} 个外键</Tag>
              <span>外键以独立 ALTER 语句追加，建表顺序无关</span>
            </div>
            <div className="border border-[#e8e8e8]" style={{ height: 420 }}>
              <MonacoEditor
                language="mysql"
                value={exportSql}
                options={{
                  readOnly: true,
                  automaticLayout: true,
                  minimap: { enabled: false },
                  folding: false,
                  scrollBeyondLastLine: false,
                  contextmenu: false,
                  fontSize: 12,
                }}
              />
            </div>
          </>
        ) : (
          <>
            {imported ? (
              <>
                <Alert
                  type="success"
                  message={`解析成功：${imported.tables.length} 张表、${imported.relations.length} 个外键`}
                  description={
                    imported.notes.length > 0
                      ? imported.notes.join("；")
                      : undefined
                  }
                />
                <div className="border border-[#e8e8e8]" style={{ height: 360 }}>
                  <MonacoEditor
                    language="mysql"
                    value={sqlText}
                    options={{
                      readOnly: true,
                      automaticLayout: true,
                      minimap: { enabled: false },
                      folding: false,
                      scrollBeyondLastLine: false,
                      contextmenu: false,
                      fontSize: 12,
                    }}
                  />
                </div>
              </>
            ) : (
              <>
                <div className="text-xs text-[#595959]">
                  粘贴包含 CREATE TABLE 的 SQL
                </div>
                <div className="border border-[#e8e8e8]" style={{ height: 420 }}>
                  <MonacoEditor
                    language="mysql"
                    value={sqlText}
                    onChange={(value) => setSqlText(value ?? "")}
                    options={{
                      automaticLayout: true,
                      minimap: { enabled: false },
                      folding: false,
                      scrollBeyondLastLine: false,
                      fontSize: 12,
                      wordWrap: "on",
                      placeholder:
                        "CREATE TABLE `user` (\n  `id` bigint unsigned NOT NULL AUTO_INCREMENT,\n  ...\n  PRIMARY KEY (`id`)\n) ENGINE=InnoDB;",
                    }}
                  />
                </div>
              </>
            )}
          </>
        )}
      </div>
    </ResizableModal>
  );
};

export default SqlExchangeModal;
