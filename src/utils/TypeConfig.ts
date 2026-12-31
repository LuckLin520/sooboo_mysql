// 属性的类型定义
export type FieldProp = 'length' | 'decimals' | 'unsigned' | 'zerofill' | 'ai' | 'null' | 'default' | 'comment' | 'onUpdateCurrentTimestamp' | 'charset' | 'collation' | 'enumValues';

// 单个类型的配置接口
export interface DbTypeConfig {
  label: string;       // 显示名称
  group: string;       // 分组（数字、字符串、时间、大对象等）
  props: FieldProp[];  // 该类型启用的属性列表
  defaultLength?: number | string; // 可选的默认长度
  defaultOptions?: {
    decimals?: number;
  };
}

// 所有的类型配置映射
export const TYPE_MAP: Record<string, DbTypeConfig> = {
  // --- 数字类型 ---
  'int': {
    label: 'INT',
    group: 'number',
    props: ['length', 'unsigned', 'zerofill', 'ai', 'null', 'default', 'comment'],
  },
  'bigint': {
    label: 'BIGINT',
    group: 'number',
    props: ['length', 'unsigned', 'zerofill', 'ai', 'null', 'default', 'comment'],
  },
  'smallint': {
    label: 'SMALLINT',
    group: 'number',
    props: ['length', 'unsigned', 'zerofill', 'ai', 'null', 'default', 'comment'],
  },
  'tinyint': {
    label: 'TINYINT',
    group: 'number',
    props: ['length', 'unsigned', 'zerofill', 'ai', 'null', 'default', 'comment'],
  },
  'mediumint': {
    label: 'MEDIUMINT',
    group: 'number',
    props: ['length', 'unsigned', 'zerofill', 'ai', 'null', 'default', 'comment'],
  },
  'decimal': {
    label: 'DECIMAL',
    group: 'number',
    props: ['length', 'decimals', 'unsigned', 'null', 'default', 'comment'], // 需要长度和小数点
    defaultLength: 10,
    defaultOptions: {
      decimals: 2
    }
  },
  'float': {
    label: 'FLOAT',
    group: 'number',
    props: ['length', 'decimals', 'unsigned', 'null', 'default', 'comment']
  },
  'double': {
    label: 'DOUBLE',
    group: 'number',
    props: ['length', 'decimals', 'unsigned', 'null', 'default', 'comment'],
  },

  // --- 字符串类型 ---
  'varchar': {
    label: 'VARCHAR',
    group: 'string',
    props: ['length', 'null', 'default', 'comment', 'charset', 'collation'],
    defaultLength: 255
  },
  'char': {
    label: 'CHAR',
    group: 'string',
    props: ['length', 'null', 'default', 'comment', 'charset', 'collation'],
    defaultLength: 1, // CHAR 在 MySQL 中省略长度等价于 CHAR(1)
  },
  'text': {
    label: 'TEXT',
    group: 'string',
    props: ['null', 'comment', 'charset', 'collation'] // 通常不需要长度
  },
  'tinytext': {
    label: 'TINYTEXT',
    group: 'string',
    props: ['null', 'comment', 'charset', 'collation']
  },
  'mediumtext': {
    label: 'MEDIUMTEXT',
    group: 'string',
    props: ['null', 'comment', 'charset', 'collation']
  },
  'longtext': {
    label: 'LONGTEXT',
    group: 'string',
    props: ['null', 'comment', 'charset', 'collation']
  },

  // --- 时间类型 ---
  'datetime': {
    label: 'DATETIME',
    group: 'date',
    props: ['null', 'default', 'onUpdateCurrentTimestamp', 'comment']
  },
  'timestamp': {
    label: 'TIMESTAMP',
    group: 'date',
    props: ['null', 'default', 'onUpdateCurrentTimestamp', 'comment']
  },
  'date': {
    label: 'DATE',
    group: 'date',
    props: ['null', 'default', 'comment']
  },
  'time': {
    label: 'TIME',
    group: 'date',
    props: ['null', 'default', 'comment']
  },
  'year': {
    label: 'YEAR',
    group: 'date',
    props: ['null', 'default', 'comment']
  },

  // --- 二进制类型 ---
  'binary': {
    label: 'BINARY',
    group: 'binary',
    props: ['length', 'null', 'default', 'comment'],
    defaultLength: 1, // 与 CHAR 对应，省略时 = BINARY(1)
  },
  'varbinary': {
    label: 'VARBINARY',
    group: 'binary',
    props: ['length', 'null', 'default', 'comment'],
    defaultLength: 255, // 与 VARCHAR 对应
  },
  'blob': {
    label: 'BLOB',
    group: 'binary',
    props: ['null', 'comment']
  },
  'tinyblob': {
    label: 'TINYBLOB',
    group: 'binary',
    props: ['null', 'comment']
  },
  'mediumblob': {
    label: 'MEDIUMBLOB',
    group: 'binary',
    props: ['null', 'comment']
  },
  'longblob': {
    label: 'LONGBLOB',
    group: 'binary',
    props: ['null', 'comment']
  },

  // --- 其他类型 ---
  'enum': {
    label: 'ENUM',
    group: 'other',
    props: ['enumValues', 'null', 'default', 'comment', 'charset', 'collation']
  },
  'set': {
    label: 'SET',
    group: 'other',
    props: ['enumValues', 'null', 'default', 'comment', 'charset', 'collation']
  },
  'bit': {
    label: 'BIT',
    group: 'other',
    props: ['length', 'null', 'default', 'comment'],
    defaultLength: 1, // BIT 默认 BIT(1)
  },
  'json': {
    label: 'JSON',
    group: 'other',
    props: ['null', 'comment']
  }
};

// 获取所有支持的类型
export const getSupportedTypes = () => {
  return Object.entries(TYPE_MAP).map(([value, config]) => ({
    value,
    label: config.label,
    group: config.group
  }));
};

// 按组获取类型
export const getTypesByGroup = () => {
  const groups: Record<string, Array<{ value: string; label: string }>> = {};
  
  Object.entries(TYPE_MAP).forEach(([value, config]) => {
    if (!groups[config.group]) {
      groups[config.group] = [];
    }
    groups[config.group].push({ value, label: config.label });
  });
  
  return groups;
};

// 获取类型配置
export const getTypeConfig = (type: string) => {
  return TYPE_MAP[type] || null;
};

// 获取默认值选项
export const getDefaultValueOptions = (type: string) => {
  switch (type) {
    case 'datetime':
    case 'timestamp':
      return [
        { label: 'CURRENT_TIMESTAMP', value: 'CURRENT_TIMESTAMP' },
        { label: 'NULL', value: 'NULL' }
      ];
    case 'date':
      return [
        { label: 'CURRENT_DATE', value: 'CURRENT_DATE' },
        { label: 'NULL', value: 'NULL' }
      ];
    case 'time':
      return [
        { label: 'CURRENT_TIME', value: 'CURRENT_TIME' },
        { label: 'NULL', value: 'NULL' }
      ];
    case 'year':
      return [
        { label: 'CURRENT_YEAR', value: 'CURRENT_YEAR' },
        { label: 'NULL', value: 'NULL' }
      ];
    case 'int':
    case 'bigint':
    case 'smallint':
    case 'tinyint':
    case 'mediumint':
      return [
        { label: '0', value: '0' },
        { label: 'NULL', value: 'NULL' }
      ];
    case 'decimal':
    case 'float':
    case 'double':
      return [
        { label: '0.00', value: '0.00' },
        { label: 'NULL', value: 'NULL' }
      ];
    case 'varchar':
    case 'char':
    case 'text':
    case 'tinytext':
    case 'mediumtext':
    case 'longtext':
      return [
        { label: 'EMPTY STRING', value: "''" },
        { label: 'NULL', value: 'NULL' }
      ];
    case 'binary':
    case 'varbinary':
      return [
        { label: 'EMPTY STRING', value: "''" },
        { label: 'NULL', value: 'NULL' }
      ];
    default:
      return [
        { label: 'NULL', value: 'NULL' }
      ];
  }
};