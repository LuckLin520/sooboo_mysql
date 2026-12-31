import { ipcMain, BrowserWindow } from './ipcCompat';
import mysql from 'mysql2/promise';
import fs from 'node:fs';
import { DbConfig, PaginationOptions } from '@/types/db';

// 连接池映射，使用数据源ID作为键
const pools: Map<string, mysql.Pool> = new Map();

// 数据源配置映射，用于数据库范围检查
const poolConfigs: Map<string, DbConfig> = new Map();

// 正在执行的查询映射，使用数据源ID作为键
const executingQueries: Map<string, { connection: mysql.PoolConnection; dataSourceId: string; threadId?: number }> = new Map();

/**
 * 把用户的 SSL 配置转成 mysql2 可识别的 ssl 选项对象。
 * - 未启用 SSL → 返回 undefined,不挂载 ssl 字段,行为与旧版完全一致
 * - rejectUnauthorized 由用户的"验证服务器证书"开关决定
 * - 证书路径在主进程同步读取为 Buffer,失败时主动抛出便于排查
 */
const buildSslOption = (config: DbConfig): mysql.ConnectionOptions['ssl'] | undefined => {
  if (!config.ssl?.enabled) return undefined
  const ssl: any = { rejectUnauthorized: !!config.ssl.verifyServerCert }
  if (config.ssl.ca) ssl.ca = fs.readFileSync(config.ssl.ca)
  if (config.ssl.cert) ssl.cert = fs.readFileSync(config.ssl.cert)
  if (config.ssl.key) ssl.key = fs.readFileSync(config.ssl.key)
  return ssl
}

// 测试数据库连接
export const testConnection = async (config: DbConfig): Promise<boolean> => {
  try {
    // 只传递有效的 MySQL 连接配置选项
    const validConfig: mysql.ConnectionOptions = {
      host: config.host,
      port: config.port,
      user: config.user,
      password: config.password,
      database: config.database,
      connectTimeout: config.connectTimeout,
      ssl: buildSslOption(config),
    };
    const connection = await mysql.createConnection(validConfig);
    await connection.end();
    return true;
  } catch (error) {
    console.error('数据库连接测试失败:', error);
    throw error;
  }
};

// 初始化数据库连接池
export const initPool = async (dataSourceId: string, config: DbConfig): Promise<boolean> => {
  try {
    const existingConfig = poolConfigs.get(dataSourceId);
    if (existingConfig && pools.has(dataSourceId)) {
      const configChanged =
        existingConfig.host !== config.host ||
        existingConfig.port !== config.port ||
        existingConfig.user !== config.user ||
        existingConfig.password !== config.password ||
        existingConfig.database !== config.database ||
        // SSL 配置改动也需要重建连接池,否则用户改了证书但仍走旧 ssl
        JSON.stringify(existingConfig.ssl || null) !== JSON.stringify(config.ssl || null);
      if (!configChanged) {
        return true;
      }
      const existingPool = pools.get(dataSourceId);
      if (existingPool) {
        existingPool.end().catch(console.error);
        pools.delete(dataSourceId);
        poolConfigs.delete(dataSourceId);
      }
    }

    const validConfig: mysql.PoolOptions = {
      host: config.host,
      port: config.port,
      user: config.user,
      password: config.password,
      database: config.database,
      connectTimeout: config.connectTimeout,
      ssl: buildSslOption(config),
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0,
      dateStrings: true,
      supportBigNumbers: true,
      bigNumberStrings: true,
    };

    const pool = mysql.createPool(validConfig);

    try {
      const conn = await pool.getConnection();
      conn.release();
    } catch (error: any) {
      await pool.end();
      notifyConnectionLost(dataSourceId);
      throw error;
    }

    pools.set(dataSourceId, pool);
    poolConfigs.set(dataSourceId, config);
    // 新池：会话库回到连接配置的默认库（未配置则清除）
    if (config.database) {
      sessionDatabases.set(dataSourceId, config.database);
    } else {
      sessionDatabases.delete(dataSourceId);
    }
    notifyConnectionChange();
    return true;
  } catch (error) {
    console.error('数据库连接池初始化失败:', error);
    throw error;
  }
};

// 关闭数据库连接池
export const closePool = async (dataSourceId: string): Promise<boolean> => {
  try {
    const pool = pools.get(dataSourceId);
    if (pool) {
      pools.delete(dataSourceId);
      poolConfigs.delete(dataSourceId);
      sessionDatabases.delete(dataSourceId);
      notifyConnectionChange();
      await pool.end();
    }
    return true;
  } catch (error) {
    console.error('数据库连接池关闭失败:', error);
    return false;
  }
};

// 关闭所有数据库连接池
export const closeAllPools = async (): Promise<boolean> => {
  try {
    const closePromises = Array.from(pools.keys()).map(id => closePool(id));
    await Promise.all(closePromises);
    return true;
  } catch (error) {
    console.error('关闭所有连接池失败:', error);
    return false;
  }
};

// 获取连接池
export const getPool = (dataSourceId: string): mysql.Pool => {
  const pool = pools.get(dataSourceId);
  if (!pool) {
    throw new Error(`数据源连接池未初始化`);
  }
  return pool;
};

// 获取数据源完整配置(含 ssl),供 backupHandle 拼 mysqldump 参数时读取
export const getPoolConfig = (dataSourceId: string): DbConfig | undefined => {
  return poolConfigs.get(dataSourceId);
};

const SYSTEM_DATABASES = ['information_schema', 'mysql', 'performance_schema', 'sys'];

// 数据源级「当前库」会话状态：USE 命令在池化连接上执行后连接即归还，
// 下一条命令可能拿到别的连接，导致 "No database selected"。
// 因此在主进程记录 dataSourceId 当前选中的库，并在每次取连接后对齐到该库。
const sessionDatabases = new Map<string, string>();
// 每条池连接上当前实际选中的库，避免重复发送 USE
const connectionDatabases = new WeakMap<object, string>();

// 跳过 SQL 前导空白与注释（-- / # / /* */），避免前导注释导致前缀判断（USE/SET/事务/存储过程等）
// 失效而误走预处理协议（MySQL 对不支持预处理的命令会报 1295）
const stripLeadingComments = (sql: string): string => {
  let i = 0
  const len = sql.length
  while (i < len) {
    const ch = sql[i]
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') { i++; continue }
    if (ch === '-' && sql[i + 1] === '-') {
      const after = sql[i + 2]
      if (after === undefined || after === ' ' || after === '\t' || after === '\r' || after === '\n') {
        i += 2
        while (i < len && sql[i] !== '\n') i++
        continue
      }
    }
    if (ch === '#') {
      i++
      while (i < len && sql[i] !== '\n') i++
      continue
    }
    if (ch === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2)
      i = end === -1 ? len : end + 2
      continue
    }
    break
  }
  return sql.slice(i)
}

// 从 USE 语句中提取目标库名（单语句，已去掉结尾分号）
const parseUseDatabase = (sql: string): string | null => {
  const trimmed = stripLeadingComments(sql).trim();
  if (!/^USE\s/i.test(trimmed)) return null;
  return trimmed.substring(4).trim().replace(/`/g, '').replace(/;/g, '').trim() || null;
};

// 连接取到后，将其对齐到数据源当前会话库（连接上已是该库则跳过）
const ensureConnectionDatabase = async (connection: mysql.PoolConnection, dataSourceId: string): Promise<void> => {
  const sessionDb = sessionDatabases.get(dataSourceId);
  if (!sessionDb || connectionDatabases.get(connection) === sessionDb) return;
  await connection.query(`USE \`${sessionDb}\``);
  connectionDatabases.set(connection, sessionDb);
};

const notifyConnectionChange = () => {
  const ids = Array.from(pools.keys())
  BrowserWindow.getAllWindows().forEach(win => {
    win.webContents.send('mysql:connection-change', ids)
  })
};

const notifyConnectionLost = (dataSourceId: string) => {
  BrowserWindow.getAllWindows().forEach(win => {
    win.webContents.send('mysql:connection-lost', dataSourceId)
  })
};

const UNRECOVERABLE_ERROR_CODES = new Set([
  'PROTOCOL_CONNECTION_LOST',
  'PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR',
  'PROTOCOL_ENQUEUE_AFTER_QUIT',
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'EPIPE',
  'ETIMEDOUT',
  'ENOTFOUND',
  'ENETUNREACH',
  'HOST_NOT_REACHABLE',
  'HANDSHAKE_NO_SSL_SUPPORT',
  'HANDSHAKE_SSL_ERROR',
]);

const isUnrecoverableError = (error: any): boolean => {
  if (!error) return false
  // ER_QUERY_INTERRUPTED 是 stopExecute 发 KILL QUERY 的预期结果，连接仍可用，不应关池
  // （否则一次中断会断掉同数据源所有并发查询，破坏并发）
  if (error.code === 'ER_QUERY_INTERRUPTED' || error.errno === 1317) return false
  if (UNRECOVERABLE_ERROR_CODES.has(error.code)) return true
  if (error.fatal) return true
  const msg = (error.message || '').toLowerCase()
  if (msg.includes('connection lost') || msg.includes('connection was killed') || msg.includes('broken pipe')) return true
  return false
};

// 检查 SQL 是否超出数据源允许的数据库范围
const checkDatabaseScope = (dataSourceId: string, sql: string): void => {
  const config = poolConfigs.get(dataSourceId);
  if (!config || !config.database || config.isShowAll) return;

  const allowedDb = config.database;
  const sqlUpper = stripLeadingComments(sql).trim().toUpperCase();

  if (sqlUpper.startsWith('USE ')) {
    const targetDb = stripLeadingComments(sql).trim().substring(4).trim().replace(/`/g, '').replace(/;/g, '').trim();
    if (targetDb !== allowedDb && !SYSTEM_DATABASES.includes(targetDb.toLowerCase())) {
      throw new Error(`超出数据源执行范围：当前数据源仅允许操作数据库 "${allowedDb}"，无法切换到 "${targetDb}"`);
    }
    return;
  }

  const dbRefPattern = /(?:FROM|JOIN|INTO|UPDATE|TABLE|DATABASE)\s+`?(\w+)`?\s*\./gi;
  let match;
  while ((match = dbRefPattern.exec(sql)) !== null) {
    const referencedDb = match[1];
    if (referencedDb !== allowedDb && !SYSTEM_DATABASES.includes(referencedDb.toLowerCase())) {
      throw new Error(`超出数据源执行范围：当前数据源仅允许操作数据库 "${allowedDb}"，无法操作 "${referencedDb}"`);
    }
  }
};

/**
 * rowsAsArray 查询返回数组行（不塌缩同名列），但渲染/编辑链路全部依赖对象行 record[fieldName]。
 * 用 fields 把数组行重建为"同名列去重 key"的对象行：第一个 id 保持 id，第二个变 id__2；
 * 同时给 fields 副本挂 _title（id / id (2)）供表头展示。单表无同名列时 key=原名，编辑路径零侵入。
 */
const dedupArrayRows = (rows: unknown, fields: any[]): { rows: Record<string, unknown>[]; fields: any[] } => {
  const arr = rows as unknown[][]
  const seen = new Map<string, number>()
  const dedupKeys: string[] = []
  const titles: string[] = []
  for (const f of fields) {
    const orig = String(f.name ?? '')
    const count = seen.get(orig) ?? 0
    seen.set(orig, count + 1)
    if (count === 0) {
      dedupKeys.push(orig)
      titles.push(orig)
    } else {
      dedupKeys.push(`${orig}__${count + 1}`)
      titles.push(`${orig} (${count + 1})`)
    }
  }
  const newRows = arr.map(r => {
    const obj: Record<string, unknown> = {}
    for (let i = 0; i < dedupKeys.length; i++) obj[dedupKeys[i]] = r[i]
    return obj
  })
  const newFields = fields.map((f, i) => ({ ...f, name: dedupKeys[i], _title: titles[i] }))
  return { rows: newRows, fields: newFields }
}

// 通用 SQL 执行
export const execute = async (dataSourceId: string, sql: string, params?: any[], queryId?: string, dedupCols?: boolean): Promise<any> => {
  checkDatabaseScope(dataSourceId, sql);
  const pool = getPool(dataSourceId);

  try {
    // 仅含注释/空白的语句不是可执行 SQL，直接返回空结果，避免送去预处理触发 MySQL 1295
    const leadingStripped = stripLeadingComments(sql);
    if (!leadingStripped.trim()) {
      return { rows: [], fields: [] };
    }
    // 对于不支持预处理语句的命令，使用普通查询（跳过前导注释后判断前缀）
    const upperSql = leadingStripped.toUpperCase();
    const useQuery = upperSql.startsWith('USE ') ||
      upperSql.startsWith('FLUSH ') ||
      upperSql.startsWith('UNLOCK ') ||
      upperSql.startsWith('LOCK TABLES') ||
      upperSql.startsWith('SET ') ||
      upperSql.startsWith('START TRANSACTION') ||
      upperSql.startsWith('COMMIT') ||
      upperSql.startsWith('ROLLBACK') ||
      upperSql.startsWith('CREATE PROCEDURE') ||
      upperSql.startsWith('CREATE FUNCTION') ||
      upperSql.startsWith('CREATE TRIGGER') ||
      upperSql.startsWith('CREATE EVENT') ||
      upperSql.startsWith('ALTER PROCEDURE') ||
      upperSql.startsWith('ALTER FUNCTION') ||
      upperSql.startsWith('ALTER EVENT') ||
      upperSql.startsWith('DROP PROCEDURE') ||
      upperSql.startsWith('DROP FUNCTION') ||
      upperSql.startsWith('DROP TRIGGER') ||
      upperSql.startsWith('DROP EVENT') ||
      upperSql.startsWith('SHOW CREATE PROCEDURE') ||
      upperSql.startsWith('SHOW CREATE FUNCTION') ||
      upperSql.startsWith('SHOW CREATE TRIGGER') ||
      upperSql.startsWith('SHOW CREATE EVENT') ||
      upperSql.startsWith('SHOW PROCEDURE') ||
      upperSql.startsWith('SHOW FUNCTION') ||
      upperSql.startsWith('SHOW TRIGGERS') ||
      upperSql.startsWith('SHOW EVENTS') ||
      upperSql.startsWith('CALL ');

    if (useQuery) {
      const connection = await pool.getConnection();
      try {
        const useDb = parseUseDatabase(sql);
        if (!useDb) {
          // 非USE命令（FLUSH/SET/事务等）也要对齐会话库
          await ensureConnectionDatabase(connection, dataSourceId);
        }
        const [rows, fields] = await connection.query(sql);
        if (useDb) {
          // USE 成功：更新数据源会话库及该连接的已选库记录
          sessionDatabases.set(dataSourceId, useDb);
          connectionDatabases.set(connection, useDb);
        }
        return { rows, fields };
      } catch (error: any) {
        console.error('SQL 执行失败:', error);
        if (isUnrecoverableError(error)) {
          notifyConnectionLost(dataSourceId);
          closePool(dataSourceId).catch(console.error);
        }
        throw error;
      } finally {
        connection.release();
      }
    } else {
      // 获取连接；仅当调用方传入 queryId（需支持中断，如 SqlEditor）才登记到 executingQueries。
      // 不传 queryId 的查询（TableDataViewer/RightInfo 等）不登记，互不覆盖，也不影响中断。
      const connection = await pool.getConnection();
      if (queryId) {
        // 用 CONNECTION_ID() 取真实 thread id 供 stopExecute 精确 KILL QUERY
        // （connection.threadId 在 PoolConnection 上不一定可靠，取不到会走 destroy 兜底，无法立即中断服务端查询）
        let killThreadId: number | undefined
        try {
          const [idRows] = await connection.query('SELECT CONNECTION_ID() AS id');
          killThreadId = (idRows as { id?: number }[])[0]?.id;
        } catch { /* 取不到回退 connection.threadId */ }
        executingQueries.set(queryId, { connection, dataSourceId, threadId: killThreadId ?? (connection as { threadId?: number }).threadId });
      }

      try {
        // 对齐会话库（连接上已是该库则跳过，不发多余 USE）
        await ensureConnectionDatabase(connection, dataSourceId);
        console.log(dataSourceId,sql);
        // dedupCols：结果查询用 query + rowsAsArray 拿数组行（不塌缩同名列），再重建为去重 key 对象行
        const [rows, fields] = dedupCols
          ? await connection.query({ sql, rowsAsArray: true })
          : await connection.execute(sql, params);
        if (dedupCols && Array.isArray(rows) && fields && fields.length > 0) {
          return dedupArrayRows(rows, fields);
        }
        return { rows, fields };
      } catch (error: any) {
        console.error('SQL 执行失败:', error);
        if (isUnrecoverableError(error)) {
          notifyConnectionLost(dataSourceId);
          if (queryId) executingQueries.delete(queryId);
          connection.destroy();
          closePool(dataSourceId).catch(console.error);
        }
        // 无论是否可恢复都要抛出，渲染进程才能感知失败/中止
        throw error;
      } finally {
        // 仅当登记仍指向本连接时才 delete（并发安全）；连接无论如何都 release，避免泄漏
        if (queryId && executingQueries.get(queryId)?.connection === connection) {
          executingQueries.delete(queryId);
        }
        try {
          connection.release()
        } catch {
          // 连接可能已被 destroy（不可恢复错误时），忽略
        }
      }
    }
  } catch (error: any) {
    console.error('SQL 执行失败:', error);
    if (isUnrecoverableError(error)) {
      notifyConnectionLost(dataSourceId);
      closePool(dataSourceId).catch(console.error);
    }
    executingQueries.delete(dataSourceId);
    throw error;
  }
};

// 通用分页查询
export const paginate = async (dataSourceId: string, table: string, fields: string, where: string, params: any[], options: PaginationOptions): Promise<any> => {
  const pool = getPool(dataSourceId);

  try {
    const { page, pageSize } = options;
    const offset = (page - 1) * pageSize;

    // 查询总数
    const countSql = `SELECT COUNT(*) as total FROM ${table} WHERE ${where}`;
    const [countResult] = await pool.execute(countSql, params);
    const total = Array.isArray(countResult) && countResult[0] ? (countResult[0] as any).total || 0 : 0;

    // 查询数据
    const dataSql = `SELECT ${fields} FROM ${table} WHERE ${where} LIMIT ? OFFSET ?`;
    const dataParams = [...params, pageSize, offset];
    const [data] = await pool.execute(dataSql, dataParams);

    return {
      data,
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize)
    };
  } catch (error) {
    console.error('分页查询失败:', error);
    throw error;
  }
};

// 获取所有数据源ID
export const getDataSourceIds = (): string[] => {
  return Array.from(pools.keys());
};

// 停止 SQL 执行
// 关闭客户端 socket（destroy）只能让前端 await 抛错，并不能让 MySQL 服务端真正停下正在跑的查询，
// 必须从另一个连接发 KILL QUERY <threadId> 才能中断服务端执行。
export const stopExecute = async (queryId: string): Promise<boolean> => {
  try {
    const entry = executingQueries.get(queryId);
    if (!entry) return false;

    const { connection, dataSourceId, threadId } = entry;
    const pool = pools.get(dataSourceId);
    console.log('[stopExecute] queryId=%s threadId=%s hasPool=%s', queryId, threadId, !!pool)

    if (threadId && pool) {
      // 用一个新连接发 KILL QUERY，真正中断服务端正在跑的查询
      const killer = await pool.getConnection();
      try {
        await killer.query(`KILL QUERY ${threadId}`);
        console.log('[stopExecute] KILL QUERY %s ok', threadId)
      } catch (killError) {
        console.log('[stopExecute] KILL QUERY %s errno=%s', threadId, (killError as { errno?: number }).errno)
        // ER_NO_SUCH_THREAD(1094): 线程已不存在--查询已完成/已被中断或连接已被回收，视为已停止
        if ((killError as { errno?: number }).errno !== 1094) {
          throw killError
        }
      } finally {
        killer.release();
      }
      // 被中断的查询会在原连接上抛 ER_QUERY_INTERRUPTED，由 execute 的 finally 归还/清理
      return true;
    }

    console.log('[stopExecute] fallback destroy (no threadId or no pool)')
    // 兜底：拿不到 threadId 就 destroy
    executingQueries.delete(queryId);
    connection.destroy();
    return true;
  } catch (error) {
    console.error('停止 SQL 执行失败:', error);
    return false;
  }
};

// 注册 IPC 处理程序
export const registerDbIpcHandlers = (): void => {
  // 测试数据库连接
  ipcMain.handle('mysql:db:testConnection', async (_, config: DbConfig) => {
    return await testConnection(config);
  });

  // 初始化数据库连接池
  ipcMain.handle('mysql:db:initPool', (_, dataSourceId: string, config: DbConfig) => {
    return initPool(dataSourceId, config);
  });

  // 关闭数据库连接池
  ipcMain.handle('mysql:db:closePool', async (_, dataSourceId: string) => {
    return await closePool(dataSourceId);
  });

  // 关闭所有数据库连接池
  ipcMain.handle('mysql:db:closeAllPools', async () => {
    return await closeAllPools();
  });

  // 通用 SQL 执行
  ipcMain.handle('mysql:db:execute', async (_, dataSourceId: string, sql: string, params?: any[] | null, queryId?: string | null, dedupCols?: boolean | null) => {
    // Tauri 的 IPC 序列化会把 undefined 变成 null，统一归一化回无参语义
    return await execute(dataSourceId, sql, params ?? undefined, queryId ?? undefined, dedupCols ?? undefined);
  });

  // 获取所有数据库
  ipcMain.handle('mysql:db:getAllDatabases', async (_, dataSourceId: string) => {
    return await execute(dataSourceId, 'SHOW DATABASES');
  });

  // 批量获取所有数据库信息（一条 SQL 查出全部库，替代 N 次 getDatabaseInfo 单库查询）
  ipcMain.handle('mysql:db:getAllDatabasesInfo', async (_, dataSourceId: string) => {
    return await execute(dataSourceId, `
      SELECT
        s.SCHEMA_NAME AS name,
        s.DEFAULT_CHARACTER_SET_NAME AS charset,
        s.DEFAULT_COLLATION_NAME AS collation,
        CONCAT(ROUND(SUM(t.DATA_LENGTH + t.INDEX_LENGTH) / 1024, 2), ' KB') as size,
        MIN(t.CREATE_TIME) as create_time
      FROM
        information_schema.SCHEMATA s
      LEFT JOIN
        information_schema.TABLES t ON s.SCHEMA_NAME = t.TABLE_SCHEMA
      GROUP BY
        s.SCHEMA_NAME, s.DEFAULT_CHARACTER_SET_NAME, s.DEFAULT_COLLATION_NAME
      ORDER BY
        s.SCHEMA_NAME
    `);
  });

  // 获取数据库信息
  ipcMain.handle('mysql:db:getDatabaseInfo', async (_, dataSourceId: string, databaseName: string) => {
    // 一条SQL语句获取数据库基本信息和大小
    // create_time 用 information_schema.TABLES 中最早一张表的 CREATE_TIME 近似 ——
    // MySQL 没有「数据库创建时间」字段,这是公认的折中方案
    return await execute(dataSourceId, `
      SELECT
        s.SCHEMA_NAME,
        s.DEFAULT_CHARACTER_SET_NAME,
        s.DEFAULT_COLLATION_NAME,
        CONCAT(ROUND(SUM(t.DATA_LENGTH + t.INDEX_LENGTH) / 1024, 2), ' KB') as size,
        MIN(t.CREATE_TIME) as create_time
      FROM
        information_schema.SCHEMATA s
      LEFT JOIN
        information_schema.TABLES t ON s.SCHEMA_NAME = t.TABLE_SCHEMA
      WHERE
        s.SCHEMA_NAME = ?
      GROUP BY
        s.SCHEMA_NAME, s.DEFAULT_CHARACTER_SET_NAME, s.DEFAULT_COLLATION_NAME
    `, [databaseName]);
  });

  // 获取表元信息(创建时间/修改时间/行数/引擎/字符集等)
  ipcMain.handle('mysql:db:getTableInfo', async (_, dataSourceId: string, databaseName: string, tableName: string) => {
    const { rows } = await execute(dataSourceId, `
      SELECT
        TABLE_NAME       AS table_name,
        ENGINE           AS engine,
        TABLE_ROWS       AS rows_count,
        TABLE_COLLATION  AS collation,
        CREATE_TIME      AS create_time,
        UPDATE_TIME      AS update_time,
        TABLE_COMMENT    AS table_comment
      FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
      LIMIT 1
    `, [databaseName, tableName]);
    return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
  });

  // 获取服务器信息
  ipcMain.handle('mysql:db:getServerInfo', async (_, dataSourceId: string) => {
    return await execute(dataSourceId, 'SELECT VERSION() as version, @@hostname as host, @@port as port, USER() as user');
  });

  // 获取字符集列表
  ipcMain.handle('mysql:db:getCharacterSets', async (_, dataSourceId: string) => {
    return await execute(dataSourceId, 'SHOW CHARACTER SET');
  });

  // 获取排序规则列表
  ipcMain.handle('mysql:db:getCollations', async (_, dataSourceId: string, characterSet?: string) => {
    if (characterSet) {
      return await execute(dataSourceId, `SHOW COLLATION WHERE Charset = '${characterSet}'`);
    } else {
      return await execute(dataSourceId, 'SHOW COLLATION');
    }
  });

  // 创建数据库
  ipcMain.handle('mysql:db:createDatabase', async (_, dataSourceId: string, databaseName: string, characterSet: string, collation: string) => {
    try {
      await execute(dataSourceId, `CREATE DATABASE IF NOT EXISTS \`${databaseName}\` CHARACTER SET ${characterSet} COLLATE ${collation}`);
      return true;
    } catch (error) {
      console.error('创建数据库失败:', error);
      throw error;
    }
  });

  // 删除数据库
  ipcMain.handle('mysql:db:dropDatabase', async (_, dataSourceId: string, databaseName: string) => {
    try {
      await execute(dataSourceId, `DROP DATABASE IF EXISTS \`${databaseName}\``);
      return true;
    } catch (error) {
      console.error('删除数据库失败:', error);
      throw error;
    }
  });

  // 获取所有数据源ID
  ipcMain.handle('mysql:db:getDataSourceIds', () => {
    return getDataSourceIds();
  });

  // 停止 SQL 执行
  ipcMain.handle('mysql:db:stopExecute', async (_, queryId: string) => {
    return await stopExecute(queryId);
  });

  // ==================== 元数据批量查询（用于SQL智能提示） ====================

  // 获取指定数据源的完整元数据（库→表→列），一次IPC返回全部
  ipcMain.handle('mysql:db:getMetadata', async (_, dataSourceId: string) => {
    try {
      const pool = getPool(dataSourceId);
      const config = poolConfigs.get(dataSourceId);

      // 1. 获取所有数据库
      const [dbRows] = await pool.execute('SHOW DATABASES');
      let databases = (dbRows as any[]).map(row => row.Database || Object.values(row)[0] as string);

      // 如果连接配置了特定数据库且非 isShowAll，只返回该库
      if (config?.database && !config?.isShowAll) {
        databases = databases.filter(db => db === config.database);
      }

      // 2. 批量获取所有库的表和列
      const metadata: Record<string, Record<string, string[]>> = {};

      // 一次性从 information_schema 查出所有表和列
      const [tableRows] = await pool.execute(
        `SELECT TABLE_SCHEMA, TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA IN (${databases.map(() => '?').join(',')}) AND TABLE_TYPE = 'BASE TABLE'`,
        databases
      );

      // 按库分组
      const tablesByDb: Record<string, string[]> = {};
      for (const row of tableRows as any[]) {
        const schema = row.TABLE_SCHEMA;
        const table = row.TABLE_NAME;
        if (!tablesByDb[schema]) tablesByDb[schema] = [];
        tablesByDb[schema].push(table);
      }

      // 一次性从 information_schema 查出所有列
      const [columnRows] = await pool.execute(
        `SELECT TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA IN (${databases.map(() => '?').join(',')})`,
        databases
      );

      // 按库.表分组
      const columnsByTable: Record<string, string[]> = {};
      for (const row of columnRows as any[]) {
        const key = `${row.TABLE_SCHEMA}.${row.TABLE_NAME}`;
        if (!columnsByTable[key]) columnsByTable[key] = [];
        columnsByTable[key].push(row.COLUMN_NAME);
      }

      // 组装结果
      for (const db of databases) {
        const tables = tablesByDb[db] || [];
        metadata[db] = {};
        for (const table of tables) {
          metadata[db][table] = columnsByTable[`${db}.${table}`] || [];
        }
      }

      return metadata;
    } catch (error) {
      console.error('获取元数据失败:', error);
      return null;
    }
  });

};

// 导出连接池状态
export const getPoolStatus = (dataSourceId: string): boolean => {
  return pools.has(dataSourceId);
};