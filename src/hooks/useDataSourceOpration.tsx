import { useState, useEffect } from 'react'
import { Modal, Form, Input, Select } from 'antd'
import dbService from '@/services/MysqlService'
import messageService from '@/services/messageService'
import { confirmTwice } from '@/utils/confirmTwice'

interface UseDataSourceOperationProps {
  selectedDataSource: string | null
  selectedDatabases: string[]
  setSelectedDatabases: React.Dispatch<React.SetStateAction<string[]>>
  refreshDatabases: (dataSourceId?: string) => void
  connections?: any[]
}

export const useDataSourceOperation = ({
  selectedDataSource,
  selectedDatabases,
  setSelectedDatabases,
  refreshDatabases,
  connections = [],
}: UseDataSourceOperationProps) => {
  // 新建数据库相关状态
  const [createDatabaseModalVisible, setCreateDatabaseModalVisible] = useState(false)
  const [characterSets, setCharacterSets] = useState<any[]>([])
  const [collations, setCollations] = useState<any[]>([])
  const [loadingCharacterSets, setLoadingCharacterSets] = useState(false)
  const [form] = Form.useForm()
  const databaseName = Form.useWatch('databaseName', form);
  const characterSet = Form.useWatch('characterSet', form);
  const collation = Form.useWatch('collation', form);

  // 当打开新建数据库弹窗时，获取字符集和排序规则列表
  useEffect(() => {
    if (createDatabaseModalVisible && selectedDataSource) {
      const fetchCharacterSets = async () => {
        setLoadingCharacterSets(true)
        try {
          // 获取字符集列表
          const charsets = await dbService.getCharacterSets(selectedDataSource)
          setCharacterSets(charsets)

          // 获取默认字符集的排序规则列表
          const defaultCollations = await dbService.getCollations(selectedDataSource, 'utf8mb4')
          setCollations(defaultCollations)

          // 初始化表单默认值
          form.setFieldsValue({
            databaseName: '',
            characterSet: 'utf8mb4',
            collation: 'utf8mb4_unicode_ci'
          })
        } catch (error) {
          console.error('获取字符集和排序规则失败:', error)
          messageService.error('获取字符集和排序规则失败')
        } finally {
          setLoadingCharacterSets(false)
        }
      }
      fetchCharacterSets()
    }
  }, [createDatabaseModalVisible, selectedDataSource, form])

  // 当字符集变化时，更新排序规则列表
  const handleCharacterSetChange = async (value: string) => {
    if (selectedDataSource && value) {
      try {
        const collationsList = await dbService.getCollations(selectedDataSource, value)
        setCollations(collationsList)
        // 重置排序规则为默认值
        form.setFieldsValue({ collation: '' })
      } catch (error) {
        console.error('获取排序规则失败:', error)
      }
    }
  }

  // 处理新建数据库
  const handleCreateDatabase = async (values: any) => {
    try {
      const { databaseName, characterSet, collation } = values

      const result = await dbService.createDatabase(selectedDataSource!, databaseName, characterSet, collation)
      if (result) {
        messageService.success('数据库创建成功')
        // 重新获取数据库列表
        refreshDatabases()
        // 关闭弹窗并重置表单
        setCreateDatabaseModalVisible(false)
        form.resetFields()
      }
    } catch (error) {
      if (error instanceof Error) {
        console.error('创建数据库失败:', error)
        messageService.error(`创建数据库失败: ${error.message}`)
      }
    }
  }

  // 处理删除数据库
  // dataSourceId 由右键菜单传入（右键节点所属数据源）；不传则用当前选中的数据源（对象页批量删除）
  const handleDropDatabase = async (databaseName?: string, dataSourceId?: string) => {
    const targetDataSourceId = dataSourceId || selectedDataSource
    const deleteDatabases = databaseName ? [databaseName] : selectedDatabases
    if (deleteDatabases.length === 0) {
      messageService.warning('请选择要删除的数据库')
      return
    }
    if (!targetDataSourceId) {
      messageService.warning('请先选择数据源')
      return
    }

    const dataSourceName = connections.find((conn: any) => conn.id === targetDataSourceId)?.name || targetDataSourceId

    confirmTwice(
      {
        title: '确认删除',
        content: (
          <div>
            <p>确定要删除{deleteDatabases.length === 1
              ? <>数据库 <strong>{deleteDatabases[0]}</strong></>
              : <>以下 {deleteDatabases.length} 个数据库</>}吗？</p>
            <p style={{ color: '#666', fontSize: '12px', marginBottom: '8px' }}>数据源: {dataSourceName}</p>
            {deleteDatabases.length > 1 && (
              <div>
                {deleteDatabases.map((db, index) => (
                  <span key={db}>{db}{index < deleteDatabases.length - 1 ? '、' : ''}</span>
                ))}
              </div>
            )}
            <p style={{ color: 'red', marginTop: '8px' }}>注意：删除数据库操作不可恢复！</p>
          </div>
        ),
        okText: '删除',
      },
      {
        title: '再次确认',
        content: (
          <div>
            {dataSourceName && (
              <p style={{ color: '#666', fontSize: '12px', marginBottom: '8px' }}>数据源: {dataSourceName}</p>
            )}
            <p>即将删除{deleteDatabases.length === 1
              ? <>数据库 <strong>{deleteDatabases[0]}</strong></>
              : <>以下 {deleteDatabases.length} 个数据库：</>}</p>
            {deleteDatabases.length > 1 && (
              <div>
                {deleteDatabases.map((db, index) => (
                  <span key={db}>{db}{index < deleteDatabases.length - 1 ? '、' : ''}</span>
                ))}
              </div>
            )}
            <p style={{ color: 'red', marginTop: '8px' }}>库中所有表与数据都将永久丢失，此操作不可恢复。</p>
          </div>
        ),
        okText: '确认删除',
      },
      async () => {
        try {
          // 数据源池可能尚未建立或被断开（右键节点时未真正连接过），先确保连接池可用
          const ready = await dbService.ensureDataSource(targetDataSourceId)
          if (!ready) {
            messageService.error('数据源连接信息不存在或连接失败，请重新连接后再删除')
            return
          }
          for (const dbName of deleteDatabases) {
            await dbService.dropDatabase(targetDataSourceId, dbName)
          }
          messageService.success(`成功删除 ${deleteDatabases.length} 个数据库`)
          // 重新获取该数据源的数据库列表（对象页与左侧树共用此回调）
          refreshDatabases(targetDataSourceId)
          // 清空选择
          setSelectedDatabases([])
        } catch (error) {
          console.error('删除数据库失败:', error)
          messageService.error(`删除数据库失败: ${error instanceof Error ? error.message : String(error)}`)
        }
      },
    )
  }

  // 渲染新建数据库弹窗
  const renderCreateDatabaseModal = () => (
    <Modal
      width={400}
      title="新建数据库"
      open={createDatabaseModalVisible}
      onCancel={() => {
        setCreateDatabaseModalVisible(false)
        form.resetFields()
      }}
      onOk={() => {
        form.validateFields().then(values => {
          handleCreateDatabase(values)
        })
      }}
      okButtonProps={{ disabled: !databaseName || !databaseName.trim() || !characterSet || !collation }}
    >
      <Form
        form={form}
        layout="horizontal"
        labelCol={{ span: 6 }}
        wrapperCol={{ span: 18 }}
      >
        <Form.Item
          name="databaseName"
          label="数据库名称"
        >
          <Input placeholder="请输入数据库名称" allowClear />
        </Form.Item>
        <Form.Item
          name="characterSet"
          label="字符集"
        >
          <Select
            loading={loadingCharacterSets}
            placeholder="请选择字符集"
            allowClear
            showSearch={{ optionFilterProp: 'children' }}
            onChange={handleCharacterSetChange}
          >
            {characterSets.map((charset: any) => (
              <Select.Option key={charset.Charset} value={charset.Charset}>
                {charset.Charset} - {charset.Description}
              </Select.Option>
            ))}
          </Select>
        </Form.Item>
        <Form.Item
          name="collation"
          label="排序规则"
        >
          <Select
            loading={loadingCharacterSets}
            placeholder="请选择排序规则"
            allowClear
            showSearch={{ optionFilterProp: 'children' }}
          >
            {collations.map((coll: any) => (
              <Select.Option key={coll.Collation} value={coll.Collation}>
                {coll.Collation}
              </Select.Option>
            ))}
          </Select>
        </Form.Item>
      </Form>
    </Modal>
  )

  return {
    createDatabaseModalVisible,
    setCreateDatabaseModalVisible,
    handleDropDatabase,
    renderCreateDatabaseModal
  }
}

export default useDataSourceOperation