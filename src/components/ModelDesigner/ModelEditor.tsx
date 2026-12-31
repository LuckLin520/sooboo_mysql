import React, {
  forwardRef,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { Button, Input, Modal, Space, Tooltip } from "antd";
import {
  ApartmentOutlined,
  AimOutlined,
  CloudUploadOutlined,
  EditOutlined,
  FileSyncOutlined,
  FolderOpenOutlined,
  ImportOutlined,
  LinkOutlined,
  PlusOutlined,
  QuestionCircleOutlined,
  SaveOutlined,
} from "@ant-design/icons";
import ModelCanvas from "./ModelCanvas";
import TableEditModal from "./TableEditModal";
import RelationEditModal from "./RelationEditModal";
import ImportFromDbModal from "./ImportFromDbModal";
import SqlExchangeModal from "./SqlExchangeModal";
import SyncToDbModal from "./SyncToDbModal";
import ModelListModal from "./ModelListModal";
import messageService from "@/services/messageService";
import modalService from "@/services/ModalService";
import modelService from "@/services/modelService";
import useCommonStore from "@/store/common";
import { ModelDoc, ModelRelation, ModelTable } from "@/types/model";
import {
  createEmptyColumn,
  estimateTableHeight,
  genId,
  layoutModelTables,
} from "@/utils/modelSqlUtils";
import type { TableForeignKey } from "@/types/tableField";

export interface ModelEditorHandle {
  /** 保存模型（未保存过则弹命名框），返回是否保存成功 */
  save: () => Promise<boolean>;
}

export interface ModelEditorProps {
  tabKey: string;
  /** 打开已保存模型时的 id */
  modelId?: string;
  onModified: (isModified: boolean) => void;
  /** 模型重命名/首次保存后更新 Tab 标题 */
  onRename: (name: string) => void;
}

const createEmptyDoc = (): ModelDoc => ({
  id: "",
  name: "未命名模型",
  tables: [],
  relations: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
});

const ModelEditor = forwardRef<ModelEditorHandle, ModelEditorProps>(
  ({ tabKey, modelId, onModified, onRename }, ref) => {
    const [doc, setDoc] = useState<ModelDoc>(createEmptyDoc);
    const [savedId, setSavedId] = useState<string | null>(modelId || null);
    const [saving, setSaving] = useState(false);

    /** 画布显示开关（全局，仅影响当前视图，不写进模型数据） */
    const [showComment, setShowComment] = useState(false);
    const [showConstraint, setShowConstraint] = useState(false);
    /** 自动排布列间距：开启注释 / 值约束列后表更宽，间距需相应加大避免重叠 */
    const autoLayoutColWidth =
      320 + (showComment ? 170 : 0) + (showConstraint ? 140 : 0);
    const handleToggleDisplay = (key: "comment" | "constraint") => {
      if (key === "comment") setShowComment((v) => !v);
      else setShowConstraint((v) => !v);
    };

    const [tableEditTableId, setTableEditTableId] = useState<string | null>(
      null,
    );
    /** 新建表的草稿（未确认前不进画布） */
    const [newTableDraft, setNewTableDraft] = useState<ModelTable | null>(null);
    /** 新建表确认后居中定位 */
    const [focusTableId, setFocusTableId] = useState<string | null>(null);
    const [relationEdit, setRelationEdit] = useState<{
      relation: ModelRelation | null;
      fromTableId?: string;
    } | null>(null);
    const [importOpen, setImportOpen] = useState(false);
    const [sqlModal, setSqlModal] = useState<{
      open: boolean;
      mode: "export" | "import";
    }>({ open: false, mode: "export" });
    const [syncOpen, setSyncOpen] = useState(false);
    const [listOpen, setListOpen] = useState(false);
    const [nameModal, setNameModal] = useState<{
      value: string;
      title: string;
      okText: string;
    } | null>(null);
    const nameResolveRef = useRef<((name: string | null) => void) | null>(null);

    // ------------------------------------------------------------------
    // 初始化：加载已保存模型
    // ------------------------------------------------------------------
    useEffect(() => {
      if (!modelId) return;
      const model = modelService.getById(modelId);
      if (model) {
        setDoc(JSON.parse(JSON.stringify(model)));
        setSavedId(model.id);
      } else {
        messageService.error("模型不存在或已被删除");
      }
    }, [modelId]);

    // ------------------------------------------------------------------
    // 文档变更
    // ------------------------------------------------------------------
    const mutate = useCallback(
      (updater: (doc: ModelDoc) => ModelDoc) => {
        setDoc((prev) => updater(prev));
        onModified(true);
      },
      [onModified],
    );

    /** 追加导入的表（已存在的同名表静默跳过；排布到现有内容右侧） */
    const mergeImported = useCallback(
      (tables: ModelTable[], relations: ModelRelation[], notes: string[]) => {
        // 模型中已有同名表（或同一批内重名）：静默跳过，不重复导入（不重命名、不提示）
        const takenNames = new Set(doc.tables.map((t) => t.name));
        const imported = tables.filter((t) => {
          if (takenNames.has(t.name)) return false;
          takenNames.add(t.name);
          return true;
        });
        const skipped = tables.length - imported.length;
        if (imported.length === 0) {
          if (skipped > 0) messageService.info("所选表均已存在于模型中，已跳过");
          return;
        }
        // 被跳过的表相关外键一并丢弃，避免指向画布上不存在的表
        const keptIds = new Set(imported.map((t) => t.id));
        const keptRelations = relations.filter(
          (r) => keptIds.has(r.fromTableId) && keptIds.has(r.toTableId),
        );
        setDoc((prev) => {
          const next = imported.map((t) => ({ ...t }));
          // 排布到现有内容右侧
          const maxX =
            prev.tables.length > 0
              ? Math.max(...prev.tables.map((t) => t.x + 260))
              : 0;
          const startY =
            prev.tables.length > 0
              ? Math.min(...prev.tables.map((t) => t.y))
              : 40;
          layoutModelTables(next, Math.max(40, maxX + 80), startY, {
            colWidth: autoLayoutColWidth,
          });
          return {
            ...prev,
            tables: [...prev.tables, ...next],
            relations: [...prev.relations, ...keptRelations],
          };
        });
        onModified(true);
        messageService.success(
          `已导入 ${imported.length} 张表${keptRelations.length > 0 ? `、${keptRelations.length} 个外键` : ""}`,
        );
        notes.forEach((n) => messageService.warning(n));
      },
      [doc.tables, onModified, autoLayoutColWidth],
    );

    // ------------------------------------------------------------------
    // 保存
    // ------------------------------------------------------------------
    const promptName = (initial: string, title: string, okText: string) =>
      new Promise<string | null>((resolve) => {
        nameResolveRef.current = resolve;
        setNameModal({ value: initial, title, okText });
      });

    const doSave = useCallback(async (): Promise<boolean> => {
      if (saving) return false;
      setSaving(true);
      try {
        // 已保存过：直接覆盖更新
        if (savedId) {
          const updated = modelService.update(savedId, {
            name: doc.name,
            tables: doc.tables,
            relations: doc.relations,
          });
          if (!updated) {
            // 模型在列表中被删除过：重新落盘
            const reSaved = modelService.add({
              name: doc.name,
              tables: doc.tables,
              relations: doc.relations,
            });
            setSavedId(reSaved.id);
          }
          onModified(false);
          messageService.success("模型已保存");
          return true;
        }
        const name = (await promptName(doc.name, "保存模型", "保存"))?.trim();
        if (!name) return false;
        if (modelService.isNameExists(name)) {
          messageService.warning("已存在同名模型");
          return false;
        }
        const saved = modelService.add({
          name,
          tables: doc.tables,
          relations: doc.relations,
        });
        setSavedId(saved.id);
        setDoc((prev) => ({ ...prev, name }));
        onRename(name);
        onModified(false);
        messageService.success("模型已保存");
        return true;
      } finally {
        setSaving(false);
      }
    }, [doc, savedId, saving, onModified, onRename]);

    // 重命名模型（已保存的直接更新持久化数据）
    const handleRenameModel = async () => {
      const name = (await promptName(doc.name, "重命名模型", "确定"))?.trim();
      if (!name || name === doc.name) return;
      if (modelService.isNameExists(name, savedId || undefined)) {
        messageService.warning("已存在同名模型");
        return;
      }
      setDoc((prev) => ({ ...prev, name }));
      if (savedId) modelService.update(savedId, { name });
      onRename(name);
      onModified(true);
      messageService.success("已重命名");
    };

    // 暴露给 MainContent：关闭 Tab 未保存提示的「保存」按钮
    React.useImperativeHandle(ref, () => ({ save: () => doSave() }), [doSave]);

    // Ctrl+S（仅当前激活的模型 Tab 响应）
    const saveRef = useRef(doSave);
    saveRef.current = doSave;
    useEffect(() => {
      const handler = (e: KeyboardEvent) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
          if (useCommonStore.getState().activeTab !== tabKey) return;
          e.preventDefault();
          saveRef.current();
        }
      };
      window.addEventListener("keydown", handler);
      return () => window.removeEventListener("keydown", handler);
    }, [tabKey]);

    // ------------------------------------------------------------------
    // 画布操作回调
    // ------------------------------------------------------------------
    const uniqueTableName = (base: string): string => {
      const names = new Set(doc.tables.map((t) => t.name));
      if (!names.has(base)) return base;
      let i = 1;
      while (names.has(`${base}_${i}`)) i++;
      return `${base}_${i}`;
    };

    /** 新表落点：现有内容下方 */
    const nextTablePosition = (): { x: number; y: number } => {
      if (doc.tables.length === 0) return { x: 40, y: 40 };
      const maxY = Math.max(
        ...doc.tables.map((t) => t.y + estimateTableHeight(t.columns.length)),
      );
      return { x: 40, y: maxY + 60 };
    };

    /** 新建表草稿（确认前不进画布） */
    const buildDraftTable = (x?: number, y?: number): ModelTable => {
      const pos = x != null && y != null ? { x, y } : nextTablePosition();
      return {
        id: genId("tbl"),
        name: uniqueTableName("new_table"),
        comment: "",
        engine: "InnoDB",
        charset: "utf8mb4",
        collation: "utf8mb4_general_ci",
        x: pos.x,
        y: pos.y,
        columns: [
          {
            ...createEmptyColumn(1),
            name: "id",
            type: "bigint",
            length: "20",
            unsigned: true,
            notNull: true,
            autoIncrement: true,
            isPrimaryKey: true,
            primaryKeyOrder: 1,
          },
        ],
        indexes: [],
      };
    };

    const handleCreateTable = (x: number, y: number) => {
      setTableEditTableId(null);
      setNewTableDraft(buildDraftTable(x, y));
    };

    const handleToolbarCreateTable = () => {
      setTableEditTableId(null);
      setNewTableDraft(buildDraftTable());
    };

    const handleTableMove = (tableId: string, x: number, y: number) => {
      mutate((prev) => ({
        ...prev,
        tables: prev.tables.map((t) => (t.id === tableId ? { ...t, x, y } : t)),
      }));
    };

    /** 表宽调整提交（width 为 undefined 时恢复自适应） */
    const handleTableResize = (tableId: string, width: number | undefined) => {
      mutate((prev) => ({
        ...prev,
        tables: prev.tables.map((t) =>
          t.id === tableId ? { ...t, width } : t,
        ),
      }));
    };

    const handleCommitTable = (
      table: ModelTable,
      foreignKeys?: TableForeignKey[],
    ): string | void => {
      // 同名校验
      if (doc.tables.some((t) => t.name === table.name && t.id !== table.id)) {
        return `模型中已存在同名表「${table.name}」`;
      }
      const isNew = !doc.tables.some((t) => t.id === table.id);
      setDoc((prev) => {
        if (isNew) {
          // 新建表：追加表；若带外键（草稿保存时允许画布外编辑了外键，指向已存在的表），一并落盘
          const rels = (foreignKeys || [])
            .map((fk) => {
              const toTable = prev.tables.find((t) => t.name === fk.refTable);
              return {
                id: fk.id,
                name: fk.name || undefined,
                fromTableId: table.id,
                fromColumns: fk.columns,
                toTableId: toTable?.id || "",
                toColumns: fk.refColumns,
                onDelete: fk.onDelete,
                onUpdate: fk.onUpdate,
              };
            })
            .filter((r) => r.toTableId);
          return {
            ...prev,
            tables: [...prev.tables, table],
            relations: [...prev.relations, ...rels],
          };
        }
        // 列改名/表改名时同步外键引用
        const old = prev.tables.find((t) => t.id === table.id);
        const nameMap = new Map<string, string>();
        if (old) {
          for (const oc of old.columns) {
            const nc = table.columns.find((c) => c.id === oc.id);
            if (nc && nc.name !== oc.name) nameMap.set(oc.name, nc.name);
          }
        }
        const mapNames = (names: string[]) =>
          names.map((n) => nameMap.get(n) || n);
        // 外键同步规则：本表作为子表的外键以弹窗提交结果【全量替换】（新增/修改/删除均以此为准）；
        // 本表作为父表的关系保留，仅做本表列改名映射。
        const submittedFks = foreignKeys || [];
        const fkToRelation = (fk: TableForeignKey): ModelRelation | null => {
          // 引用表按表名匹配当前文档中的表（含本表自引用；本表以提交后的新名匹配，
          // 兼容弹窗内改表名时外键还引用旧名的情况）
          const toTable =
            prev.tables.find((t) => t.name === fk.refTable) ||
            (fk.refTable === old?.name
              ? prev.tables.find((t) => t.id === table.id)
              : undefined);
          if (!toTable) return null;
          return {
            id: fk.id,
            name: fk.name || undefined,
            fromTableId: table.id,
            fromColumns: fk.columns,
            toTableId: toTable.id,
            toColumns: fk.refColumns,
            onDelete: fk.onDelete,
            onUpdate: fk.onUpdate,
          };
        };
        return {
          ...prev,
          tables: prev.tables.map((t) => (t.id === table.id ? table : t)),
          relations: [
            // 本表做父表的关系保留，仅做本表列改名映射
            ...prev.relations
              .filter((r) => r.fromTableId !== table.id)
              .map((r) =>
                r.toTableId === table.id
                  ? { ...r, toColumns: mapNames(r.toColumns) }
                  : r,
              ),
            // 本表做子表的外键：全量替换为弹窗提交结果
            ...(submittedFks
              .map(fkToRelation)
              .filter(Boolean) as ModelRelation[]),
          ],
        };
      });
      onModified(true);
      setTableEditTableId(null);
      setNewTableDraft(null);
      // 新建表确认后画布居中定位
      if (isNew) setFocusTableId(table.id);
    };

    const handleDeleteTable = (tableId: string) => {
      const table = doc.tables.find((t) => t.id === tableId);
      modalService.confirm({
        title: "确认删除",
        content: `确定从模型中删除表「${table?.name || ""}」吗？相关外键关系将一并移除。`,
        okText: "删除",
        okType: "danger",
        cancelText: "取消",
        onOk: () => {
          mutate((prev) => ({
            ...prev,
            tables: prev.tables.filter((t) => t.id !== tableId),
            relations: prev.relations.filter(
              (r) => r.fromTableId !== tableId && r.toTableId !== tableId,
            ),
          }));
        },
      });
    };

    const handleCopyTable = (tableId: string) => {
      const table = doc.tables.find((t) => t.id === tableId);
      if (!table) return;
      const copy: ModelTable = {
        ...JSON.parse(JSON.stringify(table)),
        id: genId("tbl"),
        name: uniqueTableName(table.name),
        x: table.x + 40,
        y: table.y + 40,
        columns: table.columns.map((c) => ({ ...c, id: genId("col") })),
        indexes: table.indexes.map((ix) => ({ ...ix, id: genId("idx") })),
      };
      mutate((prev) => ({ ...prev, tables: [...prev.tables, copy] }));
      messageService.success(`已复制为「${copy.name}」`);
    };

    const handleTogglePrimaryKey = (tableId: string, columnId: string) => {
      mutate((prev) => ({
        ...prev,
        tables: prev.tables.map((t) =>
          t.id !== tableId
            ? t
            : {
                ...t,
                columns: t.columns.map((c) =>
                  c.id === columnId
                    ? { ...c, isPrimaryKey: !c.isPrimaryKey }
                    : c,
                ),
              },
        ),
      }));
    };

    const handleDeleteColumn = (tableId: string, columnId: string) => {
      const table = doc.tables.find((t) => t.id === tableId);
      const col = table?.columns.find((c) => c.id === columnId);
      if (!table || !col) return;
      modalService.confirm({
        title: "确认删除列",
        content: `确定删除「${table.name}」的列「${col.name}」吗？相关索引与外键中的该列也会被移除。`,
        okText: "删除",
        okType: "danger",
        cancelText: "取消",
        onOk: () => {
          mutate((prev) => ({
            ...prev,
            tables: prev.tables.map((t) =>
              t.id !== tableId
                ? t
                : {
                    ...t,
                    columns: t.columns.filter((c) => c.id !== columnId),
                    indexes: t.indexes.map((ix) => ({
                      ...ix,
                      columns: ix.columns.filter((cn) => cn !== col.name),
                    })),
                  },
            ),
            relations: prev.relations.filter(
              (r) =>
                !(
                  (r.fromTableId === tableId &&
                    r.fromColumns.includes(col.name)) ||
                  (r.toTableId === tableId && r.toColumns.includes(col.name))
                ),
            ),
          }));
        },
      });
    };

    const handleAutoLayout = () => {
      if (doc.tables.length === 0) return;
      mutate((prev) => {
        const tables = prev.tables.map((t) => ({ ...t }));
        layoutModelTables(tables, 40, 40, { colWidth: autoLayoutColWidth });
        return { ...prev, tables };
      });
    };

    const handleCommitRelation = (relation: ModelRelation) => {
      setDoc((prev) => {
        const exists = prev.relations.some((r) => r.id === relation.id);
        return {
          ...prev,
          relations: exists
            ? prev.relations.map((r) => (r.id === relation.id ? relation : r))
            : [...prev.relations, relation],
        };
      });
      onModified(true);
      setRelationEdit(null);
    };

    const handleDeleteRelation = (relationId: string) => {
      mutate((prev) => ({
        ...prev,
        relations: prev.relations.filter((r) => r.id !== relationId),
      }));
    };

    const handleOpenModel = (model: ModelDoc) => {
      // 当前是"未保存的空白模型"则原地加载，否则新开 Tab
      const pristine = !savedId && !doc.tables.length;
      if (pristine) {
        setDoc(JSON.parse(JSON.stringify(model)));
        setSavedId(model.id);
        onRename(model.name);
        onModified(false);
      } else {
        useCommonStore.getState().setSelectedModelId(model.id);
        useCommonStore.getState().setOpenNewModelTab(true);
      }
    };

    const editingTable = tableEditTableId
      ? doc.tables.find((t) => t.id === tableEditTableId) || null
      : newTableDraft;

    return (
      <div className="flex h-full flex-col overflow-hidden">
        {/* 工具栏 */}
        <div className="flex flex-wrap items-center gap-1 border-b border-[#e5e7eb] bg-[#fafafa] px-3 py-1.5">
          <Space size={4} wrap>
            <Button
              size="small"
              type="primary"
              icon={<PlusOutlined />}
              onClick={handleToolbarCreateTable}
            >
              新建表
            </Button>
            <Button
              size="small"
              icon={<ImportOutlined />}
              onClick={() => setImportOpen(true)}
            >
              导入表
            </Button>
            <Button
              size="small"
              icon={<LinkOutlined />}
              disabled={doc.tables.length < 2}
              onClick={() => setRelationEdit({ relation: null })}
            >
              添加外键
            </Button>
            <Button
              size="small"
              icon={<AimOutlined />}
              onClick={handleAutoLayout}
              disabled={doc.tables.length === 0}
            >
              自动排列
            </Button>
          </Space>
          <span className="mx-2 h-4 w-px bg-[#e5e7eb]" />
          <Space size={4} wrap>
            <Button
              size="small"
              icon={<SaveOutlined />}
              loading={saving}
              onClick={() => doSave()}
            >
              保存
            </Button>
            <Button
              size="small"
              icon={<EditOutlined />}
              onClick={handleRenameModel}
            >
              重命名
            </Button>
            <Button
              size="small"
              icon={<FolderOpenOutlined />}
              onClick={() => setListOpen(true)}
            >
              打开
            </Button>
          </Space>
          <span className="mx-2 h-4 w-px bg-[#e5e7eb]" />
          <Space size={4} wrap>
            <Button
              size="small"
              icon={<ApartmentOutlined />}
              onClick={() => setSqlModal({ open: true, mode: "export" })}
              disabled={doc.tables.length === 0}
            >
              导出 SQL
            </Button>
            <Button
              size="small"
              icon={<FileSyncOutlined />}
              onClick={() => setSqlModal({ open: true, mode: "import" })}
            >
              导入 SQL
            </Button>
            <Button
              size="small"
              type="primary"
              ghost
              icon={<CloudUploadOutlined />}
              onClick={() => setSyncOpen(true)}
              disabled={doc.tables.length === 0}
            >
              同步到数据库
            </Button>
          </Space>
          <span className="ml-auto flex items-center">
            <Tooltip
              placement="bottomRight"
              title={
                <div style={{ color: "rgba(255, 255, 255, 0.85)" }}>
                  框选多选 · Ctrl+点击多选 · 空格+拖动画布 ·
                  Ctrl+滚轮缩放 · 双击表编辑 · 拖右边框调宽 ·
                  右键更多操作
                </div>
              }
            >
              <QuestionCircleOutlined
                style={{ color: "#8c8c8c", cursor: "help", fontSize: 14 }}
              />
            </Tooltip>
          </span>
        </div>

        {/* 画布 */}
        <div className="min-h-0 flex-1">
          <ModelCanvas
            doc={doc}
            onTableMove={handleTableMove}
            onTableResize={handleTableResize}
            onEditTable={(tableId) => {
              setNewTableDraft(null);
              setTableEditTableId(tableId);
            }}
            onCreateTable={handleCreateTable}
            onImportFromDb={() => setImportOpen(true)}
            onAutoLayout={handleAutoLayout}
            onAddRelation={(tableId) =>
              setRelationEdit({ relation: null, fromTableId: tableId })
            }
            onEditRelation={(relationId) =>
              setRelationEdit({
                relation:
                  doc.relations.find((r) => r.id === relationId) || null,
              })
            }
            onDeleteRelation={handleDeleteRelation}
            onDeleteTable={handleDeleteTable}
            onCopyTable={handleCopyTable}
            onTogglePrimaryKey={handleTogglePrimaryKey}
            onDeleteColumn={handleDeleteColumn}
            showComment={showComment}
            showConstraint={showConstraint}
            onToggleDisplay={handleToggleDisplay}
            focusTableId={focusTableId}
            onFocusHandled={() => setFocusTableId(null)}
          />
        </div>

        {/* 表结构编辑（已有表编辑 / 新建表草稿） */}
        <TableEditModal
          open={!!editingTable}
          table={editingTable}
          isNew={!!newTableDraft}
          doc={doc}
          onCancel={() => {
            setTableEditTableId(null);
            setNewTableDraft(null);
          }}
          onOk={handleCommitTable}
        />

        {/* 外键编辑 */}
        <RelationEditModal
          open={!!relationEdit}
          doc={doc}
          relation={relationEdit?.relation || null}
          defaultFromTableId={relationEdit?.fromTableId}
          onCancel={() => setRelationEdit(null)}
          onOk={handleCommitRelation}
        />

        {/* 从数据源导入 */}
        <ImportFromDbModal
          open={importOpen}
          onCancel={() => setImportOpen(false)}
          onImport={mergeImported}
        />

        {/* SQL 导出 / 导入 */}
        <SqlExchangeModal
          open={sqlModal.open}
          mode={sqlModal.mode}
          doc={doc}
          onCancel={() => setSqlModal({ open: false, mode: sqlModal.mode })}
          onImport={mergeImported}
        />

        {/* 同步到数据库 */}
        <SyncToDbModal
          open={syncOpen}
          doc={doc}
          onCancel={() => setSyncOpen(false)}
        />

        {/* 模型列表 */}
        <ModelListModal
          open={listOpen}
          onCancel={() => setListOpen(false)}
          onOpenModel={handleOpenModel}
        />

        {/* 保存/重命名命名 */}
        <Modal
          title={nameModal?.title}
          open={!!nameModal}
          onOk={() => {
            const value = nameModal?.value.trim();
            nameResolveRef.current?.(value || null);
            setNameModal(null);
          }}
          onCancel={() => {
            nameResolveRef.current?.(null);
            setNameModal(null);
          }}
          okText={nameModal?.okText}
          cancelText="取消"
          destroyOnHidden
        >
          <Input
            value={nameModal?.value || ""}
            placeholder="请输入模型名称"
            autoFocus
            onChange={(e) =>
              setNameModal((prev) =>
                prev ? { ...prev, value: e.target.value } : prev,
              )
            }
            onPressEnter={() => {
              const value = nameModal?.value.trim();
              nameResolveRef.current?.(value || null);
              setNameModal(null);
            }}
          />
        </Modal>
      </div>
    );
  },
);

export default ModelEditor;
