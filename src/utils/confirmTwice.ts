import type { ReactNode } from 'react'
import modalService from '@/services/ModalService'

export interface ConfirmTwiceStep {
  title: string
  content: ReactNode
  okText: string
  cancelText?: string
}

/**
 * 危险操作二次确认：第一次点确定后关掉弹窗，延时再弹第二次；
 * 只有第二次也点确定才执行 `onOk`，两步任一取消都不执行。
 *
 * 样式与原先单个 `modalService.confirm` 一致（danger 按钮），
 * 用于删除数据库 / 删除表 / 清空表等不可恢复操作。
 */
export const confirmTwice = (first: ConfirmTwiceStep, second: ConfirmTwiceStep, onOk: () => void | Promise<void>) => {
  modalService.confirm({
    title: first.title,
    content: first.content,
    okText: first.okText,
    cancelText: first.cancelText ?? '取消',
    okType: 'danger',
    onOk: () => {
      // 待第一个弹窗开始关闭后再弹第二个，避免两层确认框叠在一起
      setTimeout(() => {
        modalService.confirm({
          title: second.title,
          content: second.content,
          okText: second.okText,
          cancelText: second.cancelText ?? '取消',
          okType: 'danger',
          onOk,
        })
      }, 200)
    },
  })
}

export default confirmTwice