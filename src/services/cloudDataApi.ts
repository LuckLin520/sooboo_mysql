import { http } from '@/utils/http'

// 云端同步类型：0=数据源连接，1=查询脚本
export type CloudDataType = 0 | 1

export interface CloudDataRecord {
  /** 同步内容（原样 json 字符串，前端自行 JSON.parse/Stringify） */
  content: string
  /** 最后修改时间（ISO 字符串） */
  lastModifiedTime: string
}

/**
 * 同步（upsert）一条云端数据记录。整体上传：content 为当前全量数据的 json 字符串。
 * lastModifiedTime 用 API 调用时刻填充（等价于"后端用 api 调用时间"），后端也可忽略改用自己的 now()。
 */
export async function syncData(type: CloudDataType, content: string): Promise<void> {
  await http<R>(`/sooboo/auth/syncData`, {
    method: 'POST',
    body: {
      type,
      content
    },
  })
}

/**
 * 按类型拉取云端数据记录。后端返回 content 为原样 json 字符串。
 * 接口异常或无数据返回 null，不抛错。
 */
export async function getByType(type: CloudDataType): Promise<CloudDataRecord | null> {
    const res = await http<R<CloudDataRecord>>(`/sooboo/auth/getSyncDataByType`, {
      method: 'POST',
      params: { type },
    })
    return res.data
}
