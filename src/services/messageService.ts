import { message} from 'antd';
import { MessageInstance } from 'antd/es/message/interface';

let messageApi: MessageInstance | null = null;

// 初始化消息服务
export const initMessageService = (api: MessageInstance) => {
  messageApi = api;
};

// 消息服务
export const messageService = {
  success: (content: string) => {
    if (messageApi) {
      messageApi.success(content);
    } else {
      message.success(content);
    }
  },
  error: (content: string) => {
    if (messageApi) {
      messageApi.error(content);
    } else {
      message.error(content);
    }
  },
  info: (content: string) => {
    if (messageApi) {
      messageApi.info(content);
    } else {
      message.info(content);
    }
  },
  warning: (content: string) => {
    if (messageApi) {
      messageApi.warning(content);
    } else {
      message.warning(content);
    }
  },
  loading: (content: string) => {
    if (messageApi) {
      return messageApi.loading(content);
    } else {
      return message.loading(content);
    }
  }
};

export default messageService;