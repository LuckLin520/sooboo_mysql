import React, { useState } from 'react'
import { Button, Dropdown, Tag } from 'antd'
import DataTransferModal from './DataTransfer/DataTransferModal'
import StrucSyncModal from './StrucSync/StrucSyncModal'
import DataSyncModal from './DataSync/DataSyncModal'
import ExportModal from './ExportImport/ExportModal'
import ImportModal from './ExportImport/ImportModal'
import AboutModal from './AboutModal'
import useRequirePro from '@/hooks/useRequirePro'
import useUserStore from '@/store/user'

const Header: React.FC = () => {
  const [dataTransferVisible, setDataTransferVisible] = useState(false)
  const [strucSyncVisible, setStrucSyncVisible] = useState(false)
  const [dataSyncVisible, setDataSyncVisible] = useState(false)
  const [exportVisible, setExportVisible] = useState(false)
  const [importVisible, setImportVisible] = useState(false)
  const [aboutOpen, setAboutOpen] = useState(false)
  const { requirePro } = useRequirePro()
  const isPro = useUserStore(state => state.isPro())

  const fileMenu = [
    {
      label: '导出',
      key: 'export',
      onClick: () => setExportVisible(true)
    },
    {
      label: '导入',
      key: 'import',
      onClick: () => setImportVisible(true)
    },
  ]

  const proLabel = (text: string) => isPro ? text : <span>{text} <Tag color="gold" style={{ marginInlineStart: 4 }}>Pro</Tag></span>

  const toolMenu = [
    {
      label: proLabel('数据传输'),
      key: 'dataTransfer',
      onClick: () => requirePro('dataTransfer', () => setDataTransferVisible(true))
    },
    {
      label: proLabel('结构同步'),
      key: 'strucSync',
      onClick: () => requirePro('structureSync', () => setStrucSyncVisible(true))
    },
    {
      label: proLabel('数据同步'),
      key: 'dataSync',
      onClick: () => requirePro('dataSync', () => setDataSyncVisible(true))
    },
  ]

  const helpMenu = [
    {
      label: '关于',
      key: 'about',
      onClick: () => setAboutOpen(true),
    }
  ]
  return (
      <div style={{background: '#f7f7f7'}}>
        <Dropdown menu={{ items: fileMenu }} trigger={['click']}>
          <Button type="text">文件</Button>
        </Dropdown>
        <Dropdown menu={{ items: toolMenu }} trigger={['click']}>
          <Button type="text">工具</Button>
        </Dropdown>
        <Dropdown menu={{ items: helpMenu }} trigger={['click']}>
          <Button type="text">帮助</Button>
        </Dropdown>
        <DataTransferModal 
          visible={dataTransferVisible} 
          onCancel={() => setDataTransferVisible(false)} 
        />
        <StrucSyncModal 
          visible={strucSyncVisible} 
          onCancel={() => setStrucSyncVisible(false)} 
        />
        <DataSyncModal 
          visible={dataSyncVisible} 
          onCancel={() => setDataSyncVisible(false)} 
        />
        <ExportModal
          visible={exportVisible}
          onCancel={() => setExportVisible(false)}
        />
        <ImportModal
          visible={importVisible}
          onCancel={() => setImportVisible(false)}
        />
        <AboutModal
          open={aboutOpen}
          onClose={() => setAboutOpen(false)}
        />
      </div>
  )
}

export default Header
