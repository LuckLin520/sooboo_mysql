/**
 * 表结构编辑共享工具：字段工厂 / 变更检测 / 类型切换清理 / 结构校验。
 * TableEditor（新建表/修改表 Tab）与模型编辑弹窗共用。
 */
import { ModelColumn, ModelIndex } from '@/types/model'
import { Field, ForeignKeyTableOption, TableForeignKey, TableIndex } from '@/types/tableField'
import { getTypeConfig } from '@/utils/TypeConfig'

let idCounter = 0

/** 生成行 id（仅用于 React key 与行内导航，不参与持久化） */
export const genFieldId = (): string => `field_${Date.now().toString(36)}${(idCounter++).toString(36)}`

/** 新建空白字段 */
export const createEmptyField = (seq: number): Field => ({
  id: genFieldId(),
  name: `field${seq}`,
  type: 'varchar',
  length: '255',
  decimal: '',
  enumValues: [],
  notNull: false,
  autoIncrement: false,
  unsigned: false,
  zeroFill: false,
  defaultValue: '',
  comment: '',
  primaryKey: false,
})

/** 比较字段是否有变化（用于"改了又还原 → 未修改"判定与 ALTER 生成） */
export const isFieldChanged = (orig: Field, curr: Field): boolean => {
  const enumChanged =
    (orig.enumValues || []).length !== (curr.enumValues || []).length ||
    (orig.enumValues || []).some((v, i) => v !== (curr.enumValues || [])[i])
  return orig.name !== curr.name ||
    orig.type !== curr.type ||
    orig.length !== curr.length ||
    orig.decimal !== curr.decimal ||
    enumChanged ||
    orig.notNull !== curr.notNull ||
    orig.autoIncrement !== curr.autoIncrement ||
    orig.unsigned !== curr.unsigned ||
    orig.zeroFill !== curr.zeroFill ||
    orig.defaultValue !== curr.defaultValue ||
    orig.comment !== curr.comment ||
    !!orig.onUpdateCurrentTimestamp !== !!curr.onUpdateCurrentTimestamp ||
    !!orig.primaryKey !== !!curr.primaryKey ||
    (orig.primaryKeyOrder || 0) !== (curr.primaryKeyOrder || 0) ||
    orig.charset !== curr.charset ||
    orig.collation !== curr.collation
}

/** 类型切换：按 TypeConfig 清理不兼容属性、补默认长度/小数（对齐 TableEditor 原逻辑） */
export const applyFieldTypeChange = (field: Field, type: string): Field => {
  if (type === field.type) return { ...field, type }
  const typeConfig = getTypeConfig(type)
  const newField: Field = { ...field, type }

  // 重置默认值
  newField.defaultValue = ''

  // 长度：新类型不支持 → 清空；支持且有 defaultLength → 填入；支持但无默认 → 清空（避免残留旧类型长度）
  if (!typeConfig?.props.includes('length')) {
    newField.length = ''
  } else if (typeConfig.defaultLength != null) {
    newField.length = typeConfig.defaultLength.toString()
  } else {
    newField.length = ''
  }

  // 小数点：同上
  if (!typeConfig?.props.includes('decimals')) {
    newField.decimal = ''
  } else if (typeConfig.defaultOptions?.decimals != null) {
    newField.decimal = typeConfig.defaultOptions.decimals.toString()
  } else {
    newField.decimal = ''
  }

  if (!typeConfig?.props.includes('enumValues')) newField.enumValues = []
  if (!typeConfig?.props.includes('unsigned')) newField.unsigned = false
  if (!typeConfig?.props.includes('zerofill')) newField.zeroFill = false
  if (!typeConfig?.props.includes('ai')) newField.autoIncrement = false
  if (!typeConfig?.props.includes('onUpdateCurrentTimestamp')) newField.onUpdateCurrentTimestamp = false
  if (!typeConfig?.props.includes('charset')) newField.charset = undefined
  if (!typeConfig?.props.includes('collation')) newField.collation = undefined

  return newField
}

/**
 * 校验表结构，返回错误信息；null 表示通过。
 * 字段名非空/不重复、自增列必须是主键或索引、索引名非空/不重复/有列；
 * 提供 fkOptions 时同时校验外键（本表字段存在、引用表/列存在、数量一致、约束名非重复）。
 */
export const validateTableStructure = (
  fields: Field[],
  indexes: TableIndex[],
  foreignKeys?: TableForeignKey[],
  fkOptions?: ForeignKeyTableOption[],
): string | null => {
  if (fields.length === 0) {
    return '至少需要一个字段'
  }
  const names = fields.map(f => f.name.trim())
  if (names.some(n => !n)) {
    return '请填写所有字段名称'
  }
  if (new Set(names).size !== names.length) {
    return '存在重复的字段名'
  }
  if (fields.some(f => f.autoIncrement && !f.primaryKey && !indexes.some(ix => ix.columns.includes(f.name)))) {
    return '自增字段必须是主键或索引的一部分'
  }
  const usedIdxNames = new Set<string>()
  for (const ix of indexes) {
    const name = (ix.name || '').trim()
    if (!name) {
      return '索引名不能为空'
    }
    if (usedIdxNames.has(name)) {
      return `索引名「${name}」重复`
    }
    usedIdxNames.add(name)
    if (ix.columns.length === 0) {
      return `索引「${name}」未选择字段`
    }
  }
  if (foreignKeys) {
    const usedFkNames = new Set<string>()
    const usedFkPairs = new Set<string>()
    for (const fk of foreignKeys) {
      const constraintName = (fk.name || '').trim()
      if (constraintName) {
        if (usedFkNames.has(constraintName)) {
          return `外键约束名「${constraintName}」重复`
        }
        if (usedIdxNames.has(constraintName)) {
          return `外键约束名「${constraintName}」与索引名重复（外键会自动生成同名索引）`
        }
        usedFkNames.add(constraintName)
      }
      if (fk.columns.length === 0) {
        return '外键未选择本表字段'
      }
      if (fk.columns.some(cn => !names.includes(cn))) {
        return '外键引用的本表字段不存在，请重新选择'
      }
      if (!fk.refTable) {
        return '外键未选择引用表'
      }
      const refTable = fkOptions?.find(t => t.name === fk.refTable)
      if (!refTable) {
        return `外键引用的表「${fk.refTable}」不存在，请重新选择`
      }
      if (fk.refColumns.length !== fk.columns.length) {
        return '外键引用字段数量需与本表字段数量一致'
      }
      if (fk.refColumns.some(cn => !refTable.columns.includes(cn))) {
        return `外键引用表「${fk.refTable}」的字段不存在，请重新选择`
      }
      // 完全相同的外键组合（子表字段 + 引用表 + 引用字段）视为重复
      const pairKey = JSON.stringify([[...fk.columns].sort(), fk.refTable, [...fk.refColumns].sort()])
      if (usedFkPairs.has(pairKey)) {
        return `外键「${fk.columns.join(',')} → ${fk.refTable}(${fk.refColumns.join(',')})」已存在，不能重复添加`
      }
      usedFkPairs.add(pairKey)
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// Field（表结构编辑器）↔ ModelColumn（物理模型）转换
// ---------------------------------------------------------------------------

/** 模型列 → 编辑器字段（保留 id，便于提交后做列改名同步） */
export const modelColumnToField = (col: ModelColumn): Field => ({
  id: col.id,
  name: col.name,
  type: col.type,
  length: col.length,
  decimal: col.decimal,
  enumValues: col.enumValues,
  notNull: col.notNull,
  autoIncrement: col.autoIncrement,
  unsigned: col.unsigned,
  zeroFill: col.zeroFill,
  defaultValue: col.defaultValue,
  comment: col.comment,
  primaryKey: col.isPrimaryKey,
  primaryKeyOrder: col.primaryKeyOrder,
  onUpdateCurrentTimestamp: col.onUpdateCurrentTimestamp,
  charset: col.charset,
  collation: col.collation,
})

/** 编辑器字段 → 模型列 */
export const fieldToModelColumn = (field: Field): ModelColumn => ({
  id: field.id,
  name: field.name,
  type: field.type,
  length: field.length,
  decimal: field.decimal,
  enumValues: field.enumValues,
  notNull: field.notNull,
  autoIncrement: field.autoIncrement,
  unsigned: field.unsigned,
  zeroFill: field.zeroFill,
  defaultValue: field.defaultValue,
  comment: field.comment,
  isPrimaryKey: field.primaryKey,
  primaryKeyOrder: field.primaryKeyOrder,
  onUpdateCurrentTimestamp: field.onUpdateCurrentTimestamp,
  charset: field.charset,
  collation: field.collation,
})

/** 模型索引与编辑器索引结构一致，互转即克隆 */
export const modelIndexToTableIndex = (ix: ModelIndex): TableIndex => ({ ...ix })
export const tableIndexToModelIndex = (ix: TableIndex): ModelIndex => ({ ...ix })
