import React from 'react';
import { Table, TableProps } from 'antd';
import { useAntdColumnResize } from 'react-antd-column-resize';
import { Column } from 'react-antd-column-resize/dist/useAntdColumnResize/types';


const ResizeTable = ({columns = [], components: externalComponents, ...props}: TableProps<any>) => {
  const { resizableColumns, components: resizeComponents } = useAntdColumnResize(() => {
      return { columns: columns as Column[], minWidth: 100 };
    }, [columns]);

  const mergedComponents = React.useMemo(() => ({
    ...resizeComponents,
    ...externalComponents,
    header: {
      ...resizeComponents.header,
      ...externalComponents?.header,
    },
    body: {
      ...(resizeComponents as any).body,
      ...externalComponents?.body,
    }
  }), [resizeComponents, externalComponents]);

  return (
      <Table
        bordered
        rowKey={(record) => record._SOOBOO_INDEX_KEY}
        columns={resizableColumns}
        components={mergedComponents}
        scroll={{ x: "max-content" }}
        {...props}
      />
  );
};

export default ResizeTable;