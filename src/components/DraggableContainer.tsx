import React, { useState, useRef, useEffect } from 'react'
import { LeftCircleOutlined, RightCircleOutlined, UpCircleOutlined, DownCircleOutlined, RedoOutlined } from '@ant-design/icons'
import { Button } from 'antd'
import { createStyles } from 'antd-style'

interface DraggableContainerProps {
  children: React.ReactNode
  direction: 'left' | 'right' | 'top' | 'bottom'
  initialSize: number
  defaultSize: number
  minSize?: number
  /** 最大尺寸：数字为 px；字符串如 '30%' 为相对父元素宽度的百分比（随窗口自适应） */
  maxSize: number | string
  onSizeChange?: (size: number) => void
  className?: string
  dragHandleClassName?: string
}

const useStyles = createStyles(({ css }) => {
  return {
    container: css`
      .toggle-btn-wrapper{
        display: none;
      }
      &:hover{
        .toggle-btn-wrapper{
          display: block;
        }
      }
    `,
  }
})

const DraggableContainer: React.FC<DraggableContainerProps> = ({
  children,
  direction,
  initialSize,
  defaultSize,
  minSize = 24,
  maxSize,
  onSizeChange,
  className = '',
  dragHandleClassName = ''
}) => {
  const [size, setSize] = useState(initialSize)
  const [isDragging, setIsDragging] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const dragHandleRef = useRef<HTMLDivElement>(null)
  const { styles } = useStyles()

  // maxSize 为百分比时，解析为相对父元素宽度的像素值，并随父元素尺寸变化（窗口缩放）实时更新
  const [maxPx, setMaxPx] = useState(() => (typeof maxSize === 'number' ? maxSize : 0))

  useEffect(() => {
    if (typeof maxSize === 'number') {
      setMaxPx(maxSize)
      return
    }
    const parent = containerRef.current?.parentElement
    if (!parent) return
    const ratio = parseFloat(maxSize) / 100
    if (isNaN(ratio)) return
    const update = () => {
      const px = parent.clientWidth * ratio
      setMaxPx(px)
      // 父元素变小（窗口缩小）导致超出上限时，把当前尺寸收回来
      setSize(prev => Math.min(prev, px))
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(parent)
    return () => observer.disconnect()
  }, [maxSize])

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isDragging || !containerRef.current) return

      const containerRect = containerRef.current.getBoundingClientRect()
      let newSize: number

      switch (direction) {
        case 'left':
          newSize = containerRect.right - e.clientX
          break
        case 'right':
          newSize = e.clientX - containerRect.left
          break
        case 'top':
          newSize = containerRect.top - e.clientY
          break
        case 'bottom':
          newSize = e.clientY - containerRect.top
          break
        default:
          newSize = size
      }

      // 限制大小范围
      newSize = Math.max(minSize, Math.min(maxPx, newSize))
      setSize(newSize)
    }

    const handleMouseUp = () => {
      setIsDragging(false)
      // 重置鼠标样式
      document.body.style.cursor = ''
    }

    const handleMouseLeave = () => {
      setIsDragging(false)
      // 重置鼠标样式
      document.body.style.cursor = ''
    }

    if (isDragging) {
      document.addEventListener('mousemove', handleMouseMove)
      document.addEventListener('mouseup', handleMouseUp)
      document.addEventListener('mouseleave', handleMouseLeave)
    }

    return () => {
      document.removeEventListener('mousemove', handleMouseMove)
      document.removeEventListener('mouseup', handleMouseUp)
      document.removeEventListener('mouseleave', handleMouseLeave)
    }
  }, [isDragging, direction, minSize, maxPx])

  // 拖拽结束时通知外部
  useEffect(() => {
    if (!isDragging && onSizeChange) {
      onSizeChange(size)
    }
  }, [isDragging])

  const handleMouseDown = (e: React.MouseEvent) => {
    e.preventDefault() // 防止默认行为
    setIsDragging(true)
    // 设置鼠标样式为拖动样式
    document.body.style.cursor = direction === 'left' || direction === 'right' ? 'col-resize' : 'row-resize'
  }

  let containerStyle: React.CSSProperties = {
    position: 'relative',
  }
  if (direction !== 'top' && direction !== 'bottom') {
    const borderTemp = direction === 'left' ? { borderLeft: '1px solid #e8e8e8' } : { borderRight: '1px solid #e8e8e8' }
    containerStyle = { ...containerStyle, ...borderTemp }
  }

  const contentStyle: React.CSSProperties = {
    width: direction === 'left' || direction === 'right' ? size : '100%',
    height: direction === 'top' || direction === 'bottom' ? size : '100%',
    overflow: 'hidden'
  }
  const dragHandleSize = 4
  const dragHandleStyle: React.CSSProperties = {
    position: 'absolute',
    zIndex: 98,
    top: direction === 'top' ? 0 : 'auto',
    right: direction === 'right' ? 0 : 'auto',
    bottom: direction === 'bottom' ? 0 : (direction === 'top' ? 'auto' : 0),
    left: direction === 'left' ? 0 : (direction === 'right' ? 'auto' : 0),
    width: direction === 'left' || direction === 'right' ? dragHandleSize : '100%',
    height: direction === 'top' || direction === 'bottom' ? dragHandleSize : '100%',
    cursor: direction === 'left' || direction === 'right' ? 'col-resize' : 'row-resize',
    backgroundColor: 'transparent',
  }

  const dragHandleHoverStyle: React.CSSProperties = {
    ...dragHandleStyle,
    width: direction === 'left' || direction === 'right' ? 2 : '100%',
    height: direction === 'top' || direction === 'bottom' ? 2 : '100%',
    backgroundColor: '#d0d0d0'
  }

  let toggleStyle: React.CSSProperties = {
    position: 'absolute',
    zIndex: 99,
    cursor: 'pointer',
    backgroundColor: '#fff',
    fontSize: 16,
    lineHeight: 0,
    color: '#aaa',
    borderRadius: '50%'
  }
  const spacing = 2
  if (direction === 'left' || direction === 'right') {
    const temp = direction === 'left' ? { left: spacing } : { right: spacing }
    toggleStyle = { ...toggleStyle, ...temp }
    toggleStyle.top = spacing
  } else {
    const temp = direction === 'top' ? { top: spacing } : { bottom: spacing }
    toggleStyle = { ...toggleStyle, ...temp }
    toggleStyle.right = spacing
  }

  const toggleBtnStyle: React.CSSProperties = {
    width: 22,
    height: 22
  }
  let lastBtnStyle: React.CSSProperties = {
    ...toggleBtnStyle,
    marginLeft: 2
  }
  if (direction === 'left' || direction === 'right') {
    const temp = size === minSize ? { marginLeft: 0, marginTop: 2 } : { marginLeft: 2, marginTop: 0 }
    lastBtnStyle = { ...toggleBtnStyle, ...temp }
  }


  const blankStyle: React.CSSProperties = {
    position: 'absolute',
    zIndex: 10,
    width: '100%',
    height: '100%',
    top: 0,
    left: 0,
    backgroundColor: '#f5f5f5'
  }

  return (
    <div ref={containerRef} className={className ? (className + ' ' + styles.container) : styles.container} style={containerStyle}>
      <div style={contentStyle}>
        {children}
      </div>
      <div
        ref={dragHandleRef}
        className={dragHandleClassName}
        style={isDragging ? dragHandleHoverStyle : dragHandleStyle}
        onMouseDown={handleMouseDown}
      />
      {size === minSize ? <div style={blankStyle} /> : null}
      <div style={toggleStyle} className={size !== minSize ? "toggle-btn-wrapper" : undefined}>
        {size !== minSize && (() => {
          const Icon = { left: RightCircleOutlined, right: LeftCircleOutlined, top: DownCircleOutlined, bottom: UpCircleOutlined }[direction]
          return <Button style={toggleBtnStyle} onClick={() => setSize(minSize)} icon={<Icon title='收起' />} />
        })()}
        {size !== maxPx && (() => {
          const Icon = { left: LeftCircleOutlined, right: RightCircleOutlined, top: UpCircleOutlined, bottom: DownCircleOutlined }[direction]
          return <Button style={toggleBtnStyle} onClick={() => setSize(maxPx)} icon={<Icon title='展开' />} />
        })()}
        {size !== defaultSize ? <Button style={lastBtnStyle} onClick={() => setSize(defaultSize)} icon={<RedoOutlined title='默认' />} /> : null}
      </div>
    </div>
  )
}

export default DraggableContainer
