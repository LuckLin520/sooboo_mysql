/**
 * 表结构编辑的共享数据结构。
 * 被「新建表/修改表」Tab（TableEditor）与「模型-编辑表」弹窗（TableEditModal → TableStructureEditor）共用。
 */

/** 单个字段（列）定义 */
export interface Field {
  id: string
  name: string
  type: string
  length: string
  decimal: string
  /** enum / set 的可选值列表（不带引号）。例 ['a','b','c']。仅在 type 为 enum/set 时有效。 */
  enumValues: string[]
  notNull: boolean
  autoIncrement: boolean
  unsigned: boolean
  zeroFill: boolean
  defaultValue: string
  comment: string
  primaryKey: boolean
  /** 复合主键中的顺序（从 1 开始） */
  primaryKeyOrder?: number
  onUpdateCurrentTimestamp?: boolean
  /** 列级字符集，未指定则继承表 */
  charset?: string
  collation?: string
}

/** 二级索引（普通/唯一） */
export interface TableIndex {
  id: string
  name: string
  /** 索引列名（按顺序） */
  columns: string[]
  unique: boolean
}

/** 外键参照动作 */
export type FkAction = 'CASCADE' | 'SET NULL' | 'NO ACTION' | 'RESTRICT' | 'SET DEFAULT'

/**
 * 表的外键（跨表参照）。
 * 编辑单表时外键指向的父表须由宿主提供候选列表（referencedTables）。
 */
export interface TableForeignKey {
  id: string
  /** 约束名，空则生成 SQL 时自动生成 */
  name?: string
  /** 本表（外键所在表）的列名 */
  columns: string[]
  /** 被引用表名 */
  refTable: string
  /** 被引用列名 */
  refColumns: string[]
  onDelete?: FkAction
  onUpdate?: FkAction
}

/** 外键编辑用的表候选（仅需表名与列名） */
export interface ForeignKeyTableOption {
  name: string
  columns: string[]
}
