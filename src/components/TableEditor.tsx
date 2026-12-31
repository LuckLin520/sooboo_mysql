import React, { useState, useEffect, useMemo } from 'react'
import { Button } from 'antd'
import { SaveOutlined } from '@ant-design/icons'
import TableStructureEditor from '@/components/TableStructureEditor'
import dbService from '@/services/MysqlService'
import messageService from '@/services/messageService'
import { Field, TableIndex } from '@/types/tableField'
import { isFieldChanged, validateTableStructure } from '@/utils/tableFieldUtils'
import { parseCreateTables } from '@/utils/modelSqlUtils'

interface TableEditorProps {
  dataSource: string
  database: string
  isEditMode?: boolean
  originalTableName?: string
  onModified: (isModified: boolean) => void
  onSave: () => void
}

const TableEditor: React.FC<TableEditorProps> = ({ dataSource, database, isEditMode = false, originalTableName = '', onModified, onSave }) => {
  // 默认首行（新建模式下作为 originalFields 的快照基准 —— 用户编辑后再还原可被识别为"未修改"）
  const buildInitialField = (): Field => ({
    id: '1',
    name: 'id',
    type: 'bigint',
    length: '',
    decimal: '',
    enumValues: [],
    notNull: true,
    autoIncrement: true,
    unsigned: false,
    zeroFill: false,
    defaultValue: '',
    comment: '',
    primaryKey: true,
    primaryKeyOrder: 1,
  })

  const [fields, setFields] = useState<Field[]>(() =>
    isEditMode ? [] : [buildInitialField()],
  )
  const [originalFields, setOriginalFields] = useState<Field[]>(() =>
    isEditMode ? [] : [buildInitialField()],
  )
  const [indexes, setIndexes] = useState<TableIndex[]>([])
  const [originalIndexes, setOriginalIndexes] = useState<TableIndex[]>([])
  const [originalTableComment, setOriginalTableComment] = useState('')
  const [tableName, setTableName] = useState(originalTableName)
  const [tableComment, setTableComment] = useState('')
  const [engine, setEngine] = useState('InnoDB')
  const [originalEngine, setOriginalEngine] = useState('InnoDB')
  const [charset, setCharset] = useState('utf8mb4')
  const [originalCharset, setOriginalCharset] = useState('utf8mb4')
  const [collation, setCollation] = useState('utf8mb4_unicode_ci')
  const [originalCollation, setOriginalCollation] = useState('utf8mb4_unicode_ci')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  // 新建模式的表名基线（保存成功后更新，驱动 isModified 派生）
  const [savedTableName, setSavedTableName] = useState(originalTableName)

  // 派生 isModified —— 对比 fields/originalFields、索引与表级设置，避免"改了又还原"残留 modified 状态。
  // 新建模式下 originalFields 是初始默认行的快照，用户改完再还原能正确识别为"未修改"。
  const isModified = useMemo(() => {
    if (!isEditMode && tableName.trim() !== savedTableName) return true
    if (tableComment !== originalTableComment) return true
    if (engine !== originalEngine) return true
    if (charset !== originalCharset || collation !== originalCollation) return true
    if (fields.length !== originalFields.length) return true
    for (let i = 0; i < fields.length; i++) {
      // 顺序也算变化
      if (isFieldChanged(originalFields[i], fields[i])) return true
    }
    if (indexes.length !== originalIndexes.length) return true
    const origIdxMap = new Map(originalIndexes.map(ix => [ix.name, ix.columns.join(',') + (ix.unique ? ':u' : '')]))
    for (const ix of indexes) {
      const o = origIdxMap.get(ix.name)
      if (o === undefined || o !== ix.columns.join(',') + (ix.unique ? ':u' : '')) return true
    }
    return false
  }, [fields, originalFields, tableComment, originalTableComment, engine, originalEngine, charset, originalCharset, collation, originalCollation, indexes, originalIndexes, tableName, savedTableName, isEditMode])

  useEffect(() => {
    onModified(isModified)
  }, [isModified, onModified])

  // 新建模式：从当前数据库取默认字符集和排序规则
  useEffect(() => {
    if (isEditMode) return
    const fetchDatabaseInfo = async () => {
      try {
        const dbInfo = await dbService.getDatabaseInfo(dataSource, database)
        if (dbInfo) {
          const cs = dbInfo.DEFAULT_CHARACTER_SET_NAME || 'utf8mb4'
          const co = dbInfo.DEFAULT_COLLATION_NAME || 'utf8mb4_unicode_ci'
          setCharset(cs)
          setOriginalCharset(cs)
          setCollation(co)
          setOriginalCollation(co)
        }
      } catch (error) {
        console.error('获取数据库信息失败:', error)
      }
    }
    fetchDatabaseInfo()
  }, [dataSource, database, isEditMode])

  // 如果是修改模式，加载表结构
  useEffect(() => {
    if (!isEditMode || !originalTableName) return

    const fetchTableStructure = async () => {
      setLoading(true)
      try {
        const columns = await dbService.getTableColumns(dataSource, database, originalTableName)
        const createSql = await dbService.getCreateTableSql(dataSource, database, originalTableName)
        // 用解析器取表选项与索引（含 PK 定义，FK 自动生成的同名索引会被剔除）
        const parsed = parseCreateTables(createSql || '')?.[0]

        const parsedComment = parsed?.comment ?? ''
        setTableComment(parsedComment)
        setOriginalTableComment(parsedComment)
        if (parsed?.engine) {
          setEngine(parsed.engine)
          setOriginalEngine(parsed.engine)
        }
        if (parsed?.charset) {
          setCharset(parsed.charset)
          setOriginalCharset(parsed.charset)
        }
        if (parsed?.collation) {
          setCollation(parsed.collation)
          setOriginalCollation(parsed.collation)
        }
        const parsedIndexes: TableIndex[] = (parsed?.indexes || []).map((ix, i) => ({
          id: (i + 1).toString(),
          name: ix.name,
          columns: ix.columns,
          unique: ix.unique,
        }))
        setIndexes(parsedIndexes)
        setOriginalIndexes(JSON.parse(JSON.stringify(parsedIndexes)))

        // 将列信息转换为Field格式
        const parsedFields: Field[] = columns.map((col: {
          Field: string; Type: string; Collation: string | null; Null: string;
          Default: string | null; Extra: string; Comment: string
        }, index: number) => {
          // 优先解析 enum/set —— 它们的括号里是值列表而不是数字，不能走 length 那条正则
          const enumMatch = col.Type.match(/^(enum|set)\s*\((.+)\)\s*$/i)
          let fieldType: string
          let fieldLength = ''
          let fieldDecimal = ''
          let fieldEnumValues: string[] = []
          if (enumMatch) {
            fieldType = enumMatch[1]
            // 把 'a','b','c' 拆开并去掉两端引号、处理转义的双单引号
            fieldEnumValues = enumMatch[2]
              .split(',')
              .map((v: string) => v.trim().replace(/^'|'$/g, '').replace(/''/g, "'"))
          } else {
            const typeMatch = col.Type.match(/^(\w+)(?:\((\d+)(?:,(\d+))?\))?/)
            fieldType = typeMatch ? typeMatch[1] : col.Type
            fieldLength = typeMatch && typeMatch[2] ? typeMatch[2] : ''
            fieldDecimal = typeMatch && typeMatch[3] ? typeMatch[3] : ''
          }

          // 解析列字符集
          let fieldCharset: string | undefined
          let fieldCollation: string | undefined
          if (col.Collation) {
            fieldCharset = col.Collation.split('_')[0]
            fieldCollation = col.Collation
          }

          const isAutoIncrement = !!(col.Extra && col.Extra.includes('auto_increment'))

          return {
            id: (index + 1).toString(),
            name: col.Field || '',
            type: fieldType.toLowerCase(),
            length: fieldLength,
            decimal: fieldDecimal,
            enumValues: fieldEnumValues,
            notNull: col.Null === 'NO',
            autoIncrement: isAutoIncrement,
            unsigned: false,
            zeroFill: false,
            defaultValue: col.Default || '',
            comment: col.Comment || '',
            primaryKey: false, // 通过 parsed.primaryKey 判断
            charset: fieldCharset,
            collation: fieldCollation
          }
        });

        // 主键标记与顺序（按 DDL 中 PRIMARY KEY 的顺序）
        (parsed?.primaryKey || []).forEach((pkName: string, idx: number) => {
          const field = parsedFields.find(f => f.name === pkName)
          if (field) {
            field.primaryKey = true
            field.primaryKeyOrder = idx + 1
          }
        })

        setFields(parsedFields)
        setOriginalFields(JSON.parse(JSON.stringify(parsedFields)))
      } catch (error) {
        console.error('获取表结构失败:', error)
        messageService.error('获取表结构失败')
      } finally {
        setLoading(false)
      }
    }

    fetchTableStructure()
  }, [isEditMode, originalTableName, dataSource, database])

  // ------------------------------------------------------------------
  // SQL 生成
  // ------------------------------------------------------------------
  // 拼装 type 后面的括号部分。enum/set 用 enumValues，其它用 length(,decimal)
  const buildTypeSpec = (field: Field): string => {
    if (field.type === 'enum' || field.type === 'set') {
      const vals = field.enumValues || []
      if (vals.length === 0) return field.type
      const escaped = vals.map(v => `'${v.replace(/'/g, "''")}'`).join(',')
      return `${field.type}(${escaped})`
    }
    if (field.length) {
      return `${field.type}(${field.length}${field.decimal ? `,${field.decimal}` : ''})`
    }
    return field.type
  }

  // 构建列定义
  const buildColumnDefinition = (field: Field) => {
    let def = `\`${field.name}\` ${buildTypeSpec(field)}`
    if (field.unsigned) def += ' UNSIGNED'
    if (field.zeroFill) def += ' ZEROFILL'
    if (field.autoIncrement) def += ' AUTO_INCREMENT'
    if (field.onUpdateCurrentTimestamp) def += ' ON UPDATE CURRENT_TIMESTAMP'
    if (field.charset) def += ` CHARACTER SET ${field.charset}`
    if (field.collation) def += ` COLLATE ${field.collation}`
    if (field.notNull) {
      def += ' NOT NULL'
    } else {
      def += ' NULL'
    }
    if (field.defaultValue) def += ` DEFAULT ${field.defaultValue}`
    if (field.comment) def += ` COMMENT '${field.comment}'`
    return def
  }

  const buildIndexDefinition = (ix: TableIndex) =>
    `  ${ix.unique ? 'UNIQUE KEY' : 'KEY'} \`${ix.name}\` (${ix.columns.map(c => `\`${c}\``).join(', ')})`

  // 主键列（按复合主键顺序）
  const sortedPrimaryKeys = (list: Field[]) =>
    [...list.filter(f => f.primaryKey)].sort((a, b) => (a.primaryKeyOrder || 0) - (b.primaryKeyOrder || 0))

  // 生成 CREATE TABLE SQL（新建模式）
  const generateCreateSQL = (name: string) => {
    const fieldDefinitions = fields.map(field => `  ${buildColumnDefinition(field)}`)

    const primaryKeyFields = sortedPrimaryKeys(fields)
    if (primaryKeyFields.length > 0) {
      const primaryKeyNames = primaryKeyFields.map(field => `\`${field.name}\``).join(', ')
      fieldDefinitions.push(`  PRIMARY KEY (${primaryKeyNames})`)
    }
    for (const ix of indexes) {
      if (ix.columns.length > 0) fieldDefinitions.push(buildIndexDefinition(ix))
    }

    let tail = `) ENGINE=${engine || 'InnoDB'} DEFAULT CHARSET=${charset}`
    if (collation) tail += ` COLLATE=${collation}`
    if (tableComment) tail += ` COMMENT='${tableComment}'`

    return `CREATE TABLE \`${database}\`.\`${name}\` (\n${fieldDefinitions.join(',\n')}\n${tail};`
  }

  // 生成 ALTER TABLE SQL（修改模式）
  const generateAlterSQL = () => {
    const statements: string[] = []
    const tableRef = `\`${database}\`.\`${originalTableName}\``
    const originalFieldMap = new Map(originalFields.map(f => [f.name, f]))
    const currentFieldMap = new Map(fields.map(f => [f.name, f]))

    // 检测字段重命名
    const renamedFields: { oldName: string; newName: string; field: Field }[] = []
    for (const field of fields) {
      if (!originalFieldMap.has(field.name)) {
        // 检查是否有重命名的字段（原字段不存在，但可能是重命名）
        for (const origField of originalFields) {
          if (!currentFieldMap.has(origField.name)) {
            // 原字段被删除，新字段可能是重命名
            renamedFields.push({ oldName: origField.name, newName: field.name, field })
            // 标记为已处理
            originalFieldMap.delete(origField.name)
            break
          }
        }
      }
    }

    // 1. 处理删除的字段（排除已被重命名的字段）
    for (const origField of originalFields) {
      if (!currentFieldMap.has(origField.name) && !renamedFields.some(r => r.oldName === origField.name)) {
        statements.push(`ALTER TABLE ${tableRef} DROP COLUMN \`${origField.name}\`;`)
      }
    }

    // 2. 处理重命名的字段
    for (const { oldName, field } of renamedFields) {
      const columnDef = buildColumnDefinition(field)
      // 使用 CHANGE COLUMN 重命名字段
      statements.push(`ALTER TABLE ${tableRef} CHANGE COLUMN \`${oldName}\` ${columnDef};`)
    }

    // 3. 处理新增和修改的字段
    for (let i = 0; i < fields.length; i++) {
      const field = fields[i]
      const origField = originalFieldMap.get(field.name)

      if (!origField && !renamedFields.some(r => r.newName === field.name)) {
        // 新增字段
        const columnDef = buildColumnDefinition(field)
        if (i === 0) {
          statements.push(`ALTER TABLE ${tableRef} ADD COLUMN ${columnDef} FIRST;`)
        } else {
          const prevField = fields[i - 1]
          statements.push(`ALTER TABLE ${tableRef} ADD COLUMN ${columnDef} AFTER \`${prevField.name}\`;`)
        }
      } else if (origField) {
        // 检查是否有变化
        if (isFieldChanged(origField, field)) {
          const columnDef = buildColumnDefinition(field)
          statements.push(`ALTER TABLE ${tableRef} MODIFY COLUMN ${columnDef};`)
        }
      }
    }

    // 4. 处理主键变化
    const origPrimaryKeys = sortedPrimaryKeys(originalFields)
    const currentPrimaryKeys = sortedPrimaryKeys(fields)
    const isPrimaryKeyChanged = () => {
      if (origPrimaryKeys.length !== currentPrimaryKeys.length) return true
      for (let i = 0; i < origPrimaryKeys.length; i++) {
        if (origPrimaryKeys[i].name !== currentPrimaryKeys[i].name) {
          return true
        }
      }
      return false
    }

    if (isPrimaryKeyChanged()) {
      if (origPrimaryKeys.length > 0) {
        statements.push(`ALTER TABLE ${tableRef} DROP PRIMARY KEY;`)
      }
      if (currentPrimaryKeys.length > 0) {
        const pkNames = currentPrimaryKeys.map(f => `\`${f.name}\``).join(', ')
        statements.push(`ALTER TABLE ${tableRef} ADD PRIMARY KEY (${pkNames});`)
      }
    }

    // 5. 索引对比（按名称）
    const origIdxMap = new Map(originalIndexes.map(ix => [ix.name, ix.columns.join(',') + (ix.unique ? ':u' : '')]))
    const curIdxNames = new Set(indexes.map(ix => ix.name))
    for (const ix of indexes) {
      if (ix.columns.length === 0) continue
      const def = ix.columns.join(',') + (ix.unique ? ':u' : '')
      const oDef = origIdxMap.get(ix.name)
      if (oDef === undefined) {
        statements.push(`ALTER TABLE ${tableRef} ADD ${ix.unique ? 'UNIQUE ' : ''}INDEX \`${ix.name}\` (${ix.columns.map(c => `\`${c}\``).join(', ')});`)
      } else if (oDef !== def) {
        statements.push(`ALTER TABLE ${tableRef} DROP INDEX \`${ix.name}\`;`)
        statements.push(`ALTER TABLE ${tableRef} ADD ${ix.unique ? 'UNIQUE ' : ''}INDEX \`${ix.name}\` (${ix.columns.map(c => `\`${c}\``).join(', ')});`)
      }
    }
    for (const o of originalIndexes) {
      if (!curIdxNames.has(o.name)) {
        statements.push(`ALTER TABLE ${tableRef} DROP INDEX \`${o.name}\`;`)
      }
    }

    // 6. 表选项：注释 / 字符集 / 引擎
    if (tableComment !== originalTableComment) {
      statements.push(`ALTER TABLE ${tableRef} COMMENT='${tableComment}';`)
    }
    if (charset !== originalCharset || collation !== originalCollation) {
      // 只改默认字符集（影响后续新增列），不做 CONVERT TO 转码存量数据
      let alter = `ALTER TABLE ${tableRef} DEFAULT CHARSET=${charset}`
      if (collation) alter += ` COLLATE=${collation}`
      statements.push(alter + ';')
    }
    if (engine !== originalEngine) {
      statements.push(`ALTER TABLE ${tableRef} ENGINE=${engine};`)
    }

    return statements.join('\n')
  }

  // 生成 SQL
  const generateSQL = (name: string) => {
    if (isEditMode) {
      return generateAlterSQL()
    } else {
      return generateCreateSQL(name)
    }
  }

  // 处理保存（表名在表头设置行直接编辑）
  const handleSave = () => {
    const err = validateTableStructure(fields, indexes)
    if (err) {
      messageService.warning(err)
      return
    }
    executeSave()
  }

  const executeSave = async () => {
    if (!isEditMode && !tableName.trim()) {
      messageService.warning('请输入表名')
      return
    }

    const sql = generateSQL(tableName)
    setSaving(true)
    try {
      // 分割并执行多条 SQL 语句
      const statements = sql.split(';').filter(stmt => stmt.trim())

      for (const statement of statements) {
        // 确保语句以分号结尾
        const stmtWithSemicolon = statement.trim() + ';'
        await dbService.execute(dataSource, stmtWithSemicolon, undefined, undefined, true)
      }

      if (isEditMode) {
        messageService.success('表结构修改成功')
      } else {
        messageService.success('表创建成功')
      }
      // 建表/改表走直连 SQL，手动失效该库的表列表缓存，否则对象 Tab 的表列表 5 分钟内仍是旧数据
      dbService.clearTablesCacheForDb(dataSource, database)
      // 保存成功后把当前状态作为新的基线，isModified 派生值随即归零
      setOriginalFields(JSON.parse(JSON.stringify(fields)))
      setOriginalIndexes(JSON.parse(JSON.stringify(indexes)))
      setOriginalTableComment(tableComment)
      setOriginalEngine(engine)
      setOriginalCharset(charset)
      setOriginalCollation(collation)
      setSavedTableName(tableName.trim())
      onSave()
    } catch (error) {
      console.error(isEditMode ? '修改表结构失败:' : '创建表失败:', error)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="p-3 pt-0">
      <div className="mb-2 flex items-center gap-2">
        <Button icon={<SaveOutlined />} type="primary" loading={saving} onClick={handleSave}>
          保存
        </Button>
      </div>

      <TableStructureEditor
        fields={fields}
        onFieldsChange={setFields}
        indexes={indexes}
        onIndexesChange={setIndexes}
        tableName={tableName}
        onTableNameChange={isEditMode ? undefined : setTableName}
        tableComment={tableComment}
        onTableCommentChange={setTableComment}
        engine={engine}
        onEngineChange={setEngine}
        charset={charset}
        onCharsetChange={setCharset}
        collation={collation}
        onCollationChange={setCollation}
        loading={loading}
        scrollY="calc(100vh - 480px)"
        sqlPreview={generateSQL(tableName || 'NewTable')}
      />
    </div>
  )
}

export default TableEditor
