import { Modal } from 'antd';
import { HookAPI } from 'antd/es/modal/useModal';

let modalApi: HookAPI | null = null;

// 初始化模态框服务
export const initModalService = (api: HookAPI) => {
  modalApi = api;
};

// 模态框服务
export const modalService = {
  confirm: (config: any) => {
    if (modalApi) {
      return modalApi.confirm(config);
    } else {
      return Modal.confirm(config);
    }
  },
  info: (config: any) => {
    if (modalApi) {
      return modalApi.info(config);
    } else {
      return Modal.info(config);
    }
  },
  success: (config: any) => {
    if (modalApi) {
      return modalApi.success(config);
    } else {
      return Modal.success(config);
    }
  },
  error: (config: any) => {
    if (modalApi) {
      return modalApi.error(config);
    } else {
      return Modal.error(config);
    }
  },
  warning: (config: any) => {
    if (modalApi) {
      return modalApi.warning(config);
    } else {
      return Modal.warning(config);
    }
  },
  destroyAll: () => {
    Modal.destroyAll();
  }
};

export default modalService;