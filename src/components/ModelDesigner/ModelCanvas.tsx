import React, { useCallback, useEffect, useRef, useState } from "react";
import { Button, Menu } from "antd";
import type { MenuProps } from "antd";
import {
  PlusOutlined,
  ImportOutlined,
  LayoutOutlined,
  EditOutlined,
  DeleteOutlined,
  CopyOutlined,
  LinkOutlined,
  KeyOutlined,
  CheckOutlined,
  ZoomInOutlined,
  ZoomOutOutlined,
  AimOutlined,
} from "@ant-design/icons";
import { ModelDoc, ModelIndex } from "@/types/model";

/** 画布字体（与 measureText 的字体保持一致） */
const FONT_UI = '"Segoe UI", "Microsoft YaHei", sans-serif';
const FONT_MONO = "Consolas, monospace";
/** 绘制规格（与 modelSqlUtils.estimateTableHeight 保持一致） */
const HEADER_H = 24;
const ROW_H = 24;
/** 行内列内边距与列间距（名称 | 类型 | 注释 | 值约束 四列共用一套定位） */
const COL_PAD_L = 10;
const COL_PAD_R = 8;
const COL_GAP = 12;
/** 同一列内相邻片段（如 NOT NULL 与 DEFAULT）的间距 */
const SUB_GAP = 8;
/** 注释列 / 值约束列宽度上限：超长一律省略号，避免表被撑得过宽 */
const MAX_COMMENT_COL_W = 70;
const MAX_CONSTRAINT_COL_W = 156;
const MIN_TABLE_W = 200;
/** 手动调宽上限（模型坐标） */
const MAX_TABLE_W = 800;
const TABLE_PAD = 2;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 3;
/** 右边缘调宽热区（屏幕像素） */
const RESIZE_TOL = 6;
/** 选中/非选中配色：非选中深灰、选中品牌绿，边框粗细不变仅变色 */
const HEADER_COLOR = "#595959";
const HEADER_COLOR_SELECTED = "#007a48";
const BORDER_COLOR_SELECTED = "#007a48";
/** 外键连线与 FK 标记颜色（标记颜色与连线一致） */
export const RELATION_COLOR = "#8c9196";
/** 索引徽标基色：单列普通索引蓝、单列唯一索引橙 */
const INDEX_COLOR_NORMAL = "#1677ff";
const INDEX_COLOR_UNIQUE = "#fa8c16";
/** 联合索引分组配色：组间互不相同，且与 FK/主键/单列索引色系区分，每组一色 */
const COMPOSITE_INDEX_COLORS = [
  "#eb2f96",
  "#13c2c2",
  "#7cb305",
  "#f5222d",
  "#2f54eb",
  "#8c5a2b",
  "#42566e",
];

interface IndexBadgeDef {
  label: string;
  color: string;
  boxW: number;
  advance: number;
}

/**
 * 列的索引徽标：单列索引用固定色（IDX 蓝 / UIDX 橙）；
 * 联合索引（含联合唯一）每组独立取色，直观识别同组列。
 * 主键列同样显示其所在的二级索引徽标（钥匙只代表主键本身）。
 */
const columnIndexBadges = (
  col: { name: string; isPrimaryKey: boolean },
  indexes: ModelIndex[],
): IndexBadgeDef[] => {
  const badges: IndexBadgeDef[] = [];
  const singles = indexes.filter(
    (ix) => ix.columns.length <= 1 && ix.columns.includes(col.name),
  );
  if (singles.some((ix) => !ix.unique))
    badges.push({
      label: "IDX",
      color: INDEX_COLOR_NORMAL,
      boxW: 26,
      advance: 32,
    });
  if (singles.some((ix) => ix.unique))
    badges.push({
      label: "UIDX",
      color: INDEX_COLOR_UNIQUE,
      boxW: 32,
      advance: 38,
    });
  const composites = indexes.filter((ix) => ix.columns.length > 1);
  composites.forEach((ix, gi) => {
    if (!ix.columns.includes(col.name)) return;
    const boxW = ix.unique ? 32 : 26;
    badges.push({
      label: ix.unique ? "UIDX" : "IDX",
      color: COMPOSITE_INDEX_COLORS[gi % COMPOSITE_INDEX_COLORS.length],
      boxW,
      advance: boxW + 6,
    });
  });
  return badges;
};
/** 主键钥匙图标（antd KeyOutlined 的 SVG path，与公共组件主键钥匙一致） */
const KEY_ICON_PATH = new Path2D(
  "M608 112c-167.9 0-304 136.1-304 304 0 70.3 23.9 135 63.9 186.5l-41.1 41.1-62.3-62.3a8.15 8.15 0 00-11.4 0l-39.8 39.8a8.15 8.15 0 000 11.4l62.3 62.3-44.9 44.9-62.3-62.3a8.15 8.15 0 00-11.4 0l-39.8 39.8a8.15 8.15 0 000 11.4l62.3 62.3-65.3 65.3a8.03 8.03 0 000 11.3l42.3 42.3c3.1 3.1 8.2 3.1 11.3 0l253.6-253.6A304.06 304.06 0 00608 720c167.9 0 304-136.1 304-304S775.9 112 608 112zm161.2 465.2C726.2 620.3 668.9 644 608 644c-60.9 0-118.2-23.7-161.2-66.8-43.1-43-66.8-100.3-66.8-161.2 0-60.9 23.7-118.2 66.8-161.2 43-43.1 100.3-66.8 161.2-66.8 60.9 0 118.2 23.7 161.2 66.8 43.1 43 66.8 100.3 66.8 161.2 0 60.9-23.7 118.2-66.8 161.2z",
);
const KEY_ICON_COLOR = "#ddb500ff";

export interface ModelCanvasProps {
  doc: ModelDoc;
  onTableMove: (tableId: string, x: number, y: number) => void;
  /** 表宽调整提交（width 为 undefined 时恢复自适应） */
  onTableResize: (tableId: string, width: number | undefined) => void;
  onEditTable: (tableId: string) => void;
  onCreateTable: (x: number, y: number) => void;
  onImportFromDb: () => void;
  onAutoLayout: () => void;
  onAddRelation: (tableId: string) => void;
  onEditRelation: (relationId: string) => void;
  onDeleteRelation: (relationId: string) => void;
  onDeleteTable: (tableId: string) => void;
  onCopyTable: (tableId: string) => void;
  onTogglePrimaryKey: (tableId: string, columnId: string) => void;
  onDeleteColumn: (tableId: string, columnId: string) => void;
  /** 显示字段注释与表注释（全局开关，由表头右键菜单切换） */
  showComment: boolean;
  /** 显示列的值约束：NULL / NOT NULL 与默认值（全局开关） */
  showConstraint: boolean;
  /** 切换显示开关（右键菜单用） */
  onToggleDisplay: (key: "comment" | "constraint") => void;
  /** 请求将指定表居中显示（新建表后定位用），处理完成后由 onFocusHandled 清除 */
  focusTableId?: string | null;
  onFocusHandled?: () => void;
}

interface TableLayout {
  x: number;
  y: number;
  w: number;
  h: number;
  /** 名称列宽（含主键钥匙 / 序号 / FK 与索引徽标等列名前内容） */
  nameColW: number;
  /** 类型列宽 */
  typeColW: number;
  /** 注释列宽（未开启「显示注释」时为 0） */
  commentColW: number;
}

type Selection =
  | { type: "table"; id: string }
  | { type: "relation"; id: string }
  | null;

/** 表多选集合（Ctrl+点击追加/移除；画布制图类工具通用交互） */
type TableSelection = Set<string>;

type HitTarget =
  | { kind: "table"; tableId: string; columnId?: string }
  | { kind: "relation"; relationId: string }
  | { kind: "empty" };

/**
 * 画布上被省略号截断的文本所占矩形（模型坐标）。
 * 绘制时登记，鼠标悬停命中则用原生 title 提示完整内容。
 */
interface TextRegion {
  text: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** 列显示文本：varchar(255) / decimal(10,2)（unsigned 不展示） */
const columnTypeText = (col: {
  type: string;
  length: string;
  decimal: string;
}): string => {
  let s = col.type;
  if (col.length) s += `(${col.length}${col.decimal ? `,${col.decimal}` : ""})`;
  return s;
};

/** 同一列内依次左对齐排布的片段（各自超宽省略） */
interface TextSegment {
  text: string;
  font: string;
  color: string;
}

/**
 * 值约束列内容：NULL / NOT NULL + 默认值（两段同列，颜色区分）。
 * 依赖「显示值约束」开关，关闭时该列不占位。
 */
const columnConstraintSegments = (col: {
  notNull: boolean;
  defaultValue: string;
}): TextSegment[] => {
  const segs: TextSegment[] = [
    {
      text: col.notNull ? "NOT NULL" : "NULL",
      font: `10px ${FONT_MONO}`,
      color: col.notNull ? "#595959" : "#bfbfbf",
    },
  ];
  if (col.defaultValue) {
    segs.push({
      text: `DEFAULT ${col.defaultValue}`,
      font: `10px ${FONT_MONO}`,
      color: "#8c8c8c",
    });
  }
  return segs;
};

/** 列名前内容宽度（主键钥匙 + 复合主键序号 + FK / 索引徽标），与绘制时的 nameX 前进量一致 */
const columnLeadWidth = (
  ctx: CanvasRenderingContext2D,
  col: { isPrimaryKey: boolean; primaryKeyOrder?: number },
  pkCount: number,
  hasFk: boolean,
  badges: IndexBadgeDef[],
): number => {
  let w = 0;
  if (col.isPrimaryKey) {
    w += 13;
    const orderText =
      pkCount > 1 && col.primaryKeyOrder ? String(col.primaryKeyOrder) : "";
    if (orderText) {
      ctx.font = "bold 10px sans-serif";
      w += 2 + ctx.measureText(orderText).width;
    }
    w += 8;
  }
  if (hasFk) w += 24;
  for (const b of badges) w += b.advance;
  return w;
};

/** 片段总宽（含间距），用于列宽自适应 */
const segmentsWidth = (
  ctx: CanvasRenderingContext2D,
  segs: TextSegment[],
): number =>
  segs.reduce((sum, s, i) => {
    ctx.font = s.font;
    return sum + ctx.measureText(s.text).width + (i > 0 ? SUB_GAP : 0);
  }, 0);

/** canvas 文本省略：超宽时截断加 …（对齐 DOM text-overflow: ellipsis） */
const ellipsize = (
  ctx: CanvasRenderingContext2D,
  text: string,
  maxW: number,
): string => {
  if (maxW <= 0) return "";
  if (ctx.measureText(text).width <= maxW) return text;
  const ELLIPSIS = "…";
  if (ctx.measureText(ELLIPSIS).width >= maxW) return "";
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(text.slice(0, mid) + ELLIPSIS).width <= maxW) lo = mid;
    else hi = mid - 1;
  }
  return text.slice(0, lo) + ELLIPSIS;
};

/**
 * 事件是否来自文本输入区域（输入框 / 文本域 / contenteditable / Monaco 编辑器内部）。
 * Monaco 在支持 EditContext 的 Chromium 上用普通 div（.native-edit-context）而非 textarea 承载输入，
 * 所以除表单元素外还需按 .monaco-editor 容器兜底判断，否则空格会被画布的"按住空格平移"拦截。
 */
const isTypingTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false;
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement
  )
    return true;
  if (target.isContentEditable) return true;
  return !!target.closest(".monaco-editor");
};

const ModelCanvas: React.FC<ModelCanvasProps> = ({
  doc,
  onTableMove,
  onTableResize,
  onEditTable,
  onCreateTable,
  onImportFromDb,
  onAutoLayout,
  onAddRelation,
  onEditRelation,
  onDeleteRelation,
  onDeleteTable,
  onCopyTable,
  onTogglePrimaryKey,
  onDeleteColumn,
  showComment,
  showConstraint,
  onToggleDisplay,
  focusTableId,
  onFocusHandled,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const layoutRef = useRef<Map<string, TableLayout>>(new Map());
  /** 本次绘制中被截断的文本矩形（模型坐标），供悬停提示 */
  const textRegionsRef = useRef<TextRegion[]>([]);

  const [size, setSize] = useState({ w: 0, h: 0 });
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [selection, setSelection] = useState<Selection>(null);
  /** Ctrl 多选的表 id 集合 */
  const [selectedTableIds, setSelectedTableIds] = useState<TableSelection>(
    new Set(),
  );
  /** 空格键按下状态（按住空格 + 拖拽 = 平移画布，制图工具通用交互） */
  const [spacePressed, setSpacePressed] = useState(false);
  const [hover, setHover] = useState<HitTarget | null>(null);
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    items: MenuProps["items"];
  } | null>(null);

  // 拖拽 / 平移 / 框选进行中（不写回 doc，mouseup 才提交，避免拖动期间高频重渲整棵树）。
  // ref 镜像读取（社区共识方案：窗口级监听只挂一次，实时状态一律经 useRef 读取，
  // 避免依赖变化反复摘挂监听器导致的陈旧闭包/漏事件）。
  const dragRef = useRef<{
    mode: "table" | "pan" | "marquee";
    tableIds?: string[];
    startScreen: { x: number; y: number };
    orig: { x: number; y: number };
    /** 多选拖动时各表起点 */ origList: { id: string; x: number; y: number }[];
    origPan: { x: number; y: number };
    moved: boolean;
    /** 框选是否叠加到已有选择（Shift 按住所致） */
    marqueeAdditive?: boolean;
  } | null>(null);
  const [dragInfo, setDragInfo] = useState<{
    tableIds: string[];
    dx: number;
    dy: number;
  } | null>(null);
  const [panInfo, setPanInfo] = useState<{ dx: number; dy: number } | null>(
    null,
  );
  /** 框选矩形（屏幕坐标，拖动中实时展示） */
  const [marquee, setMarquee] = useState<{
    x0: number;
    y0: number;
    x1: number;
    y1: number;
  } | null>(null);
  /** 拖拽模式（按下瞬间即设置，用于光标样式；松开清空） */
  const [dragMode, setDragMode] = useState<
    "table" | "pan" | "marquee" | "resize" | null
  >(null);
  /** 右边缘调宽预览（拖动中实时展示，mouseup 才提交写回 doc） */
  const [resizeInfo, setResizeInfo] = useState<{
    id: string;
    w: number;
  } | null>(null);
  /** 悬停在某表右边缘（调宽热区） */
  const [hoverEdge, setHoverEdge] = useState<string | null>(null);
  const resizeRef = useRef<{
    id: string;
    startScreenX: number;
    startW: number;
  } | null>(null);

  // ------------------------------------------------------------------
  // 尺寸自适应
  // ------------------------------------------------------------------
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0].contentRect;
      setSize({ w: rect.width, h: rect.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // ------------------------------------------------------------------
  // 布局计算（绘制与命中检测共用）
  // ------------------------------------------------------------------
  const computeLayout = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    const map = new Map<string, TableLayout>();
    // 外键列集合（用于预留 FK 徽标宽度）
    const fkCols = new Set<string>();
    for (const rel of doc.relations) {
      rel.fromColumns.forEach((cn) => fkCols.add(`${rel.fromTableId}:${cn}`));
    }
    for (const t of doc.tables) {
      const pkCount = t.columns.filter((c) => c.isPrimaryKey).length;
      let w = MIN_TABLE_W;
      // 行内列宽（各列取本表列中的最大值，保证列对齐）
      let nameColW = 0;
      let typeColW = 0;
      let commentColW = 0;
      let constraintColW = 0;
      if (ctx) {
        // 表头：表名（显示注释时与表注释并排，两者都留出空间）
        ctx.font = `bold 12px ${FONT_UI}`;
        const headerNameW = ctx.measureText(t.name).width;
        let headerW = headerNameW + COL_PAD_L + COL_PAD_R + 6;
        if (showComment && t.comment) {
          ctx.font = `11px ${FONT_UI}`;
          headerW =
            headerNameW +
            ctx.measureText(t.comment).width +
            COL_PAD_L +
            COL_PAD_R +
            14;
        }
        w = Math.max(w, headerW);
        for (const col of t.columns) {
          const lead = columnLeadWidth(
            ctx,
            col,
            pkCount,
            fkCols.has(`${t.id}:${col.name}`),
            columnIndexBadges(col, t.indexes),
          );
          ctx.font = `12px ${FONT_UI}`;
          nameColW = Math.max(nameColW, lead + ctx.measureText(col.name).width);
          ctx.font = `11px ${FONT_MONO}`;
          typeColW = Math.max(
            typeColW,
            ctx.measureText(columnTypeText(col)).width,
          );
          if (showComment && col.comment) {
            ctx.font = `11px ${FONT_UI}`;
            commentColW = Math.max(
              commentColW,
              ctx.measureText(col.comment).width,
            );
          }
          if (showConstraint) {
            constraintColW = Math.max(
              constraintColW,
              segmentsWidth(ctx, columnConstraintSegments(col)),
            );
          }
        }
        ctx.font = `12px ${FONT_UI}`;
      }
      commentColW = Math.min(commentColW, MAX_COMMENT_COL_W);
      constraintColW = Math.min(constraintColW, MAX_CONSTRAINT_COL_W);
      // 名称 | 类型 必占位；注释 / 值约束仅在对应开关开启时占位
      w = Math.max(w, COL_PAD_L + nameColW + COL_GAP + typeColW + COL_PAD_R);
      if (showComment) w += COL_GAP + commentColW;
      if (showConstraint) w += COL_GAP + constraintColW;
      w = Math.min(w, 640);
      // 手动调整过宽度的表：固定宽度（钳制范围兜底，兼容旧数据）
      if (t.width != null)
        w = Math.min(MAX_TABLE_W, Math.max(MIN_TABLE_W, t.width));
      map.set(t.id, {
        x: t.x,
        y: t.y,
        w,
        h: HEADER_H + t.columns.length * ROW_H + TABLE_PAD,
        nameColW,
        typeColW,
        commentColW,
      });
    }
    layoutRef.current = map;
  }, [doc, showComment, showConstraint]);

  // ------------------------------------------------------------------
  // 绘制
  // ------------------------------------------------------------------
  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || size.w === 0) return;
    const dpr = window.devicePixelRatio || 1;
    if (
      canvas.width !== Math.round(size.w * dpr) ||
      canvas.height !== Math.round(size.h * dpr)
    ) {
      canvas.width = Math.round(size.w * dpr);
      canvas.height = Math.round(size.h * dpr);
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    computeLayout();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.w, size.h);
    ctx.fillStyle = "#f7f8fa";
    ctx.fillRect(0, 0, size.w, size.h);

    // 视口变换（缩放平移全部走 canvas transform，不使用 DOM 缩放）
    const curPan = panInfo
      ? { x: pan.x + panInfo.dx, y: pan.y + panInfo.dy }
      : pan;
    ctx.translate(curPan.x, curPan.y);
    ctx.scale(zoom, zoom);

    const fontName = FONT_UI;

    // 外键列集合（用于 FK 角标着色）
    const fkColumns = new Set<string>();
    for (const rel of doc.relations) {
      rel.fromColumns.forEach((cn) =>
        fkColumns.add(`${rel.fromTableId}:${cn}`),
      );
    }

    // ---- 关系连线 ----
    for (const rel of doc.relations) {
      const fromLayout = layoutRef.current.get(rel.fromTableId);
      const toLayout = layoutRef.current.get(rel.toTableId);
      const fromTable = doc.tables.find((t) => t.id === rel.fromTableId);
      const toTable = doc.tables.find((t) => t.id === rel.toTableId);
      if (!fromLayout || !toLayout || !fromTable || !toTable) continue;

      const fromIdx = Math.max(
        0,
        fromTable.columns.findIndex((c) => c.name === rel.fromColumns[0]),
      );
      const toIdx = Math.max(
        0,
        toTable.columns.findIndex((c) => c.name === rel.toColumns[0]),
      );
      const fromY = fromLayout.y + HEADER_H + fromIdx * ROW_H + ROW_H / 2;
      const toY = toLayout.y + HEADER_H + toIdx * ROW_H + ROW_H / 2;
      const fromCenter = fromLayout.x + fromLayout.w / 2;
      const toCenter = toLayout.x + toLayout.w / 2;
      const fromRight = fromCenter <= toCenter;
      const x1 = fromRight ? fromLayout.x + fromLayout.w : fromLayout.x;
      const x2 = fromRight ? toLayout.x : toLayout.x + toLayout.w;
      const cp = Math.min(160, Math.max(40, Math.abs(x2 - x1) / 2));
      const cpSign = fromRight ? 1 : -1;

      const isSel = selection?.type === "relation" && selection.id === rel.id;
      const isHover = hover?.kind === "relation" && hover.relationId === rel.id;
      ctx.strokeStyle =
        isSel || isHover ? HEADER_COLOR_SELECTED : RELATION_COLOR;
      ctx.lineWidth = isSel ? 2.5 : 1.5;
      ctx.beginPath();
      ctx.moveTo(x1, fromY);
      ctx.bezierCurveTo(
        x1 + cpSign * cp,
        fromY,
        x2 - cpSign * cp,
        toY,
        x2,
        toY,
      );
      ctx.stroke();

      // 端点标记：父表端实心圆，子表端空心圆
      ctx.fillStyle = ctx.strokeStyle;
      ctx.beginPath();
      ctx.arc(x2, toY, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x1, fromY, 3, 0, Math.PI * 2);
      ctx.stroke();
    }

    // ---- 表 ----
    // 被省略号截断的文本（名称/类型/注释/值约束/表名/表注释）登记到临时数组，
    // 绘制结束后交给 textRegionsRef，供鼠标悬停时用原生 title 提示完整内容
    const textRegions: TextRegion[] = [];
    for (const t of doc.tables) {
      const layout = layoutRef.current.get(t.id);
      if (!layout) continue;
      const pkCount = t.columns.filter((c) => c.isPrimaryKey).length;
      const dragging = !!dragInfo && dragInfo.tableIds.includes(t.id);
      const dx = dragging ? dragInfo.dx : 0;
      const dy = dragging ? dragInfo.dy : 0;
      const x = layout.x + dx;
      const y = layout.y + dy;
      // 生效宽度：调宽预览优先。写回 layout，让连线与命中检测实时跟随；
      // 下一帧 computeLayout 会按 doc 重算，不会形成反馈循环
      const tw = resizeInfo && resizeInfo.id === t.id ? resizeInfo.w : layout.w;
      if (tw !== layout.w) layout.w = tw;
      const isSel =
        selectedTableIds.has(t.id) ||
        (selection?.type === "table" && selection.id === t.id);
      const isHover = hover?.kind === "table" && hover.tableId === t.id;

      // 表体
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.roundRect(x, y, tw, layout.h, [4, 4, 2, 2]);
      ctx.fill();
      // 表头
      ctx.fillStyle = isSel ? HEADER_COLOR_SELECTED : HEADER_COLOR;
      ctx.beginPath();
      ctx.roundRect(x, y, tw, HEADER_H, [4, 4, 0, 0]);
      ctx.fill();
      // 边框（粗细不变，选中时仅变色）
      ctx.strokeStyle = isSel
        ? BORDER_COLOR_SELECTED
        : isHover
          ? "#69b799"
          : "#d9d9d9";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(x, y, tw, layout.h, [4, 4, 2, 2]);
      ctx.stroke();

      // 表头文字（超长省略号，对齐 DOM text-overflow）；
      // 显示注释时表注释并排在表名后，表名优先（最多占表头 60%），剩余宽度给注释
      ctx.fillStyle = "#ffffff";
      ctx.font = `bold 12px ${fontName}`;
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";
      const tableComment = showComment ? t.comment : "";
      const headerNameMax = tableComment ? Math.max(40, tw * 0.6) : tw - 20;
      const headerNameShown = ellipsize(ctx, t.name, headerNameMax);
      ctx.fillText(headerNameShown, x + 10, y + HEADER_H / 2 + 1);
      if (ctx.measureText(t.name).width > headerNameMax) {
        textRegions.push({
          text: t.name,
          x0: x + 10,
          y0: y,
          x1: x + 10 + headerNameMax,
          y1: y + HEADER_H,
        });
      }
      if (tableComment) {
        const tableCommentX =
          x + 10 + ctx.measureText(headerNameShown).width + 6;
        const tableCommentAvail = x + tw - 10 - tableCommentX;
        if (tableCommentAvail >= 16) {
          ctx.font = `11px ${fontName}`;
          ctx.fillStyle = "rgba(255, 255, 255, 0.72)";
          ctx.fillText(
            ellipsize(ctx, tableComment, tableCommentAvail),
            tableCommentX,
            y + HEADER_H / 2 + 1,
          );
          if (ctx.measureText(tableComment).width > tableCommentAvail) {
            textRegions.push({
              text: tableComment,
              x0: tableCommentX,
              y0: y,
              x1: x + tw - 10,
              y1: y + HEADER_H,
            });
          }
        }
      }

      // 行内列定位：名称 | 类型 | 注释 | 值约束（未开启的列不占位）。
      // 名称列按本表最宽项定宽，类型/注释列顺次排布，最后一个启用列吸收剩余宽度。
      // 列起点按内容计算，与手动宽度无关，故每个列右边界都要钳制在表格内，
      // 否则表被拖窄后靠后的列会画到右边框外面
      const rowLeft = x + COL_PAD_L;
      const rowRight = x + tw - COL_PAD_R;
      const clampColRight = (v: number) =>
        Math.max(rowLeft, Math.min(rowRight, v));
      const nameColRight = clampColRight(rowLeft + layout.nameColW);
      const typeX = rowLeft + layout.nameColW + COL_GAP;
      const commentX = typeX + layout.typeColW + COL_GAP;
      const constraintX = showComment
        ? commentX + layout.commentColW + COL_GAP
        : commentX;
      const typeColRight = clampColRight(
        showComment
          ? commentX - COL_GAP
          : showConstraint
            ? constraintX - COL_GAP
            : rowRight,
      );
      const commentColRight = clampColRight(
        showConstraint ? constraintX - COL_GAP : rowRight,
      );

      // 列
      t.columns.forEach((col, i) => {
        const rowY = y + HEADER_H + i * ROW_H;
        if (i > 0) {
          ctx.strokeStyle = "#f0f0f0";
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x + 1, rowY);
          ctx.lineTo(x + tw - 1, rowY);
          ctx.stroke();
        }
        const midY = rowY + ROW_H / 2;
        // 主键：钥匙图标 + 复合主键序号（与公共组件字段表格一致）；
        // 外键 FK 徽标：主键列同样标记（追加在钥匙后）
        let nameX = rowLeft;
        if (col.isPrimaryKey) {
          const iconSize = 13;
          ctx.save();
          ctx.fillStyle = KEY_ICON_COLOR;
          ctx.translate(nameX, midY - iconSize / 2);
          const s = iconSize / 896;
          ctx.scale(s, s);
          ctx.translate(-64, -64);
          ctx.fill(KEY_ICON_PATH);
          ctx.restore();
          nameX += iconSize;
          // 复合主键才显示序号，单主键省略
          const orderText =
            pkCount > 1 && col.primaryKeyOrder
              ? String(col.primaryKeyOrder)
              : "";
          if (orderText) {
            ctx.fillStyle = KEY_ICON_COLOR;
            ctx.font = "bold 10px sans-serif";
            ctx.textAlign = "left";
            ctx.fillText(orderText, nameX + 2, midY + 1);
            nameX += 2 + ctx.measureText(orderText).width;
          }
          nameX += 8;
        }
        // 徽标绘制（FK / 索引共用：描边徽标 + 居中文字，绘制后 nameX 前进）。
        // 边框固定 1 个物理像素：画布已按 dpr × zoom 缩放，除以它才能保持细边框；
        // 文字不加粗，避免小字号下看起来过重
        const drawMiniBadge = (
          color: string,
          label: string,
          boxW: number,
          advance: number,
        ) => {
          ctx.strokeStyle = color;
          ctx.lineWidth = 1 / (dpr * zoom);
          ctx.beginPath();
          ctx.roundRect(nameX, midY - 7, boxW, 13, 2);
          ctx.stroke();
          ctx.fillStyle = color;
          ctx.font = "9px sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(label, nameX + boxW / 2, midY + 1);
          ctx.textAlign = "left";
          nameX += advance;
        };
        if (fkColumns.has(`${t.id}:${col.name}`))
          drawMiniBadge(RELATION_COLOR, "FK", 18, 24);
        // 索引徽标：单列 IDX 蓝 / UIDX 橙；联合索引按组取色
        for (const b of columnIndexBadges(col, t.indexes))
          drawMiniBadge(b.color, b.label, b.boxW, b.advance);
        // 名称列（超长省略号，不换行；截断则登记完整名称供悬停提示）
        const nameMaxW = nameColRight - nameX;
        ctx.fillStyle = col.isPrimaryKey ? "#1f1f1f" : "#434343";
        ctx.font = `12px ${fontName}`;
        ctx.textAlign = "left";
        ctx.fillText(ellipsize(ctx, col.name, nameMaxW), nameX, midY + 1);
        if (ctx.measureText(col.name).width > nameMaxW) {
          textRegions.push({
            text: col.name,
            x0: nameX,
            y0: rowY,
            x1: nameColRight,
            y1: rowY + ROW_H,
          });
        }
        // 类型列（列内右对齐，超长省略；unsigned 不展示）
        const typeText = columnTypeText(col);
        const typeMaxW = typeColRight - typeX;
        ctx.fillStyle = "#8c8c8c";
        ctx.font = `11px ${FONT_MONO}`;
        ctx.textAlign = "right";
        ctx.fillText(
          ellipsize(ctx, typeText, typeMaxW),
          typeColRight,
          midY + 1,
        );
        if (ctx.measureText(typeText).width > typeMaxW) {
          textRegions.push({
            text: typeText,
            x0: typeX,
            y0: rowY,
            x1: typeColRight,
            y1: rowY + ROW_H,
          });
        }
        // 注释列（左对齐，溢出省略；截断则登记完整注释供悬停提示）
        if (showComment) {
          const commentMaxW = commentColRight - commentX;
          ctx.fillStyle = "#8c8c8c";
          ctx.font = `11px ${fontName}`;
          ctx.textAlign = "left";
          ctx.fillText(
            ellipsize(ctx, col.comment, commentMaxW),
            commentX,
            midY + 1,
          );
          if (col.comment && ctx.measureText(col.comment).width > commentMaxW) {
            textRegions.push({
              text: col.comment,
              x0: commentX,
              y0: rowY,
              x1: commentColRight,
              y1: rowY + ROW_H,
            });
          }
        }
        // 值约束列：NOT NULL / NULL 与默认值同列依次排布，给后续片段预留宽度。
        // 必须显式置回左对齐：上一段是右对齐的类型列，注释列未开启时不会有人重置它，
        // 否则约束文字会以 constraintX 为右端向左压到类型列上
        if (showConstraint) {
          const segs = columnConstraintSegments(col);
          const constraintW = Math.max(0, rowRight - constraintX);
          let segX = constraintX;
          ctx.textAlign = "left";
          segs.forEach((seg, si) => {
            let reserve = 0;
            for (const rest of segs.slice(si + 1)) {
              ctx.font = rest.font;
              reserve +=
                Math.min(ctx.measureText(rest.text).width, constraintW * 0.5) +
                SUB_GAP;
            }
            ctx.font = seg.font;
            ctx.fillStyle = seg.color;
            const shown = ellipsize(
              ctx,
              seg.text,
              Math.max(0, rowRight - segX - reserve),
            );
            ctx.fillText(shown, segX, midY + 1);
            segX += ctx.measureText(shown).width + SUB_GAP;
          });
          // 约束未完全显示则登记完整文本（两段拼起来）供悬停提示
          if (segmentsWidth(ctx, segs) > constraintW) {
            textRegions.push({
              text: segs.map((s) => s.text).join("  "),
              x0: constraintX,
              y0: rowY,
              x1: rowRight,
              y1: rowY + ROW_H,
            });
          }
        }
        ctx.textAlign = "left";
      });
    }

    textRegionsRef.current = textRegions;

    // 空文档提示
    if (doc.tables.length === 0) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "#bfbfbf";
      ctx.font = `14px ${fontName}`;
      ctx.textAlign = "center";
      ctx.fillText(
        "画布为空：右键新建表，或从工具栏「导入表」从数据源导入",
        size.w / 2,
        size.h / 2,
      );
      ctx.textAlign = "left";
    }

    // 空格平移提示
    if (spacePressed) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "rgba(0,0,0,0.65)";
      ctx.beginPath();
      ctx.roundRect((size.w - 200) / 2, size.h - 44, 200, 26, 4);
      ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.font = '12px "Segoe UI", "Microsoft YaHei", sans-serif';
      ctx.textAlign = "center";
      ctx.fillText("松开空格以退出平移", size.w / 2, size.h - 31 + 3);
      ctx.textAlign = "left";
    }
  }, [
    doc,
    zoom,
    pan,
    size,
    selection,
    hover,
    dragInfo,
    panInfo,
    resizeInfo,
    computeLayout,
    selectedTableIds,
    spacePressed,
    showComment,
    showConstraint,
  ]);

  useEffect(() => {
    draw();
  }, [draw]);

  // ------------------------------------------------------------------
  // 新建表后居中定位（须在 draw 之后：layoutRef 已更新）
  // ------------------------------------------------------------------
  const handledFocusRef = useRef<string | null>(null);
  useEffect(() => {
    if (!focusTableId) {
      handledFocusRef.current = null;
      return;
    }
    if (handledFocusRef.current === focusTableId) return;
    if (size.w === 0) return;
    const layout = layoutRef.current.get(focusTableId);
    if (!layout) return;
    handledFocusRef.current = focusTableId;
    setPan(
      clampPanRef.current({
        x: size.w / 2 - (layout.x + layout.w / 2) * zoom,
        y: size.h / 2 - (layout.y + layout.h / 2) * zoom,
      }),
    );
    onFocusHandled?.();
  }, [focusTableId, doc, size, zoom, onFocusHandled]);

  // ------------------------------------------------------------------
  // 坐标换算与命中检测
  // ------------------------------------------------------------------
  const getScreenPoint = (
    e: MouseEvent | React.MouseEvent,
  ): { x: number; y: number } => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const toModel = useCallback(
    (sx: number, sy: number) => {
      const p = panInfo
        ? { x: pan.x + panInfo.dx, y: pan.y + panInfo.dy }
        : pan;
      return { x: (sx - p.x) / zoom, y: (sy - p.y) / zoom };
    },
    [zoom, pan, panInfo],
  );

  const hitTest = useCallback(
    (sx: number, sy: number): HitTarget => {
      const p = toModel(sx, sy);
      const dragDx = dragInfo && !spacePressed ? dragInfo.dx : 0;
      const dragDy = dragInfo && !spacePressed ? dragInfo.dy : 0;
      // 表（后画的优先）
      for (let i = doc.tables.length - 1; i >= 0; i--) {
        const t = doc.tables[i];
        const l = layoutRef.current.get(t.id);
        if (!l) continue;
        if (
          p.x >= l.x + dragDx &&
          p.x <= l.x + dragDx + l.w &&
          p.y >= l.y + dragDy &&
          p.y <= l.y + dragDy + l.h
        ) {
          const rowIndex = Math.floor((p.y - l.y - dragDy - HEADER_H) / ROW_H);
          const col =
            rowIndex >= 0 && rowIndex < t.columns.length
              ? t.columns[rowIndex]
              : undefined;
          return { kind: "table", tableId: t.id, columnId: col?.id };
        }
      }
      // 连线（贝塞尔采样）
      const threshold = 8 / zoom;
      for (let i = doc.relations.length - 1; i >= 0; i--) {
        const rel = doc.relations[i];
        const fromLayout = layoutRef.current.get(rel.fromTableId);
        const toLayout = layoutRef.current.get(rel.toTableId);
        const fromTable = doc.tables.find((t) => t.id === rel.fromTableId);
        const toTable = doc.tables.find((t) => t.id === rel.toTableId);
        if (!fromLayout || !toLayout || !fromTable || !toTable) continue;
        const fromIdx = Math.max(
          0,
          fromTable.columns.findIndex((c) => c.name === rel.fromColumns[0]),
        );
        const toIdx = Math.max(
          0,
          toTable.columns.findIndex((c) => c.name === rel.toColumns[0]),
        );
        const fromY = fromLayout.y + HEADER_H + fromIdx * ROW_H + ROW_H / 2;
        const toY = toLayout.y + HEADER_H + toIdx * ROW_H + ROW_H / 2;
        const fromCenter = fromLayout.x + fromLayout.w / 2;
        const toCenter = toLayout.x + toLayout.w / 2;
        const fromRight = fromCenter <= toCenter;
        const x1 = fromRight ? fromLayout.x + fromLayout.w : fromLayout.x;
        const x2 = fromRight ? toLayout.x : toLayout.x + toLayout.w;
        const cp = Math.min(160, Math.max(40, Math.abs(x2 - x1) / 2));
        const cpSign = fromRight ? 1 : -1;
        let prev: { x: number; y: number } | null = null;
        for (let s = 0; s <= 20; s++) {
          const u = s / 20;
          const bx =
            (1 - u) ** 3 * x1 +
            3 * (1 - u) ** 2 * u * (x1 + cpSign * cp) +
            3 * (1 - u) * u ** 2 * (x2 - cpSign * cp) +
            u ** 3 * x2;
          const by =
            (1 - u) ** 3 * fromY +
            3 * (1 - u) ** 2 * u * fromY +
            3 * (1 - u) * u ** 2 * toY +
            u ** 3 * toY;
          if (prev && Math.abs(bx - p.x) + Math.abs(by - p.y) < threshold) {
            return { kind: "relation", relationId: rel.id };
          }
          prev = { x: bx, y: by };
        }
      }
      return { kind: "empty" };
    },
    [doc, zoom, toModel, dragInfo, spacePressed],
  );

  // 缩放（ctrl + 滚轮，画布中心/指针位置为锚点）
  // ------------------------------------------------------------------
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const rect = canvas.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
        setZoom((prevZoom) => {
          const next = Math.min(
            MAX_ZOOM,
            Math.max(MIN_ZOOM, prevZoom * factor),
          );
          if (next === prevZoom) return prevZoom;
          setPan((prevPan) => {
            const modelX = (sx - prevPan.x) / prevZoom;
            const modelY = (sy - prevPan.y) / prevZoom;
            return clampPanRef.current({
              x: sx - modelX * next,
              y: sy - modelY * next,
            });
          });
          return next;
        });
      } else {
        setPan((prev) =>
          clampPanRef.current({ x: prev.x - e.deltaX, y: prev.y - e.deltaY }),
        );
      }
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, []);

  const zoomBy = (factor: number) => {
    const cx = size.w / 2;
    const cy = size.h / 2;
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom * factor));
    if (next === zoom) return;
    setPan((prev) => {
      const modelX = (cx - prev.x) / zoom;
      const modelY = (cy - prev.y) / zoom;
      return clampPanVisible({ x: cx - modelX * next, y: cy - modelY * next });
    });
    setZoom(next);
  };

  const fitToContent = useCallback(() => {
    const map = layoutRef.current;
    if (doc.tables.length === 0 || size.w === 0) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      return;
    }
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    for (const t of doc.tables) {
      const l = map.get(t.id);
      if (!l) continue;
      minX = Math.min(minX, l.x);
      minY = Math.min(minY, l.y);
      maxX = Math.max(maxX, l.x + l.w);
      maxY = Math.max(maxY, l.y + l.h);
    }
    const margin = 40;
    const contentW = maxX - minX;
    const contentH = maxY - minY;
    const nextZoom = Math.min(
      MAX_ZOOM,
      Math.max(
        MIN_ZOOM,
        Math.min(
          (size.w - margin * 2) / contentW,
          (size.h - margin * 2) / contentH,
        ),
      ),
    );
    setZoom(nextZoom);
    setPan({
      x: size.w / 2 - (minX + contentW / 2) * nextZoom,
      y: size.h / 2 - (minY + contentH / 2) * nextZoom,
    });
  }, [doc.tables, size]);

  /**
   * 内容包围盒（模型坐标，含边距；无表时返回 null）。
   * 注意用 layout 宽度（含自适应列宽）而非固定值。
   */
  const getContentBounds = useCallback((): {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
  } | null => {
    if (doc.tables.length === 0) return null;
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    for (const t of doc.tables) {
      const l = layoutRef.current.get(t.id);
      if (!l) continue;
      minX = Math.min(minX, t.x);
      minY = Math.min(minY, t.y);
      maxX = Math.max(maxX, t.x + l.w);
      maxY = Math.max(maxY, t.y + l.h);
    }
    if (minX === Infinity) return null;
    return { minX, minY, maxX, maxY };
  }, [doc.tables]);

  /**
   * 钳制视口平移：内容包围盒与视口至少重叠 80×40 屏幕像素，
   * 平移画布（空白拖 / 空格拖 / 滚轮平移 / 缩放）都无法把所有表移出视野。
   * 无表时返回 pan 原值（自由平移无意义但也不拦）。
   */
  const clampPanVisible = useCallback(
    (nextPan: { x: number; y: number }): { x: number; y: number } => {
      const bounds = getContentBounds();
      if (!bounds || size.w === 0) return nextPan;
      const keepW = 80; // 屏幕像素
      const keepH = 40;
      // 视口（屏幕坐标）在内容平移后的位置恒为 [0,size]；等价约束内容包围盒的屏幕矩形：
      // bb.sx ∈ [keepW - (bbW*zoom), size.w - keepW]
      const bbW = (bounds.maxX - bounds.minX) * zoom;
      const bbH = (bounds.maxY - bounds.minY) * zoom;
      const sxMin = nextPan.x + bounds.minX * zoom;
      const syMin = nextPan.y + bounds.minY * zoom;
      const sxMax = sxMin + bbW;
      const syMax = syMin + bbH;
      let px = nextPan.x;
      let py = nextPan.y;
      if (sxMin > size.w - keepW) px = nextPan.x - (sxMin - (size.w - keepW));
      if (sxMax < keepW) px = nextPan.x + (keepW - sxMax);
      if (syMin > size.h - keepH) py = nextPan.y - (syMin - (size.h - keepH));
      if (syMax < keepH) py = nextPan.y + (keepH - syMax);
      return { x: px, y: py };
    },
    [getContentBounds, size, zoom],
  );

  // pan 钳制的 ref 镜像（滚轮/缩放/居中回调里用，避免 effect 依赖抖动）
  const clampPanRef = useRef(clampPanVisible);
  clampPanRef.current = clampPanVisible;

  /**
   * 钳制一组表的位置（拖动全程实时生效，整组作为整体移动）：
   * 组包围盒的屏幕矩形至少保留 80×40 像素在画布可视区域内。
   * 视口模型区间为 [(-pan)/zoom, (size-pan)/zoom]，
   * 组原点（最左上成员原点）允许的取值区间据此推导。
   */
  const clampTableVisible = useCallback(
    (
      tableIds: string[],
      dxModel: number,
      dyModel: number,
    ): { dx: number; dy: number } => {
      if (tableIds.length === 0) return { dx: dxModel, dy: dyModel };
      const members = doc.tables.filter((t) => tableIds.includes(t.id));
      if (members.length === 0) return { dx: dxModel, dy: dyModel };
      // 组包围盒（模型坐标）
      let bbMinX = Infinity,
        bbMinY = Infinity,
        bbMaxX = -Infinity,
        bbMaxY = -Infinity;
      for (const t of members) {
        const l = layoutRef.current.get(t.id);
        if (!l) continue;
        bbMinX = Math.min(bbMinX, t.x);
        bbMinY = Math.min(bbMinY, t.y);
        bbMaxX = Math.max(bbMaxX, t.x + l.w);
        bbMaxY = Math.max(bbMaxY, t.y + l.h);
      }
      if (bbMinX === Infinity) return { dx: dxModel, dy: dyModel };
      const keepW = 80 / zoom; // 屏幕像素 → 模型单位
      const keepH = 40 / zoom;
      // 视口（模型坐标）
      const viewLeft = -pan.x / zoom;
      const viewTop = -pan.y / zoom;
      const viewRight = (size.w - pan.x) / zoom;
      const viewBottom = (size.h - pan.y) / zoom;
      // 包围盒移动后的区间约束：包围盒新位置 bb+off 须与视口重叠 ≥ keepW/keepH
      // off.x ∈ [viewLeft - bbMaxX + keepW, viewRight - bbMinX - keepW]
      const offXMin = viewLeft - bbMaxX + keepW;
      const offXMax = viewRight - bbMinX - keepW;
      const offYMin = viewTop - bbMaxY + keepH;
      const offYMax = viewBottom - bbMinY - keepH;
      let dx = dxModel;
      let dy = dyModel;
      if (offXMin <= offXMax) dx = Math.min(offXMax, Math.max(offXMin, dx));
      if (offYMin <= offYMax) dy = Math.min(offYMax, Math.max(offYMin, dy));
      return { dx, dy };
    },
    [doc.tables, zoom, pan, size],
  );

  // ------------------------------------------------------------------
  // 鼠标交互（ref 镜像方案：监听器只挂一次，实时值经 ref 读取，
  // 消除依赖变化反复摘挂监听器引发的陈旧闭包/漏事件问题）
  // ------------------------------------------------------------------
  // 各实时值的 ref 镜像（每次渲染同步最新值）
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const panRef = useRef(pan);
  panRef.current = pan;
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const docRef = useRef(doc);
  docRef.current = doc;
  const spaceRef = useRef(spacePressed);
  spaceRef.current = spacePressed;
  const dragInfoRef = useRef(dragInfo);
  dragInfoRef.current = dragInfo;
  const panInfoRef = useRef(panInfo);
  panInfoRef.current = panInfo;
  const selectionRef = useRef({ selection, selectedTableIds });
  selectionRef.current = { selection, selectedTableIds };
  const marqueeRef = useRef(marquee);
  marqueeRef.current = marquee;
  const toModelRefFn = useRef(toModel);
  toModelRefFn.current = toModel;
  const resizeInfoRef = useRef(resizeInfo);
  resizeInfoRef.current = resizeInfo;
  const onTableResizeRef = useRef(onTableResize);
  onTableResizeRef.current = onTableResize;

  // 空格键按下/松开（按住空格 = 平移模式）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Space" && !e.repeat && !isTypingTarget(e.target)) {
        e.preventDefault();
        setSpacePressed(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpacePressed(false);
    };
    // 窗口失焦兜底：清掉空格与拖拽状态，避免"按住空格切窗再回来"的死平移
    const onBlur = () => {
      setSpacePressed(false);
      dragRef.current = null;
      resizeRef.current = null;
      setDragInfo(null);
      setPanInfo(null);
      setMarquee(null);
      setResizeInfo(null);
      setDragMode(null);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  useEffect(() => {
    const onWindowMove = (e: MouseEvent) => {
      // 右边缘调宽：实时预览，mouseup 才提交
      const resize = resizeRef.current;
      if (resize) {
        const rect = canvasRef.current?.getBoundingClientRect();
        if (!rect) return;
        const w = Math.min(
          MAX_TABLE_W,
          Math.max(
            MIN_TABLE_W,
            resize.startW +
              (e.clientX - rect.left - resize.startScreenX) / zoomRef.current,
          ),
        );
        setResizeInfo({ id: resize.id, w: Math.round(w) });
        return;
      }
      const drag = dragRef.current;
      if (!drag) return;
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect) return;
      const sp = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      const dx = sp.x - drag.startScreen.x;
      const dy = sp.y - drag.startScreen.y;
      if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
      drag.moved = true;
      // 框选模式：更新框选矩形（不平移不拖表）
      if (drag.mode === "marquee") {
        setMarquee({
          x0: drag.startScreen.x,
          y0: drag.startScreen.y,
          x1: sp.x,
          y1: sp.y,
        });
        return;
      }
      if (drag.mode === "pan" || spaceRef.current) {
        setPanInfo({ dx, dy });
        return;
      }
      // 表拖动（含多选整组）：整组钳制后应用
      if (drag.tableIds && drag.tableIds.length > 0) {
        const clamped = clampTableVisible(
          drag.tableIds,
          dx / zoomRef.current,
          dy / zoomRef.current,
        );
        setDragInfo({
          tableIds: drag.tableIds,
          dx: clamped.dx,
          dy: clamped.dy,
        });
      }
    };
    const onWindowUp = () => {
      // 调宽提交：宽度确实变化才写回，避免无意义的脏标记
      const resize = resizeRef.current;
      resizeRef.current = null;
      if (resize && resizeInfoRef.current) {
        const w = Math.round(resizeInfoRef.current.w);
        if (w !== Math.round(resize.startW))
          onTableResizeRef.current(resize.id, w);
      }
      setResizeInfo(null);
      const drag = dragRef.current;
      dragRef.current = null;
      if (drag?.mode === "marquee" && drag.moved && marqueeRef.current) {
        // 框选提交：矩形与表相交即选中（Shift 叠加，否则替换）
        const m = marqueeRef.current;
        const x0 = Math.min(m.x0, m.x1);
        const x1 = Math.max(m.x0, m.x1);
        const y0 = Math.min(m.y0, m.y1);
        const y1 = Math.max(m.y0, m.y1);
        const toModelRef = toModelRefFn.current;
        const p0 = toModelRef(x0, y0);
        const p1 = toModelRef(x1, y1);
        const hitIds = new Set<string>();
        for (const t of docRef.current.tables) {
          const l = layoutRef.current.get(t.id);
          if (!l) continue;
          if (
            l.x < p1.x &&
            l.x + l.w > p0.x &&
            l.y < p1.y &&
            l.y + l.h > p0.y
          ) {
            hitIds.add(t.id);
          }
        }
        if (hitIds.size > 0) {
          setSelection({ type: "table", id: [...hitIds][hitIds.size - 1] });
          setSelectedTableIds(
            drag.marqueeAdditive
              ? new Set([...selectionRef.current.selectedTableIds, ...hitIds])
              : hitIds,
          );
        } else if (!drag.marqueeAdditive) {
          setSelection(null);
          setSelectedTableIds(new Set());
        }
      }
      if (
        drag?.mode === "table" &&
        drag.tableIds &&
        drag.tableIds.length > 0 &&
        drag.moved &&
        dragInfoRef.current
      ) {
        const info = dragInfoRef.current;
        // 逐表提交相对位移
        for (const id of drag.tableIds) {
          const orig = drag.origList.find((o) => o.id === id);
          if (orig) onTableMove(id, orig.x + info.dx, orig.y + info.dy);
        }
      }
      if (drag?.mode === "pan") {
        const info = panInfoRef.current;
        if (drag.moved && info) {
          setPan((prev) =>
            clampPanRef.current({ x: prev.x + info.dx, y: prev.y + info.dy }),
          );
        }
      }
      // 空白处单击（marquee 未移动）：清空选择
      if (drag?.mode === "marquee" && !drag.moved && !drag.marqueeAdditive) {
        setSelection(null);
        setSelectedTableIds(new Set());
      }
      setDragInfo(null);
      setPanInfo(null);
      setMarquee(null);
      setHoverEdge(null);
      setDragMode(null);
    };
    window.addEventListener("mousemove", onWindowMove);
    window.addEventListener("mouseup", onWindowUp);
    return () => {
      window.removeEventListener("mousemove", onWindowMove);
      window.removeEventListener("mouseup", onWindowUp);
    };
  }, [onTableMove, clampTableVisible]);

  const handleMouseDown = (e: React.MouseEvent) => {
    setMenu(null);
    if (e.button !== 0) return;
    const sp = getScreenPoint(e);
    // 空格按住：一律平移画布（挂在表上也一样），不改变选择
    if (spaceRef.current) {
      dragRef.current = {
        mode: "pan",
        startScreen: sp,
        orig: { x: 0, y: 0 },
        origList: [],
        origPan: panRef.current,
        moved: false,
      };
      setDragMode("pan");
      return;
    }
    // 右边缘：调宽（优先于拖表/框选）
    const edgeId = hitResizeEdge(sp.x, sp.y);
    if (edgeId) {
      const l = layoutRef.current.get(edgeId);
      const curW = l?.w ?? MIN_TABLE_W;
      resizeRef.current = { id: edgeId, startScreenX: sp.x, startW: curW };
      setResizeInfo({ id: edgeId, w: Math.round(curW) });
      setDragMode("resize");
      setSelection({ type: "table", id: edgeId });
      return;
    }
    const hit = hitTest(sp.x, sp.y);
    if (hit.kind === "table") {
      const alreadySelected =
        selectedTableIds.has(hit.tableId) ||
        (selection?.type === "table" && selection.id === hit.tableId);
      let ids: string[];
      const primaryId = hit.tableId;
      if (e.ctrlKey || e.metaKey) {
        // Ctrl+点击：切换该表的选中状态（加入/移出多选集）
        const next = new Set(selectedTableIds);
        if (selection?.type === "table" && selection.id) next.add(selection.id);
        if (next.has(hit.tableId)) {
          if (next.size > 1) next.delete(hit.tableId);
        } else {
          next.add(hit.tableId);
        }
        setSelectedTableIds(next);
        ids = [...next];
      } else if (alreadySelected && selectedTableIds.size > 1) {
        // 点击多选集内的表：保持多选并整组拖动
        ids = [...selectedTableIds];
      } else {
        // 普通点击：单选并准备拖动
        setSelection({ type: "table", id: hit.tableId });
        setSelectedTableIds(new Set());
        ids = [hit.tableId];
      }
      const base = doc.tables
        .filter((t) => ids.includes(t.id))
        .map((t) => ({ id: t.id, x: t.x, y: t.y }));
      const origin = base.find((o) => o.id === primaryId) || base[0];
      if (origin) {
        dragRef.current = {
          mode: "table",
          tableIds: ids,
          startScreen: sp,
          orig: { x: origin.x, y: origin.y },
          origList: base,
          origPan: panRef.current,
          moved: false,
        };
        setDragMode("table");
      }
    } else if (hit.kind === "relation") {
      setSelection({ type: "relation", id: hit.relationId });
      setSelectedTableIds(new Set());
    } else {
      // 空白处按下：框选多选（Shift 叠加到已有选择；否则替换）。
      // 画布平移改走「空格+拖动」（或滚轮/缩放控件），空白拖拽不再平移。
      dragRef.current = {
        mode: "marquee",
        startScreen: sp,
        orig: { x: 0, y: 0 },
        origList: [],
        origPan: panRef.current,
        moved: false,
        marqueeAdditive: e.shiftKey,
      };
      setDragMode("marquee");
    }
  };

  /** 右边缘调宽热区命中（后画的表优先） */
  const hitResizeEdge = (sx: number, sy: number): string | null => {
    const p = toModel(sx, sy);
    const tol = RESIZE_TOL / zoom;
    for (let i = doc.tables.length - 1; i >= 0; i--) {
      const t = doc.tables[i];
      const l = layoutRef.current.get(t.id);
      if (!l) continue;
      const w = resizeInfo && resizeInfo.id === t.id ? resizeInfo.w : l.w;
      if (Math.abs(p.x - (l.x + w)) <= tol && p.y >= l.y && p.y <= l.y + l.h)
        return t.id;
    }
    return null;
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (dragRef.current || resizeRef.current) return;
    const sp = getScreenPoint(e);
    setHoverEdge((prev) => {
      const cur = hitResizeEdge(sp.x, sp.y);
      return prev === cur ? prev : cur;
    });
    const hit = hitTest(sp.x, sp.y);
    setHover((prev) => {
      const prevKey = prev
        ? `${prev.kind}:${("tableId" in prev && prev.tableId) || ("relationId" in prev && prev.relationId) || ""}`
        : "";
      const curKey = `${hit.kind}:${("tableId" in hit && hit.tableId) || ("relationId" in hit && hit.relationId) || ""}`;
      return prevKey === curKey ? prev : hit;
    });
    // 悬停到被省略号截断的文本上：借原生 title 提示完整内容（鼠标停住即弹出）
    const canvas = canvasRef.current;
    if (canvas) {
      const p = toModel(sp.x, sp.y);
      const region = textRegionsRef.current.find(
        (r) => p.x >= r.x0 && p.x <= r.x1 && p.y >= r.y0 && p.y <= r.y1,
      );
      const title = region ? region.text : "";
      if (canvas.title !== title) canvas.title = title;
    }
  };

  const handleDoubleClick = (e: React.MouseEvent) => {
    const sp = getScreenPoint(e);
    const hit = hitTest(sp.x, sp.y);
    if (hit.kind === "table") onEditTable(hit.tableId);
    else if (hit.kind === "relation") onEditRelation(hit.relationId);
  };

  // ------------------------------------------------------------------
  // 右键菜单
  // ------------------------------------------------------------------
  /** 开关菜单项左侧的对勾（关闭时用等宽占位保持文字对齐） */
  const checkIcon = (on: boolean) =>
    on ? (
      <CheckOutlined />
    ) : (
      <span style={{ display: "inline-block", width: 14 }} />
    );

  const buildMenuItems = (
    hit: HitTarget,
    sp: { x: number; y: number },
  ): MenuProps["items"] => {
    if (hit.kind === "empty") {
      const p = toModel(sp.x, sp.y);
      return [
        {
          key: "create",
          icon: <PlusOutlined />,
          label: "新建表",
          onClick: () => onCreateTable(Math.round(p.x), Math.round(p.y)),
        },
        {
          key: "import",
          icon: <ImportOutlined />,
          label: "从数据源导入表",
          onClick: onImportFromDb,
        },
        { type: "divider" },
        {
          key: "layout",
          icon: <LayoutOutlined />,
          label: "自动排列",
          onClick: onAutoLayout,
        },
        {
          key: "fit",
          icon: <AimOutlined />,
          label: "缩放适应画布",
          onClick: fitToContent,
        },
      ];
    }
    if (hit.kind === "relation") {
      return [
        {
          key: "edit",
          icon: <EditOutlined />,
          label: "编辑外键",
          onClick: () => onEditRelation(hit.relationId),
        },
        {
          key: "delete",
          icon: <DeleteOutlined />,
          label: "删除外键",
          danger: true,
          onClick: () => onDeleteRelation(hit.relationId),
        },
      ];
    }
    // 表
    const table = doc.tables.find((t) => t.id === hit.tableId);
    const col = table?.columns.find((c) => c.id === hit.columnId);
    const items: MenuProps["items"] = [
      {
        key: "edit",
        icon: <EditOutlined />,
        label: "编辑表",
        onClick: () => onEditTable(hit.tableId),
      },
      // 显示开关（全局）：字段注释 / 表注释、NULL 约束 / 默认值
      {
        key: "showComment",
        icon: checkIcon(showComment),
        label: "显示注释",
        onClick: () => onToggleDisplay("comment"),
      },
      {
        key: "showConstraint",
        icon: checkIcon(showConstraint),
        label: "显示值约束",
        onClick: () => onToggleDisplay("constraint"),
      },
    ];
    // 手动调宽后可恢复自适应
    if (table?.width != null) {
      items.push({
        key: "fitWidth",
        icon: <AimOutlined />,
        label: "恢复自适应宽度",
        onClick: () => onTableResize(hit.tableId, undefined),
      });
    }
    if (col) {
      items.push({
        key: "pk",
        icon: <KeyOutlined />,
        label: col.isPrimaryKey ? "取消主键" : "设为主键",
        onClick: () => onTogglePrimaryKey(hit.tableId, hit.columnId!),
      });
      items.push({
        key: "delCol",
        icon: <DeleteOutlined />,
        label: `删除列「${col.name}」`,
        danger: true,
        onClick: () => onDeleteColumn(hit.tableId, hit.columnId!),
      });
      items.push({ type: "divider" });
    } else {
      items.push({
        key: "fk",
        icon: <LinkOutlined />,
        label: "添加外键",
        onClick: () => onAddRelation(hit.tableId),
      });
      items.push({ type: "divider" });
    }
    items.push({
      key: "copy",
      icon: <CopyOutlined />,
      label: "复制表",
      onClick: () => onCopyTable(hit.tableId),
    });
    items.push({
      key: "del",
      icon: <DeleteOutlined />,
      label: "删除表",
      danger: true,
      onClick: () => onDeleteTable(hit.tableId),
    });
    return items;
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const sp = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    const hit = hitTest(sp.x, sp.y);
    setMenu({ x: e.clientX, y: e.clientY, items: buildMenuItems(hit, sp) });
  };

  const handleMenuClick: MenuProps["onClick"] = () => setMenu(null);

  // 光标：右边缘调宽 ew-resize；框选与空白悬停默认箭头；
  // 表上 move、连线上 pointer、空格悬停/拖表/平移时 grabbing
  const cursor = spacePressed
    ? "grab"
    : dragMode === "resize" || (dragMode === null && hoverEdge)
      ? "ew-resize"
      : dragMode === "table" || dragMode === "pan"
        ? "grabbing"
        : hover?.kind === "relation"
          ? "pointer"
          : hover?.kind === "table"
            ? "grab"
            : "default";

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full overflow-hidden"
      style={{ backgroundColor: "#f7f8fa" }}
    >
      <canvas
        ref={canvasRef}
        style={{ width: "100%", height: "100%", display: "block", cursor }}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onDoubleClick={handleDoubleClick}
        onContextMenu={handleContextMenu}
      />

      {/* 框选矩形 */}
      {marquee &&
        (() => {
          const x = Math.min(marquee.x0, marquee.x1);
          const y = Math.min(marquee.y0, marquee.y1);
          const w = Math.abs(marquee.x1 - marquee.x0);
          const h = Math.abs(marquee.y1 - marquee.y0);
          return (
            <div
              className="pointer-events-none absolute z-10"
              style={{
                left: x,
                top: y,
                width: w,
                height: h,
                border: "1px dashed #00b96b",
                backgroundColor: "rgba(0, 185, 107, 0.08)",
              }}
            />
          );
        })()}

      {/* 左下角统计 */}
      <div className="absolute bottom-3 left-3 select-none rounded-md border border-[#e5e7eb] bg-white px-2 py-1 text-xs text-[#595959] shadow-sm">
        {doc.tables.length} 表
      </div>

      {/* 缩放控件 */}
      <div
        className="absolute bottom-3 right-3 flex items-center gap-1 rounded-md border border-[#e5e7eb] bg-white px-2 py-1 shadow-sm"
        onContextMenu={(e) => e.preventDefault()}
      >
        <Button
          type="text"
          size="small"
          icon={<ZoomOutOutlined />}
          onClick={() => zoomBy(1 / 1.2)}
        />
        <span className="w-11 select-none text-center text-xs text-[#595959]">
          {Math.round(zoom * 100)}%
        </span>
        <Button
          type="text"
          size="small"
          icon={<ZoomInOutlined />}
          onClick={() => zoomBy(1.2)}
        />
        <Button
          type="text"
          size="small"
          icon={<AimOutlined />}
          title="适应画布"
          onClick={fitToContent}
        />
      </div>

      {/* 右键菜单 */}
      {menu && (
        <>
          <div
            className="fixed inset-0 z-[60]"
            onMouseDown={() => setMenu(null)}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenu(null);
            }}
          />
          <div
            className="fixed z-[61] min-w-[180px] rounded-md border border-[#e5e7eb] bg-white py-1 shadow-md"
            style={{ left: menu.x, top: menu.y }}
          >
            <Menu
              items={menu.items}
              onClick={handleMenuClick}
              mode="vertical"
              selectable={false}
              style={{ borderInlineEnd: "none" }}
            />
          </div>
        </>
      )}
    </div>
  );
};

export default ModelCanvas;
