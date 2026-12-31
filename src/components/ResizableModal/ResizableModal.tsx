import React, { useState, useRef } from 'react';
import { Modal, ModalProps } from 'antd';
import { FullscreenOutlined, FullscreenExitOutlined, CloseOutlined } from '@ant-design/icons';
import Draggable, { DraggableData, DraggableEvent } from 'react-draggable';

// --- 辅助样式 ---
const styles = `
    .resizable-modal{
        max-width: initial;
    }
    .resizable-modal .ant-modal-render{
        height: 100%;
    }
    .resizable-modal .ant-modal-container{
        height: 100%;
        padding-top: 0!important;
        display: flex;
        flex-direction: column;
    }
    .resizable-modal .ant-modal-body{
        flex: 1;
        overflow: auto;
    }
    .resizable-modal .resizable-modal-header {
    }
    .resizable-modal .resizable-modal-header-move {
        cursor: move;
        height: 20px;
    }
    .resizable-modal .resizable-modal-header-content {
        display: flex;
        justify-content: space-between;
        align-items: center;
    }
`;

interface ResizableModalProps extends ModalProps {
    onMaximizeChange?: (isMaximized: boolean) => void;
}

const ResizableModal: React.FC<ResizableModalProps> = (props) => {

    // --- 状态管理 ---
    const originalSize = {width: props.width || 520, height: props.height || 'initial'};
    const originalPosition = {top: props.style?.top, left: props.style?.left};
    // antd v6: maskClosable 已废弃，改用 mask.closable
    const { maskClosable, ...restProps } = props;
    const [position, setPosition] = useState({top: originalPosition.top, left: originalPosition.left});
    const [size, setSize] = useState({width: originalSize.width, height: originalSize.height});
    const [isMaximized, setIsMaximized] = useState(false);
    const [disabled, setDisabled] = useState(true);
    const [bounds, setBounds] = useState({ left: 0, top: 0, bottom: 0, right: 0 });
    const [dragPosition, setDragPosition] = useState({ x: 0, y: 0 });
    const draggleRef = useRef<HTMLDivElement>(null!);

    
    const onCancel = (e: any) => {
        props.onCancel?.(e);
    }

    const onOk = (e: any) => {
        props.onOk?.(e);
    }
    const onStart = (_event: DraggableEvent, uiData: DraggableData) => {
        const { clientWidth, clientHeight } = window.document.documentElement;
        const targetRect = draggleRef.current?.getBoundingClientRect();
        if (!targetRect) {
            return;
        }
        setBounds({
            left: -targetRect.left + uiData.x,
            right: clientWidth - (targetRect.right - uiData.x),
            top: -targetRect.top + uiData.y,
            bottom: clientHeight - (targetRect.bottom - uiData.y),
        });
    };

    const toggleMaximize = () => {
        const newIsMaximized = !isMaximized;
        if (!isMaximized) {
            // 记录当前位置
            setDragPosition({ x: 0, y: 0 });
            setPosition({top: 0, left: 0});
            setSize({width: '100vw', height: '100vh'});
        } else {
            // 恢复原始尺寸
            setSize({width: originalSize.width, height: originalSize.height});
            setPosition({top: originalPosition.top, left: originalPosition.left});
        }
        setIsMaximized(newIsMaximized);
        props.onMaximizeChange?.(newIsMaximized);
    }

    const renderCustomTitle = () => {
        const showClose = props.closable !== false;
        return (
            <div className="resizable-modal-header">
                <div className='resizable-modal-header-move'
                    onMouseOver={() => {
                        if (disabled) {
                            setDisabled(false);
                        }
                    }}
                    onMouseOut={() => {
                        setDisabled(true);
                    }}
                    onFocus={() => { }}
                    onBlur={() => { }}>
                </div>
                <div className='resizable-modal-header-content'>
                    <span>{props.title}</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 18, color: '#7e7e7eff' }}>
                        <span onClick={toggleMaximize} style={{ cursor: 'pointer' }}>
                            {isMaximized ? <FullscreenExitOutlined /> : <FullscreenOutlined />}
                        </span>
                        {showClose && (
                            <CloseOutlined onClick={onCancel} style={{ cursor: 'pointer' }} />
                        )}
                    </div>
                </div>
            </div>

        );
    };
    return (
        <>
            <style>{styles}</style>
            <Modal
                {...restProps}
                width={size.width}
                style={{
                    ...props.style,
                    height: size.height,
                    top: position.top,
                    left: position.left,
                }}
                title={renderCustomTitle()}
                className={`resizable-modal ${props.className} ${isMaximized ? 'maximized-modal' : ''}`}
                closable={false}
                mask={maskClosable !== undefined ? { closable: maskClosable } : undefined}
                keyboard={props.keyboard}
                open={props.open}
                onOk={onOk}
                onCancel={onCancel}
                modalRender={(modal) => (
                    <Draggable
                        disabled={disabled || isMaximized}
                        bounds={bounds}
                        nodeRef={draggleRef}
                        onStart={(event, uiData) => onStart(event, uiData)}
                        position={dragPosition}
                        onDrag={(_e, ui) => setDragPosition({ x: ui.x, y: ui.y })}
                    >
                        <div ref={draggleRef} style={{ height: '100%' }}>{modal}</div>
                    </Draggable>
                )}
            >
                {props.children}
            </Modal>
        </>
    );
};

export default ResizableModal;