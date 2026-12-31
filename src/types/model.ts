/**
 * 物理模型（ER 模型）数据结构。
 * 模型是纯前端文档：表结构 + 画布坐标 + 外键关系，
 * 与数据源无关，可导出 SQL / 导入 SQL / 同步到数据库。
 * 列字段语义与 TableEditor 的 Field 保持一致，便于复用 TypeConfig。
 */

/** 模型中的列定义（对应 MySQL 列） */
export interface ModelColumn {
  id: string;
  name: string;
  /** MySQL 类型（小写，如 int / varchar / decimal，见 TypeConfig） */
  type: string;
  /** 长度，如 '11' / '255' */
  length: string;
  /** 小数位数 */
  decimal: string;
  /** enum / set 的可选值（不带引号），仅对应类型有效 */
  enumValues: string[];
  /** 是否 NOT NULL */
  notNull: boolean;
  autoIncrement: boolean;
  unsigned: boolean;
  zeroFill: boolean;
  /** 默认值。'' 表示无默认值 */
  defaultValue: string;
  comment: string;
  isPrimaryKey: boolean;
  /** 复合主键中的顺序（从 1 开始），生成 SQL 时按此排序 */
  primaryKeyOrder?: number;
  onUpdateCurrentTimestamp?: boolean;
  /** 列级字符集，未指定则继承表字符集 */
  charset?: string;
  collation?: string;
}

/** 模型中的二级索引（普通/唯一） */
export interface ModelIndex {
  id: string;
  name: string;
  /** 索引列名（按顺序） */
  columns: string[];
  unique: boolean;
}

/** 外键参照动作 */
export type FkAction = 'CASCADE' | 'SET NULL' | 'NO ACTION' | 'RESTRICT' | 'SET DEFAULT';

/** 模型表之间的外键关系（画布连线） */
export interface ModelRelation {
  id: string;
  /** 约束名，空则生成 SQL 时自动生成 */
  name?: string;
  /** 外键所在表（子表） */
  fromTableId: string;
  fromColumns: string[];
  /** 被引用表（父表） */
  toTableId: string;
  toColumns: string[];
  onDelete?: FkAction;
  onUpdate?: FkAction;
}

/** 模型中的表（画布上的一个节点） */
export interface ModelTable {
  id: string;
  name: string;
  comment: string;
  engine: string;
  charset: string;
  collation: string;
  /** 画布坐标（模型坐标，与缩放无关） */
  x: number;
  y: number;
  /**
   * 手动调整的表宽（模型坐标）；未设置则按内容自适应。
   * 由画布右边缘拖拽写入，右键菜单可恢复自适应。
   */
  width?: number;
  columns: ModelColumn[];
  indexes: ModelIndex[];
}

/** 模型文档（一个 Tab 对应一份） */
export interface ModelDoc {
  id: string;
  name: string;
  tables: ModelTable[];
  relations: ModelRelation[];
  createdAt: string;
  updatedAt: string;
}

/** 同步到数据库时每张表的动作 */
export type SyncAction = 'create' | 'alter' | 'unchanged' | 'skip';
