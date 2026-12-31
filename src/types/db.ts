// 数据库配置接口
export interface DbConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database?: string;
  isShowAll?: boolean;
  isSave?: boolean;
  connectTimeout?: number;
  // SSL/TLS 配置:存证书文件路径,主进程运行时按需读取
  // 缺省 = 不启用 SSL,与旧版行为完全一致
  ssl?: DbSslConfig;
}

// SSL/TLS 配置
export interface DbSslConfig {
  enabled: boolean;
  // 是否校验服务器证书。对应 mysql2 rejectUnauthorized / mysqldump --ssl-mode=VERIFY_CA
  // false 时 mysqldump 用 --ssl-mode=REQUIRED,仅加密不验证(防窃听不防中间人)
  verifyServerCert: boolean;
  ca?: string;    // CA 证书路径
  cert?: string;  // 客户端证书路径(mTLS)
  key?: string;   // 客户端私钥路径(mTLS)
}

// 分页选项接口
export interface PaginationOptions {
  page: number;
  pageSize: number;
}

// 分页结果接口
export interface PaginationResult<T> {
  data: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}
