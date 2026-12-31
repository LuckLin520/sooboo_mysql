import React, { useState, useEffect } from 'react';
import { Card, Button, Spin, Alert, Checkbox, Tabs, Select } from 'antd';
import { dbService, TableInfo } from '@/services/MysqlService';
import { useAllConnections } from '@/hooks/useAllConnections';
import { getConnectionById } from '@/utils/connectionLookup';
import MonacoEditor, { MonacoDiffEditor } from '@/components/MonacoEditor';

// const useStyle = createStyles(({ css }) => ({
//   tabs: css`

//   `,
// }));

/** 结构比较条目：相同的对象分组复用 modify 比较结果（hasDiff 为 false） */
interface SyncTableEntry {
  name: string;
  hasDiff?: boolean;
  sql: string;
  sourceSql?: string;
  targetSql?: string;
}

interface StrucSyncStep2Props {
  source: {
    connectionId: string;
    databaseName: string;
  };
  target: {
    connectionId: string;
    databaseName: string;
  };
  onSyncSqlChange: (sql: string) => void;
  onPrevious: () => void;
  onNext: () => void;
  createTables: SyncTableEntry[];
  setCreateTables: (tables: SyncTableEntry[]) => void;
  modifyTables: SyncTableEntry[];
  setModifyTables: (tables: SyncTableEntry[]) => void;
  deleteTables: SyncTableEntry[];
  setDeleteTables: (tables: SyncTableEntry[]) => void;
  selectedCreateTables: string[];
  setSelectedCreateTables: (tables: string[]) => void;
  selectedModifyTables: string[];
  setSelectedModifyTables: (tables: string[]) => void;
  selectedDeleteTables: string[];
  setSelectedDeleteTables: (tables: string[]) => void;
}

const StrucSyncStep2: React.FC<StrucSyncStep2Props> = ({
  source,
  target,
  onSyncSqlChange,
  onPrevious,
  onNext,
  createTables,
  setCreateTables,
  modifyTables,
  setModifyTables,
  deleteTables,
  setDeleteTables,
  selectedCreateTables,
  setSelectedCreateTables,
  selectedModifyTables,
  setSelectedModifyTables,
  selectedDeleteTables,
  setSelectedDeleteTables,
}) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>('');
  const [selectedTable, setSelectedTable] = useState<string>('');
  const [sourceTableSql, setSourceTableSql] = useState<string>('');
  const [targetTableSql, setTargetTableSql] = useState<string>('');
  const [sourceTables, setSourceTables] = useState<TableInfo[]>([]);
  const [targetTables, setTargetTables] = useState<TableInfo[]>([]);
  // 结构相同的表（目标库存在同名表且无差异），默认折叠、不参与同步 SQL
  const [identicalTables, setIdenticalTables] = useState<SyncTableEntry[]>([]);
  // 源表名 → 目标表名 的映射，未配置时默认同步到目标库的同名表
  const [tableMappings, setTableMappings] = useState<Record<string, string>>({});
  const [switchingTable, setSwitchingTable] = useState<string>('');
  const allConnections = useAllConnections();

  useEffect(() => {
    // 组件挂载时自动执行比较。步骤间往返不重新挂载，故此比较结果与选择会保留；
    // 更换源/目标库时父级通过 key 重建本组件，这里会重新比较
    compareStructures();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 生成"创建"条目：目标库中不存在该源表对应的目标表
  const buildCreateEntry = async (sourceTable: TableInfo, targetName: string) => {
    const createTableSqlResult = await dbService.executeRaw(source.connectionId, `SHOW CREATE TABLE \`${source.databaseName}\`.\`${sourceTable.name}\``);
    if (createTableSqlResult && createTableSqlResult.length > 0) {
      const createTableSql = createTableSqlResult[0]['Create Table'];
      const targetCreateTableSql = `CREATE TABLE \`${target.databaseName}\`.\`${targetName}\` (` +
        createTableSql.replace(/CREATE TABLE.*?\(/, '') + ';\n';
      return {
        name: sourceTable.name,
        sql: targetCreateTableSql,
        sourceSql: createTableSql,
        targetSql: ''
      } as SyncTableEntry;
    }
    return null;
  };

  // 比较单个源表与目标表的结构差异，生成"修改"条目（无差异时 hasDiff 为 false，归入"相同的对象"）
  const buildModifyEntry = async (sourceTable: TableInfo, targetTable: TableInfo) => {
    const sourceColumns = await dbService.executeRaw(source.connectionId, `SHOW FULL COLUMNS FROM \`${source.databaseName}\`.\`${sourceTable.name}\``);
    const targetColumns = await dbService.executeRaw(target.connectionId, `SHOW FULL COLUMNS FROM \`${target.databaseName}\`.\`${targetTable.name}\``);

    // 获取表属性（引擎、字符集、排序规则等）
    const sourceTableInfo = await dbService.executeRaw(source.connectionId, `SHOW CREATE TABLE \`${source.databaseName}\`.\`${sourceTable.name}\``);
    const targetTableInfo = await dbService.executeRaw(target.connectionId, `SHOW CREATE TABLE \`${target.databaseName}\`.\`${targetTable.name}\``);

    // 获取索引信息
    const sourceIndexes = await dbService.executeRaw(source.connectionId, `SHOW INDEX FROM \`${source.databaseName}\`.\`${sourceTable.name}\``);
    const targetIndexes = await dbService.executeRaw(target.connectionId, `SHOW INDEX FROM \`${target.databaseName}\`.\`${targetTable.name}\``);

    // 检查是否有差异
    let hasDiff = false;
    let tableSql = '';
    // 列变更按类型聚合（ADD / MODIFY 各自连续），组内保持源列顺序
    const addColumnSqls: string[] = [];
    const modifyColumnSqls: string[] = [];

    // 按源表列顺序处理
    for (let i = 0; i < sourceColumns.length; i++) {
      const sourceColumn = sourceColumns[i];
      const targetColumn = targetColumns.find((c: any) => c.Field === sourceColumn.Field);

      if (!targetColumn) {
        // 列不存在，需要添加
        // 构建完整的列定义，包括字符集和排序规则
        let columnDef = `${sourceColumn.Field} ${sourceColumn.Type}`;

        // 确保添加字符集和排序规则
        // 从源表列信息中获取字符集和排序规则
        const type = sourceColumn.Type;
        if (type.includes('varchar') || type.includes('char') || type.includes('text')) {
          if (sourceColumn.Collation) {
            const charset = sourceColumn.Collation.split('_')[0];
            columnDef += ` CHARACTER SET ${charset} COLLATE ${sourceColumn.Collation}`;
          } else {
            // 默认为 utf8mb4 和 utf8mb4_general_ci
            columnDef += ` CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`;
          }
        }

        // 添加 NULL/NOT NULL
        columnDef += ` ${sourceColumn.Null === 'YES' ? 'NULL' : 'NOT NULL'}`;

        // 添加 DEFAULT 值
        if (sourceColumn.Default) {
          columnDef += ` DEFAULT ${sourceColumn.Default}`;
        }

        // 添加注释（如果有）
        if (sourceColumn.Comment) {
          columnDef += ` COMMENT '${sourceColumn.Comment}'`;
        }

        // 添加额外信息（如 AUTO_INCREMENT）
        if (sourceColumn.Extra) {
          columnDef += ` ${sourceColumn.Extra}`;
        }

        // 确定添加位置
        let addSql = '';
        if (i === 0) {
          // 第一个列，添加到表首
          addSql = `ALTER TABLE \`${target.databaseName}\`.\`${targetTable.name}\` ADD COLUMN ${columnDef} FIRST;\n`;
        } else {
          // 非第一个列，添加到前一个列之后
          const previousColumn = sourceColumns[i - 1];
          addSql = `ALTER TABLE \`${target.databaseName}\`.\`${targetTable.name}\` ADD COLUMN ${columnDef} AFTER \`${previousColumn.Field}\`;\n`;
        }

        addColumnSqls.push(addSql);
        hasDiff = true;
      } else {
        // 列存在，比较类型差异
        // 检查是否有差异
        let hasColumnDiff = false;
        if (sourceColumn.Type !== targetColumn.Type ||
            sourceColumn.Null !== targetColumn.Null ||
            sourceColumn.Default !== targetColumn.Default ||
            sourceColumn.Collation !== targetColumn.Collation) {
          hasColumnDiff = true;
        }

        // 比较完整的列定义（包括字符集和排序规则）
        // 从 SHOW CREATE TABLE 中获取完整的列定义进行比较
        if (sourceTableInfo && sourceTableInfo.length > 0 && targetTableInfo && targetTableInfo.length > 0) {
          const sourceCreateTable = sourceTableInfo[0]['Create Table'];
          const targetCreateTable = targetTableInfo[0]['Create Table'];

          // 提取列定义
          const sourceColumnDefMatch = sourceCreateTable.match(new RegExp(`\`${sourceColumn.Field}\`[^,]+`));
          const targetColumnDefMatch = targetCreateTable.match(new RegExp(`\`${sourceColumn.Field}\`[^,]+`));

          if (sourceColumnDefMatch && targetColumnDefMatch) {
            const sourceColumnDef = sourceColumnDefMatch[0];
            const targetColumnDef = targetColumnDefMatch[0];
            if (sourceColumnDef !== targetColumnDef) {
              hasColumnDiff = true;
            }
          }
        }

        if (hasColumnDiff) {
          // 构建完整的列定义，包括字符集和排序规则
          let columnDef = `${sourceColumn.Field} ${sourceColumn.Type}`;

          // 确保添加字符集和排序规则
          // 从源表列信息中获取字符集和排序规则
          const type = sourceColumn.Type;
          if (type.includes('varchar') || type.includes('char') || type.includes('text')) {
            if (sourceColumn.Collation) {
              const charset = sourceColumn.Collation.split('_')[0];
              columnDef += ` CHARACTER SET ${charset} COLLATE ${sourceColumn.Collation}`;
            } else {
              // 默认为 utf8mb4 和 utf8mb4_general_ci
              columnDef += ` CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`;
            }
          }

          // 添加 NULL/NOT NULL
          columnDef += ` ${sourceColumn.Null === 'YES' ? 'NULL' : 'NOT NULL'}`;

          // 添加 DEFAULT 值
          if (sourceColumn.Default) {
            columnDef += ` DEFAULT ${sourceColumn.Default}`;
          }

          // 添加注释（如果有）
          if (sourceColumn.Comment) {
            columnDef += ` COMMENT '${sourceColumn.Comment}'`;
          }

          // 添加额外信息（如 AUTO_INCREMENT）
          if (sourceColumn.Extra) {
            columnDef += ` ${sourceColumn.Extra}`;
          }

          const modifyColumnSql = `ALTER TABLE \`${target.databaseName}\`.\`${targetTable.name}\` MODIFY COLUMN ${columnDef};\n`;
          modifyColumnSqls.push(modifyColumnSql);
          hasDiff = true;
        }
      }
    }

    // 汇总列变更：ADD COLUMN 在前、MODIFY COLUMN 在后，各自连续输出
    tableSql += addColumnSqls.join('') + modifyColumnSqls.join('');

    // 比较表属性（引擎、字符集、排序规则）
    if (sourceTableInfo && sourceTableInfo.length > 0 && targetTableInfo && targetTableInfo.length > 0) {
      const sourceCreateTable = sourceTableInfo[0]['Create Table'];
      const targetCreateTable = targetTableInfo[0]['Create Table'];

      // 提取表属性
      const sourceEngineMatch = sourceCreateTable.match(/ENGINE=(\w+)/i);
      const targetEngineMatch = targetCreateTable.match(/ENGINE=(\w+)/i);
      const sourceCharsetMatch = sourceCreateTable.match(/DEFAULT CHARSET=(\w+)/i);
      const targetCharsetMatch = targetCreateTable.match(/DEFAULT CHARSET=(\w+)/i);
      const sourceCollationMatch = sourceCreateTable.match(/COLLATE=(\w+)/i);
      const targetCollationMatch = targetCreateTable.match(/COLLATE=(\w+)/i);

      // 比较表属性
      const sourceEngine = sourceEngineMatch ? sourceEngineMatch[1] : 'InnoDB';
      const targetEngine = targetEngineMatch ? targetEngineMatch[1] : 'InnoDB';
      const sourceCharset = sourceCharsetMatch ? sourceCharsetMatch[1] : 'utf8mb4';
      const targetCharset = targetCharsetMatch ? targetCharsetMatch[1] : 'utf8mb4';
      const sourceCollation = sourceCollationMatch ? sourceCollationMatch[1] : 'utf8mb4_general_ci';
      const targetCollation = targetCollationMatch ? targetCollationMatch[1] : 'utf8mb4_general_ci';

      if (sourceEngine !== targetEngine || sourceCharset !== targetCharset || sourceCollation !== targetCollation) {
        const alterTableSql = `ALTER TABLE \`${target.databaseName}\`.\`${targetTable.name}\` ENGINE=${sourceEngine} DEFAULT CHARSET=${sourceCharset} COLLATE=${sourceCollation};\n`;
        tableSql += alterTableSql;
        hasDiff = true;
      }
    }

    // 比较索引信息
    // 先删除目标表中不存在于源表的索引
    for (const targetIndex of targetIndexes) {
      const sourceIndex = sourceIndexes.find((s: any) => s.Key_name === targetIndex.Key_name);
      if (!sourceIndex) {
        // 索引不存在，需要删除
        const dropIndexSql = `ALTER TABLE \`${target.databaseName}\`.\`${targetTable.name}\` DROP INDEX \`${targetIndex.Key_name}\`;\n`;
        tableSql += dropIndexSql;
        hasDiff = true;
      }
    }

    // 再添加或修改源表中存在但目标表中不存在或不同的索引
    for (const sourceIndex of sourceIndexes) {
      const targetIndex = targetIndexes.find((t: any) => t.Key_name === sourceIndex.Key_name);
      if (!targetIndex) {
        // 索引不存在，需要添加
        let columns = [];
        // 收集该索引的所有列
        const indexColumns = sourceIndexes.filter((s: any) => s.Key_name === sourceIndex.Key_name);
        for (const col of indexColumns) {
          columns.push(col.Column_name);
        }
        const columnsStr = columns.join(', ');

        // 从源表的 CREATE TABLE 语句中提取完整的索引定义
        if (sourceTableInfo && sourceTableInfo.length > 0) {
          const sourceCreateTable = sourceTableInfo[0]['Create Table'];
          let indexDefMatch;

          if (sourceIndex.Key_name === 'PRIMARY') {
            indexDefMatch = sourceCreateTable.match(new RegExp(`PRIMARY KEY [^\n]+`));
          } else if (sourceIndex.Non_unique === 0) {
            indexDefMatch = sourceCreateTable.match(new RegExp(`UNIQUE KEY \`${sourceIndex.Key_name}\` [^\n]+`));
          } else {
            indexDefMatch = sourceCreateTable.match(new RegExp(`KEY \`${sourceIndex.Key_name}\` [^\n]+`));
          }

          if (indexDefMatch) {
            const indexDef = indexDefMatch[0];
            let addIndexSql = `ALTER TABLE \`${target.databaseName}\`.\`${targetTable.name}\` ADD ${indexDef};\n`;
            tableSql += addIndexSql;
          } else {
            // 如果无法提取完整的索引定义，使用默认格式
            if (sourceIndex.Key_name === 'PRIMARY') {
              const addPrimaryKeySql = `ALTER TABLE \`${target.databaseName}\`.\`${targetTable.name}\` ADD PRIMARY KEY (${columnsStr}) USING BTREE;\n`;
              tableSql += addPrimaryKeySql;
            } else if (sourceIndex.Non_unique === 0) {
              const addUniqueSql = `ALTER TABLE \`${target.databaseName}\`.\`${targetTable.name}\` ADD UNIQUE INDEX \`${sourceIndex.Key_name}\` (${columnsStr}) USING BTREE;\n`;
              tableSql += addUniqueSql;
            } else {
              const addIndexSql = `ALTER TABLE \`${target.databaseName}\`.\`${targetTable.name}\` ADD INDEX \`${sourceIndex.Key_name}\` (${columnsStr}) USING BTREE;\n`;
              tableSql += addIndexSql;
            }
          }
        }
        hasDiff = true;
      } else {
        // 索引存在，比较索引定义
        if (sourceTableInfo && sourceTableInfo.length > 0 && targetTableInfo && targetTableInfo.length > 0) {
          const sourceCreateTable = sourceTableInfo[0]['Create Table'];
          const targetCreateTable = targetTableInfo[0]['Create Table'];
          let sourceIndexDefMatch, targetIndexDefMatch;

          if (sourceIndex.Key_name === 'PRIMARY') {
            sourceIndexDefMatch = sourceCreateTable.match(new RegExp(`PRIMARY KEY [^\n]+`));
            targetIndexDefMatch = targetCreateTable.match(new RegExp(`PRIMARY KEY [^\n]+`));
          } else if (sourceIndex.Non_unique === 0) {
            sourceIndexDefMatch = sourceCreateTable.match(new RegExp(`UNIQUE KEY \`${sourceIndex.Key_name}\` [^\n]+`));
            targetIndexDefMatch = targetCreateTable.match(new RegExp(`UNIQUE KEY \`${targetIndex.Key_name}\` [^\n]+`));
          } else {
            sourceIndexDefMatch = sourceCreateTable.match(new RegExp(`KEY \`${sourceIndex.Key_name}\` [^\n]+`));
            targetIndexDefMatch = targetCreateTable.match(new RegExp(`KEY \`${targetIndex.Key_name}\` [^\n]+`));
          }

          if (sourceIndexDefMatch && targetIndexDefMatch) {
            const sourceIndexDef = sourceIndexDefMatch[0];
            const targetIndexDef = targetIndexDefMatch[0];
            if (sourceIndexDef !== targetIndexDef) {
              // 索引定义不同，先删除再添加
              let dropIndexSql = '';
              if (sourceIndex.Key_name === 'PRIMARY') {
                dropIndexSql = `ALTER TABLE \`${target.databaseName}\`.\`${targetTable.name}\` DROP PRIMARY KEY;\n`;
              } else {
                dropIndexSql = `ALTER TABLE \`${target.databaseName}\`.\`${targetTable.name}\` DROP INDEX \`${targetIndex.Key_name}\`;\n`;
              }
              tableSql += dropIndexSql;
              const addIndexSql = `ALTER TABLE \`${target.databaseName}\`.\`${targetTable.name}\` ADD ${sourceIndexDef};\n`;
              tableSql += addIndexSql;
              hasDiff = true;
            }
          }
        }
      }
    }

    return {
      name: sourceTable.name,
      hasDiff,
      sql: tableSql,
      sourceSql: sourceTableInfo?.[0]?.['Create Table'],
      targetSql: targetTableInfo?.[0]?.['Create Table']
    };
  };

  // 重算"要删除的对象"：目标库中既无同名源表、也未被手动映射占用的表
  const buildDeleteEntries = (
    sourceTableList: TableInfo[],
    targetTableList: TableInfo[],
    mappings: Record<string, string>
  ) => {
    const mappedTargets = new Set(Object.values(mappings));
    return targetTableList
      .filter(t => !sourceTableList.some(s => s.name === t.name) && !mappedTargets.has(t.name))
      .map(t => ({
        name: t.name,
        sql: `DROP TABLE \`${target.databaseName}\`.\`${t.name}\`;\n`
      }));
  };

  const compareStructures = async () => {
    setLoading(true);
    setError('');
    try {
      // 初始化连接
      const sourceConnection = getConnectionById(source.connectionId);
      const targetConnection = getConnectionById(target.connectionId);

      if (!sourceConnection || !targetConnection) {
        throw new Error('数据库连接信息不存在');
      }

      await dbService.ensureDataSource(source.connectionId);
      await dbService.ensureDataSource(target.connectionId);

      // 获取源数据库的表结构
      const sourceTableList = await dbService.getAllTables(source.connectionId, source.databaseName, allConnections);
      const targetTableList = await dbService.getAllTables(target.connectionId, target.databaseName, allConnections);
      setSourceTables(sourceTableList);
      setTargetTables(targetTableList);

      const creates: SyncTableEntry[] = [];
      const modifies: SyncTableEntry[] = [];
      const identicals: SyncTableEntry[] = [];

      // 检查源数据库中的表在目标数据库中对应的映射表
      for (const sourceTable of sourceTableList) {
        const mappedName = tableMappings[sourceTable.name] || sourceTable.name;
        const targetTable = targetTableList.find(t => t.name === mappedName);
        if (!targetTable) {
          // 映射的目标表不存在，需要创建
          const entry = await buildCreateEntry(sourceTable, mappedName);
          if (entry) {
            creates.push(entry);
          }
        } else {
          // 映射的目标表存在，比较结构差异（无差异归入"相同的对象"）
          const entry = await buildModifyEntry(sourceTable, targetTable);
          if (entry) {
            if (entry.hasDiff) {
              modifies.push(entry);
            } else {
              identicals.push(entry);
            }
          }
        }
      }

      // 检查目标数据库中的表是否在源数据库中存在（需要删除的表）
      const deletes = buildDeleteEntries(sourceTableList, targetTableList, tableMappings);

      setCreateTables(creates);
      setModifyTables(modifies);
      setIdenticalTables(identicals);
      setDeleteTables(deletes);

      // 重置选中状态
      setSelectedCreateTables([]);
      setSelectedModifyTables([]);
      setSelectedDeleteTables([]);

      // 重置选中的表
      setSelectedTable('');
      setSourceTableSql('');
      setTargetTableSql('');
    } catch (error) {
      console.error('比较数据库结构失败:', error);
      setError(error instanceof Error ? error.message : '未知错误');
    } finally {
      setLoading(false);
    }
  };

  // 依据当前映射重算某个源表的条目：目标表存在 → 比较修改（无差异归入"相同的对象"），不存在 → 创建
  const buildEntryFor = async (sourceName: string, mappings: Record<string, string>) => {
    const sourceTable = sourceTables.find(t => t.name === sourceName);
    if (!sourceTable) {
      return null;
    }
    const mappedName = mappings[sourceName] || sourceName;
    const targetTable = targetTables.find(t => t.name === mappedName);
    const entry: SyncTableEntry | null = targetTable
      ? await buildModifyEntry(sourceTable, targetTable)
      : await buildCreateEntry(sourceTable, mappedName);
    return entry ? { entry, hasTarget: !!targetTable } : null;
  };

  // 切换源表的目标表（默认同名），实时重算差异与删除列表。
  // 目标表可任意选择：被其他源表占用时以本次选择为准，被挤掉的源表映射回退同名（自动处理冲突）
  const handleTargetTableChange = async (sourceName: string, newTargetName: string) => {
    setSwitchingTable(sourceName);
    const prevMappings = tableMappings;
    const newMappings = { ...tableMappings };
    if (newTargetName === sourceName) {
      // 与源表同名（默认映射），清除手动映射
      delete newMappings[sourceName];
    } else {
      newMappings[sourceName] = newTargetName;
    }

    // 同一目标表只认最新一次选择：撤销其他源表指向该目标表的手动映射
    const affected = [sourceName];
    for (const table of sourceTables) {
      if (table.name !== sourceName && newMappings[table.name] === newTargetName) {
        delete newMappings[table.name];
        affected.push(table.name);
      }
    }
    setTableMappings(newMappings);

    try {
      const sourceConnection = getConnectionById(source.connectionId);
      const targetConnection = getConnectionById(target.connectionId);

      if (!sourceConnection || !targetConnection) {
        throw new Error('数据库连接信息不存在');
      }

      await dbService.ensureDataSource(source.connectionId);
      await dbService.ensureDataSource(target.connectionId);

      // 受影响的源表条目在"创建/修改/相同"三组间重新归位
      const newCreates = createTables.filter(t => !affected.includes(t.name));
      const newModifies = modifyTables.filter(t => !affected.includes(t.name));
      const newIdenticals = identicalTables.filter(t => !affected.includes(t.name));

      for (const name of affected) {
        const built = await buildEntryFor(name, newMappings);
        if (!built) {
          continue;
        }
        if (!built.hasTarget) {
          newCreates.push(built.entry);
        } else if (built.entry.hasDiff) {
          newModifies.push(built.entry);
        } else {
          newIdenticals.push(built.entry);
        }
      }

      setCreateTables(newCreates);
      setModifyTables(newModifies);
      setIdenticalTables(newIdenticals);

      // 重算删除列表：被映射占用的目标表不再删除
      const newDeletes = buildDeleteEntries(sourceTables, targetTables, newMappings);
      setDeleteTables(newDeletes);
      setSelectedDeleteTables(selectedDeleteTables.filter(name => newDeletes.some(d => d.name === name)));

      // 勾选状态跟随条目迁移
      const newSelectedCreates = selectedCreateTables.filter(n => !affected.includes(n));
      const newSelectedModifies = selectedModifyTables.filter(n => !affected.includes(n));
      for (const name of affected) {
        if (!selectedCreateTables.includes(name) && !selectedModifyTables.includes(name)) {
          continue;
        }
        if (newCreates.some(t => t.name === name)) {
          newSelectedCreates.push(name);
        } else if (newModifies.some(t => t.name === name)) {
          newSelectedModifies.push(name);
        }
      }
      setSelectedCreateTables(newSelectedCreates);
      setSelectedModifyTables(newSelectedModifies);

      // 刷新正在查看的 DDL 比较；条目消失或删除表被占用时清空
      if (affected.includes(selectedTable)) {
        const entry = [...newCreates, ...newModifies, ...newIdenticals].find(t => t.name === selectedTable);
        if (entry) {
          setSourceTableSql(entry.sourceSql || '');
          setTargetTableSql(entry.targetSql || '');
        } else {
          setSelectedTable('');
          setSourceTableSql('');
          setTargetTableSql('');
        }
      } else if (deleteTables.some(t => t.name === selectedTable) && !newDeletes.some(d => d.name === selectedTable)) {
        setSelectedTable('');
        setSourceTableSql('');
        setTargetTableSql('');
      }
    } catch (error) {
      // 比较失败时回滚映射
      setTableMappings(prevMappings);
      console.error('切换目标表失败:', error);
      setError(error instanceof Error ? error.message : '未知错误');
    } finally {
      setSwitchingTable('');
    }
  };

  const handleTableSelect = async (tableName: string, type: string) => {
    setSelectedTable(tableName);
    if (type === 'create') {
      const table = createTables.find(t => t.name === tableName);
      if (table) {
        setSourceTableSql(table.sourceSql || '');
        setTargetTableSql('');
      }
    } else if (type === 'modify' || type === 'identical') {
      const pool = type === 'modify' ? modifyTables : identicalTables;
      const table = pool.find(t => t.name === tableName);
      if (table) {
        setSourceTableSql(table.sourceSql || '');
        setTargetTableSql(table.targetSql || '');
      }
    } else if (type === 'delete') {
      setSourceTableSql('');
      // 获取目标表的建表语句
      try {
        const targetConnection = getConnectionById(target.connectionId);
        if (targetConnection) {
          await dbService.ensureDataSource(target.connectionId);
          const createTableSqlResult = await dbService.executeRaw(target.connectionId, `SHOW CREATE TABLE \`${target.databaseName}\`.\`${tableName}\``);
          if (createTableSqlResult && createTableSqlResult.length > 0) {
            setTargetTableSql(createTableSqlResult[0]['Create Table']);
          } else {
            setTargetTableSql('');
          }
        }
      } catch (error) {
        console.error('获取目标表结构失败:', error);
        setTargetTableSql('');
      }
    }
  };

  const handleCreateTableCheck = (tableName: string, checked: boolean) => {
    if (checked) {
      setSelectedCreateTables([...selectedCreateTables, tableName]);
    } else {
      setSelectedCreateTables(selectedCreateTables.filter(name => name !== tableName));
    }
  };

  const handleModifyTableCheck = (tableName: string, checked: boolean) => {
    if (checked) {
      setSelectedModifyTables([...selectedModifyTables, tableName]);
    } else {
      setSelectedModifyTables(selectedModifyTables.filter(name => name !== tableName));
    }
  };

  const handleDeleteTableCheck = (tableName: string, checked: boolean) => {
    if (checked) {
      setSelectedDeleteTables([...selectedDeleteTables, tableName]);
    } else {
      setSelectedDeleteTables(selectedDeleteTables.filter(name => name !== tableName));
    }
  };

  const handleNext = () => {
    // 根据选中的表生成对应的 SQL 语句
    let sql = '';

    // 处理要创建的表
    for (const tableName of selectedCreateTables) {
      const table = createTables.find(t => t.name === tableName);
      if (table) {
        sql += table.sql + '\n';
      }
    }

    // 处理要修改的表
    for (const tableName of selectedModifyTables) {
      const table = modifyTables.find(t => t.name === tableName);
      if (table) {
        sql += table.sql + '\n';
      }
    }

    // 处理要删除的表
    for (const tableName of selectedDeleteTables) {
      const table = deleteTables.find(t => t.name === tableName);
      if (table) {
        sql += table.sql + '\n';
      }
    }

    onSyncSqlChange(sql);
    onNext();
  };

  const renderOperationIcon = (type: string) => {
    switch (type) {
      case 'create':
        return <span style={{ color: '#52c41a' }}>+</span>;
      case 'modify':
        return <span style={{ color: '#1890ff' }}>→</span>;
      case 'delete':
        return <span style={{ color: '#ff4d4f' }}>×</span>;
      case 'identical':
        return <span style={{ color: '#8c8c8c' }}>=</span>;
      default:
        return null;
    }
  };
  // 无任何源表差异且目标库无多余表时视为"结构一致"（相同对象分组仍展示）
  const isSame = (createTables.length === 0 && modifyTables.length === 0 && deleteTables.length === 0)

  // 目标表可任意选择，不做占用禁用；同表冲突由 handleTargetTableChange 以最新选择为准自动处理
  const getTargetOptions = (sourceName: string) => {
    const options: { label: string; value: string }[] = targetTables.map(t => ({
      label: t.name,
      value: t.name,
    }));
    // 目标库中不存在同名表时，允许选择"（新建）"
    if (!targetTables.some(t => t.name === sourceName)) {
      options.unshift({ label: '（新建）', value: sourceName });
    }
    return options;
  };

  const renderTargetSelect = (tableName: string) => (
    <Select
      size="small"
      variant="borderless"
      value={tableMappings[tableName] || tableName}
      options={getTargetOptions(tableName)}
      loading={switchingTable === tableName}
      disabled={switchingTable !== ''}
      onChange={(value) => handleTargetTableChange(tableName, value)}
      onClick={(e) => e.stopPropagation()}
      showSearch={{ optionFilterProp: 'label' }}
      popupMatchSelectWidth={false}
      style={{ minWidth: 80, fontSize: 11, height: 22 }}
    />
  );

  return (
    <div className="step_wrap">
      <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <div style={{ marginRight: 16, fontSize: 16 }}>
            {getConnectionById(source.connectionId)?.name} ({source.databaseName})
          </div>
          <div style={{ marginRight: 16, fontSize: 24 }}>→</div>
          <div style={{ fontSize: 16 }}>
            {getConnectionById(target.connectionId)?.name} ({target.databaseName})
          </div>
        </div>
      </div>

      {error && (
        <Alert
          title="错误"
          description={error}
          type="error"
          style={{ marginBottom: 24 }}
        />
      )}

      <div style={{flex: 1, display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 12 }}>
        <Card title="对象列表" size="small" style={{ width: '100%' }} styles={{ body: { padding: '4px 8px 2px' } }}>
          {loading ? (
            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', padding: 40 }}>
              <div>
                <Spin description="正在比较数据库结构..." />
                <div style={{ marginTop: 16, textAlign: 'center' }}>正在获取表结构...</div>
              </div>
            </div>
          ) : isSame && identicalTables.length === 0 ? (
            <div style={{ padding: 40, textAlign: 'center' }}>
              源数据库和目标数据库结构一致，无需同步
            </div>
          ) : (
            <Tabs
              size="small"
              tabBarStyle={{ marginBottom: 4 }}
              items={[
                ...(identicalTables.length > 0 ? [{
                  key: 'identical',
                  label: `相同 (${identicalTables.length})`,
                  children: (
                    <div style={{ maxHeight: 300, overflow: 'auto' }}>
                      {identicalTables.map((table, index) => (
                        <div
                          key={index}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            padding: '0 6px',
                            minHeight: 22,
                            fontSize: 11,
                            lineHeight: '22px',
                            borderBottom: '1px solid #f5f5f5',
                            cursor: 'pointer',
                            backgroundColor: selectedTable === table.name ? '#e6f7ff' : 'white'
                          }}
                          onClick={() => handleTableSelect(table.name, 'identical')}
                        >
                          <div style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{table.name}</div>
                          <div style={{ marginRight: 4 }}>{renderOperationIcon('identical')}</div>
                          {renderTargetSelect(table.name)}
                        </div>
                      ))}
                    </div>
                  )
                }] : []),
                ...(modifyTables.length > 0 ? [{
                  key: 'modify',
                  label: `修改 (${selectedModifyTables.length}/${modifyTables.length})`,
                  children: (
                    <div style={{ maxHeight: 300, overflow: 'auto' }}>
                      {modifyTables.map((table, index) => (
                        <div
                          key={index}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            padding: '0 6px',
                            minHeight: 22,
                            fontSize: 11,
                            lineHeight: '22px',
                            borderBottom: '1px solid #f5f5f5',
                            cursor: 'pointer',
                            backgroundColor: selectedTable === table.name ? '#e6f7ff' : 'white'
                          }}
                          onClick={() => handleTableSelect(table.name, 'modify')}
                        >
                          <Checkbox
                            style={{ marginRight: 4, transform: 'scale(0.85)', transformOrigin: 'center' }}
                            checked={selectedModifyTables.includes(table.name)}
                            onClick={e => e.stopPropagation()}
                            onChange={(e) => handleModifyTableCheck(table.name, e.target.checked)}
                          />
                          <div style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{table.name}</div>
                          <div style={{ marginRight: 4 }}>{renderOperationIcon('modify')}</div>
                          {renderTargetSelect(table.name)}
                        </div>
                      ))}
                    </div>
                  )
                }] : []),
                ...(deleteTables.length > 0 ? [{
                  key: 'delete',
                  label: `删除 (${selectedDeleteTables.length}/${deleteTables.length})`,
                  children: (
                    <div style={{ maxHeight: 300, overflow: 'auto' }}>
                      {deleteTables.map((table, index) => (
                        <div
                          key={index}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            padding: '0 6px',
                            minHeight: 22,
                            fontSize: 11,
                            lineHeight: '22px',
                            borderBottom: '1px solid #f5f5f5',
                            cursor: 'pointer',
                            backgroundColor: selectedTable === table.name ? '#e6f7ff' : 'white'
                          }}
                          onClick={() => handleTableSelect(table.name, 'delete')}
                        >
                          <Checkbox
                            style={{ marginRight: 4, transform: 'scale(0.85)', transformOrigin: 'center' }}
                            checked={selectedDeleteTables.includes(table.name)}
                            onClick={e => e.stopPropagation()}
                            onChange={(e) => handleDeleteTableCheck(table.name, e.target.checked)}
                          />
                          <div style={{ flex: 1 }}></div>
                          <div style={{ marginRight: 4 }}>{renderOperationIcon('delete')}</div>
                          <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{table.name}</div>
                        </div>
                      ))}
                    </div>
                  )
                }] : []),
                ...(createTables.length > 0 ? [{
                  key: 'create',
                  label: `创建 (${selectedCreateTables.length}/${createTables.length})`,
                  children: (
                    <div style={{ maxHeight: 300, overflow: 'auto' }}>
                      {createTables.map((table, index) => (
                        <div
                          key={index}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            padding: '0 6px',
                            minHeight: 22,
                            fontSize: 11,
                            lineHeight: '22px',
                            borderBottom: '1px solid #f5f5f5',
                            cursor: 'pointer',
                            backgroundColor: selectedTable === table.name ? '#e6f7ff' : 'white'
                          }}
                          onClick={() => handleTableSelect(table.name, 'create')}
                        >
                          <Checkbox
                            style={{ marginRight: 4, transform: 'scale(0.85)', transformOrigin: 'center' }}
                            checked={selectedCreateTables.includes(table.name)}
                            onClick={e => e.stopPropagation()}
                            onChange={(e) => handleCreateTableCheck(table.name, e.target.checked)}
                          />
                          <div style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{table.name}</div>
                          <div style={{ marginRight: 4 }}>{renderOperationIcon('create')}</div>
                          {renderTargetSelect(table.name)}
                        </div>
                      ))}
                    </div>
                  )
                }] : []),
              ]}
            />
          )}
        </Card>

        {
          (!isSame || identicalTables.length > 0) && <Card title="DDL比较" className="step_wrap_full">
          {selectedTable ? (
            <Tabs
              defaultActiveKey="ddl"
              items={[
                {
                  key: 'ddl',
                  label: 'DDL比较',
                  children: (
                    <MonacoDiffEditor
                      language="mysql"
                      original={sourceTableSql}
                      modified={targetTableSql}
                      options={{
                        // 隐藏（切到第 3 步）再显示时需要重新布局
                        automaticLayout: true,
                        // 隐藏中间的同步箭头按钮
                        renderIndicators: false,
                        readOnly: true,
                        scrollBeyondLastLine: false,
                        contextmenu: false,
                      }}
                    />
                  )
                },
                {
                  key: 'script',
                  label: '部署脚本',
                  children: (
                    <MonacoEditor
                      language="mysql"
                      value={createTables.find(t => t.name === selectedTable)?.sql ||
                       modifyTables.find(t => t.name === selectedTable)?.sql ||
                       deleteTables.find(t => t.name === selectedTable)?.sql ||
                       ''}
                      options={{
                        readOnly: true,
                        automaticLayout: true,
                        minimap: { enabled: false },
                        folding: false,
                        scrollBeyondLastLine: false,
                        contextmenu: false,
                      }}
                    />
                  )
                }
              ]}
            />
          ) : (
            <div style={{ padding: 40, textAlign: 'center' }}>
              请选择一个表查看详细信息
            </div>
          )}
        </Card>
        }
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
        <Button onClick={onPrevious}>
          上一步
        </Button>
        <div style={{ display: 'flex', gap: 12 }}>
          <Button onClick={compareStructures} loading={loading}>
            重新比较
          </Button>
          <Button
            type="primary"
            onClick={handleNext}
            disabled={(selectedCreateTables.length === 0 && selectedModifyTables.length === 0 && selectedDeleteTables.length === 0)}
          >
            下一步
          </Button>
        </div>
      </div>
    </div>
  );
};

export default StrucSyncStep2;
