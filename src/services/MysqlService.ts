import { DbConfig } from '@/types/db';
import dbConnectionService, { DbConnection } from '@/services/dbConnectionService';
import cloudConnectionService from '@/services/cloudConnectionService';
import messageService from './messageService';
import { metadataService } from '@/services/metadataService';
import { sqlLogService } from '@/utils/sqlLogService';

/** 表元信息（information_schema.tables 一行映射） */
export interface TableInfo {
  name: string;
  autoIncrement: number;
  modifyDate: string;
  dataLength: string;
  engine: string;
  rows: number;
  comment: string;
}

/** 轻量表清单（仅 name + comment），供左侧树渲染表名 + hover 注释 */
export interface TableMeta {
  name: string;
  comment: string;
}

class MysqlService {
  // 库信息缓存（字符集/排序规则/大小/创建时间），TTL 5 分钟，连接关闭时按数据源清
  private databaseInfoCache = new Map<string, { data: Record<string, unknown>; timestamp: number }>()
  private static readonly DB_INFO_TTL = 5 * 60 * 1000
  // 表列表缓存（name/comment 等），TTL 5 分钟；in-flight 复用防并发重复查询；DDL/断连时清除
  private tablesCache = new Map<string, { data: TableInfo[]; timestamp: number; loading: Promise<TableInfo[]> | null }>()
  // 轻量表清单缓存（仅 name+comment），供左侧树展开库节点；独立于 tablesCache，互不干扰
  private tablesBriefCache = new Map<string, { data: TableMeta[]; timestamp: number; loading: Promise<TableMeta[]> | null }>()
  private static readonly TABLES_TTL = 5 * 60 * 1000

  private async invoke(channel: string, ...args: any[]): Promise<any> {
    try {
      const result = await window.ipcRenderer.invoke(channel, ...args)
      // 主进程 execute 返回 { rows, fields }：提取 rows，fields 挂到 rows._fields 供 SqlEditor 建表头
      if (result && typeof result === 'object' && 'rows' in result && 'fields' in result) {
        const { rows, fields } = result as { rows: any; fields: any }
        if (fields && rows && typeof rows === 'object') (rows as any)._fields = fields
        return rows
      }
      return result
    } catch (error: any) {
      const msg = error?.message || String(error)
      const cleaned = msg.replace(/^Error invoking remote method '[^']*':\s*/i, '')
      throw new Error(cleaned)
    }
  }

  /** 执行SQL并记录日志（不弹错误提示）。shouldLog=false 时不记日志。 */
  private async executeSql(dataSourceId: string, sql: string, params?: any[], shouldLog: boolean = false): Promise<any> {
    const startTime = Date.now()
    try {
      const rows = await this.invoke('mysql:db:execute', dataSourceId, sql, params)

      let affectedRows: number | undefined
      if (rows && !Array.isArray(rows) && typeof rows.affectedRows === 'number') {
        affectedRows = rows.affectedRows
      }

      if (shouldLog) {
        sqlLogService.addLog({ sql: sql.trim(), dataSourceId, status: 'success', duration: Date.now() - startTime, affectedRows })
      }
      return rows
    } catch (error: any) {
      if (shouldLog) {
        sqlLogService.addLog({ sql: sql.trim(), dataSourceId, status: 'error', error: error?.message || String(error), duration: Date.now() - startTime })
      }
      throw error
    }
  }

  async testConnection(config: DbConfig): Promise<{ success: boolean; error?: string }> {
    try {
      config.connectTimeout = 2000;
      const result = await this.invoke('mysql:db:testConnection', config);
      return { success: result };
    } catch (error: any) {
      console.error('数据库连接测试失败:', error);
      let errorMessage = error.message || String(error);
      const match = errorMessage.match(/Error: (.*)$/);
      if (match && match[1]) {
        errorMessage = match[1];
      }
      return { success: false, error: errorMessage };
    }
  }

  async initPool(config: DbConfig): Promise<boolean> {
    try {
      const result = await this.invoke('mysql:db:initPool', config);
      return result;
    } catch (error) {
      console.error('数据库连接池初始化失败:', error);
      return false;
    }
  }

  async closePool(): Promise<boolean> {
    try {
      const result = await this.invoke('mysql:db:closePool');
      return result;
    } catch (error) {
      console.error('数据库连接池关闭失败:', error);
      return false;
    }
  }

  async execute(dataSourceId: string, sql: string, params?: any[], showMsg: boolean = true, shouldLog: boolean = false, queryId?: string, dedupCols?: boolean): Promise<any> {
    const startTime = Date.now()
    try {
      const rows = await this.invoke('mysql:db:execute', dataSourceId, sql, params, queryId, dedupCols);
      rows?.forEach?.((r: any, i: number)=> {
        r._SOOBOO_INDEX_KEY = i
      });

      // 提取 affectedRows（INSERT/UPDATE/DELETE 返回 ResultSetHeader）
      let affectedRows: number | undefined
      if (rows && !Array.isArray(rows) && typeof rows.affectedRows === 'number') {
        affectedRows = rows.affectedRows
      }

      if (shouldLog) {
        sqlLogService.addLog({
          sql: sql.trim(),
          dataSourceId,
          status: 'success',
          duration: Date.now() - startTime,
          affectedRows,
        })
      }
      return rows;
    } catch (error: any) {
      if (shouldLog) {
        sqlLogService.addLog({
          sql: sql.trim(),
          dataSourceId,
          status: 'error',
          error: error?.message || String(error),
          duration: Date.now() - startTime,
        })
      }
      console.error('SQL 执行失败:', error);
      if (showMsg) {
       if (error.message.includes('No database selected')) {
          messageService.warning('未指定数据库')
        } else if (error.message.includes('超出数据源执行范围')) {
          messageService.warning(error.message)
        } else {
          messageService.error(`SQL 执行失败: ${error.message}`)
        }
      }
      throw error;
    }
  }

  /**
   * 执行 SQL 但不注入 _SOOBOO_INDEX_KEY、不弹 message。
   * 适用于：跨数据源数据搬运、需要把结果原样喂给下一条 SQL 的场景。
   * 仍会记 sqlLog，失败时抛错由调用方处理。
   */
  async executeRaw(dataSourceId: string, sql: string, params?: any[], shouldLog: boolean = false): Promise<any> {
    return await this.executeSql(dataSourceId, sql, params, shouldLog)
  }

  async stopExecute(queryId: string): Promise<boolean> {
    try {
      const result = await this.invoke('mysql:db:stopExecute', queryId);
      return result;
    } catch (error) {
      console.error('停止 SQL 执行失败:', error);
      throw error;
    }
  }

  async getAllTables(dataSourceId: string, databaseName?: string, connections?: DbConnection[], force: boolean = false): Promise<TableInfo[]> {
    try {
      const dataSourceIds = await this.getDataSourceIds();

      if (!dataSourceIds.includes(dataSourceId)) {
        const connList = connections || [];
        const connectionInfo = connList.find((conn: any) => conn.id === dataSourceId);
        if (connectionInfo) {
          await this.initDataSource(dataSourceId, connectionInfo);
        }
      }

      // 表列表缓存：5 分钟 TTL + in-flight 复用，避免左侧树展开库/展开表节点重复查询 information_schema.tables
      const cacheKey = `${dataSourceId}:${databaseName}`
      if (databaseName && !force) {
        const cached = this.tablesCache.get(cacheKey)
        if (cached) {
          if (Date.now() - cached.timestamp < MysqlService.TABLES_TTL) return cached.data
          if (cached.loading) return cached.loading
        }
      }

      const loading = (async (): Promise<TableInfo[]> => {
        const rows = await this.executeSql(dataSourceId,
          `SELECT
            TABLE_NAME AS name,
            ENGINE AS engine,
            TABLE_ROWS AS \`rows\`,
            ROUND(DATA_LENGTH / 1024, 2) AS dataLength,
            AUTO_INCREMENT AS autoIncrement,
            UPDATE_TIME AS modifyDate,
            TABLE_COMMENT AS comment
          FROM
            information_schema.tables
          WHERE
            TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'
          ORDER BY
            TABLE_NAME;`,
          [databaseName]
        );
        const data: TableInfo[] = Array.isArray(rows) ? rows.map((row: any) => ({
          name: row.name,
          autoIncrement: row.autoIncrement || 0,
          modifyDate: row.modifyDate ? new Date(row.modifyDate).toLocaleDateString() : '',
          dataLength: row.dataLength ? `${row.dataLength} KB` : '0 KB',
          engine: row.engine || 'InnoDB',
          rows: row.rows || 0,
          comment: row.comment || '',
        })) : []
        if (databaseName) {
          this.tablesCache.set(cacheKey, { data, timestamp: Date.now(), loading: null })
        }
        return data
      })().catch((err) => {
        // 查询失败：清 in-flight 标记，下次调用可重试
        if (databaseName) {
          const cur = this.tablesCache.get(cacheKey)
          if (cur) cur.loading = null
        }
        throw err
      })

      if (databaseName) {
        const existing = this.tablesCache.get(cacheKey)
        if (existing) {
          existing.loading = loading
        } else {
          this.tablesCache.set(cacheKey, { data: [], timestamp: 0, loading })
        }
      }

      return loading
    } catch (error) {
      console.error('获取所有表失败:', error);
      throw error;
    }
  }

  /**
   * 轻量获取表清单（仅 name + comment），供左侧树展开库节点渲染表名 + hover 注释。
   * 比 getAllTables 少查 ENGINE/ROWS/DATA_LENGTH 等详情字段，大库下更快；独立缓存，与 getAllTables 互不干扰。
   */
  async getTablesBrief(dataSourceId: string, databaseName?: string, connections?: DbConnection[], force: boolean = false): Promise<TableMeta[]> {
    try {
      const dataSourceIds = await this.getDataSourceIds();

      if (!dataSourceIds.includes(dataSourceId)) {
        const connList = connections || [];
        const connectionInfo = connList.find((conn: any) => conn.id === dataSourceId);
        if (connectionInfo) {
          await this.initDataSource(dataSourceId, connectionInfo);
        }
      }

      const cacheKey = `${dataSourceId}:${databaseName}`
      if (databaseName && !force) {
        const cached = this.tablesBriefCache.get(cacheKey)
        if (cached) {
          if (Date.now() - cached.timestamp < MysqlService.TABLES_TTL) return cached.data
          if (cached.loading) return cached.loading
        }
      }

      const loading = (async (): Promise<TableMeta[]> => {
        const rows = await this.executeSql(dataSourceId,
          `SELECT TABLE_NAME AS name, TABLE_COMMENT AS comment
           FROM information_schema.tables
           WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'
           ORDER BY TABLE_NAME;`,
          [databaseName]
        );
        const data: TableMeta[] = Array.isArray(rows) ? rows.map((row: any) => ({ name: row.name, comment: row.comment || '' })) : []
        if (databaseName) {
          this.tablesBriefCache.set(cacheKey, { data, timestamp: Date.now(), loading: null })
        }
        return data
      })().catch((err) => {
        if (databaseName) {
          const cur = this.tablesBriefCache.get(cacheKey)
          if (cur) cur.loading = null
        }
        throw err
      })

      if (databaseName) {
        const existing = this.tablesBriefCache.get(cacheKey)
        if (existing) {
          existing.loading = loading
        } else {
          this.tablesBriefCache.set(cacheKey, { data: [], timestamp: 0, loading })
        }
      }

      return loading
    } catch (error) {
      console.error('获取表清单失败:', error);
      throw error;
    }
  }

  async getAllDatabases(dataSourceId: string, connections?: DbConnection[]): Promise<string[]> {
    try {
      const rows = await this.invoke('mysql:db:getAllDatabases', dataSourceId);
      if (Array.isArray(rows)) {
        let databases = rows.map(row => {
          if (typeof row === 'object' && row !== null) {
            return row.Database || row.database || Object.values(row)[0] || '';
          }
          return String(row);
        }).filter(db => db);

        const connList = connections || [];
        const connectionInfo = connList.find((conn: any) => conn.id === dataSourceId);
        if (connectionInfo?.database && !connectionInfo.isShowAll) {
          databases = databases.filter(db => db === connectionInfo.database);
        }

        return databases;
      }
      return [];
    } catch (error: any) {
      console.error('获取所有数据库失败:', error);
      const errorMessage = this.formatConnectionError(error);
      messageService.error(errorMessage);
      throw new Error(errorMessage);
    }
  }

  private formatConnectionError(error: any): string {
    const message = error.message || String(error);

    if (message.includes('ECONNREFUSED')) {
      return '无法连接到数据库服务器，请检查：\n1. MySQL服务是否已启动\n2. 主机地址和端口是否正确\n3. 防火墙是否允许访问';
    }

    if (message.includes('ETIMEDOUT')) {
      return '连接数据库服务器超时，请检查：\n1. 网络连接是否正常\n2. 数据库服务器是否可达\n3. 服务器防火墙设置';
    }

    if (message.includes('ER_ACCESS_DENIED_ERROR')) {
      return '数据库登录失败，请检查：\n1. 用户名是否正确\n2. 密码是否正确\n3. 是否有权限访问该数据库';
    }

    if (message.includes('ER_BAD_DB_ERROR')) {
      return '指定的数据库不存在，请确认数据库名称是否正确';
    }

    if (message.includes('ER_SERVER_SHUTDOWN')) {
      return '数据库服务器已关闭，请联系管理员';
    }

    if (message.includes('PROTOCOL_CONNECTION_LOST')) {
      return '数据库连接已断开，请检查网络连接或重新连接';
    }

    return `数据库操作失败：${message}`;
  }

  /**
   * 批量获取所有数据库信息（name/charset/collation/size/create_time），一次 IPC 替代 N 次 getDatabaseInfo。
   * 与 getAllDatabases 一样应用 isShowAll 过滤：绑定了单库且未开启"显示全部"时只返回该库。
   */
  async getAllDatabasesInfo(dataSourceId: string, connections?: DbConnection[]): Promise<Array<{
    name: string;
    charset: string;
    collation: string;
    size: string;
    create_time: string | null;
  }>> {
    try {
      const rows = await this.invoke('mysql:db:getAllDatabasesInfo', dataSourceId);
      let list: Array<{
        name: string;
        charset: string;
        collation: string;
        size: string;
        create_time: string | null;
      }> = Array.isArray(rows) ? rows : [];

      const connList = connections || [];
      const connectionInfo = connList.find((conn) => conn.id === dataSourceId);
      if (connectionInfo?.database && !connectionInfo.isShowAll) {
        list = list.filter((db) => db.name === connectionInfo.database);
      }

      return list;
    } catch (error) {
      console.error('批量获取数据库信息失败:', error);
      throw error;
    }
  }

  async getDatabaseInfo(dataSourceId: string, databaseName: string): Promise<any> {
    const cacheKey = `${dataSourceId}:${databaseName}`
    const cached = this.databaseInfoCache.get(cacheKey)
    if (cached && Date.now() - cached.timestamp < MysqlService.DB_INFO_TTL) {
      return cached.data
    }
    try {
      const rows = await this.invoke('mysql:db:getDatabaseInfo', dataSourceId, databaseName);
      const data = rows[0] || null
      this.databaseInfoCache.set(cacheKey, { data, timestamp: Date.now() })
      return data
    } catch (error) {
      console.error('获取数据库信息失败:', error);
      throw error;
    }
  }

  async getServerInfo(dataSourceId: string): Promise<any> {
    try {
      const rows = await this.invoke('mysql:db:getServerInfo', dataSourceId);
      return rows[0] || null;
    } catch (error) {
      throw error;
    }
  }

  async getCharacterSets(dataSourceId: string): Promise<any[]> {
    try {
      const rows = await this.invoke('mysql:db:getCharacterSets', dataSourceId);
      return rows || [];
    } catch (error) {
      console.error('获取字符集列表失败:', error);
      throw error;
    }
  }

  async getCollations(dataSourceId: string, characterSet?: string): Promise<any[]> {
    try {
      const rows = await this.invoke('mysql:db:getCollations', dataSourceId, characterSet);
      return rows || [];
    } catch (error) {
      console.error('获取排序规则列表失败:', error);
      throw error;
    }
  }

  async createDatabase(dataSourceId: string, databaseName: string, characterSet: string, collation: string): Promise<boolean> {
    const startTime = Date.now()
    const sql = `CREATE DATABASE \`${databaseName}\`${characterSet ? ` CHARACTER SET ${characterSet}` : ''}${collation ? ` COLLATE ${collation}` : ''}`
    try {
      const result = await this.invoke('mysql:db:createDatabase', dataSourceId, databaseName, characterSet, collation);
      sqlLogService.addLog({ sql, dataSourceId, status: 'success', duration: Date.now() - startTime })
      // 刷新元数据缓存
      metadataService.refresh(dataSourceId).catch(console.error);
      return result;
    } catch (error) {
      sqlLogService.addLog({ sql, dataSourceId, status: 'error', error: error instanceof Error ? error.message : String(error), duration: Date.now() - startTime })
      console.error('创建数据库失败:', error);
      throw error;
    }
  }

  async dropDatabase(dataSourceId: string, databaseName: string): Promise<boolean> {
    const startTime = Date.now()
    const sql = `DROP DATABASE \`${databaseName}\``
    try {
      const result = await this.invoke('mysql:db:dropDatabase', dataSourceId, databaseName);
      sqlLogService.addLog({ sql, dataSourceId, status: 'success', duration: Date.now() - startTime })
      if (result) {
        metadataService.refresh(dataSourceId).catch(console.error);
        this.clearTablesCacheForDb(dataSourceId, databaseName);
      }
      return result;
    } catch (error) {
      sqlLogService.addLog({ sql, dataSourceId, status: 'error', error: error instanceof Error ? error.message : String(error), duration: Date.now() - startTime })
      console.error('删除数据库失败:', error);
      throw error;
    }
  }

  async dropTable(dataSourceId: string, databaseName: string, tableName: string): Promise<boolean> {
    try {
      const sql = `DROP TABLE \`${databaseName}\`.\`${tableName}\``;
      await this.executeSql(dataSourceId, sql, undefined, true);
      metadataService.refresh(dataSourceId).catch(console.error);
      this.clearTablesCacheForDb(dataSourceId, databaseName);
      return true;
    } catch (error) {
      console.error('删除表失败:', error);
      throw error;
    }
  }

  /** 清空表：TRUNCATE TABLE，删除全部行并重置自增值，表结构保留 */
  async truncateTable(dataSourceId: string, databaseName: string, tableName: string): Promise<boolean> {
    try {
      const sql = `TRUNCATE TABLE \`${databaseName}\`.\`${tableName}\``;
      await this.executeSql(dataSourceId, sql, undefined, true);
      metadataService.refresh(dataSourceId).catch(console.error);
      this.clearTablesCacheForDb(dataSourceId, databaseName);
      return true;
    } catch (error) {
      console.error('清空表失败:', error);
      throw error;
    }
  }

  async renameTable(dataSourceId: string, databaseName: string, oldName: string, newName: string): Promise<boolean> {
    try {
      const sql = `RENAME TABLE \`${databaseName}\`.\`${oldName}\` TO \`${databaseName}\`.\`${newName}\``;
      await this.executeSql(dataSourceId, sql, undefined, true);
      metadataService.refresh(dataSourceId).catch(console.error);
      this.clearTablesCacheForDb(dataSourceId, databaseName);
      return true;
    } catch (error) {
      console.error('重命名表失败:', error);
      throw error;
    }
  }

  /**
   * 复制表（结构 + 数据）：CREATE TABLE ... LIKE 复制结构，INSERT ... SELECT 搬运数据。
   * 目标表已存在时由数据库抛 ER_TABLE_EXISTS_ERROR，调用方据错误信息提示。
   */
  async copyTable(dataSourceId: string, databaseName: string, sourceTable: string, targetTable: string): Promise<boolean> {
    try {
      const createSql = `CREATE TABLE \`${databaseName}\`.\`${targetTable}\` LIKE \`${databaseName}\`.\`${sourceTable}\``;
      const insertSql = `INSERT INTO \`${databaseName}\`.\`${targetTable}\` SELECT * FROM \`${databaseName}\`.\`${sourceTable}\``;
      await this.executeSql(dataSourceId, createSql, undefined, true);
      await this.executeSql(dataSourceId, insertSql, undefined, true);
      metadataService.refresh(dataSourceId).catch(console.error);
      this.clearTablesCacheForDb(dataSourceId, databaseName);
      return true;
    } catch (error) {
      console.error('复制表失败:', error);
      throw error;
    }
  }

  async getTableColumns(dataSourceId: string, databaseName: string, tableName: string): Promise<any[]> {
    try {
      const rows = await this.executeSql(dataSourceId,
        `SHOW FULL COLUMNS FROM \`${databaseName}\`.\`${tableName}\``);
      return rows || [];
    } catch (error) {
      console.error('获取表字段结构失败:', error);
      throw error;
    }
  }

  async getCreateTableSql(dataSourceId: string, databaseName: string, tableName: string): Promise<string> {
    try {
      const rows = await this.executeSql(dataSourceId,
        `SHOW CREATE TABLE \`${databaseName}\`.\`${tableName}\``);
      if (rows && rows.length > 0) {
        return rows[0]['Create Table'] || rows[0]['Create View'] || '';
      }
      return '';
    } catch (error) {
      console.error('获取表创建语句失败:', error);
      throw error;
    }
  }

  /** 获取表元信息（CREATE_TIME / UPDATE_TIME 等） */
  async getTableInfo(dataSourceId: string, databaseName: string, tableName: string): Promise<{
    create_time: string | null;
    update_time: string | null;
    table_comment: string;
  } | null> {
    try {
      const row: any = await this.invoke('mysql:db:getTableInfo', dataSourceId, databaseName, tableName);
      return row ? {
        create_time: row.create_time || null,
        update_time: row.update_time || null,
        table_comment: row.table_comment || '',
      } : null;
    } catch (error) {
      console.error('获取表信息失败:', error);
      return null;
    }
  }

  /** 获取表估算行数（information_schema.TABLES.TABLE_ROWS，InnoDB 为估算值，获取快） */
  async getEstimatedRowCount(dataSourceId: string, databaseName: string, tableName: string): Promise<number | null> {
    try {
      const rows = await this.invoke('mysql:db:execute', dataSourceId,
        'SELECT TABLE_ROWS AS cnt FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?',
        [databaseName, tableName]);
      // TABLE_ROWS 是 BIGINT，bigNumberStrings 下返回 string，需 Number 转换（as number 只断言不转换）
      return rows?.[0]?.cnt != null ? Number(rows[0].cnt) : null;
    } catch (error) {
      console.error('获取估算行数失败:', error);
      return null;
    }
  }

  async getCreateViewSql(dataSourceId: string, databaseName: string, viewName: string): Promise<string> {
    try {
      const rows = await this.executeSql(dataSourceId,
        `SHOW CREATE VIEW \`${databaseName}\`.\`${viewName}\``);
      if (rows && rows.length > 0) {
        return rows[0]['Create View'] || '';
      }
      return '';
    } catch (error) {
      console.error('获取视图创建语句失败:', error);
      throw error;
    }
  }

  async getRoutines(dataSourceId: string, databaseName: string): Promise<Array<{ name: string; type: 'PROCEDURE' | 'FUNCTION' }>> {
    try {
      const rows = await this.executeSql(dataSourceId,
        `SELECT ROUTINE_NAME AS \`name\`, ROUTINE_TYPE AS \`type\` FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = '${databaseName.replace(/'/g, "''")}' ORDER BY ROUTINE_TYPE, ROUTINE_NAME;`
      );
      return Array.isArray(rows) ? rows : [];
    } catch (error) {
      console.error('获取函数/存储过程列表失败:', error);
      throw error;
    }
  }

  async getRoutineParams(dataSourceId: string, databaseName: string, routineName: string): Promise<string[]> {
    try {
      const rows = await this.executeSql(dataSourceId,
        `SELECT PARAMETER_NAME FROM information_schema.PARAMETERS WHERE SPECIFIC_SCHEMA = '${databaseName.replace(/'/g, "''")}' AND SPECIFIC_NAME = '${routineName.replace(/'/g, "''")}' AND ORDINAL_POSITION > 0 ORDER BY ORDINAL_POSITION;`
      );
      return Array.isArray(rows) ? rows.map((r: any) => r.PARAMETER_NAME).filter(Boolean) : [];
    } catch (error) {
      console.error('获取函数参数列表失败:', error);
      return [];
    }
  }

  async getCreateRoutineSql(dataSourceId: string, databaseName: string, routineName: string, routineType: 'PROCEDURE' | 'FUNCTION'): Promise<string> {
    try {
      const sql = routineType === 'PROCEDURE'
        ? `SHOW CREATE PROCEDURE \`${databaseName}\`.\`${routineName}\``
        : `SHOW CREATE FUNCTION \`${databaseName}\`.\`${routineName}\``;
      const rows = await this.executeSql(dataSourceId, sql);
      if (rows && rows.length > 0) {
        return rows[0]['Create Procedure'] || rows[0]['Create Function'] || '';
      }
      return '';
    } catch (error) {
      console.error('获取创建语句失败:', error);
      throw error;
    }
  }

  async getTriggers(dataSourceId: string, databaseName: string): Promise<Array<{ name: string; table: string; event: string; timing: string }>> {
    try {
      const rows = await this.executeSql(dataSourceId,
        `SELECT TRIGGER_NAME AS \`name\`, EVENT_OBJECT_TABLE AS \`table\`, EVENT_MANIPULATION AS \`event\`, ACTION_TIMING AS \`timing\` FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = '${databaseName.replace(/'/g, "''")}' ORDER BY TRIGGER_NAME;`
      );
      return Array.isArray(rows) ? rows : [];
    } catch (error) {
      console.error('获取触发器列表失败:', error);
      throw error;
    }
  }

  async getCreateTriggerSql(dataSourceId: string, databaseName: string, triggerName: string): Promise<string> {
    try {
      const rows = await this.executeSql(dataSourceId, `SHOW CREATE TRIGGER \`${databaseName}\`.\`${triggerName}\``);
      if (rows && rows.length > 0) {
        return rows[0]['SQL Original Statement'] || rows[0]['Create Trigger'] || '';
      }
      return '';
    } catch (error) {
      console.error('获取触发器创建语句失败:', error);
      throw error;
    }
  }

  async getEvents(dataSourceId: string, databaseName: string): Promise<Array<{ name: string; status: string; intervalValue: string; intervalField: string }>> {
    try {
      const rows = await this.executeSql(dataSourceId,
        `SELECT EVENT_NAME AS \`name\`, STATUS AS \`status\`, INTERVAL_VALUE AS \`intervalValue\`, INTERVAL_FIELD AS \`intervalField\` FROM information_schema.EVENTS WHERE EVENT_SCHEMA = '${databaseName.replace(/'/g, "''")}' ORDER BY EVENT_NAME;`
      );
      return Array.isArray(rows) ? rows : [];
    } catch (error) {
      console.error('获取事件列表失败:', error);
      throw error;
    }
  }

  async getCreateEventSql(dataSourceId: string, databaseName: string, eventName: string): Promise<string> {
    try {
      const rows = await this.executeSql(dataSourceId, `SHOW CREATE EVENT \`${databaseName}\`.\`${eventName}\``);
      if (rows && rows.length > 0) {
        return rows[0]['Create Event'] || '';
      }
      return '';
    } catch (error) {
      console.error('获取事件创建语句失败:', error);
      throw error;
    }
  }

  async initDataSource(dataSourceId: string, config: any): Promise<boolean> {
    const result = await this.invoke('mysql:db:initPool', dataSourceId, config);
    // 连接初始化成功后，后台加载元数据
    if (result) {
      metadataService.load(dataSourceId).catch(console.error);
    }
    return result;
  }

  /**
   * 确保数据源在主进程已有连接池（本地/云端统一入口）。
   * 调用方通常只持有 dataSourceId，不需要自己从某个连接列表里找配置：
   * 按「本地 → 云端」取连接配置后交给 initDataSource——主进程会对比配置，
   * 未变化时直接复用现有池，改动过（改主机/密码等）则自动重建，保持与旧行为一致。
   * 配置已被删除时沿用主进程现有池；池也没有则由后续 IPC 自行报错。
   */
  async ensureDataSource(dataSourceId: string): Promise<boolean> {
    const config =
      dbConnectionService.getById(dataSourceId) ||
      cloudConnectionService.getById(dataSourceId);
    if (config) {
      return this.initDataSource(dataSourceId, config);
    }
    const existingIds = await this.getDataSourceIds();
    return Array.isArray(existingIds) && existingIds.includes(dataSourceId);
  }

  async closeDataSource(dataSourceId: string): Promise<boolean> {
    try {
      const result = await this.invoke('mysql:db:closePool', dataSourceId);
      metadataService.clear(dataSourceId);
      // 清该数据源的库信息缓存与表列表缓存
      for (const key of this.databaseInfoCache.keys()) {
        if (key.startsWith(`${dataSourceId}:`)) this.databaseInfoCache.delete(key)
      }
      for (const key of this.tablesCache.keys()) {
        if (key.startsWith(`${dataSourceId}:`)) this.tablesCache.delete(key)
      }
      for (const key of this.tablesBriefCache.keys()) {
        if (key.startsWith(`${dataSourceId}:`)) this.tablesBriefCache.delete(key)
      }
      return result;
    } catch (error) {
      console.error('关闭数据源失败:', error);
      throw error;
    }
  }

  async getDataSourceIds(): Promise<string[]> {
    try {
      const result = await this.invoke('mysql:db:getDataSourceIds');
      return result;
    } catch (error) {
      console.error('获取数据源ID失败:', error);
      throw error;
    }
  }

  /**
   * 清除指定库的表列表缓存（DDL 变更后调用，确保下次取到最新表清单）。
   * 公开给 TableEditor 等直接执行 DDL 的调用方：建表/改表走 execute() 直连 SQL，
   * 不经过 dropTable/renameTable/copyTable 的自动清理，需手动调用。
   */
  clearTablesCacheForDb(dataSourceId: string, databaseName: string): void {
    const cacheKey = `${dataSourceId}:${databaseName}`
    this.tablesCache.delete(cacheKey)
    this.tablesBriefCache.delete(cacheKey)
  }

}

export const dbService = new MysqlService();
export default dbService;
